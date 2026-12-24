extends RefCounted
## Native counterpart of motion.js and Viewmodel.js. Keep the camera-relative
## rig separate from the gun grip so free-hand keys stay fixed in eye space.

class Spring:
	var w: float
	var damping: float
	var step: float
	var value := Vector3.ZERO
	var velocity := Vector3.ZERO

	func _init(tuning: Array) -> void:
		w = tuning[0] * TAU
		damping = tuning[1]
		step = minf(1.0 / 120.0, 0.5 / maxf(damping * w, 0.000001))

	func snap(target := Vector3.ZERO) -> void:
		value = target
		velocity = Vector3.ZERO

	func tick(dt: float, target := Vector3.ZERO) -> Vector3:
		while dt > 0.000001:
			var h := minf(dt, step)
			velocity += ((target - value) * (w * w) - velocity * (2.0 * damping * w)) * h
			value += velocity * h
			dt -= h
		return value

var springs := {}
var weapon: Dictionary
var config: Dictionary
var clock := 0.0
var sprint := 0.0
var tactical := 0.0
var climbing := 0.0
var bob := 0.0
var bob_amount := 0.0
var forward := 0.0
var last_yaw := INF
var last_pitch := 0.0
var trigger_pull := 0.0
var indexed := 0.0
var bolt_held := 0.0
var rig := Transform3D.IDENTITY
var previous_rig := Transform3D.IDENTITY
var grip := Transform3D.IDENTITY
var magazine := Transform3D.IDENTITY
var bolt := Transform3D.IDENTITY
var pump := Transform3D.IDENTITY
var trigger := Transform3D.IDENTITY
var handle := Transform3D.IDENTITY
var bolt_line := Transform3D.IDENTITY
var frozen := false

func _init(tunings: Dictionary) -> void:
	for key in tunings:
		springs[key] = Spring.new(tunings[key])

func equip(definition: Dictionary, rig_data: Dictionary) -> void:
	weapon = definition
	config = rig_data
	bolt_held = 0.0

func reset() -> void:
	for s in springs.values(): s.snap()
	sprint = 0.0
	tactical = 0.0
	climbing = 0.0
	clock = 0.0
	bob = 0.0
	bob_amount = 0.0
	forward = 0.0
	last_yaw = INF
	indexed = 0.0
	trigger_pull = 0.0

static func vec(a: Array, start := 0) -> Vector3:
	return Vector3(a[start], a[start+1], a[start+2])

static func smooth(t: float) -> float:
	return smoothstep(0.0, 1.0, t)

static func smoother(t: float) -> float:
	return t * t * t * (t * (t * 6 - 15) + 10)

static func approach(value: float, target: float, rate: float, dt: float) -> float:
	return target + (value - target) * exp(-rate * dt)

# Cubic Hermite interpolation with the original Track's monotonic tangents.
static func sample(track: Dictionary, t: float) -> Array:
	var keys: Array = track.keys
	if t <= keys[0][0]: return keys[0].slice(1)
	if t >= keys[-1][0]: return keys[-1].slice(1)
	var i := 0
	while keys[i+1][0] < t: i += 1
	var span: float = keys[i+1][0] - keys[i][0]
	var u: float = (t - keys[i][0]) / maxf(span, 0.00001)
	var u2 := u * u
	var u3 := u2 * u
	var values := []
	for j in int(track.width):
		values.append((2*u3 - 3*u2 + 1)*keys[i][j+1] + (u3 - 2*u2 + u)*span*track.tangents[i][j]
			+ (-2*u3 + 3*u2)*keys[i+1][j+1] + (u3 - u2)*span*track.tangents[i+1][j])
	return values

func kick(scale: float, side: float) -> void:
	var k: Dictionary = weapon.recoil.kick
	springs.kickMove.velocity += Vector3(side*k.back*0.7, k.up*7, k.back*17) * TAU * scale
	springs.kickTurn.velocity += Vector3(k.pitch*13, -side*k.yaw*12, side*k.roll*12) * TAU * scale
	springs.rattle.velocity += Vector3(randf_range(-17,17), randf_range(-15,15), randf_range(-30,30)) * scale
	springs.boltKick.snap(Vector3.RIGHT)
	trigger_pull = 1.0

