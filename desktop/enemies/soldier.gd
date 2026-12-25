extends CharacterBody3D
## Movement, cover, posture and firing remain separate clocks, as in Brain.js.
## A shot or hit adds an impulse to the live pose without resetting the stride.

const Rig := preload("res://enemies/rig.gd")
const Fall := preload("res://enemies/ragdoll.gd")

var squad
var kind: String
var stats: Dictionary
var health: float
var burst := 0
var _gun: Node3D
var _player: CharacterBody3D
var _body: Node3D
var rig: Rig
var fall: Fall
var post := {}
var _shape: CollisionShape3D
var _head: Vector3
var _known: Vector3
var _pending := 0.0
var _since_look := 0.0
var _blind := 99.0
var _sight := 0.0
var _reaction := randf_range(0.28, 0.60)
var _awareness := 0.0
var _time_in_cover := 0.0
var _stuck := 0.0
var _leave_after := 0.0
var _exposed := 0.0
var _peek_timer := 0.0
var _peeking := false
var _settled := false
var _dead_for := 0.0
var crowded := false
var _flash: MeshInstance3D
var _trace: MeshInstance3D
var _size: float
var _rounds: int
var _reload := 0.0
var _pause := 0.0
var _stun := 0.0
var _shot := 0.0
var _think := 0.0
var _contact := 0.0
var _path := PackedVector3Array()
var _step := 0
var _plan := 0.0
var _speed := 0.0
var _sees := false
var _flank := 1.0

func setup(unit, role: String, info: Dictionary, scene: PackedScene, at: Vector3) -> void:
	squad = unit
	_player = unit.player
	kind = role
	stats = info
	health = stats.health
	_size = stats.get("scale", 1.0) * randf_range(0.975, 1.025)
	_rounds = int(stats.magazine)
	_pause = randf_range(0.25, 0.7)
	_think = randf_range(0.0, 0.13)
	_flank = [-1.0, 1.0].pick_random()
	collision_layer = 2
	collision_mask = 1
	add_to_group("hostile")
	global_position = at
	var capsule := CapsuleShape3D.new()
	capsule.height = 1.77 * _size
	capsule.radius = 0.29 * _size
	var shape := CollisionShape3D.new()
	shape.shape = capsule
	shape.position.y = capsule.height / 2
	add_child(shape)
	_shape = shape
	_body = scene.instantiate()
	add_child(_body)
	_body.scale = Vector3.ONE * _size
	_dress(_body)
	_gun = _body.find_child("Muzzle", true, false)
	var data := Rig.data()
	rig = Rig.new(_body, data[kind], data.motion)
	_flash = _light_mesh(SphereMesh.new(), Color(1.0, 0.77, 0.33))
	_trace = _light_mesh(BoxMesh.new(), Color(1.0, 0.68, 0.24, 0.5))
	var delta := _player.global_position - at
	rig.reset(at, atan2(-delta.x, -delta.z))
	rig.update(1.0 / 60.0)
	_hitbox()
	_known = squad.eye()

# Contact patch under both boots, independent of the sky and sun shadows.
static func _dress(model: Node3D) -> void:
	var contact := MeshInstance3D.new()
	var patch := PlaneMesh.new()
	var shade := ShaderMaterial.new()
	shade.shader = preload("res://enemies/boots.gdshader")
	patch.material = shade
	patch.size = Vector2(1.25, 1.3)
	contact.name = "Contact"
	contact.mesh = patch
	contact.visibility_range_end = 24.0
	contact.position.y = 0.018
	contact.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	model.add_child(contact)
	for part in ["gun", "magazine"]:
		var held := model.find_child(part, true, false) as MeshInstance3D
		if not held:
			continue
		var material := held.get_active_material(0) as StandardMaterial3D
		if not material or material.emission_enabled:
			continue
		if RenderingServer.get_current_rendering_method() == "forward_plus":
			preload("res://world/saltworks.gd").dress(held)
			continue
		material.emission_enabled = true
		material.emission_texture = material.albedo_texture
		if RenderingServer.get_current_rendering_method() == "gl_compatibility":
			material.emission = Color(1.0, 0.36, 0.12)
			material.emission_energy_multiplier = 0.10
		else:
			# Adding a constant in linear HDR tints even black steel.
			# Multiply by the original wood grain and metal finish instead.
			material.emission_operator = BaseMaterial3D.EMISSION_OP_MULTIPLY
			material.emission = Color(1.0, 0.86, 0.66)
			material.emission_energy_multiplier = 0.56
		material.texture_filter = BaseMaterial3D.TEXTURE_FILTER_LINEAR_WITH_MIPMAPS_ANISOTROPIC

