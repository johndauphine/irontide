extends RefCounted
## Native translation of src/enemies/SoldierRig.js. All actors share the same
## decoded motion samples. p and r store global joint transforms in hip space,
## in the original skeleton.js order, independently of Godot's import order.

const ID := Quaternion.IDENTITY
const X := Vector3.RIGHT
const Y := Vector3.UP
const Z := Vector3.BACK
const KNEE := 0.062
const KNEE_OUT := 0.050
const KNEE_AHEAD := 0.045

static var _cache: Dictionary = {}

static func data() -> Dictionary:
	if _cache.is_empty():
		_cache = JSON.parse_string(FileAccess.get_file_as_string("res://data/enemies/rig.json"))
		var source: Dictionary = _cache.motion
		for name in ["idle", "stroll", "walk", "crouchwalk", "run", "sprint"]:
			var clip: Dictionary = source[name]
			var rotations: Array[Quaternion] = []
			var pelvis := PackedVector3Array()
			for i in range(0, clip.rotations.size(), 4):
				rotations.append(_quat(clip.rotations, i) / 32767.0)
			for i in range(0, clip.pelvis.size(), 3):
				pelvis.append(_vec(clip.pelvis, i) / 8192.0)
			clip.rotations = rotations
			clip.pelvis = pelvis
		source.tracks = PackedInt32Array(source.tracks)
	return _cache

static func _vec(v: Array, i := 0) -> Vector3:
	return Vector3(v[i], v[i + 1], v[i + 2])

static func _quat(v: Array, i := 0) -> Quaternion:
	return Quaternion(v[i], v[i + 1], v[i + 2], v[i + 3])

class Spring:
	var k: float
	var damping: float
	var value := Vector3.ZERO
	var velocity := Vector3.ZERO
	func _init(stiffness: float, drag: float) -> void:
		k = stiffness
		damping = drag
	func kick(x: float, y: float, z: float) -> void:
		velocity += Vector3(x, y, z)
	func step(dt: float) -> void:
		var steps := ceili(dt / 0.016) if dt > 0.02 else 1
		var h := dt / steps
		for j in steps:
			velocity = (velocity - value * k * h) * exp(-damping * h)
			value += velocity * h

class Foot:
	var lock := Vector3.ZERO
	var origin := Vector3.ZERO
	var sole := Vector3.ZERO
	var target := Vector3.ZERO
	var yaw := 0.0
	var start_yaw := 0.0
	var step := -1.0

class Limb:
	var a: int
	var b: int
	var c: int
	var ab: float
	var bc: float
	var from_a: Quaternion
	var from_b: Quaternion
	var along: Vector3

	static func _frame(direction: Vector3, pole: Vector3) -> Quaternion:
		var x := direction.normalized()
		var y := pole.slide(x)
		if y.length_squared() < 1e-8:
			y = Vector3(x.y, -x.x, 0.01).slide(x)
		y = y.normalized()
		return Basis(x, y, x.cross(y)).get_rotation_quaternion()

	func _init(joints: PackedVector3Array, upper: int, lower: int, end: int) -> void:
		a = upper
		b = lower
		c = end
		var first := joints[b] - joints[a]
		var second := joints[c] - joints[b]
		ab = first.length()
		bc = second.length()
		var pole := first.slide((first + second).normalized()).normalized()
		from_a = _frame(first, pole).inverse()
		from_b = _frame(second, pole).inverse()
		along = second.normalized()

	func solve(p: PackedVector3Array, r: Array[Quaternion], target: Vector3, pole: Vector3) -> void:
		var delta := target - p[a]
		var d := clampf(delta.length(), absf(ab - bc) + 0.02, (ab + bc) * 0.9985)
		var axis := delta.normalized()
		var cos_a := clampf((ab * ab + d * d - bc * bc) / (2 * ab * d), -1, 1)
		var plane := pole.slide(axis).normalized()
		p[b] = p[a] + axis * (cos_a * ab) + plane * (sqrt(1.0 - cos_a * cos_a) * ab)
		p[c] = p[a] + axis * d
		r[a] = (_frame(p[b] - p[a], plane) * from_a).normalized()
		r[b] = (_frame(p[c] - p[b], plane) * from_b).normalized()

