extends CharacterBody3D
## PlayerMotor runs at 60 Hz. The rig samples the last two steps at render rate.
signal damaged(source: Vector3)
signal died
signal footstep(surface: String)
signal landed(speed: float)
signal impact(amount: float, source: Vector3)
signal movement_cue(key: String)

var camera := Camera3D.new()
# Match Rapier's skin distance without relying on Godot's variable depenetration.
const FOOT_CLEARANCE := 0.015
var body := CollisionShape3D.new()
var capsule := CapsuleShape3D.new()
var rig := preload("res://camera_motion.gd").new()
var arsenal
var pad
var assist := preload("res://aim_assist.gd").new()
var shoulder
var motion: Dictionary
var tuning: Dictionary
var health: float
## Who or what hurt the player last: {kind, at}. Whoever calls hurt() sets it first.
var threat := {}
var regen := 0.0
var jump_queue := 0.0
var air_time := 0.0
var land_slow := 0.0
var slide_time := 0.0
var slide_cooldown := 0.0
var boost_cooldown := 0.0
var sprint_time := 0.0
var phase := 0.0
var visual_phase := 0.0
var rendered_feet := Vector3.ZERO
var step_offset := 0.0
var lean := 0.0
var sensitivity := 1.0
var field_of_view := 80.0
var head_bob := 1.0
var ladders := []
var ladder := []
var ladder_cooldown := 0.0
var testing := false
var test_keys := []
var climb_time := 0.0
var climb_length := 0.0
var climb_from := Vector3.ZERO
var climb_to := Vector3.ZERO
var climb_exit := Vector3.ZERO
var _climb_vault := false
var invulnerable := false
## True during the briefing, when no key moves the operator.
var held_still := false
var sprinting := false
var tactical := false
var stance := "stand"
var on_ground := true
var eye := Vector3.ZERO
var _base_yaw := 0.0
var _base_pitch := 0.0
var _previous := Vector3.ZERO
var _last_phase := 0.0
var _previous_phase := 0.0
var _previous_step := 0.0
var _used_crouch := false
var _crouch_pressed := false
var _crouch := false
var _held := 0.0
var _tap := 1.0
var _sprint_toggle := false
var _tactical_wanted := false
var _used_shift := false
var _surface := "concrete"
var _probe := SphereShape3D.new()
var yaw: float:
	get: return _base_yaw + rig.springs.yaw.value
var pitch: float:
	get: return clampf(_base_pitch + rig.springs.pitch.value,-tuning.CAMERA.maxPitch,tuning.CAMERA.maxPitch)
var speed: float:
	get: return Vector2(velocity.x,velocity.z).length()
var climbing: bool:
	get: return mantling or not ladder.is_empty()
var mantling: bool:
	get: return climb_time > 0
var third_person: bool:
	get: return shoulder != null and shoulder.shown

func setup(data: Dictionary, level: Dictionary) -> void:
	tuning = data
	motion = tuning.MOVE
	name = "Tidewater"
	collision_layer = 4
	collision_mask = 1
	floor_snap_length = 0.35
	floor_max_angle = deg_to_rad(52)
	capsule.radius = motion.radius
	_probe.radius = 0.14
	body.shape = capsule
	add_child(body)
	camera.name = "Camera"
	camera.near = 0.02
	camera.far = 550
	add_child(camera)
	for pair in level.ladders:
		ladders.append([vec(pair.bottom),vec(pair.top),vec(pair.normal)])
	respawn(vec(level.spawn.position),level.spawn.yaw)

func vec(a: Array) -> Vector3:
	return Vector3(a[0],a[1],a[2])

