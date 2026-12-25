extends Node3D
## One navigation graph, one route request per tick and a shared burst limit.

signal killed(kind: String, pos: Vector3, headshot: bool)
signal fired(kind: String, pos: Vector3)
## The player hurt a soldier who still stands.
signal struck(headshot: bool)

const Soldier := preload("res://enemies/soldier.gd")
const Hitboxes := preload("res://enemies/hitboxes.gd")
const Grid := preload("res://enemies/grid.gd")

var player: CharacterBody3D
var difficulty: Dictionary = {}
var bone_damage: Dictionary
var alive: Array[Soldier] = []
var grid := Grid.new()
var blasts # Set in Forward+.
var _types: Dictionary
var _models := {}
var _camera: Camera3D
var _can_route := true
var _cover: Array[Dictionary] = []
var _fallen: Array[Soldier] = []
## What is hurting soldiers right now: "melee", "grenade", "barrel" or "charge". Empty for a bullet.
var cause := ""

func setup(target: CharacterBody3D, level: Dictionary, types: Dictionary) -> void:
	clear()
	player = target
	_camera = player.get_node_or_null("Camera")
	_types = types
	Soldier.Fall.Response.load_library()
	if grid.get_point_count() == 0:
		grid.build(level.nav)
		for item in level.cover:
			_cover.append({"position": Soldier.Rig._vec(item.position),
				"normal": Soldier.Rig._vec(item.normal), "high": item.high})
	for kind in types:
		if not _models.has(kind):
			_models[kind] = load("res://data/enemies/%s.gltf" % kind)

func spawn(kind: String, pos: Vector3) -> void:
	var soldier := Soldier.new()
	soldier.name = kind
	add_child(soldier, true)
	var spawn_point := grid.get_point_position(grid.get_closest_point(pos))
	soldier.setup(self, kind, _types[kind], _models[kind], spawn_point)
	alive.append(soldier)

func raycast_soldiers(origin: Vector3, direction: Vector3, max_distance: float, exclude: Array = []) -> Dictionary:
	return Hitboxes.cast(alive, origin, direction, max_distance, exclude)

func count_alive() -> int:
	return alive.size()

func clear() -> void:
	alive.clear()
	_fallen.clear()
	for child in get_children():
		child.collision_layer = 0
		child.remove_from_group("hostile")
		child.process_mode = Node.PROCESS_MODE_DISABLED
		child.hide()
		child.queue_free()

func lose(soldier: Soldier, headshot: bool) -> void:
	alive.erase(soldier)
	_fallen.append(soldier)
	if _fallen.size() > 10:
		var oldest = _fallen.pop_front()
		if is_instance_valid(oldest):
			oldest.crowded = true
	killed.emit(soldier.kind, soldier.global_position, headshot)

func retire(soldier: Soldier) -> void:
	# Expired bodies can leave before the next kill. Release the reference
	# before their sink tween frees the node.
	_fallen.erase(soldier)

func eye() -> Vector3:
	if "eye" in player:
		return player.eye
	return _camera.global_position if _camera else player.global_position + Vector3.UP * 1.55

func _physics_process(_delta: float) -> void:
	_can_route = true

func request_route() -> bool:
	if not _can_route:
		return false
	_can_route = false
	return true

func can_fire(distance: float) -> bool:
	var slots := 4 if distance < 7.0 else 3
	for other in alive:
		if other.burst > 0:
			slots -= 1
	return slots > 0

func sees(origin: Vector3, destination: Vector3) -> bool:
	for cloud in get_tree().get_nodes_in_group("smoke_cloud"):
		var nearest := Geometry3D.get_closest_point_to_segment(cloud.global_position, origin, destination)
		if nearest.distance_to(cloud.global_position) < cloud.get_meta("radius"):
			return false
	return get_world_3d().direct_space_state.intersect_ray(
		PhysicsRayQueryParameters3D.create(origin, destination, 1)).is_empty()
# Test only the nine best ranked cover candidates as in Squad.js. Low cover
# allows a pop-up shot. At tall cover a side-step must also have a clear lane.
func find_cover(soldier: Soldier, threat: Vector3, flank: bool) -> Dictionary:
	var candidates := []
	var heading := (soldier.position - threat).slide(Vector3.UP).normalized()
	var ranges: Array = soldier.stats.range
	for spot in _cover:
		var place: Vector3 = spot.position
		var walk := place.distance_to(soldier.position)
		if walk > (38 if flank else 22):
			continue
		var to := (threat - place).slide(Vector3.UP)
		var distance := to.length()
		var shield := -to.normalized().dot(spot.normal)
		if shield < 0.45 or distance < 3.5:
			continue
		var cost := walk * (0.35 if flank else 1.0) - shield * 5
		cost += maxf(0, ranges[0] - distance) * 1.6 + maxf(0, distance - ranges[1]) * 0.9
		if flank:
			cost += absf(heading.angle_to(-to) - 1.25) * 14
		for other in alive:
			if other != soldier and not other.post.is_empty() and place.distance_squared_to(other.post.position) < 9:
				cost += 8 if place != other.post.position else 999
		if cost < 900:
			candidates.append([cost, spot])
	candidates.sort_custom(func(a, b): return a[0] < b[0])
	for item in candidates.slice(0, 9):
		var spot: Dictionary = item[1]
		var place: Vector3 = spot.position
		if sees(threat, place + Vector3.UP * 0.75):
			continue
		if not spot.high and sees(place + Vector3.UP * 1.55, threat):
			return {"position": place, "peek": place}
		if spot.high:
			var across := Vector3.UP.cross(spot.normal).normalized()
			for side in [1, -1]:
				var peek: Vector3 = place + across * side * 0.95
				if grid.floor_at(peek) != INF and sees(peek + Vector3.UP * 1.5, threat):
					return {"position": place, "peek": peek}
	return {}
