extends AStar3D
## Match Navigation.js: planes at the same grid coordinates may be separate
## floors, steps must fit, and a diagonal needs room on both sides.

const STEP := 0.42
const FORWARD_EDGES := [Vector2i(1, 0), Vector2i(0, 1), Vector2i(1, 1), Vector2i(-1, 1)]

var columns := {}
var _origin := Vector2.ZERO
var _cell := 0.5

func build(nav: Dictionary) -> void:
	clear()
	var cell: float = nav.cell
	_origin = Vector2(nav.origin[0], nav.origin[1])
	_cell = cell
	var data: Array = nav.nodes
	var count := data.size() / 3
	reserve_space(count)
	for i in count:
		var col := Vector2i(data[i * 3], data[i * 3 + 1])
		add_point(i, Vector3(nav.origin[0] + (col.x + 0.5) * cell, data[i * 3 + 2] / 100.0,
			nav.origin[1] + (col.y + 0.5) * cell))
		if not columns.has(col):
			columns[col] = []
		columns[col].append(i)
	for col: Vector2i in columns:
		for id: int in columns[col]:
			var height := get_point_position(id).y
			for offset: Vector2i in FORWARD_EDGES:
				var next := _adjacent(col + offset, height)
				if next < 0:
					continue
				if offset.x and offset.y:
					if _adjacent(col + Vector2i(offset.x, 0), height) < 0:
						continue
					if _adjacent(col + Vector2i(0, offset.y), height) < 0:
						continue
				connect_points(id, next)
	# Prefer open lanes to hugging corners. Keep the original web cost.
	for i in count:
		set_point_weight_scale(i, 1.0 + 0.12 * (8 - get_point_connections(i).size()))

func _adjacent(col: Vector2i, height: float) -> int:
	if columns.has(col):
		for id: int in columns[col]:
			if absf(get_point_position(id).y - height) < STEP:
				return id
	return -1

func route(start: Vector3, target: Vector3) -> PackedVector3Array:
	return get_point_path(get_closest_point(start), get_closest_point(target), true)

func floor_at(point: Vector3) -> float:
	var tile := Vector2i(((Vector2(point.x, point.z) - _origin) / _cell).floor())
	var id := _adjacent(tile, point.y)
	return get_point_position(id).y if id >= 0 else INF
