extends Node3D
## Mirror the two swept legs in src/player/ShoulderCamera.js. This is applied
## after the normal eye camera has finished recoil, lean, bob and FOV.
var player: CharacterBody3D
var arsenal: Node3D
var camera: Camera3D
var tuning: Dictionary
var active := false
var shown: bool:
	get: return amount > tuning.swap
var amount := 0.0
var gap := 0.0
var eye: Vector3:
	get: return player.eye
var blocked := false
var aim_point := Vector3.ZERO
var _side := 0.0
var _back := 0.0
var _fall := 0.0
var resting = null
var _snap := true
var _sweep := PhysicsShapeQueryParameters3D.new()

func setup(body: CharacterBody3D, weapons: Node3D) -> void:
	player = body
	arsenal = weapons
	camera = player.camera
	tuning = JSON.parse_string(FileAccess.get_file_as_string("res://data/operator/holds.json")).camera
	var probe := SphereShape3D.new()
	probe.radius = tuning.radius
	_sweep.shape = probe
	_sweep.collision_mask = 1

func set_active(enabled: bool) -> void:
	active = enabled
	if get_tree().paused:
		reset()

func reset() -> void:
	amount = _goal()
	_side = 0.0
	_back = 0.0
	_fall = 0.0
	resting = null
	gap = 0.0
	blocked = false
	_snap = true

func _goal() -> float:
	var scope: bool = arsenal.definition.get("scoped", false) and arsenal.ads > tuning.scopeFrom
	return 1.0 if active and not scope else 0.0

func _leg(origin: Vector3, offset: Vector3, previous: float, dt: float) -> float:
	_sweep.transform = Transform3D(Basis.IDENTITY, origin)
	_sweep.motion = offset
	var result := get_world_3d().direct_space_state.cast_motion(_sweep)
	var free := offset.length()
	if result[0] < 1.0:
		free = maxf(0, free * result[0] - 0.02)
	# Shorten immediately. Only the release may be eased without clipping.
	if _snap or dt <= 0 or free < previous:
		return free
	return lerpf(previous, free, 1 - exp(-tuning.release * dt))

func place(dt: float) -> void:
	var goal := _goal()
	amount = lerpf(amount, goal, 1 - exp(-tuning.rate * dt)) if dt > 0 else goal
	if absf(amount - goal) < 0.002:
		amount = goal
	gap = 0
	blocked = false
	if amount <= 0:
		return
	var origin := camera.global_position
	_fall = 0.0 if player.health > 0 else lerpf(_fall, 1, 1 - exp(-1.6 * dt))
	if _fall > 0:
		camera.rotation.x = lerpf(camera.rotation.x, tuning.deathPitch, _fall)
		var focus := player.global_position + Vector3.UP * float(tuning.deathHeight)
		if resting != null:
			focus.x = resting.x
			focus.z = resting.z
		origin = origin.lerp(focus, _fall)
	var ads: float = arsenal.ads
	var hip: Dictionary = tuning.hip
	var aim: Dictionary = tuning.aim
	var offset := camera.global_basis.x * lerpf(hip.side, aim.side, ads) * (1 - 0.9 * _fall)
	offset.y += lerpf(hip.up, aim.up, ads)
	_side = _leg(origin, offset, _side, dt)
	var sideways := offset.normalized() * _side
	var far: float = lerpf(hip.back, aim.back, ads) + _fall * tuning.deathBack
	_back = _leg(origin + sideways, camera.global_basis.z * far, _back, dt)
	camera.global_position = origin + (sideways + camera.global_basis.z * _back) * amount
	gap = camera.global_position.distance_to(origin)
	_snap = false
	if shown:
		aim_transform()

func _ray(start: Vector3, end: Vector3) -> Dictionary:
	var query := PhysicsRayQueryParameters3D.create(start, end, 3)
	query.collide_with_areas = true
	return get_world_3d().direct_space_state.intersect_ray(query)

## Look from beside the eye, then shoot from the eye. A camera that can see
## around a corner must never let bullets or grenades pass through cover.
func aim_transform() -> Transform3D:
	var forward := -camera.global_basis.z
	var start := camera.global_position
	start += forward * maxf(0, (eye - start).dot(forward))
	var target := start + forward * float(tuning.range)
	var seen := _ray(start, target)
	if not seen.is_empty():
		target = seen.position
	var delta := target - eye
	var distance := delta.length()
	var direction := forward
	if distance >= tuning.nearest and delta.dot(forward) >= distance * 0.7:
		direction = delta / distance
	aim_point = eye + direction * maxf(4, distance)
	var hit := _ray(eye, eye + direction * maxf(distance - 0.5, 0.01))
	blocked = not hit.is_empty() and not hit.collider.has_method("hit")
	var turn := Quaternion(forward, direction)
	return Transform3D(Basis(turn) * camera.global_basis, eye)
