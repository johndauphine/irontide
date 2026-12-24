extends RefCounted
## Open-ground motion sampled from Soldier.js + Rapier. Choose a response by
## impact, movement and pose. Fade out the caller's pose difference over the
## first quarter second, preserving the contact pose and the actor's scale.
## Drops, obstructions and unsupported hits stay on the live ragdoll solver.

const Rig := preload("res://enemies/rig.gd")
const SOURCE := "res://data/enemies/falls"
const FIRST := 6
const RATE := 60.0

static var _samples := PackedByteArray()
static var _by_kind := {}
static var _parts := PackedInt32Array()

static func load_library() -> void:
	if _samples.is_empty() and FileAccess.file_exists(SOURCE + ".bin"):
		var source: Dictionary = JSON.parse_string(FileAccess.get_file_as_string(SOURCE + ".json"))
		_samples = FileAccess.get_file_as_bytes(SOURCE + ".bin")
		_parts = PackedInt32Array(source.parts)
		for entry in source.cases:
			_by_kind.get_or_add(entry.kind, []).append(entry)

var entry: Dictionary = {}
var _origin: Vector3
var _heading: Quaternion
var _size: float
var _start: int
var _shift: Vector3
var _difference: Array[Quaternion] = []

func choose(rig: Rig, kind: String, velocity: Vector3, direction: Vector3, damage: float, zone: String) -> bool:
	load_library()
	if not _by_kind.has(kind) or absf(velocity.y) > 0.6 or absf(direction.y) > 0.5:
		return false
	_origin = rig.position
	var local := direction.slide(Vector3.UP).normalized().rotated(Vector3.UP, -rig.yaw)
	var movement := velocity.rotated(Vector3.UP, -rig.yaw)
	var score := INF
	for option in _by_kind[kind]:
		if option.zone != zone:
			continue
		var alignment := local.dot(Rig._vec(option.direction))
		var speed := movement.distance_squared_to(Rig._vec(option.velocity))
		if alignment < 0.4 or speed > 5.76:
			continue
		var cost := 4.0 * (1.0 - alignment) + 0.36 * speed
		cost += absf(clampf(damage, 31.1, 166.67) - option.damage) / 90.0
		cost += 1.6 * absf(rig.crouch - float(option.pose == "crouch"))
		cost += 0.6 * absf(rig.aim - float(option.pose != "run" and option.pose != "idle"))
		if cost < score:
			entry = option
			score = cost
	if entry.is_empty():
		return false
	var residual := Rig._vec(entry.direction).signed_angle_to(local, Vector3.UP)
	_heading = Quaternion(Vector3.UP, rig.yaw + residual * 0.55)
	_size = rig.body.global_basis.x.length() / entry.scale
	_start = int(entry.start) * 2
	return _clear(rig.body.get_world_3d().direct_space_state)

func _clear(space: PhysicsDirectSpaceState3D) -> bool:
	# Probe the ground at the start and under the predicted torso, feet, head,
	# wrists and loose gun. Check the path for low obstacles and taller walls.
	for probe in entry.probes:
		var delta := _heading * Vector3(probe[0], 0, probe[1]) * _size
		var at := _origin + delta
		var ground := space.intersect_ray(PhysicsRayQueryParameters3D.create(
			at + Vector3.UP * 0.56, at + Vector3.DOWN * 0.12, 1))
		if ground.is_empty() or absf(ground.position.y - _origin.y) > 0.055 or ground.normal.y < 0.99:
			return false
		if delta.length_squared() < 0.04:
			continue
		for height in [0.21, 0.8]:
			var from := _origin + Vector3.UP * float(height)
			if not space.intersect_ray(PhysicsRayQueryParameters3D.create(from, from + delta, 1)).is_empty():
				return false
	return true

func _point(offset: int) -> Vector3:
	var v := Vector3(_samples.decode_s16(offset), _samples.decode_s16(offset + 2), _samples.decode_s16(offset + 4))
	return _origin + _heading * v * (_size / 2048.0)

func _turn(offset: int) -> Quaternion:
	return _heading * Quaternion(_samples.decode_s16(offset), _samples.decode_s16(offset + 2),
		_samples.decode_s16(offset + 4), _samples.decode_s16(offset + 6)).normalized()

func begin(rig: Rig) -> void:
	_shift = rig.body.to_global(rig.p[0]) - _point(_start)
	var live := Quaternion(Vector3.UP, rig.hip_yaw)
	for i in _parts.size():
		var reference := _turn(_start + 6 + i * 8)
		_difference.append((reference.inverse() * live * rig.r[_parts[i]]).normalized())

func _frame(frame: int) -> int:
	# Three coordinates, one quaternion per moving part, then gun transform.
	return _start + mini(frame - FIRST, int(entry.frames) - 1) * (20 + _parts.size() * 8)

func apply(rig: Rig, frame: int) -> Vector3:
	var offset := _frame(frame)
	var blend := smoothstep(0.0, 15.0, frame - FIRST)
	for i in _parts.size():
		var q := _turn(offset + 6 + i * 8)
		if blend < 1.0:
			q *= _difference[i].slerp(Quaternion.IDENTITY, blend)
		rig.r[_parts[i]] = q.normalized()
	return _point(offset) + _shift * (1.0 - blend)

func gun(frame: int) -> Transform3D:
	var offset := _frame(frame) + 6 + _parts.size() * 8
	return Transform3D(Basis(_turn(offset + 6)), _point(offset))