var body: Node3D
var skeleton: Skeleton3D
var joint_ids := PackedInt32Array()
var parents := PackedInt32Array()
var offset := PackedVector3Array()
var p := PackedVector3Array()
var r: Array[Quaternion] = []
var motion: Dictionary
var gun_mesh: Node3D
var mag_mesh: Node3D
var gun: Dictionary
var grips: Dictionary
var gun_position := Vector3.ZERO
var gun_rotation := ID
var magazine_position := Vector3.ZERO
var magazine_rotation := ID
var magazine_in_hand := false
var ground := {"L": 0.0, "R": 0.0}
var wish_aim := 0.0
var wish_crouch := 0.0
var wish_lean := 0.0
var wish_sprint := 0.0
var wish_slide := 0.0
var aim := 0.0
var sprint := 0.0
var slide := 0.0
var crouch := 0.0
var lean := 0.0
var yaw := 0.0
var pitch := 0.0
var aim_point = null
var look_yaw = null
var hip_yaw := 0.0
var toss := -1.0
var reload := -1.0
var thrust := 0.0
var limp := 0.0
var position := Vector3.ZERO
var velocity := Vector3.ZERO
var phase := 0.0
var time := 0.0
var speed := 0.0
var moving := 0.0
var stride_length := 1.0
var recoil: Spring
var shove: Spring
var flinch: Spring
var style: Dictionary
var _feet: Array[Foot] = []
var _legs: Array[Limb]
var _arms: Array[Limb]
var _ankle: float
var _eye_offset: Vector3
var _joints := PackedVector3Array()
var _pose: Array[Quaternion] = []
var _drift := Vector3.ZERO
var _push := Vector3.ZERO
var _pelvis := Vector3.ZERO
var _chest := ID
var _backward := false
var _travel := 0.0
var _creep := 0.0
var _stride := 1.0
var _kneel := 0.0

func _init(model: Node3D, actor: Dictionary, clips: Dictionary) -> void:
	body = model
	preload("res://enemies/clothing.gd").apply(model, actor.cloth, data().weave)
	skeleton = body.find_child("Skeleton3D", true, false)
	var animations: AnimationPlayer = body.find_child("AnimationPlayer", true, false)
	if animations:
		animations.stop()
		animations.active = false
	motion = clips
	parents = PackedInt32Array(actor.parent)
	for i in actor.names.size():
		var joint := _vec(actor.joints[i])
		offset.append(joint if i == 0 else joint - p[parents[i]])
		p.append(joint)
		r.append(ID)
		joint_ids.append(skeleton.find_bone(actor.names[i]))
	_pose.resize(24)
	_joints.resize(24)
	_ankle = p[18].y
	_eye_offset = Vector3(0.032, 1.686, -0.105) - p[5]
	_legs = [Limb.new(p, 16, 17, 18), Limb.new(p, 20, 21, 22)]
	_arms = [Limb.new(p, 7, 8, 10), Limb.new(p, 12, 13, 15)]
	equip(actor.gun, body.find_child("gun", true, false), body.find_child("magazine", true, false))
	reset(body.global_position, body.global_rotation.y)

func equip(weapon_data: Dictionary, mesh: Node3D, magazine: Node3D = null) -> void:
	gun_mesh = mesh
	mag_mesh = magazine
	gun = weapon_data
	grips = {}
	for key in gun.grips:
		var info: Dictionary = gun.grips[key]
		var fingers: Array[Quaternion] = []
		for finger in info.fingers:
			fingers.append(_quat(finger).normalized())
		grips[key] = {"wrist": _vec(info.wrist), "hand": _quat(info.hand).normalized(), "fingers": fingers}

