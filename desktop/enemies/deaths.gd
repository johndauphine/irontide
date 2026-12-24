extends SceneTree
## Compare native full-body death poses and the detached weapon against the
## original Soldier.js + Rapier playback in tools/falls.mjs. The comparison
## uses uncompressed world positions, independently of the native decoder.
## godot --headless --path desktop --fixed-fps 60 --script res://enemies/deaths.gd

const Rig := preload("res://enemies/rig.gd")
const Hitboxes := preload("res://enemies/hitboxes.gd")
const Fall := preload("res://enemies/ragdoll.gd")
const JOINTS := [0, 2, 5, 10, 15, 18, 22]
const DT := 1.0 / 60
const ORIGIN := Vector3(-3.5, 0, 1.75)

var failures := 0
var shots := 0
var worst_trace := 0.0
var samples := 0
var worst_body := 0.0
var worst_gun := 0.0

func _initialize() -> void:
	run.call_deferred()

func check(ok: bool, what: String) -> void:
	if not ok:
		failures += 1
		if failures <= 8:
			push_error(what)

func solid(at: Vector3, size: Vector3) -> void:
	var obstacle := StaticBody3D.new()
	var shape := CollisionShape3D.new()
	shape.shape = BoxShape3D.new()
	shape.shape.size = size
	obstacle.add_child(shape)
	obstacle.position = at
	root.add_child(obstacle)

func run() -> void:
	seed(42)
	var source: Dictionary = JSON.parse_string(FileAccess.get_file_as_string("res://data/enemies/falls.json"))
	var refs: Array = JSON.parse_string(FileAccess.get_file_as_string("res://data/enemies/deaths_reference.json"))
	var library := Rig.data()
	solid(Vector3.DOWN * 0.1, Vector3(40, 0.2, 40))
	solid(Vector3(8, 0.7, 0.8), Vector3(5, 1.4, 0.2))
	await physics_frame
	var models := {}
	var start := Time.get_ticks_msec()
	for index in source.cases.size():
		var spec: Dictionary = source.cases[index]
		var kind: String = spec.kind
		if not models.has(kind):
			models[kind] = load("res://data/enemies/%s.gltf" % kind)
		var model: Node3D = models[kind].instantiate()
		root.add_child(model)
		model.scale = Vector3.ONE * spec.scale
		var rig := Rig.new(model, library[kind], library.motion)
		compare(rig, spec, refs[index], index * 0.307)
		model.free()
	print("Browser raycasts: %d tests, maximum range error %.3f mm" % [shots, worst_trace * 1000])
	print("Rapier responses: %d variants, %d poses, maximum joint %.3f mm / gun %.3f mm in %d ms" % [
		source.cases.size(), samples, worst_body * 1000, worst_gun * 1000, Time.get_ticks_msec() - start])
	var actor: Node3D = models.rifleman.instantiate()
	root.add_child(actor)
	var rig := Rig.new(actor, library.rifleman, library.motion)
	rig.reset(Vector3(0, 0, 19.95), 0)
	rig.neutral()
	rig.aim = 1
	rig.update(DT)
	var sample := Fall.Response.new()
	check(not sample.choose(rig, "rifleman", Vector3.ZERO, Vector3.BACK, 120, "torso"), "Ledge did not select live physics")
	rig.reset(Vector3(8, 0, 0), 0)
	rig.neutral()
	rig.aim = 1
	rig.wish_aim = 1
	for i in 90:
		rig.update(DT)
	rig.hit(Vector3.BACK, "torso", 1.5)
	var fall := Fall.new()
	root.add_child(fall)
	fall.start(rig, library.rifleman.parts, Vector3.ZERO, Vector3.BACK, 120, Vector3(8, 1.18, 0), "torso", "rifleman")
	check(not fall.response, "Wall did not select live physics")
	for i in 360:
		await physics_frame
		if i == 14:
			check(fall._bodies.size() == 13, "Missing live colliders")
		if i > 10:
			check(actor.to_global(rig.p[0]).z < 0.8, "Pelvis passed through wall")
	var pelvis := actor.to_global(rig.p[0])
	check(pelvis.y < 0.5 and pelvis.y > -0.1, "Pelvis settlement at wall " + str(pelvis))
	check(rig.gun_mesh.global_position.y < 0.4 and rig.gun_mesh.global_position.y > -0.1, "Dropped gun at wall")
	print("Wall / ledge fallback to native physics, pelvis ", pelvis, ", gun ", rig.gun_mesh.global_position, ", failures ", failures)
	quit(1 if failures else 0)