func respawn(at: Vector3, heading: float) -> void:
	rig.reset(tuning)
	global_position = at + Vector3.UP * 0.03
	_previous = global_position
	_base_yaw = heading
	_base_pitch = 0
	rotation = Vector3(0,heading,0)
	camera.position = Vector3.UP * motion.eye.stand
	camera.rotation = Vector3.ZERO
	eye = camera.global_position
	rendered_feet = position
	visual_phase = 0
	capsule.height = motion.height.stand
	body.position.y = capsule.height * 0.5 - FOOT_CLEARANCE
	velocity = Vector3.ZERO
	health = tuning.HEALTH.max
	threat = {}
	sprint_time = motion.tacticalTime
	regen = 0
	slide_time = 0
	phase = 0
	_last_phase = 0
	_previous_phase = 0
	_previous_step = 0
	step_offset = 0
	jump_queue = 0
	climb_time = 0
	slide_cooldown = 0
	boost_cooldown = 0
	air_time = 0
	land_slow = 0
	ladder = []
	ladder_cooldown = 0
	sprinting = false
	tactical = false
	stance = "stand"
	on_ground = true
	clear_pad_input()
	_crouch = false
	if shoulder:
		shoulder.reset()
	reset_physics_interpolation()

func clear_pad_input() -> void:
	# Cancel buffered actions and the sprint latch on pause or disconnect.
	# A deliberately toggled crouch remains in effect when play resumes.
	jump_queue = 0
	_used_shift = false
	_used_crouch = false
	_crouch_pressed = false
	if pad and not pad.toggle_crouch:
		_crouch = false
	_sprint_toggle = false
	_tactical_wanted = false
	sprinting = false
	tactical = false
	_tap = 1
	_held = 0
	assist.reset()

func aim_transform() -> Transform3D:
	if third_person:
		return shoulder.aim_transform()
	return Transform3D(camera.global_basis,eye)

func hurt(amount: float, source: Vector3) -> void:
	if health <= 0 or invulnerable or get_tree().paused or amount <= 0:
		return
	health = maxf(0,health - amount)
	regen = tuning.HEALTH.regenDelay
	rig.damage(amount,source,global_position,yaw)
	impact.emit(amount,source)
	damaged.emit(source)
	if health <= 0:
		rig.death = 0.0001
		rig.death_side = [-1,1].pick_random()
		arsenal.ads = 0
		clear_pad_input()
		died.emit()

func recoil(up: float, right: float) -> void:
	if health > 0:
		rig.recoil(up,-right)

func add_shake(amplitude: float, seconds := 0.35) -> void:
	rig.impulse(amplitude,seconds)

func _look(delta: Vector2, slowdown := 1.0, follow := 0.0) -> void:
	var ads_scale: float = pad.ads_sensitivity if pad else tuning.defaults.adsSensitivity
	var zoom: float = arsenal.definition.get("zoom", 1.3)
	var weight := lerpf(1.0, ads_scale / sqrt(zoom), arsenal.ads) * slowdown
	_base_yaw += rig.absorb(1, delta.x * weight) + follow
	_base_pitch = clampf(_base_pitch + rig.absorb(0, delta.y * weight), -tuning.CAMERA.maxPitch, tuning.CAMERA.maxPitch)

func _unhandled_input(event: InputEvent) -> void:
	if health <= 0:
		return
	if held_still:
		return
	if testing:
		if not pad or not pad.simulated_capture(event): return
	elif Input.mouse_mode != Input.MOUSE_MODE_CAPTURED:
		return
	if event is InputEventMouseMotion:
		var delta: Vector2 = -event.screen_relative * 0.0022 * sensitivity
		if pad and pad.invert_y:
			delta.y = -delta.y
		_look(delta)
	if event is InputEventKey and event.pressed and not event.echo and event.physical_keycode == KEY_SPACE:
		jump_queue = motion.jumpBuffer

func down(code: Key) -> bool:
	if held_still:
		return false
	return code in test_keys if testing else Input.is_physical_key_pressed(code)

func _movement(dt: float) -> Vector2:
	var keys := Vector2(float(down(KEY_D)) - float(down(KEY_A)), float(down(KEY_S)) - float(down(KEY_W)))
	if pad:
		# The controller reports forward as +Y. Godot's forward is -Z.
		# Add the keyboard before capping length to keep partial stick travel.
		keys += Vector2(pad.move.x, -pad.move.y)
		if pad.pressed("jump"):
			jump_queue = motion.jumpBuffer
		assist.update(dt, self, arsenal.squad if "squad" in arsenal else null, keys != Vector2.ZERO)
		# The pad reader already shaped this tick's stick motion and inverted Y.
		if pad.look != Vector2.ZERO or assist.yaw != 0:
			_look(pad.look, assist.slow, assist.yaw)
	return keys.limit_length()

