extends RefCounted
## Two-bone reach plus articulated fingers, in ArmRig.js's right-handed space.
## For the left arm the imported parent already supplies the final X reflection.
const Motion := preload("res://weapons/motion.gd")
const MIRROR := Basis.FLIP_X
var skeleton: Skeleton3D
var motion: Motion
var left: bool
var shoulder: Vector3
var pole: Vector3
var upper: int
var fore: int
var hand: int
var length_a: float
var length_b: float
var fingers := PackedInt32Array()
var rest: Array[Quaternion] = []
var pose := PackedFloat32Array()
var open: PackedFloat32Array
var relaxed: PackedFloat32Array
var anchors := {}
var wrist := Transform3D.IDENTITY

func _init(model: Node3D, driver: Motion, mirrored: bool, data: Dictionary) -> void:
	motion = driver
	left = mirrored
	var side := "left" if left else "right"
	var prefix := side.capitalize()
	skeleton = model.find_child("arm-" + side, true, false).find_children("*", "Skeleton3D", true, false)[0]
	shoulder = Motion.vec(motion.config[side].shoulder)
	pole = Motion.vec(motion.config[side].pole)
	upper = skeleton.find_bone(prefix + "upper")
	fore = skeleton.find_bone(prefix + "fore")
	hand = skeleton.find_bone(prefix + "hand")
	length_a = -skeleton.get_bone_rest(fore).origin.z
	length_b = -skeleton.get_bone_rest(hand).origin.z
	open = PackedFloat32Array(data.open)
	relaxed = PackedFloat32Array(data.relaxed)
	pose.resize(open.size())
	for joint in data.joints:
		fingers.append(skeleton.find_bone(prefix + joint[0]))
		rest.append(_rotation(joint[1]))
	for key in motion.config.anchors:
		var a: Dictionary = motion.config.anchors[key]
		anchors[key] = {"space": a.space, "grip": Transform3D(Basis(_rotation(a.q)), Motion.vec(a.at)),
			"pose": PackedFloat32Array(a.pose)}

static func _rotation(a: Array) -> Quaternion:
	return Quaternion(a[0],a[1],a[2],a[3]).normalized()

func _target(anchor: Dictionary) -> Transform3D:
	var space := motion.space(anchor.space)
	if left:
		space = Transform3D(MIRROR * space.basis * MIRROR, MIRROR * space.origin)
	return space * anchor.grip

func solve(keys: Array, time: float) -> void:
	var start: Dictionary = anchors.guard if left else anchors.grip
	var finish := start
	var t := 0.0
	var arc := Vector3.ZERO
	if not keys.is_empty():
		var i := 0
		while i < keys.size()-1 and keys[i+1][0] <= time: i += 1
		start = anchors.get(keys[i][1], start)
		if i < keys.size()-1:
			var k: Array = keys[i+1]
			finish = anchors.get(k[1], start)
			t = clampf((time - keys[i][0]) / (k[0] - keys[i][0]), 0, 1)
			if k.size() > 2:
				arc = Motion.vec(k[2])
				if left: arc.x *= -1
	wrist = _target(start)
	if t > 0 and finish != start:
		var s := Motion.smoother(t)
		wrist = wrist.interpolate_with(_target(finish), s)
		wrist.origin += arc * sin(PI*s)
		var release := Motion.smooth(t/0.30)*0.75
		var close := Motion.smooth((t-0.55)/0.45)
		for k in pose.size():
			pose[k] = lerpf(lerpf(start.pose[k], open[k], release), finish.pose[k], close)
	else:
		for k in pose.size(): pose[k] = start.pose[k]
	if keys.is_empty():
		if left and motion.tactical > 0.005:
			var amount := Motion.smooth(motion.tactical*1.16)
			wrist = wrist.interpolate_with(_target(anchors.low), amount)
			for k in pose.size(): pose[k] = lerpf(pose[k], relaxed[k], amount)
		elif not left:
			pose[5] += motion.trigger_pull*5
			pose[6] += motion.trigger_pull*9
			for k in 4:
				pose[5+k] = lerpf(pose[5+k], motion.config.indexed[k], Motion.smooth(motion.indexed))
	_reach()
	_curl()

func _reach() -> void:
	# At full extension the hidden shoulder follows the wrist. Always roll the
	# sleeve with the glove, even for a vertical tactical sprint or mag change.
	var direction := wrist.origin - shoulder
	var distance := clampf(direction.length(), 0.01, (length_a + length_b)*0.985)
	direction = direction.normalized()
	var start := wrist.origin - direction*distance
	var along := (distance*distance + length_a*length_a - length_b*length_b)/(2*distance)
	var height := sqrt(maxf(0, length_a*length_a - along*along))
	var elbow := start + direction*along + pole.slide(direction).normalized()*height
	var a := Basis.looking_at(elbow-start, wrist.basis.y)
	var b := Basis.looking_at(wrist.origin-elbow, wrist.basis.y)
	skeleton.set_bone_pose_position(upper, start)
	skeleton.set_bone_pose_rotation(upper, a.get_rotation_quaternion())
	skeleton.set_bone_pose_rotation(fore, (a.transposed()*b).get_rotation_quaternion())
	skeleton.set_bone_pose_rotation(hand, (b.transposed()*wrist.basis).get_rotation_quaternion())

func _curl() -> void:
	var q := rest[0] * Quaternion(Vector3.UP, deg_to_rad(pose[1]))
	q *= Quaternion(Vector3.BACK, deg_to_rad(pose[2]))
	skeleton.set_bone_pose_rotation(fingers[0], q * Quaternion(Vector3.RIGHT, -deg_to_rad(pose[0])))
	for j in [1,2]:
		skeleton.set_bone_pose_rotation(fingers[j], rest[j] * Quaternion(Vector3.RIGHT, -deg_to_rad(pose[2+j])))
	for digit in range(1,5):
		var o := 5 + (digit-1)*4
		for j in 3:
			var index := digit*3 + j
			q = rest[index]
			if j == 0: q *= Quaternion(Vector3.UP, deg_to_rad(pose[o+3]))
			skeleton.set_bone_pose_rotation(fingers[index], q * Quaternion(Vector3.RIGHT, -deg_to_rad(pose[o+j])))