func jump() -> void:
	springs.drop.velocity.x -= 0.16
	springs.turn.velocity.x += 38.0

func land(impact: float) -> void:
	springs.drop.velocity.x -= minf(impact, 12.0)*0.030 + 0.10
	springs.turn.velocity += Vector3(-20 - impact*5, 0, randf_range(-20, 20))

func update(dt: float, state: Dictionary, clip: Dictionary, t: float) -> void:
	clock += dt
	sprint = approach(sprint, float(state.sprint), 9 if state.sprint else 14, dt)
	tactical = approach(tactical, float(state.tactical), 8 if state.tactical else 14, dt)
	climbing = approach(climbing, float(state.climbing), 15, dt)
	# Web view-space anchors resolve against rig.matrix from the previous draw.
	previous_rig = rig
	_move_rig(dt, state)
	_place_gun(dt, state.ads, sample(clip.gun, t) if clip.has("gun") else [0,0,0,0,0,0])
	_move_parts(dt, clip, t, state.get("trigger", false))

func _move_rig(dt: float, state: Dictionary) -> void:
	var aim: float = state.ads
	var steady := 1 - aim*0.93
	var yaw: float = state.yaw
	var pitch: float = state.pitch
	if last_yaw == INF:
		last_yaw = yaw
		last_pitch = pitch
	var rate := 1.0/dt if dt > 0 else 0.0
	var turn_y := clampf(wrapf(yaw-last_yaw, -PI, PI)*rate, -7, 7)
	var turn_x := clampf((pitch-last_pitch)*rate, -6, 6)
	last_yaw = yaw
	last_pitch = pitch
	var lag: Vector3 = springs.lag.tick(dt, Vector3(-turn_x*0.9,-turn_y*0.95,-turn_y*1.1)*steady)
	var v: Vector3 = state.velocity
	var strafe := v.x*cos(yaw) - v.z*sin(yaw)
	var speed := Vector2(v.x, v.z).length()
	var sway: Vector3 = springs.sway.tick(dt, Vector3(-strafe*0.0016, 0, -strafe*0.42)*steady)
	forward = approach(forward, -v.x*sin(yaw) - v.z*cos(yaw), 6, dt)
	var drop: Vector3 = springs.drop.tick(dt, Vector3.RIGHT * (0.0 if state.grounded else clampf(-v.y*0.0022, -0.012, 0.02)))
	var stance: String = state.get("stance", "stand")
	springs.slideLean.tick(dt, Vector3.RIGHT * float(stance == "slide"))
	springs.crouchLean.tick(dt, Vector3.RIGHT * float(stance == "crouch"))
	var moving := minf(speed/4.2, 1) if state.grounded and stance != "slide" else 0.0
	bob_amount = approach(bob_amount, moving, 8, dt)
	bob = state.get("phase", bob + speed * dt * PI/1.55)
	var scale: float = bob_amount * state.get("headBob", 1) * lerpf(1, 0.10, aim)
	var breathe := lerpf(1, 0.16, aim) * (1 - bob_amount*0.6)
	rig.origin = Vector3(
		sin(bob)*lerpf(0.0062,0.021,sprint)*scale + sway.x,
		-absf(cos(bob))*lerpf(0.0062,0.015,sprint)*scale + sin(clock*1.55)*0.0016*breathe + drop.x*lerpf(1,0.15,aim),
		sin(bob*2 + 0.6)*lerpf(0.0016,0.010,sprint)*scale + forward*0.001*steady)
	var angles := Vector3(
		sin(clock*1.55 - 0.7)*0.22*breathe + sin(bob*2 + 0.9)*lerpf(0.35,1.5,sprint)*scale,
		sin(clock*0.83)*0.26*breathe + sin(bob + 0.4)*lerpf(0.35,2.6,sprint)*scale,
		sin(clock*0.71 + 1.3)*0.30*breathe + sin(bob + 0.2)*lerpf(0.55,3.0,sprint)*scale + sway.z)
	rig.basis = Basis.from_euler((angles + lag) * PI/180.0)