func reset(at: Vector3, facing: float) -> void:
	position = at
	yaw = facing
	hip_yaw = facing
	velocity = Vector3.ZERO
	_drift = Vector3.ZERO
	_push = Vector3.ZERO
	aim_point = null
	look_yaw = null
	ground = {"L": 0.0, "R": 0.0}
	pitch = 0
	sprint = 0
	aim = 0
	slide = 0
	crouch = 0
	lean = 0
	wish_aim = 0
	wish_sprint = 0
	wish_slide = 0
	wish_crouch = 0
	wish_lean = 0
	thrust = 0
	toss = -1
	reload = -1
	speed = 0
	moving = 0
	limp = 0
	_backward = false
	recoil = Spring.new(420, 17)
	flinch = Spring.new(120, 9)
	shove = Spring.new(90, 10)
	phase = randf()
	time = randf() * 100
	style = {"blade": 0.10, "width": 0.03, "step": 0.045, "bend": 0.02, "hunch": 0.055,
		"roll": 0.05, "elbowR": 0.22, "elbowL": 0.18, "pocket": 0.008, "toe": 0.12, "rate": 0.15}
	for key in style:
		style[key] *= randf_range(-1.0, 1.0)
	style.rate += 1.0
	_lock_feet()

func neutral() -> void:
	for key in style:
		style[key] = 1.0 if key == "rate" else 0.0
	time = 0
	phase = 0
	_lock_feet()

func _lock_feet() -> void:
	_feet = [Foot.new(), Foot.new()]
	for i in 2:
		_feet[i].lock = position + _stance(i).rotated(Y, hip_yaw)
		_feet[i].yaw = _foot_yaw(i)

func land(fall_speed: float) -> void:
	shove.kick(0, -minf(fall_speed, 12) * 0.16, 0)

func fire(power := 1.0) -> void:
	recoil.kick(randf_range(0.75, 1.25) * power, randf_range(-0.4, 0.4) * power, 1.5 * power)
	flinch.kick(0.28 * power, 0, 0)

func hit(direction: Vector3, zone: String, strength: float) -> void:
	var d := direction.rotated(Y, -hip_yaw)
	var side := -1.0 if zone.ends_with("L") else (1.0 if zone.ends_with("R") else randf_range(-0.4, 0.4))
	if zone.begins_with("leg"):
		shove.kick(d.x * strength, -1.7 * strength, d.z * strength)
		flinch.kick(-1.6 * strength, 0, side * 1.6 * strength)
		limp = 1
	else:
		var high := 1.6 if zone == "head" else 1.0
		flinch.kick(d.z * 3.2 * strength * high, side * d.z * 3.4 * strength, -d.x * 3.0 * strength * high)
		shove.kick(d.x * 0.9 * strength, -0.35 * strength, d.z * 0.9 * strength)

func update(dt: float) -> void:
	time += dt
	var k := minf(dt, 0.1)
	crouch = lerpf(crouch, wish_crouch, 1.0 - exp(-7 * k))
	aim = lerpf(aim, wish_aim, 1.0 - exp((-11 if wish_aim > aim else -6) * k))
	sprint = lerpf(sprint, wish_sprint, 1.0 - exp(-7 * k))
	lean = lerpf(lean, wish_lean, 1.0 - exp(-7 * k))
	slide = lerpf(slide, wish_slide, 1.0 - exp(-12 * k))
	limp = maxf(0, limp - k * 0.35)
	recoil.step(k)
	shove.step(k)
	flinch.step(k)
	speed = Vector2(velocity.x, velocity.z).length()
	moving = lerpf(moving, 1.0 if speed > 0.25 else 0.0, 1.0 - exp(-10 * k))
	_drift = _drift.lerp(velocity, 1.0 - exp(-4.5 * k))
	_turn_hips(k)
	_push = (velocity - _drift).slide(Y).rotated(Y, -hip_yaw)
	_sample(k)
	_balance()
	_footwork(k)
	_trunk()
	_hold_gun()
	_sight()
	_forward(24, 54)
	present()

