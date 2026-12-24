extends RefCounted
## Counterpart of src/enemies/hitboxes.js. The CharacterBody is for navigation
## and blast queries. Shots use the *current pose*, including the wrists and
## heels protruding around an obstacle, without maintaining 15 physics bodies.

# Zone, start joint, end joint, radius, extra length past the end joint.
const CAPSULES := [
	["head", 5, 5, 0.118, 0.0],
	["torso", 3, 4, 0.165, 0.0], ["torso", 1, 3, 0.160, 0.0],
	["torso", 0, 1, 0.155, 0.0], ["torso", 7, 12, 0.085, 0.0],
	["armL", 7, 8, 0.062, 0.0], ["armL", 8, 10, 0.050, 0.35],
	["armR", 12, 13, 0.062, 0.0], ["armR", 13, 15, 0.050, 0.35],
	["legL", 16, 17, 0.092, 0.0], ["legL", 17, 18, 0.066, 0.1], ["legL", 18, 19, 0.050, 0.6],
	["legR", 20, 21, 0.092, 0.0], ["legR", 21, 22, 0.066, 0.1], ["legR", 22, 23, 0.050, 0.6],
]

static func _capsule(origin: Vector3, direction: Vector3, a: Vector3, b: Vector3, radius: float) -> float:
	var axis := b - a
	var delta := origin - a
	var length2 := axis.length_squared()
	if length2 > 1e-8:
		var projection := axis.dot(direction)
		var height := axis.dot(delta)
		var qa := length2 - projection * projection
		var qb := length2 * delta.dot(direction) - height * projection
		var qc := length2 * (delta.length_squared() - radius * radius) - height * height
		var h := qb * qb - qa * qc
		if h < 0:
			return INF
		var t := (-qb - sqrt(h)) / maxf(qa, 1e-9)
		var y := height + t * projection
		if y > 0 and y < length2:
			return t if t > 0 else INF
		if y >= length2:
			delta = origin - b
	var along := direction.dot(delta)
	var discriminant := along * along - delta.length_squared() + radius * radius
	if discriminant < 0:
		return INF
	var distance := -along - sqrt(discriminant)
	return distance if distance > 0 else INF

static func cast(soldiers: Array, origin: Vector3, direction: Vector3, limit: float, exclude: Array) -> Dictionary:
	var result := {}
	for soldier in soldiers:
		if soldier.health <= 0 or exclude.has(soldier):
			continue
		var at: Vector3 = soldier.global_position
		var to_center := at + Vector3.UP * 0.95 - origin
		var along := to_center.dot(direction)
		if along < -1.4 or along - 1.4 > limit or to_center.length_squared() - along * along > 1.96:
			continue
		# Move close to the target before the quadratic to preserve precision
		# with Godot's single-precision vectors even across the entire yard.
		var shift := maxf(0, along - 1.6)
		var rig = soldier.rig
		var angle: float = rig.hip_yaw
		var size: float = soldier._size
		var start := (origin + direction * shift - at).rotated(Vector3.UP, -angle) / size
		var ray := direction.rotated(Vector3.UP, -angle)
		for part in CAPSULES:
			var a: Vector3 = rig.p[part[1]]
			var b: Vector3 = rig.p[part[2]]
			if part[0] == "head":
				b = a + rig.r[5] * Vector3(0, 0.115, -0.03)
				a = a.lerp(b, 0.75)
			elif part[4] > 0:
				b += (b - a) * part[4]
			var t := _capsule(start, ray, a, b, part[3])
			var distance := t * size + shift
			if distance >= limit:
				continue
			var p := start + ray * t
			var normal := (p - Geometry3D.get_closest_point_to_segment(p, a, b)).normalized()
			limit = distance
			result = {"collider": soldier, "position": origin + direction * distance, "distance": distance,
				"normal": normal.rotated(Vector3.UP, angle), "zone": part[0]}
	return result