func compare(rig: Rig, spec: Dictionary, reference: Dictionary, yaw: float) -> void:
	var poses: Array = reference.snapshots
	rig.reset(ORIGIN, yaw)
	rig.neutral()
	rig.velocity = Rig._vec(spec.velocity).rotated(Vector3.UP, yaw)
	rig.aim = 0 if spec.pose in ["idle", "run"] else 1
	rig.crouch = 1 if spec.pose == "crouch" else 0
	rig.sprint = 1 if spec.pose == "run" else 0
	rig.wish_aim = rig.aim
	rig.wish_crouch = rig.crouch
	rig.wish_sprint = rig.sprint
	for tick in 90:
		rig.update(DT)
	if reference.shots:
		var target := {"rig": rig, "_size": spec.scale, "health": 1.0, "global_position": ORIGIN}
		for shot in reference.shots:
			shots += 1
			var eye := ORIGIN + Rig._vec(shot[0]).rotated(Vector3.UP, yaw)
			var ray := Rig._vec(shot[1]).rotated(Vector3.UP, yaw).normalized()
			var result := Hitboxes.cast([target], eye, ray, 80, [])
			var error := absf(result.get("distance", 0.0) - shot[3])
			worst_trace = maxf(worst_trace, error)
			check(result.get("zone", "") == shot[2] and error < 0.001, "Ray %d on %s %s expected %s, got %s (%f m)" % [
				shots, spec.kind, spec.pose, shot[2], result.get("zone", ""), error])
	var direction := Rig._vec(spec.direction).rotated(Vector3.UP, yaw)
	var point := ORIGIN + Rig._vec(spec.point).rotated(Vector3.UP, yaw)
	rig.hit(direction, spec.zone, clampf(spec.damage / 38, 0.35, 1.5))
	if spec.zone == "torso" or spec.zone == "head":
		rig.flinch.velocity.y = 0
	var fall := Fall.new()
	root.add_child(fall)
	fall.set_physics_process(false)
	fall.start(rig, Rig.data()[spec.kind].parts, rig.velocity, direction, spec.damage, point, spec.zone, spec.kind)
	check(fall.response and fall.response.entry.start == spec.start, "Response selector " + str(spec))
	if not fall.response:
		fall.free()
		return
	var index := 0
	var body_error := 0.0
	var gun_error := 0.0
	for frame in range(1, int(spec.frames) + 6):
		fall._physics_process(DT)
		check(fall.settled == (frame >= spec.settled), "Incorrect settlement at frame %d" % frame)
		if frame >= 6:
			check((fall._grip > 0) == (frame < spec.released), "Incorrect grip release at frame %d" % frame)
		if index >= poses.size() or poses[index].frame != frame:
			continue
		var pose: Dictionary = poses[index]
		index += 1
		samples += 1
		for j in JOINTS.size():
			var expected := ORIGIN + Rig._vec(pose.points[j]).rotated(Vector3.UP, yaw)
			var actual := rig.body.to_global(rig.p[JOINTS[j]])
			body_error = maxf(body_error, actual.distance_to(expected))
		gun_error = maxf(gun_error, rig.gun_mesh.global_position.distance_to(ORIGIN + Rig._vec(pose.gun).rotated(Vector3.UP, yaw)))
	worst_body = maxf(worst_body, body_error)
	worst_gun = maxf(worst_gun, gun_error)
	check(index == poses.size() and body_error < 0.001 and gun_error < 0.001, "%s %s %s body %f / gun %f" % [
		spec.kind, spec.pose, spec.zone, body_error, gun_error])
	fall.free()