func _turn_hips(dt: float) -> void:
	var target: float = yaw - (0.42 + style.blade) * aim * (1 - moving)
	var heading := atan2(-velocity.x, -velocity.z)
	_travel = 0
	if speed > 0.25:
		var relative := wrapf(heading - yaw, -PI, PI)
		# Hysteresis avoids swapping the leading leg every frame while strafing.
		if (cos(relative) > 0.25 if _backward else cos(relative) < -0.3):
			_backward = not _backward
		if _backward:
			relative = wrapf(relative + PI, -PI, PI)
		target = yaw + clampf(relative, -0.95, 0.95)
	hip_yaw = lerp_angle(hip_yaw, target, 1.0 - exp((-9 if moving > 0.3 else -5) * dt))
	if speed > 0.05:
		_travel = wrapf(heading + (PI if _backward else 0.0) - hip_yaw, -PI, PI)

# Same shortest-arc linear blends as MotionLibrary, normalized once after all
# contributions. Feet travel one complete cycle per actual captured stride.
func _add(clip: Dictionary, cycle: float, weight: float) -> void:
	if weight < 0.001:
		return
	var frame: float = fposmod(cycle + clip.phase, 1.0) * clip.frames
	var a := floori(frame)
	var b := (a + 1) % int(clip.frames)
	var t := frame - a
	var tracks: PackedInt32Array = motion.tracks
	var quats: Array[Quaternion] = clip.rotations
	var base_a := a * tracks.size()
	var base_b := b * tracks.size()
	for i in tracks.size():
		var q := quats[base_a + i]
		var other := quats[base_b + i]
		var value := q * (1.0 - t) + other * (-t if q.dot(other) < 0.0 else t)
		var bone := tracks[i]
		_pose[bone] += value * (-weight if _pose[bone].dot(value) < 0.0 else weight)
	_pelvis += clip.pelvis[a].lerp(clip.pelvis[b], t) * weight

func _sample(dt: float) -> void:
	var walk := 1.0 - smoothstep(1.6, 2.7, speed)
	var dash := smoothstep(3.4, 5.4, speed)
	var run := maxf(0, 1.0 - walk - dash)
	var slow := walk * (1 - smoothstep(0.8, 1.3, speed))
	var natural: float = lerpf(slow * motion.stroll.speed + (walk - slow) * motion.walk.speed,
		walk * motion.crouchwalk.speed, crouch) + run * motion.run.speed + dash * motion.sprint.speed
	var duration: float = lerpf(slow * motion.stroll.duration + (walk - slow) * motion.walk.duration,
		walk * motion.crouchwalk.duration, crouch) + run * motion.run.duration + dash * motion.sprint.duration
	_stride = clampf(sqrt(speed / natural), 0.55, 1.2) * lerpf(1, lerpf(0.86, 1, walk), crouch)
	stride_length = natural * duration * _stride
	phase = fposmod(phase + (-1 if _backward else 1) * speed * dt / stride_length, 1.0)
	_pose.fill(Quaternion(0, 0, 0, 0))
	_pelvis = Vector3.ZERO
	_creep = crouch * walk
	_add(motion.idle, time / motion.idle.duration, 1 - moving)
	_add(motion.stroll, phase, moving * slow * (1 - crouch))
	_add(motion.walk, phase, moving * (walk - slow) * (1 - crouch))
	_add(motion.crouchwalk, phase, moving * _creep)
	_add(motion.run, phase, moving * run)
	_add(motion.sprint, phase, moving * dash)
	for pair in motion.twists:
		_pose[pair[0]] = _pose[pair[1]]
	_joints[0] = _pelvis
	for i in 24:
		_pose[i] = _pose[i].normalized()
		if i > 0:
			_joints[i] = _joints[parents[i]] + _pose[parents[i]] * offset[i]