func _light_mesh(mesh: PrimitiveMesh, colour: Color) -> MeshInstance3D:
	var node := MeshInstance3D.new()
	var material := StandardMaterial3D.new()
	material.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	material.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
	material.blend_mode = BaseMaterial3D.BLEND_MODE_ADD
	material.albedo_color = colour
	mesh.material = material
	node.mesh = mesh
	node.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	node.hide()
	add_child(node)
	return node

func _physics_process(dt: float) -> void:
	if health <= 0:
		_dead_for += dt
		if fall.settled and (_dead_for > 45.0 or crowded):
			retire()
		return
	_think -= dt
	_plan -= dt
	_shot -= dt
	_stun -= dt
	_blind += dt
	_since_look += dt
	if _reload > 0:
		_reload -= dt
		if _reload <= 0:
			_rounds = int(stats.magazine)
	var target: Vector3 = squad.eye()
	var distance := global_position.distance_to(_player.global_position)
	if _think <= 0:
		_think = randf_range(0.12, 0.17)
		_watch(target, distance)
		_since_look = 0
	if _plan <= 0 and squad.request_route():
		_choose_route(distance)
	_walk(dt)
	var ready := _aim(dt, target)
	# Stagger the distant poses just like Soldier.update. The actor's
	# movement and shooting clocks always remain at the physics rate.
	_pending += dt
	var every := 3 if distance > 45 else (2 if distance > 28 else 1)
	if (Engine.get_physics_frames() + get_instance_id()) % every == 0:
		rig.position = global_position
		rig.velocity = velocity
		rig.update(_pending)
		_pending = 0
		_hitbox()
	_effects()
	if ready and _reload <= 0 and _stun <= 0:
		_sight += dt
		if burst <= 0:
			_pause -= dt
		if _shot <= 0 and _pause <= 0 and _sight >= stats.get("acquire", 0):
			_shoot(target, distance)
	else:
		_sight = 0
		if _blind > 0.7:
			burst = 0

func _hitbox() -> void:
	_head = _body.to_global(rig.p[5] + rig.r[5] * Vector3(0, 0.1, -0.03))
	var height := maxf(0.7, _head.y - global_position.y + 0.14 * _size)
	if absf(_shape.shape.height - height) > 0.035:
		_shape.shape.height = height
		_shape.position.y = height * 0.5
	var shift := (_head - global_position).slide(Vector3.UP) * 0.45
	_shape.position.x = shift.x
	_shape.position.z = shift.z

func _watch(target: Vector3, distance: float) -> void:
	var facing := Vector3.FORWARD.rotated(Vector3.UP, rig.yaw)
	var cone := -0.2 if _awareness >= 1 else cos(deg_to_rad(65))
	var sight := distance < 75 and (_head.direction_to(target).dot(facing) > cone or distance < 2.5)
	var sees: bool = sight and squad.sees(_head, target)
	if not sees and _sees:
		sees = distance < 75 and squad.sees(_head, target - Vector3.UP * 0.45)
	if sees:
		var factor := clampf(1.4 - distance / 60, 0.35, 1.3)
		if target.y - _player.global_position.y < 1.23:
			factor *= 0.60
		elif _player.velocity.length() > 4.8:
			factor *= 1.50
		_awareness = minf(1.0, _awareness + _since_look * factor / (_reaction * squad.difficulty.get("reaction", 1.0)))
		if _awareness >= 1:
			if not _sees:
				_plan = 0
			_contact += _since_look
			_blind = 0
			_known = target
			_sees = true
	else:
		_sees = false
		_contact = 0
		if _blind > 6 and _awareness > 0.5:
			_awareness = maxf(0.5, _awareness - _since_look * 0.2)

