extends SceneTree
## godot --headless --path desktop --fixed-fps 60 --script res://enemies/check.gd
## Isolate combat from mission timing and world visibility.

const Squad := preload("res://enemies/squad.gd")

class Target extends CharacterBody3D:
	var damage := 0.0
	func hurt(amount: float, _from: Vector3) -> void:
		damage += amount

var kills := 0
var shots := 0
var failures := 0

func check(ok: bool, explanation: String) -> void:
	if not ok:
		failures += 1
		push_error(explanation)

func _initialize() -> void:
	run.call_deferred()

func run() -> void:
	parity()
	seed(42)
	var floor_node := StaticBody3D.new()
	var ground := CollisionShape3D.new()
	var box := BoxShape3D.new()
	box.size = Vector3(100, 0.2, 100)
	ground.shape = box
	ground.position.y = -0.1
	floor_node.add_child(ground)
	root.add_child(floor_node)
	var level: Dictionary = JSON.parse_string(FileAccess.get_file_as_string("res://data/world/level.json"))
	var game: Dictionary = JSON.parse_string(FileAccess.get_file_as_string("res://data/game.json"))
	var target := Target.new()
	target.collision_layer = 4
	root.add_child(target)
	target.position = Vector3(level.spawn.position[0], level.spawn.position[1], level.spawn.position[2])
	var shape := CollisionShape3D.new()
	var capsule := CapsuleShape3D.new()
	capsule.radius = 0.35
	capsule.height = 1.8
	shape.shape = capsule
	shape.position.y = 0.9
	target.add_child(shape)
	var squad := Squad.new()
	root.add_child(squad)
	var start := Time.get_ticks_msec()
	squad.bone_damage = game.BONE_DAMAGE
	squad.setup(target, level, game.TYPES)
	print("Graph + models in ", Time.get_ticks_msec() - start, " ms with ", squad.grid.get_point_count(), " floor cells")
	for spot in level.enemy:
		var from := Vector3(spot[0], spot[1], spot[2])
		var route := squad.grid.route(from, target.position)
		check(not route.is_empty() and route[-1].distance_to(target.position) < 1.0, "No way to spawn from " + str(spot))
	squad.fired.connect(func(_kind, _pos): shots += 1)
	squad.killed.connect(func(_kind, _pos, is_headshot):
		check(is_headshot, "Missed headshot")
		kills += 1)
	var cloud := Node3D.new()
	root.add_child(cloud)
	cloud.add_to_group("smoke_cloud")
	cloud.position = target.position
	cloud.set_meta("radius", 3.0)
	var i := 0
	for kind in game.TYPES:
		squad.spawn(kind, target.position + Vector3(8, 0, i - 2))
		i += 1
	check(squad.count_alive() == 5, "Wrong number of enemies")
	var first := squad.alive[0]
	var initial := first.position
	for frame in 90:
		await physics_frame
	check(first.position.distance_to(initial) > 1.0, "Soldier could not pursue player")
	check(shots == 0, "Soldiers could see through smoke")
	cloud.remove_from_group("smoke_cloud")
	for frame in 200:
		await physics_frame
	check(shots > 0 and target.damage > 0, "Soldiers could not fire or hurt the player")
	for soldier in squad.alive.duplicate():
		check(soldier.rig.time > 3.0, "No live pose on " + soldier.kind)
		var muzzle: Vector3 = soldier._gun.global_position
		var local: Vector3 = soldier._body.to_local(muzzle)
		check(local.is_finite() and local.length() > 0.5, "Unexpected muzzle position " + str(local))
		soldier.hit(200.0, soldier._head, Vector3.FORWARD)
	check(kills == 5 and squad.count_alive() == 0, "Incorrect death accounting")
	for frame in 735:
		await physics_frame
	for dead in squad.get_children():
		check(dead.fall.settled, "Fallen soldier still moving after 12 seconds")
		var hip: Vector3 = dead._body.to_global(dead.rig.p[0])
		check(hip.y > -0.1 and hip.y < 0.6, "Unsettled pelvis " + str(hip))
		check(dead._gun.global_position.y < 0.5, "Gun did not drop")
		dead._dead_for = 45.0
	for frame in 128:
		await physics_frame
	check(squad.get_child_count() == 0, "Fallen units did not despawn")
	check(squad._fallen.is_empty(), "Expired soldiers remained in the corpse queue")
	squad.spawn("rifleman", target.position + Vector3.RIGHT * 8)
	var fresh := squad.alive[0]
	fresh.hit(10.0, fresh.position + Vector3.UP * 0.5, Vector3.FORWARD, {"limb": 0.8})
	check(is_equal_approx(fresh.health, 94.0), "Weapon and leg multipliers did not combine")
	var aim := fresh._head + Vector3.UP * 1.8
	var hit := squad.raycast_soldiers(aim, Vector3.DOWN, 2.0)
	check(hit.get("zone") == "head" and hit.get("collider") == fresh, "Posed skeleton headshot")
	check(squad.raycast_soldiers(aim, Vector3.DOWN, 0.9).is_empty(), "Bullet passed through cover")
	check(squad.raycast_soldiers(aim, Vector3.DOWN, 2.0, [fresh]).is_empty(), "Ignored target still hit")
	fresh.hit(20.0, fresh._head, Vector3.DOWN, {"headshot": 1.6}, hit.get("zone",""))
	check(kills == 6, "Missed weapon-specific headshot")
	squad.clear()
	await physics_frame
	check(get_nodes_in_group("hostile").is_empty(), "Hostiles remained after reset")
	# Hold behind a high obstacle, peek to the side and draw back for
	# a reload. Check that animation, eye position and hit shape agree.
	squad.spawn("rifleman", target.position + Vector3.RIGHT * 10)
	var guard := squad.alive[0]
	guard.post = {"position": guard.position, "peek": guard.position + Vector3.BACK * 0.95}
	guard._settled = true
	guard._plan = 10.0
	guard._peek_timer = 0.7
	guard._awareness = 1.0
	guard._leave_after = 12.0
	guard._sees = true
	guard._blind = 0.0
	for frame in 32:
		await physics_frame
	var crouched: float = guard._shape.shape.height
	check(guard.rig.crouch > 0.95 and not guard._peeking, "Guard failed to kneel")
	for frame in 65:
		await physics_frame
	check(guard._peeking and absf(guard.rig.lean) > 0.6, "Guard failed to lean out")
	check(guard._shape.shape.height > crouched + 0.18, "Hitbox did not rise with the head")
	guard._reload = 2.5
	for frame in 37:
		await physics_frame
	check(guard.rig.magazine_in_hand and guard.rig.crouch > 0.90, "Guard failed to reload under cover")

	# Let one casualty expire before filling the ten-body queue. A stale
	# reference here used to interrupt the kill signal on the next overflow.
	guard.hit(200.0, guard._head, Vector3.BACK)
	guard._dead_for = 45.0
	for frame in 870:
		if not is_instance_valid(guard):
			break
		await physics_frame
	check(not is_instance_valid(guard) and squad._fallen.is_empty(), "Expired guard still in corpse queue")
	var before := kills
	var oldest: Squad.Soldier
	for index in 11:
		squad.spawn("rifleman", target.position + Vector3(8, 0, index - 5))
		var casualty := squad.alive[0]
		casualty.hit(200.0, casualty._head, Vector3.FORWARD)
		if index == 0:
			oldest = casualty
	check(kills == before + 11, "Lost kill signal after corpse expiry")
	check(squad._fallen.size() == 10 and oldest.crowded, "Oldest active casualty was not retired")
	squad.clear()
	await physics_frame
	print("Shots ", shots, ", damage ", target.damage, ", kills ", kills, ", failures ", failures)
	quit(1 if failures else 0)