func _balance() -> void:
	var stand: float = _pelvis.y - (0.085 + style.bend - 0.045 * moving) * aim
	var low := lerpf(0.62 + (_pelvis.y - 0.88) * 0.8, minf(_pelvis.y, 0.72), _creep)
	_kneel = crouch * (1.0 - moving)
	var height := lerpf(stand, low, crouch * moving + _kneel * smoothstep(0.05, 0.4, moving))
	var hip := KNEE + sqrt(_legs[1].ab ** 2 - KNEE_AHEAD ** 2 - KNEE_OUT ** 2) - offset[20].y
	height = lerpf(height, hip, _kneel) - minf(0.05, _push.length() * 0.016)
	height += clampf(shove.value.y, -0.25, 0.05) - limp * 0.05 * maxf(0, sin(phase * TAU))
	p[0] = Vector3(_pelvis.x + lean * 0.13 + clampf(shove.value.x, -0.18, 0.18),
		lerpf(height, 0.30, slide) if slide > 0.001 else height,
		-0.035 * aim * (1 - crouch) * (1 - moving) + clampf(shove.value.z, -0.18, 0.18))
	var tip := 0.55 * slide - 0.10 * aim * moving - 0.2 * crouch * moving - 0.05 * _kneel
	tip += flinch.value.x * 0.2 + clampf(_push.z * 0.055, -0.16, 0.14)
	var roll := -lean * 0.10 + flinch.value.z * 0.25 - clampf(_push.x * 0.05, -0.13, 0.13)
	r[0] = Quaternion(Z, roll) * Quaternion(X, tip) * _pose[0]

func _stance(i: int) -> Vector3:
	var width := lerpf(lerpf(0.115, 0.165 + style.width, aim), 0.150 + style.width * 0.6, crouch)
	var z := -lerpf((0.225 + style.step) * aim, 0.345 + style.step * 0.5, crouch) if i == 0 else lerpf((0.215 + style.step) * aim, 0.430, crouch)
	return Vector3(-width if i == 0 else width, _ankle, z)

func _foot_yaw(i: int) -> float:
	return hip_yaw + (0.16 + style.toe * 0.6 if i == 0 else -(0.34 + style.toe) * (1 - crouch * 0.75))

func _footwork(dt: float) -> void:
	var drop := 0.0
	var straight := cos(_travel)
	for i in 2:
		var foot := _feet[i]
		var leg := _legs[i]
		var side := -1.0 if i == 0 else 1.0
		var lift: float = ground.L if i == 0 else ground.R
		p[leg.a] = p[0] + r[0] * offset[leg.a]
		var goal := position + _stance(i).rotated(Y, hip_yaw)
		var target_yaw := _foot_yaw(i)
		if moving > 0.5:
			foot.step = -1
			foot.lock = foot.sole
			foot.yaw = hip_yaw
		elif foot.step < 0 and _feet[1 - i].step < 0:
			var away := (foot.lock - goal).slide(Y).length()
			if away > 0.1 or absf(wrapf(target_yaw - foot.yaw, -PI, PI)) > 0.45:
				foot.step = 0
				foot.origin = foot.lock
				foot.start_yaw = foot.yaw
		var step_height := 0.0
		if foot.step >= 0:
			foot.step = minf(1, foot.step + dt / 0.27)
			var t := smoothstep(0, 1, foot.step)
			foot.lock = foot.origin.lerp(goal, t)
			foot.yaw = lerp_angle(foot.start_yaw, target_yaw, t)
			step_height = sin(foot.step * PI) * 0.065
			if foot.step >= 1:
				foot.step = -1
		foot.target = (foot.lock - position).rotated(Y, -hip_yaw)
		foot.target.y = _ankle + step_height + lift
		var source := _joints[leg.c]
		var spread := maxf(absf(source.x), lerpf(0.055, 0.15, absf(sin(_travel)) + 0.35 * crouch))
		var swing := (source.z - 0.02) * _stride
		var arc := Vector3(side * spread + sin(_travel) * swing, maxf(source.y, _ankle * 0.9) + lift, swing * straight)
		foot.sole = position + arc.slide(Y).rotated(Y, hip_yaw)
		foot.target = foot.target.lerp(arc, moving)
		var hold := Quaternion(Y, wrapf(foot.yaw - hip_yaw, -PI, PI))
		var knee := _kneel if i == 1 else 0.0
		foot.target.y += 0.066 * knee
		r[leg.c] = (hold * Quaternion(X, -1.12 * knee)).slerp(ID.slerp(_pose[leg.c], lerpf(0.35, 1, maxf(0, straight))), moving)
		r[leg.c + 1] = hold.slerp(ID.slerp(_pose[leg.c + 1], maxf(0, straight)), moving)
		if slide > 0.001:
			foot.target = foot.target.lerp(Vector3(-0.10, 0.13, -0.78) if i == 0 else Vector3(0.16, 0.12, -0.36), slide)
			var rolled := Quaternion(X, 0.75 if i == 0 else 0.1)
			r[leg.c] = r[leg.c].slerp(rolled, slide)
			r[leg.c + 1] = r[leg.c + 1].slerp(rolled, slide)
		var delta := foot.target - p[leg.a]
		var limit := (leg.ab + leg.bc) * 0.992
		drop = maxf(drop, -delta.y - sqrt(maxf(0.01, limit * limit - delta.slide(Y).length_squared())))
	p[0] -= Y * drop
	for i in 2:
		var leg := _legs[i]
		var side := -1.0 if i == 0 else 1.0
		p[leg.a] -= Y * drop
		var toes := wrapf(_feet[i].yaw - hip_yaw, -PI, PI) * (1 - moving) * 0.8 - side * 0.10
		var pole := Vector3(-sin(toes) + side * 0.14 * crouch * moving, 0, -cos(toes))
		if i == 1 and _kneel > 0:
			pole = pole.lerp(Vector3(KNEE_OUT, KNEE + ground.R - p[leg.a].y, -KNEE_AHEAD).normalized(), _kneel)
		leg.solve(p, r, _feet[i].target, pole.normalized())
		p[leg.c + 1] = p[leg.c] + r[leg.c] * offset[leg.c + 1]