func _choose_route(distance: float) -> void:
	_plan = randf_range(0.9, 2.0)
	if not post.is_empty():
		if _blind < 5.0 and _time_in_cover < _leave_after and not (_settled and _exposed > 0.9):
			return
		post = {}
		_settled = false
		_peeking = false
	var goal := _player.global_position
	_speed = stats.speed.combat * 1.15 if distance > 20 else stats.speed.combat
	if _sees:
		var flank: bool = _contact > 4.0 and randf() < 0.35
		post = squad.find_cover(self, _known, flank)
		if not post.is_empty():
			goal = post.position
			_time_in_cover = 0
			_exposed = 0
			_leave_after = randf_range(5, 12)
			_peek_timer = randf_range(0.2, 0.8)
			_speed = stats.speed.sprint if distance > 14 else stats.speed.combat
		else:
			var forward := (goal - global_position).slide(Vector3.UP).normalized()
			if randf() < 0.6:
				_flank *= -1.0
			var side := forward.cross(Vector3.UP) * _flank * randf_range(1.2, 2.8)
			var step := 3.0 if distance > stats.range[1] else (-2.5 if distance < stats.range[0] else randf_range(-0.6, 0.9))
			goal = global_position + forward * step + side
	_path = squad.grid.route(global_position, goal)
	_step = 1

func _cover(dt: float) -> Vector3:
	_time_in_cover += dt
	_peek_timer -= dt
	if _reload > 0:
		_peeking = false
		_peek_timer = maxf(_peek_timer, 0.4)
	if _peek_timer <= 0:
		if _peeking:
			_peeking = false
			_peek_timer = randf_range(0.9, 2.4) * (1.3 - stats.boldness * 0.6)
			burst = 0
		elif squad.can_fire(position.distance_to(_known)) or randf() < 0.3:
			_peeking = true
			_peek_timer = randf_range(1.6, 3.2)
			_pause = minf(_pause, 0.25)
		else:
			_peek_timer = 0.3
	rig.wish_crouch = 0 if _peeking else 1
	var across: Vector3 = post.peek - post.position
	if _peeking and across.length_squared() > 0:
		rig.wish_lean = 0.8 if across.dot(Vector3.RIGHT.rotated(Vector3.UP, rig.yaw)) > 0 else -0.8
	if not _peeking and squad.sees(_known, global_position + Vector3.UP * 0.7):
		_exposed += dt
	var to: Vector3 = (post.peek if _peeking else post.position) - global_position
	to.y = 0
	return to.normalized() * minf(2.3, to.length() * 7) if to.length() > 0.06 else Vector3.ZERO

func _walk(dt: float) -> void:
	var wish := Vector3.ZERO
	rig.wish_lean = 0
	rig.wish_crouch = 0
	rig.wish_sprint = 0
	if not post.is_empty() and global_position.distance_squared_to(post.position) < 0.35 * 0.35:
		_settled = true
	if _settled:
		wish = _cover(dt)
	else:
		while _step < _path.size():
			var delta := _path[_step] - global_position
			var last := _step == _path.size() - 1
			delta.y = 0
			if delta.length() < (0.14 if last else 0.28):
				_step += 1
				continue
			wish = delta.normalized() * (minf(_speed, 0.8 + delta.length() * 4) if last else _speed)
			rig.wish_sprint = 1.0 if _speed >= stats.speed.sprint else 0.0
			break
		if _step >= _path.size() and not post.is_empty():
			_settled = true
	if _stun > 0:
		wish *= 0.25
	if _reload > 0:
		wish *= 0.75
		rig.wish_sprint = 0
		if wish.length() < 0.5:
			rig.wish_crouch = 1
	var rate := 7.0 if wish.length() > 0.1 else 11.0
	for other in squad.alive:
		if other == self or absf(position.y - other.position.y) > 1.5:
			continue
		var away: Vector3 = (position - other.position).slide(Vector3.UP)
		var d := away.length() + 0.001
		if d < 1.80:
			var push := (1.8 - d) * (4.0 if d < 0.9 else 1.6)
			wish += (away + Vector3(away.z, 0, -away.x) * 0.3) * (push / d)
	var gap := global_position - _player.global_position
	if absf(gap.y) < 1.5:
		gap.y = 0
		wish += gap.normalized() * maxf(0, 2.4 - gap.length()) * 4.0
	velocity = velocity.lerp(wish, 1 - exp(-rate * dt))
	var next := position + velocity * dt
	var floor_y: float = squad.grid.floor_at(next)
	if floor_y == INF:
		# Slide along an obstruction while maintaining the approach velocity.
		var side := Vector3(next.x, position.y, position.z)
		if squad.grid.floor_at(side) != INF:
			next = side
			velocity.z = 0
		elif squad.grid.floor_at(Vector3(position.x, position.y, next.z)) != INF:
			next.x = position.x
			velocity.x = 0
		else:
			next = position
			velocity = Vector3.ZERO
		floor_y = position.y
	next.y = lerpf(position.y, floor_y, 1 - exp(-16 * dt))
	_stuck = _stuck + dt if wish.length() > 0.8 and (next - position).length() < 0.25 * dt else 0.0
	if _stuck >= 1.0:
		_stuck = 0
		_plan = 0
		post = {}
		_settled = false
		_peeking = false
	position = next

