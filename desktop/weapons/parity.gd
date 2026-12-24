extends SceneTree
## After node desktop/tools/weapons.mjs --motion-only --reference-motion
## run godot --headless --path desktop --script res://weapons/parity.gd.
const View := preload("res://weapons/view.gd")
const ROOT := "res://data/weapons/"

var worst_position := 0.0
var worst_axis := 0.0
var cases := 0
var report := {}
var location := ""
var where := ""

func _initialize() -> void:
	call_deferred("run")

func _compare(actual: Transform3D, expected: Array, label: String) -> void:
	var position := actual.origin.distance_to(Vector3(expected[12],expected[13],expected[14]))
	var axis := 0.0
	for i in 3:
		var target := Vector3(expected[4*i],expected[4*i+1],expected[4*i+2])
		axis = maxf(axis, actual.basis[i].distance_to(target))
	if position > worst_position or axis > worst_axis:
		location = where + " " + label
	worst_position = maxf(worst_position, position)
	worst_axis = maxf(worst_axis, axis)
	if not report.has(label) or report[label][0] < position:
		report[label] = [position,axis,where]
	cases += 1

func run() -> void:
	if not FileAccess.file_exists(ROOT + "reference.json"):
		push_error("Run weapons.mjs --motion-only --reference-motion first")
		quit(1)
		return
	var reference: Dictionary = JSON.parse_string(FileAccess.get_file_as_string(ROOT + "reference.json"))
	var data: Dictionary = JSON.parse_string(FileAccess.get_file_as_string(ROOT + "arsenal.json"))
	for id in reference:
		var view := View.new()
		root.add_child(view)
		view.setup(data, ArrayMesh.new(), StandardMaterial3D.new())
		view.equip(data.weapons[id])
		var motion := view.motion
		var clock := 0.0
		var clip := ""
		for frame in reference[id]:
			if frame.action:
				clip = frame.action
				clock = 0.0
				view.play(clip)
			match frame.impulse:
				"jump": view.jump()
				"land":
					view.land(6)
					motion.springs.turn.velocity.z = 0
				"kick":
					motion.kick(0.8, -1)
					motion.springs.rattle.snap()
			clock += frame.dt
			var state: Dictionary = frame.state
			state.velocity = motion.vec(state.velocity)
			view.pose(frame.dt, clock, state)
			if not frame.has("poses"): continue
			var expected: Array = frame.poses
			where = "%s %s %.3f" % [id, clip, clock]
			_compare(view.transform, expected[0], "rig")
			_compare(view.grip.global_transform, expected[1], "grip")
			for i in 4:
				var skeleton: Skeleton3D = view.left.skeleton if i % 2 else view.right.skeleton
				var bone: String = ["Righthand","Lefthand","Rightindex-finger-tip","Leftthumb-tip"][i]
				var transform := skeleton.global_transform * skeleton.get_bone_global_pose(skeleton.find_bone(bone))
				_compare(transform, expected[2+i], bone)
			if expected.size() > 6:
				var part: Node3D = view.parts.get("bolt", view.parts.get("pump"))
				_compare(part.global_transform, expected[6], part.name)
		view.free()
	print(report)
	print("Web/native: %d transforms; max deviation %.6f mm, axis %.8f (%s)" % [
		cases, worst_position*1000, worst_axis, location])
	quit(0 if cases > 1000 and worst_position < 0.0001 and worst_axis < 0.001 else 1)