func _forward(first: int, end: int) -> void:
	for i in range(first, end):
		p[i] = p[parents[i]] + r[parents[i]] * offset[i]

func _trunk() -> void:
	var turn := wrapf(yaw - hip_yaw, -PI, PI)
	var breath := sin(time * 1.7 * style.rate) * 0.012
	var f := flinch.value
	_chest = Quaternion(Y, turn - 0.44 - style.blade * 0.6)
	_chest *= Quaternion(X, -0.30 - style.hunch - 0.05 * moving + 0.02 * crouch + pitch * 0.55 + breath + 0.42 * slide)
	_chest *= Quaternion(Z, -lean * 0.30)
	var carry := Quaternion(Y, turn * 0.75) * _pose[3] * Quaternion(X, -0.10 - 0.22 * sprint - 0.18 * crouch + breath)
	_chest = _chest.slerp(carry, 1 - aim)
	_chest = Quaternion(X, clampf(f.x, -0.5, 0.5) + clampf(_push.z * 0.05, -0.15, 0.12)) * _chest
	_chest = Quaternion(Y, clampf(f.y, -0.5, 0.5)) * _chest
	_chest = Quaternion(Z, clampf(f.z, -0.4, 0.4) - clampf(_push.x * 0.05, -0.12, 0.12)) * _chest
	r[1] = r[0].slerp(_chest, 0.30)
	r[2] = r[0].slerp(_chest, 0.66)
	r[3] = _chest
	var look := turn if look_yaw == null else clampf(wrapf(look_yaw - hip_yaw, -PI, PI), turn - 1.1, turn + 1.1)
	r[5] = Quaternion(Y, lerpf(look, turn, aim)) * Quaternion(X, pitch * aim - 0.04 + f.x * 0.6)
	r[5] *= Quaternion(Z, -0.2 * aim * (0.2 if reload >= 0 else 1.0))
	r[4] = _chest.slerp(r[5], 0.45) * Quaternion(X, -0.38 * aim)
	r[6] = _chest * Quaternion(Y, -0.4 * aim)
	r[11] = _chest * Quaternion(Y, 0.24 * aim) * Quaternion(Z, 0.2 * aim)
	_forward(1, 8)
	_forward(11, 13)