func _aim(dt: float, target: Vector3) -> bool:
	var moving := velocity.length() > 0.4
	var fighting := _awareness >= 1.0 and _blind < 6.0
	var raise := fighting and not (rig.wish_sprint > 0 and velocity.length() > 2.5)
	if _settled and not _peeking:
		raise = false
	var error := 1.0
	rig.aim_point = null
	if raise or (fighting and not moving):
		var point := (target if _sees else _known) - Vector3.UP * (0.28 if _sees else 0.15)
		var to := point - global_position - Vector3.UP * lerpf(1.45, 1, rig.crouch)
		var yaw := atan2(-to.x, -to.z)
		var pitch := clampf(atan2(to.y, to.slide(Vector3.UP).length()), -0.9, 0.9)
		var t := 1.0 - exp((-9 if _sees else -5) * dt)
		rig.yaw = lerp_angle(rig.yaw, yaw, t)
		rig.pitch = lerpf(rig.pitch, pitch, t)
		error = absf(wrapf(yaw - rig.yaw, -PI, PI)) + absf(pitch - rig.pitch)
		if raise and error < 0.2:
			rig.aim_point = point
	else:
		if moving:
			rig.yaw = lerp_angle(rig.yaw, atan2(-velocity.x, -velocity.z), 1.0 - exp(-6 * dt))
		rig.pitch = lerpf(rig.pitch, 0, 1 - exp(-5 * dt))
	rig.look_yaw = null if raise else rig.yaw + 0.5 * sin(rig.time * 0.9)
	rig.wish_aim = (0.6 if _reload > 0 else 1.0) if raise else 0.0
	rig.reload = 1 - _reload / 2.5 if _reload > 0 else -1.0
	return _sees and raise and rig.aim > 0.92 and error < 0.10

func _effects() -> void:
	if _shot > 60.0 / stats.rpm - 0.046:
		_flash.global_position = _gun.global_position
		return
	_trace.hide()
	_flash.hide()
	if kind == "marksman" and _sees and _contact > 0.1 and _reload <= 0 and _pause < 0.5:
		_flash.scale = Vector3.ONE * (0.06 + 0.06 * sin(_contact * 8.0))
		_flash.global_position = _gun.global_position + Vector3.UP * 0.04
		_flash.show()