func _height(name_: String) -> bool:
	var h: float = motion.height[name_]
	if h > capsule.height and test_move(global_transform, Vector3.UP*(h-capsule.height)):
		return false
	if capsule.height != h:
		capsule.height = h
		body.position.y = h*0.5 - FOOT_CLEARANCE
	return true

func _ray(a: Vector3,b: Vector3) -> Dictionary:
	return get_world_3d().direct_space_state.intersect_ray(PhysicsRayQueryParameters3D.create(a,b,1))

func _find_lean(at: Vector3,right: Vector3) -> Vector2:
	var ahead := Vector3(right.z,0,-right.x)
	if _ray(at,at+ahead*1.3).is_empty():
		return Vector2.ZERO
	var cover: Dictionary = tuning.CAMERA.lean
	for sign_ in [1,-1]:
		var query := PhysicsShapeQueryParameters3D.new()
		query.collision_mask = 1
		query.shape = _probe
		query.transform.origin = at
		query.motion = right*sign_*(cover.side+0.05)
		if get_world_3d().direct_space_state.cast_motion(query)[0] < 1:
			continue
		var peek: Vector3 = at + right*sign_*(cover.side-0.06)
		if _ray(peek,peek+ahead*2.4).is_empty():
			return Vector2(sign_,0)
	if stance == "crouch" and not test_move(global_transform, Vector3.UP * cover.up):
		var peek: Vector3 = at+Vector3.UP*cover.up
		if _ray(peek,peek+ahead*2.4).is_empty():
			return Vector2(0,1)
	return Vector2.ZERO

func _try_mantle() -> bool:
	var limits: Dictionary = motion.mantle
	var reach: float = motion.radius + limits.reach + minf(0.30,speed*0.04)
	var wall := {}
	for h in [0.5,0.85,1.2]:
		var origin: Vector3 = position + Vector3.UP*h
		var hit := _ray(origin,origin-basis.z*reach)
		if hit and hit.normal.y < 0.35 and hit.normal.dot(basis.z) > 0.5:
			reach = origin.distance_to(hit.position)
			wall = hit
	if wall.is_empty():
		return false
	var inward: Vector3 = -wall.normal.slide(Vector3.UP).normalized()
	var probe: Vector3 = wall.position + inward*0.1
	probe.y = position.y + limits.max + 0.1
	var top := _ray(probe,probe-Vector3.UP*(limits.max+0.1-limits.min))
	if top.is_empty() or top.normal.y < 0.7 or probe.y-top.position.y < 0.02:
		return false
	var rise: float = top.position.y-position.y
	var lift := Vector3.UP*(rise+0.02)
	var forward: Vector3 = (wall.position-position).slide(Vector3.UP)+inward*(capsule.radius+0.12)
	var was := stance
	_height("crouch")
	if test_move(global_transform,lift) or test_move(global_transform.translated(lift),forward):
		_height(was)
		return false
	var far: Vector3 = wall.position + inward*0.6
	far.y = top.position.y+0.12
	_begin_climb(position+lift+forward,rise,_ray(far,far-Vector3.UP*0.4).is_empty())
	return true

func _begin_climb(to: Vector3,rise: float,vault: bool) -> void:
	climb_from = position
	climb_to = to
	_climb_vault = vault
	if stance == "slide":
		slide_cooldown = motion.slide.cooldown
	var running: bool = _sprint_toggle or speed > motion.speed.walk
	climb_length = (0.2 + rise * 0.2) * (0.85 if running else 1.0)
	climb_time = climb_length
	climb_exit = -basis.z * (clampf(speed,4,6) if vault else (4.6 if running else 2.6))
	velocity = Vector3.ZERO
	jump_queue = 0
	sprinting = false
	tactical = false
	stance = "crouch"
	_height(stance)

func _climb(dt: float) -> void:
	climb_time = maxf(0,climb_time-dt)
	var t := 1.0 - climb_time / climb_length
	var vertical := 1.0 - pow(1.0 - minf(t/0.7,1.0),2.2)
	position = climb_from.lerp(climb_to,smoothstep(0.3,1.0,t))
	position.y = lerpf(climb_from.y,climb_to.y,vertical)
	velocity = (position-_previous)/dt
	if climb_time <= 0:
		velocity = climb_exit
		on_ground = not _climb_vault
		air_time = 0
		_crouch = not _height("stand")
		stance = "crouch" if _crouch else "stand"