func _hold_gun() -> void:
	var shoulder := p[12]
	var turn := wrapf(yaw - hip_yaw, -PI, PI)
	var q := Quaternion(Y, turn) * Quaternion(X, pitch)
	var butt := _chest * Vector3(-0.078 + style.pocket, 0.052, -0.078) + shoulder
	var g := q * Vector3(0, -gun.butt, 0.006 - gun.stock) + butt
	if gun.get("reach", 0):
		g = q * Vector3(-0.13, 0.115, -gun.reach) + shoulder
	if aim_point != null and aim > 0.8:
		var to: Vector3 = (aim_point - position).rotated(Y, -hip_yaw) - g - Y * 0.045
		if to.length_squared() > 1:
			var corrected := Quaternion(Y, atan2(-to.x, -to.z)) * Quaternion(X, atan2(to.y, to.slide(Y).length()))
			if q.angle_to(corrected) < 0.35:
				q = q.slerp(corrected, smoothstep(0.8, 1.0, aim))
	var swing := sin(phase * TAU) * moving
	var bob := cos(phase * TAU * 2) * moving
	var low := Quaternion(Y, lerpf(0.72, 1.02, sprint) + swing * 0.1 * (0.4 + sprint))
	low *= Quaternion(X, lerpf(-0.62, 0.42, sprint) + bob * 0.03) * Quaternion(Z, lerpf(0.1, -0.35, sprint))
	var carry := Vector3(lerpf(-0.075, -0.05, sprint) + swing * 0.02, lerpf(-0.155, -0.20, sprint) + bob * 0.012, lerpf(-0.215, -0.205, sprint))
	g = g.lerp(_chest * carry + shoulder, 1 - aim)
	q = q.slerp(_chest * low, 1 - aim)
	var t := reload
	var busy := 0.0
	if t >= 0:
		busy = smoothstep(0, 0.12, t) * (1 - smoothstep(0.86, 1.0, t))
		var well := _chest * Vector3(-0.09, -0.095, -0.27) + shoulder
		well.y += exp(-pow((t - 0.68) / 0.02, 2)) * 0.02 - exp(-pow((t - 0.80) / 0.02, 2)) * 0.015
		g = g.lerp(well, busy)
		q = q.slerp(Quaternion(Y, turn + 0.2) * Quaternion(X, 0.26) * Quaternion(Z, 0.42), busy)
	g += q * Vector3(sin(time * 1.3) * 0.0015, sin(time * 1.7) * 0.003, clampf(recoil.value.z, -0.02, 0.06) - thrust * 0.22)
	q *= Quaternion(X, clampf(recoil.value.x, -0.05, 0.1)) * Quaternion(Y, recoil.value.y)
	gun_position = g
	gun_rotation = q.normalized()
	var pole := (_chest * Vector3(0.42 + style.elbowR, -1, 0.10)).lerp(_chest * Vector3(0.55, -0.8, 0.5), sprint)
	r[15] = q * grips.right.hand
	_arm(_arms[1], g + q * grips.right.wrist, pole.normalized())
	var wrist: Vector3 = g + q * grips.left.wrist
	r[10] = q * grips.left.hand
	magazine_in_hand = false
	var on_magazine := 0.0
	if busy > 0:
		var well: Vector3 = g + q * grips.magazine.wrist
		var pouch := r[1] * Vector3(-0.10, 0.02, -0.24) + p[2]
		var take := smoothstep(0.04, 0.14, t)
		var home := smoothstep(0.84, 0.97, t)
		var start := wrist
		wrist = wrist.lerp(well, take).lerp(pouch, smoothstep(0.18, 0.36, t)).lerp(well, smoothstep(0.46, 0.66, t))
		wrist.y -= sin(clampf((t - 0.18) / 0.18, 0, 1) * PI) * 0.05
		wrist = wrist.lerp(start, home)
		r[10] = r[10].slerp(q * grips.magazine.hand, take).slerp(r[10], home)
		magazine_in_hand = (t > 0.16 and t < 0.30) or (t > 0.44 and t < 0.67)
		on_magazine = take * (1 - home)
	if toss >= 0:
		var away := smoothstep(0, 0.34, toss) * (1 - smoothstep(0.76, 1.0, toss))
		var throwing := Vector3(-0.24, 0.16, 0.10).lerp(Vector3(0.04, 0.26, -0.50), smoothstep(0.50, 0.61, toss))
		throwing = throwing.lerp(Vector3(0.16, -0.16, -0.42), smoothstep(0.61, 0.78, toss))
		wrist = wrist.lerp(_chest * throwing + p[7], away)
		r[10] = r[10].slerp(_chest * Quaternion(X, lerpf(1.3, -0.5, smoothstep(0.5, 0.7, toss))), away)
	_arm(_arms[0], wrist, (_chest * Vector3(-0.30 + style.elbowL, -1, 0.02)).normalized())
	if magazine_in_hand:
		magazine_rotation = r[10] * grips.magazine.hand.inverse()
		magazine_position = p[10] - magazine_rotation * grips.magazine.wrist
	var opened := maxf(sin(clampf((t - 0.02) / 0.1, 0, 1) * PI), sin(clampf((t - 0.84) / 0.13, 0, 1) * PI)) * 0.6
	for i in 15:
		var finger: Quaternion = grips.left.fingers[i]
		if on_magazine > 0:
			finger = finger.slerp(grips.magazine.fingers[i], on_magazine)
		if opened > 0:
			finger = finger.slerp(ID, opened)
		r[24 + i] = r[10] * finger
		r[39 + i] = r[15] * grips.right.fingers[i]