func _shoot(target: Vector3, distance: float) -> void:
	if burst == 0:
		if not squad.can_fire(distance):
			_pause = randf_range(0.3, 0.8)
			return
		burst = mini(_rounds, randi_range(int(stats.burst[0]), int(stats.burst[1])))
	var muzzle := _gun.global_position
	if not squad.sees(_head, muzzle) or not squad.sees(muzzle, target):
		burst = 0
		_pause = 0.25
		_plan = 0.0
		return
	_shot = 60.0 / stats.rpm
	_rounds -= 1
	burst -= 1
	if burst == 0:
		_pause = randf_range(stats.pause[0], stats.pause[1])
	if _rounds <= 0:
		_reload = 2.5
		_contact = 0
	rig.fire(1.8 if stats.has("pellets") else (1.7 if stats.damage > 25 else 1.0))
	_flash.global_position = muzzle
	_flash.scale = Vector3.ONE * randf_range(0.11, 0.21)
	_flash.visible = squad.blasts == null
	squad.fired.emit(kind, muzzle)
	# Same settling, movement penalty, pellet spread and range falloff as Brain.js.
	var pellets := int(stats.get("pellets", 1))
	var spread := lerpf(stats.spread[0], stats.spread[1], smoothstep(0.0, 4.0, _contact))
	spread *= 1.0 + 0.17 * _player.velocity.length() + 0.18 * velocity.length()
	spread /= squad.difficulty.get("enemyAccuracy", 1.0)
	spread += 0.30 / maxf(distance, 2.0) + (0.045 if pellets > 1 else 0.0)
	var forward := muzzle.direction_to(target - Vector3.UP * 0.30)
	var right := forward.cross(Vector3.UP).normalized()
	var up := right.cross(forward)
	var power := clampf(1.2 - distance / 16, 0.15, 1.0) if pellets > 1 else clampf(1.1 - distance / 120, 0.6, 1.0)
	var damage := 0.0
	if squad.blasts: squad.blasts.muzzle(muzzle, forward, 1.2 if pellets > 1 else 1.0)
	for i in pellets:
		var angle := randf() * TAU
		var radius := spread * sqrt(-2.0 * log(1.0 - randf() * 0.95)) * 0.72
		var direction := (forward + (right * cos(angle) + up * sin(angle)) * radius).normalized()
		var end := muzzle + direction * 120.0
		var result := get_world_3d().direct_space_state.intersect_ray(
			PhysicsRayQueryParameters3D.create(muzzle, end, 1 | 4))
		if not result.is_empty():
			end = result.position
			if result.collider == _player:
				damage += stats.damage * power
			elif squad.blasts:
				squad.blasts.impact(end, result.normal, direction, result.collider)
		if i == 0 and muzzle.distance_squared_to(end) > 0.001:
			var streak := minf(4.0, muzzle.distance_to(end))
			_trace.global_position = muzzle + direction * streak * 0.5
			_trace.look_at(end, Vector3.RIGHT if absf(direction.y) > 0.999 else Vector3.UP)
			_trace.scale = Vector3(0.012, 0.012, streak)
			_trace.visible = squad.blasts == null
			if squad.blasts: squad.blasts.tracer(muzzle, end)
	if damage > 0:
		_player.set("threat", {"kind": kind, "at": global_position})
		_player.hurt(damage * squad.difficulty.get("enemyDamage", 1.0), global_position)

func hit(damage: float, point: Vector3, direction: Vector3, weapon: Dictionary = {}, zone := "") -> void:
	if health <= 0:
		return
	# A bullet carries the posed bone from hitboxes.gd. Direct damage and
	# blast callers provide only a point, so classify those by body region.
	if zone.is_empty():
		var local := _body.to_local(point)
		zone = "torso"
		if point.y >= _head.y - 0.125 * _size:
			zone = "head"
		elif local.y < 0.74 or absf(local.x) > 0.23:
			zone = ("leg" if local.y < 0.74 else "arm") + ("L" if local.x < 0 else "R")
	var headshot := zone == "head"
	if headshot:
		damage *= weapon.get("headshot", 1.0)
	elif zone != "torso":
		damage *= weapon.get("limb", 1.0)
	var amount: float = damage * squad.bone_damage[zone] * (1.0 if headshot else stats.armour)
	health -= amount
	rig.hit(direction.normalized(), zone, clampf(amount / 38, 0.35, 1.5))
	_known = squad.eye()
	_stun = maxf(_stun, randf_range(0.18, 0.38))
	burst = 0
	_sight = 0
	_awareness = 1
	if _peeking:
		_peeking = false
		_peek_timer = randf_range(0.7, 1.6)
	if health > 0:
		squad.struck.emit(headshot)
		return
	remove_from_group("hostile")
	collision_layer = 0
	_trace.hide()
	_flash.hide()
	_body.get_node("Contact").hide()
	fall = Fall.new()
	add_child(fall)
	rig.position = global_position
	fall.start(rig, Rig.data()[kind].parts, velocity, direction, amount, point, zone, kind)
	squad.lose(self, headshot)

func retire() -> void:
	if not is_physics_processing():
		return
	set_physics_process(false)
	squad.retire(self)
	fall.queue_free()
	rig.gun_mesh.hide()
	if rig.mag_mesh:
		rig.mag_mesh.hide()
	var sink := create_tween()
	sink.tween_property(_body, "position:y", _body.position.y - 0.5, 2.0)
	sink.tween_callback(queue_free)