func _place_gun(dt: float, ads: float, keys: Array) -> void:
	var offset := vec(keys)
	var turn := vec(keys, 3)
	if frozen:
		springs.offset.snap(offset)
		springs.turn.snap(turn)
	offset = springs.offset.tick(dt, offset)
	turn = springs.turn.tick(dt, turn)
	var aim := smoother(ads)
	var arc := sin(ads*PI)
	var lower := smooth(climbing)
	var run := smooth(sprint) * (1-aim) * (1-lower)
	var high := minf(run, smooth(tactical))
	run -= high
	var swing := 4*high*(1-high)
	var slide: float = springs.slideLean.value.x * (1-aim)
	var crouch: float = springs.crouchLean.value.x * (1-aim)
	var settle := lerpf(1, weapon.recoil.adsKick, aim)
	var sight: Dictionary = weapon.sight
	var kick_move: Vector3 = springs.kickMove.tick(dt)
	var kick_turn: Vector3 = springs.kickTurn.tick(dt)
	var rattle: Vector3 = springs.rattle.tick(dt)
	grip.origin = vec(weapon.hip.position).lerp(Vector3(0, -sight.y, -sight.distance-sight.z), aim)
	grip.origin += vec(config.sprint)*run + vec(config.tactical)*high + offset
	grip.origin += Vector3(0.034*swing - 0.022*slide + 0.006*arc,
		-0.032*swing + 0.012*slide + 0.004*crouch - 0.010*arc - 0.21*lower, 0.010*crouch)
	grip.origin += kick_move * Vector3(settle,settle,1)
	var angles := vec(weapon.hip.rotation)*(1-aim) + vec(config.sprint,3)*run + vec(config.tactical,3)*high + turn
	angles += Vector3(-4*swing+2*slide+1.2*arc-25*lower, -4*swing+4*slide, 13*slide+2.5*crouch-3.5*arc)
	angles += kick_turn * Vector3(lerpf(1,0.30,aim), lerpf(1,0.35,aim), 1) * settle
	angles += rattle * Vector3(0.10,0.10,0.14) * settle
	grip.basis = Basis.from_euler(angles * PI/180.0)

func _move_parts(dt: float, clip: Dictionary, t: float, down: bool) -> void:
	var mag := sample(clip.mag,t) if clip.has("mag") else [0,0,0,0]
	magazine = Transform3D(Basis(Vector3.RIGHT, deg_to_rad(mag[3])), vec(mag))
	var pump_t: float = sample(clip.pump,t)[0] if clip.has("pump") else 0.0
	pump.origin.z = pump_t * weapon.get("pumpTravel", 0.0)
	var cycle: float = springs.boltKick.tick(dt).x
	if cycle < 0.002: springs.boltKick.value.x = 0.0
	var travel := maxf(0 if weapon.modes[0] == "bolt" else springs.boltKick.value.x, bolt_held)
	var key := sample(clip.bolt,t) if clip.has("bolt") else [0.0,0.0]
	if clip.has("bolt"): travel = key[0]
	bolt = Transform3D(Basis.IDENTITY, vec(weapon.boltTravel)*travel)
	if weapon.kind == "marksman":
		var angle := deg_to_rad(key[1]*62.0)
		var y: float = weapon.muzzle[1] + 0.001
		bolt.basis = Basis(Vector3.BACK, angle)
		bolt.origin += Vector3(y*sin(angle),y-y*cos(angle),0)
	bolt_line.origin.z = key[0]*weapon.boltTravel[2]
	handle.origin.z = maxf(0, bolt_line.origin.z) if clip.get("pulls",false) else 0.0
	trigger_pull = approach(trigger_pull, float(down), 26, dt)
	var pivot := vec(weapon.trigger)
	pivot.x = 0
	trigger.basis = Basis(Vector3.RIGHT, -trigger_pull*0.22)
	trigger.origin = pivot - trigger.basis*pivot
	var safe := 1.0 if not clip.is_empty() and clip.right.is_empty() else maxf(sprint, climbing)
	indexed = safe if frozen else approach(indexed, safe, 28, dt)

func space(name: String) -> Transform3D:
	match name:
		"view": return previous_rig.inverse()
		"mag": return grip * magazine
		"pump": return grip * pump
		"bolt", "boltlift": return grip * bolt
		"boltline": return grip * bolt_line
	return grip