func _arm(limb: Limb, wrist: Vector3, pole: Vector3) -> void:
	limb.solve(p, r, wrist, pole)
	var fore := limb.b
	var axis := (r[fore] * limb.along).normalized()
	var q := r[limb.c] * r[fore].inverse()
	if q.w < 0:
		q = -q
	var angle := 2 * atan2(Vector3(q.x, q.y, q.z).dot(axis), q.w)
	r[fore + 1] = Quaternion(axis, angle * 0.55) * r[fore]
	p[fore + 1] = p[fore] + r[fore] * offset[fore + 1]

func _sight() -> void:
	var weight := aim * (0.25 if reload >= 0 else 1.0)
	if weight < 0.01:
		return
	var head := gun_rotation * Quaternion(Z, -0.19 - style.roll) * Quaternion(X, -0.04)
	r[5] = r[5].slerp(head, weight)
	var desired := gun_rotation * Vector3(0, gun.sight, gun.eye) + gun_position - r[5] * _eye_offset - p[4]
	var q := Quaternion((r[4] * offset[5]).normalized(), desired.normalized())
	var angle := 2 * acos(minf(1, absf(q.w)))
	if angle > 0.80:
		q = q.slerp(ID, 1 - 0.80 / angle)
	r[4] = ID.slerp(q, weight) * r[4]
	p[5] = p[4] + r[4] * offset[5]

func palm(side: String) -> Vector3:
	var first := 24 if side == "L" else 39
	return body.to_global(p[first + 6].lerp(p[first + 2], 0.45))

func present() -> void:
	body.global_position = position
	body.global_rotation = Vector3(0, hip_yaw, 0)
	for i in r.size():
		# IK joints may move away from a fixed rest offset, especially when
		# the foot or wrist is clamped at the edge of the limb's reach.
		var inverse := ID if i == 0 else r[parents[i]].inverse()
		var local := p[i] if i == 0 else inverse * (p[i] - p[parents[i]])
		skeleton.set_bone_pose_position(joint_ids[i], local)
		skeleton.set_bone_pose_rotation(joint_ids[i], (inverse * r[i]).normalized())
	if gun_mesh:
		gun_mesh.transform = Transform3D(Basis(gun_rotation), gun_position)
	if mag_mesh:
		mag_mesh.visible = not (reload > 0.3 and reload < 0.44)
		mag_mesh.transform = Transform3D(Basis(magazine_rotation), magazine_position) if magazine_in_hand else gun_mesh.transform