func _ladder(dt: float, wish: Vector3, forward: float) -> bool:
	if ladder_cooldown > 0:
		return false
	if ladder.is_empty():
		for pair in ladders:
			if position.y < pair[0].y-0.5 or position.y > pair[1].y-0.1:
				continue
			var part: float = (position.y - pair[0].y) / maxf(0.1, pair[1].y - pair[0].y)
			var off: Vector3 = (position - pair[0].lerp(pair[1], part)).slide(Vector3.UP)
			if off.length() < 0.6 and (wish.dot(pair[2]) < -0.4 or (not on_ground and off.length() < 0.5 and velocity.y < 0)):
				ladder = pair
				velocity = Vector3.ZERO
				sprinting = false
				tactical = false
				_crouch = false
				if _height("stand"):
					stance = "stand"
				break
	if ladder.is_empty():
		return false
	var normal: Vector3 = ladder[2]
	if jump_queue > 0:
		jump_queue = 0
		velocity = normal*3.4+Vector3.UP*2.5
		on_ground = false
		ladder = []
		ladder_cooldown = 0.4
		return false
	var rate := move_toward(velocity.y,forward*(-1 if pitch < -0.75 else 1)*motion.ladderSpeed,dt*22)
	var along := clampf((position.y - ladder[0].y) / maxf(0.1, ladder[1].y - ladder[0].y), 0, 1)
	var center: Vector3 = ladder[0].lerp(ladder[1], along)
	var side: Vector3 = (center + normal * (motion.radius + 0.1) - position).slide(Vector3.UP)
	velocity = side*(1-exp(-12*dt))/dt + Vector3.UP*rate
	move_and_slide()
	velocity = Vector3.UP*rate
	on_ground = false
	air_time = 0
	phase += absf(rate)*dt/0.62
	_step("metal")
	if rate > 0 and position.y > ladder[1].y-0.25:
		var next: Vector3 = ladder[1]-normal*(motion.radius+0.25)+Vector3.UP*0.03
		ladder = []
		ladder_cooldown = 0.5
		_begin_climb(next,next.y-position.y,false)
	elif rate < 0 and is_on_floor():
		on_ground = true
		ladder = []
		ladder_cooldown = 0.3
	return true

func _sample_buttons(keys: Vector2, dt: float) -> void:
	var shift := down(KEY_SHIFT)
	var duck := down(KEY_C) or down(KEY_CTRL)
	var sprint_held: bool = shift or (pad and pad.down("sprint"))
	var pressed: bool = (duck and not _used_crouch) or (pad and pad.pressed("crouch"))
	_tap += dt
	if (shift and not _used_shift) or (pad and pad.pressed("sprint")):
		if _tap < 0.35:
			_tactical_wanted = sprint_time > 0.5
		_tap = 0
		_held = 0
		_sprint_toggle = true
	if sprint_held:
		_held += dt
	elif _held > 0.24 and not (pad and pad.using_pad):
		_sprint_toggle = false
	if -keys.y < 0.4:
		_sprint_toggle = sprint_held
		_tactical_wanted = false
	if not _sprint_toggle:
		_tactical_wanted = false
	_used_shift = shift
	_used_crouch = duck
	if pressed:
		_crouch_pressed = true
	var toggle: bool = pad.toggle_crouch if pad else tuning.defaults.get("toggleCrouch", true)
	if not toggle:
		_crouch = duck or (pad and pad.down("crouch"))
	elif pressed:
		_crouch = not _crouch

