extends SceneTree
## Compare the web's third-person camera cases and live SoldierRig reference poses.
const CameraRig := preload("res://operator/camera.gd")
const DT := 1.0/60.0

class Tester extends CharacterBody3D:
	var camera := Camera3D.new()
	var eye := Vector3(0,1.68,0)
	var health := 100.0

class Arsenal extends Node3D:
	var ads := 0.0
	var definition := {}

var player := Tester.new()
var weapons := Arsenal.new()
var camera := CameraRig.new()
var errors := 0

func _initialize() -> void:
	run.call_deferred()

func expect(condition: bool, message: String) -> void:
	if not condition:
		push_error(message)
		errors += 1

func wall(at: Vector3, size: Vector3) -> StaticBody3D:
	var body := StaticBody3D.new()
	body.position = at
	var collider := CollisionShape3D.new()
	var shape := BoxShape3D.new()
	shape.size = size
	collider.shape = shape
	body.add_child(collider)
	root.add_child(body)
	return body

func settle(frames: int = 120, pitch: float = 0.0) -> void:
	for i in frames:
		player.camera.global_position = player.eye
		player.camera.rotation = Vector3(pitch,0,0)
		camera.place(DT)

func run() -> void:
	root.add_child(player)
	root.add_child(weapons)
	root.add_child(camera)
	player.add_child(player.camera)
	player.collision_layer = 4
	camera.setup(player, weapons)
	var view := player.camera
	wall(Vector3(0,-0.1,0),Vector3(60,0.2,60))
	wall(Vector3(0,3,-12),Vector3(20,6,0.4))
	await physics_frame
	await physics_frame
	settle()
	expect(not camera.shown and player.eye == view.position, "First-person camera drifted")
	camera.set_active(true)
	settle()
	expect(camera.shown and view.position.distance_to(player.eye + Vector3(0.52,0.12,2.15)) < 0.02, "Incorrect hip offset")
	var ray := camera.aim_transform()
	var hit := camera._ray(ray.origin,ray.origin - ray.basis.z * 100)
	expect(ray.origin == player.eye and not hit.is_empty() and not camera.blocked, "Incorrect shot origin or occlusion")
	expect((-view.global_basis.z).dot(view.global_position.direction_to(hit.position)) > 0.999999, "Shot missed the crosshair")
	weapons.ads = 1
	settle()
	expect(absf(view.position.z - 1.6) < 0.02, "Incorrect ADS offset")
	weapons.definition.scoped = true
	settle(60)
	expect(not camera.shown and view.position == player.eye, "Scope stayed on the shoulder")
	weapons.ads = 0
	settle(60)
	expect(camera.shown, "Scope release failed")
	settle(120,1.4)
	expect(view.position.y > 0.14, "Camera penetrated the floor")
	wall(Vector3(-0.2,1.5,-1.2),Vector3(0.8,3,0.4))
	await physics_frame
	settle()
	expect(camera.blocked and camera.aim_point.distance_to(player.eye) > 11, "Shoulder can shoot around cover")
	wall(Vector3(0,2,1.15),Vector3(8,4,0.3))
	wall(Vector3(0.6,2,0),Vector3(0.3,4,8))
	await physics_frame
	settle()
	expect(view.position.z < 0.86 and view.position.x < 0.31, "Camera clipped through rear or side wall")
	print("Shoulder camera assertions complete, failures ", errors)
	if "--camera-only" not in OS.get_cmdline_user_args():
		check_poses()
	quit(1 if errors else 0)

func vec(value: Array) -> Vector3:
	return Vector3(value[0], value[1], value[2])

func angle(q: Quaternion, value: Array) -> float:
	var target := Quaternion(value[0],value[1],value[2],value[3]).normalized()
	return rad_to_deg(q.normalized().angle_to(target))

func check_poses() -> void:
	var solver = load("res://enemies/rig.gd")
	var data: Dictionary = solver.data()
	var holds: Dictionary = JSON.parse_string(FileAccess.get_file_as_string("res://data/operator/holds.json")).holds
	var samples: Array = JSON.parse_string(FileAccess.get_file_as_string("res://data/operator/reference.json"))
	var model: Node3D = load("res://data/enemies/rifleman.gltf").instantiate()
	root.add_child(model)
	var gun := Node3D.new()
	var magazine := Node3D.new()
	model.add_child(gun)
	model.add_child(magazine)
	var rig = solver.new(model, data.rifleman, data.motion)
	rig.reset(Vector3.ZERO, 0.0)
	rig.neutral()
	var max_distance := 0.0
	var max_angle := 0.0
	for t in samples:
		rig.equip(holds[t.get("weapon", "carbine")], gun, magazine)
		rig.velocity = vec(t.get("velocity",[0,0,0]))
		rig.aim_point = vec(t.target) if t.has("target") else null
		rig.yaw = t.get("yaw",0)
		rig.pitch = t.get("pitch",0)
		rig.wish_aim = t.get("aim",0)
		rig.wish_lean = t.get("lean",0)
		rig.wish_crouch = t.get("crouch",0)
		rig.wish_sprint = t.get("sprint",0)
		rig.wish_slide = t.get("slide",0)
		rig.thrust = t.get("thrust",0)
		rig.toss = t.get("toss",-1)
		rig.reload = t.get("reload",-1)
		rig.ground.L = t.get("lift",[0,0])[0]
		rig.ground.R = t.get("lift",[0,0])[1]
		for step in int(t.steps):
			rig.position += rig.velocity * DT
			rig.update(DT)
		var distance: float = rig.gun_position.distance_to(vec(t.gun[0]))
		var degrees := angle(rig.gun_rotation, t.gun[1])
		var worst := -1
		for i in t.joints.size():
			distance = maxf(distance, rig.p[i].distance_to(vec(t.joints[i])))
		for i in t.rotations.size():
			var error := angle(rig.r[i], t.rotations[i])
			if error > degrees:
				degrees = error
				worst = i
		max_distance = maxf(max_distance,distance)
		max_angle = maxf(max_angle,degrees)
		expect(distance < 0.002 and degrees < 0.5, "%s mismatch %.5fm %.3f degrees, bone %d" % [t.name,distance,degrees,worst])
	print("Compared %d web poses: max translation %.6fm, max rotation %.4f degrees" % [samples.size(),max_distance,max_angle])