const Solver := preload("res://enemies/rig.gd")

func parity() -> void:
	var reference: Array = JSON.parse_string(FileAccess.get_file_as_string("res://data/enemies/reference.json"))
	var data := Solver.data()
	var model: Node3D = load("res://data/enemies/rifleman.gltf").instantiate()
	root.add_child(model)
	var rig := Solver.new(model, data.rifleman, data.motion)
	rig.neutral()
	var max_distance := 0.0
	var max_angle := 0.0
	var stride_error := 0.0
	var poses := 0
	var start := Time.get_ticks_usec()
	for i in reference.size():
		var row: Array = reference[i]
		rig.velocity = Vector3(row[0], 0, row[1])
		rig.position += rig.velocity / 60.0
		rig.yaw = row[2]
		rig.pitch = row[3]
		rig.wish_aim = row[4]
		rig.wish_sprint = row[5]
		rig.wish_crouch = row[6]
		rig.wish_lean = row[7]
		rig.reload = row[8]
		rig.wish_slide = row[9]
		rig.toss = row[10]
		if i == 185:
			rig.recoil.kick(1.1, 0.2, 1.5)
		if i == 265:
			rig.hit(Vector3.BACK, "legL", 0.9)
		rig.update(1.0 / 60.0)
		if row.size() == 11:
			continue
		var sample: Dictionary = row[11]
		poses += 1
		check(rig.magazine_in_hand == sample.magazine, "Magazine state at frame " + str(i))
		stride_error = maxf(stride_error, absf(wrapf(rig.phase - sample.phase, -0.5, 0.5)))
		max_angle = maxf(max_angle, absf(wrapf(rig.hip_yaw - sample.hips, -PI, PI)))
		max_angle = maxf(max_angle, rig.gun_rotation.angle_to(Solver._quat(sample.q).normalized()))
		max_distance = maxf(max_distance, rig.gun_position.distance_to(Solver._vec(sample.gun)))
		for j in 54:
			var actual := rig.skeleton.get_bone_global_pose(rig.joint_ids[j])
			var desired := Solver._vec(sample.joints[j])
			var q := Solver._quat(sample.rotation[j]).normalized()
			max_distance = maxf(max_distance, actual.origin.distance_to(desired))
			max_angle = maxf(max_angle, actual.basis.get_rotation_quaternion().angle_to(q))
	print("SoldierRig %d frames, %d sampled poses: joint/gun %.4f mm, %.4f degrees, phase error %.8f, %.2f us/frame" % [
		reference.size(), poses, max_distance * 1000, rad_to_deg(max_angle), stride_error, (Time.get_ticks_usec() - start) / float(reference.size())])
	check(stride_error < 0.0001 and max_distance < 0.001 and max_angle < 0.005, "Native joint pose diverged from web reference")
	model.free()