func _intent(keys: Vector2,dt: float) -> void:
	if _crouch_pressed and stance != "slide" and sprinting and speed > motion.slide.minSpeed and slide_cooldown <= 0 and (on_ground or air_time < 0.12):
		stance = "slide"
		_height("slide")
		slide_time = 0
		var start := speed if boost_cooldown > 0 else maxf(speed,motion.slide.boost)
		velocity = velocity.slide(Vector3.UP).normalized()*start+Vector3.UP*velocity.y
		boost_cooldown = motion.slide.boostCooldown
		movement_cue.emit("slide")
	_crouch_pressed = false
	var firing: bool = (not testing and Input.is_mouse_button_pressed(MOUSE_BUTTON_LEFT)) or (pad and pad.down("fire"))
	# The arsenal advances ADS after this physics step. Respect a new LT
	# request immediately, and keep the movement penalty as the sights lower.
	var aiming: bool = arsenal.ads >= 0.3 or (pad and pad.using_pad and arsenal.aiming())
	var ready: bool = keys.y < -0.4 and absf(keys.x) <= -keys.y*1.05 and not aiming and not firing and stance != "slide"
	if stance != "slide":
		if _sprint_toggle and ready:
			_crouch = false
		var goal := "crouch" if _crouch else "stand"
		if _height(goal):
			stance = goal
	sprinting = ready and _sprint_toggle and stance == "stand"
	tactical = sprinting and _tactical_wanted and sprint_time > 0
	sprint_time = clampf(sprint_time + dt * (-1.0 if tactical else float(motion.tacticalRecharge)),0,motion.tacticalTime)
	if sprint_time <= 0:
		_tactical_wanted = false

func _velocity(keys: Vector2,wish: Vector3,dt: float) -> Vector3:
	var flat := velocity.slide(Vector3.UP)
	if stance == "slide":
		slide_time += dt
		var normal := get_floor_normal() if is_on_floor() else Vector3.UP
		if on_ground:
			flat += normal.slide(Vector3.UP)*(-tuning.GRAVITY)*0.6*dt
			flat = flat.move_toward(Vector3.ZERO,dt*motion.slide.friction*(0.55+slide_time))
			flat = (flat+wish*motion.slide.steer*dt).limit_length(flat.length())
		if not _crouch or flat.length() < motion.slide.end or (slide_time > motion.slide.maxTime and normal.dot(flat) <= 0.5) or air_time > 0.35:
			slide_cooldown = motion.slide.cooldown
			stance = "stand" if not _crouch and _height("stand") else "crouch"
			_height(stance)
		return flat
	if not on_ground:
		return (flat + wish*motion.airAccelerate*dt).limit_length(maxf(speed,motion.speed.walk*0.8)) if wish.length_squared() >= 0.0001 else flat
	var target: float = motion.speed.crouch if stance == "crouch" else motion.speed.walk
	if sprinting:
		target = motion.speed.tactical if tactical else motion.speed.sprint
	else:
		var ratio := absf(keys.x)/(absf(keys.x)+absf(keys.y)+0.000001)
		target *= lerpf(motion.backward if keys.y > 0 else 1.0,motion.strafe,ratio)
	target *= lerpf(1.0,motion.ads,arsenal.ads)*arsenal.definition.get("mobility",1.0)*(1-minf(0.4,land_slow))
	var moving := wish.length_squared() > 0.0001
	var rate: float = motion.accelerate if moving else motion.brake
	var along := flat.dot(wish)/(speed*wish.length()+0.000001)
	if moving and target > motion.speed.walk and speed > motion.speed.walk-0.4 and along > 0.85:
		rate = motion.sprintAccelerate
	elif moving and speed > target+0.3 and along > 0.5:
		rate = 26
	return flat.move_toward(wish*target,dt*rate)

func _step(surface: String) -> void:
	if floorf(phase) != _last_phase:
		_last_phase = floorf(phase)
		footstep.emit(surface)

func _land(fall: float) -> void:
	if air_time < 0.06 and fall < 2:
		return
	if fall > motion.softLanding:
		var hard := minf((fall-motion.softLanding)/8,1)
		velocity *= 1-hard*0.7
		land_slow = 0.15+hard*0.45
	rig.land(fall)
	arsenal.view.land(fall)
	landed.emit(fall)
	movement_cue.emit("land")
	if fall > motion.fallDamageFrom:
		hurt(maxf(8,100*pow(inverse_lerp(motion.fallDamageFrom,motion.fallDamageFatal,fall),1.2)),position)

func _physics_process(dt: float) -> void:
	if health <= 0:
		return
	_previous = position
	_previous_phase = phase
	_previous_step = step_offset
	step_offset *= exp(-11*dt)
	regen -= dt
	if regen <= 0:
		health = minf(tuning.HEALTH.max,health + dt * tuning.HEALTH.regenRate)
	var keys := _movement(dt)
	_sample_buttons(keys, dt)
	rotation.y = yaw
	var wish := basis * Vector3(keys.x,0,keys.y)
	jump_queue = maxf(0.0, jump_queue - dt)
	ladder_cooldown -= dt
	slide_cooldown -= dt
	boost_cooldown -= dt
	land_slow = maxf(0,land_slow-dt)
	if mantling:
		_climb(dt)
		return
	if _ladder(dt,wish,-keys.y):
		return
	_intent(keys,dt)
	var jump_held: bool = down(KEY_SPACE) or (pad and pad.down("jump"))
	if keys.y < -0.3 and (jump_queue > 0 or (jump_held and not on_ground)) and _try_mantle():
		return
	if jump_queue > 0 and (on_ground or air_time < motion.coyote) and velocity.y <= 1 and _height("stand"):
		if stance == "slide":
			slide_cooldown = motion.slide.cooldown
		stance = "stand"
		_crouch = false
		velocity.y = sqrt(-2.0*tuning.GRAVITY*motion.jumpHeight)
		jump_queue = 0
		on_ground = false
		air_time = motion.coyote
		arsenal.view.jump()
		movement_cue.emit("jump")
	var flat := _velocity(keys,wish,dt)
	var previous_ground := on_ground
	var vertical := 0.0 if on_ground else velocity.y
	var end_y := maxf(-38,vertical+tuning.GRAVITY*dt)
	velocity = flat + Vector3.UP*((vertical+end_y)*0.5)
	if on_ground and flat.length_squared() > 0.1 and test_move(global_transform,flat * dt):
		var step := Vector3.UP * 0.32
		if not test_move(global_transform,step) and not test_move(global_transform.translated(step),flat * dt):
			position += step
	move_and_slide()
	on_ground = is_on_floor()
	if on_ground:
		velocity.y = 0
		for i in get_slide_collision_count():
			var contact := get_slide_collision(i)
			if contact.get_normal().y > 0.6:
				_surface = contact.get_collider().get_meta("surface","concrete")
				break
		if previous_ground:
			var normal := get_floor_normal()
			var slope := -normal.dot((position-_previous).slide(Vector3.UP))/maxf(0.3,normal.y)
			step_offset = clampf(step_offset - (position.y-_previous.y-slope),-0.45,0.45)
		else:
			_land(-end_y)
		air_time = 0
	else:
		velocity.y = 0.0 if is_on_ceiling() and end_y > 0 else end_y
		air_time += dt
	if on_ground and stance != "slide" and speed >= 0.5:
		phase += dt*clampf(1.15+speed*0.32,1.3,3.6)
		_step(_surface)
	else:
		var stop := ceilf(phase-0.000001)
		phase = minf(phase+dt*2.5,stop)
		if phase == stop:
			_last_phase = stop
	if position.y < -8:
		hurt(200,position)

func _process(dt: float) -> void:
	var alpha := clampf(Engine.get_physics_interpolation_fraction(),0,1)
	var progress := 1-climb_time/climb_length if mantling else 0.0
	var comfort := head_bob*(1.0-0.75*float(shoulder.amount)) if shoulder else head_bob
	var v := {"feet":_previous.lerp(position,alpha),"velocity":velocity,"speed":speed,
		"phase":lerpf(_previous_phase,phase,alpha),"step_offset":lerpf(_previous_step,step_offset,alpha),
		"stance":stance,"sprinting":sprinting,"tactical":tactical,"mantling":mantling,"climb":progress,
		"grounded":on_ground,"third":third_person,"yaw":yaw,"pitch":pitch,"alive":health>0,
		"ads":arsenal.ads if health>0 else 0.0,"zoom":arsenal.definition.get("zoom",1.3),
		"fov":field_of_view,"comfort":comfort}
	rendered_feet = v.feet+Vector3.UP*float(v.step_offset)
	visual_phase = v.phase
	rig.advance(dt,v,_find_lean)
	eye = rig.eye
	lean = rig.springs.leanSide.value
	camera.global_transform = Transform3D(Basis.from_euler(rig.angles,EULER_ORDER_YXZ),rig.location)
	camera.fov = rig.fov
	if shoulder:
		shoulder.place(dt)
