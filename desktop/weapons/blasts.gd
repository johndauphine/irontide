extends Node3D
## Bullet impacts, blood, muzzles, explosions and smoke of the browser game (src/fx), for Forward+.
## All particles are one sorted, instanced draw. A row is written at birth, the GPU does the rest.
const CAPACITY := 2600
const ROW := 36
const GRAVITY := -9.81
const FACE := 0
const STREAK := 1
const AXIS := 2
const SPARK := Vector3(20, 6.4, 1.1)
const WIND := Vector3(0.75, 0, 0.42)
const REACH := 110.0
const SOLID := 1 | 8

class Birth:
	var book: String
	var at: Vector3
	var speed: Vector3
	var life: float
	var drag: float
	var gravity: float
	var ground: float
	var size: float
	var grow: float
	var ease_: float
	var stretch: float
	var aspect: float
	var paint: Vector3
	var opacity: float
	var heat: float
	var mode: int
	var angle: float
	var spin: float
	var swirl: float
	var play: float
	var frame: int
	var fade := Vector2()
	var soft: float
	var anchor: float
	var delay: float

	func reset(name: String, point: Vector3) -> Birth:
		book = name
		at = point
		speed = Vector3.ZERO
		life = 1.0; drag = 1.0; gravity = 0.0; ground = -1e6
		size = 0.1; grow = 0.2; ease_ = 0.5; stretch = 0.0; aspect = 1.0
		paint = Vector3.ONE; opacity = 1.0; heat = 0.0
		mode = 0; angle = randf() * TAU; spin = 0.0; swirl = 0.0
		play = 0.6; frame = -1
		fade = Vector2(0.02, 0.5); soft = 0.3; anchor = 0.0; delay = 0.0
		return self

var material := ShaderMaterial.new()
var time := 0.0
var density := 1.0 # 1 is the browser at its highest setting.
var _books: Dictionary
var _looks: Dictionary
var _marks: Dictionary
var _birth := Birth.new()
var _rows := PackedFloat32Array()
var _free := PackedInt32Array()
var _live := PackedInt32Array()
var _order := PackedFloat32Array()
var _row_image := Image.create(9, CAPACITY, false, Image.FORMAT_RGBAF)
var _order_image := Image.create(64, ceili(CAPACITY / 64.0), false, Image.FORMAT_RF)
var _row_map: ImageTexture
var _order_map: ImageTexture
var _dirty := false
var _cloud := MultiMeshInstance3D.new()
var _lamps := []
var _holes := MultiMeshInstance3D.new()
var _carried := {} # Mark on a loose prop: the prop and the place on it.
var _mark := 0
var _mark_limit := 160
var _clouds := []
var _chips := MultiMeshInstance3D.new()
var _pieces := []
var _sun := Vector3.UP
var _lit := 1.0

func _ready() -> void:
	top_level = true
	var file := FileAccess.open("res://data/effects.bin", FileAccess.READ)
	if not file:
		push_error("Run desktop/tools/effects.mjs to generate the combat effects.")
		return
	var header: Dictionary = JSON.parse_string(file.get_buffer(file.get_32()).get_string_from_utf8())
	_books = header.books
	_looks = header.looks
	_marks = header.decals
	_load_pages(file, header.bounds)
	var layers := [[] as Array[Image], [] as Array[Image]]
	for pair in header.pictures:
		for i in 2:
			var image := Image.new()
			image.load_png_from_buffer(file.get_buffer(int(pair[i])))
			image.convert(Image.FORMAT_RGBA8)
			image.generate_mipmaps()
			layers[i].append(image)
	var hole := QuadMesh.new()
	hole.size = Vector2(2, 2)
	var shade := ShaderMaterial.new()
	shade.shader = preload("res://weapons/marks.gdshader")
	for i in 2:
		var texture := Texture2DArray.new()
		texture.create_from_images(layers[i])
		shade.set_shader_parameter(["paint", "relief"][i], texture)
	hole.material = shade
	_holes.multimesh = _instances(hole, 260, true)
	_holes.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	_holes.custom_aabb = AABB(Vector3(-200, -20, -200), Vector3(400, 200, 400))
	add_child(_holes)
	_rows.resize(CAPACITY * ROW)
	_order.resize(64 * _order_image.get_height())
	for i in CAPACITY:
		_free.append(CAPACITY - 1 - i)
	_row_map = ImageTexture.create_from_image(_row_image)
	_order_map = ImageTexture.create_from_image(_order_image)
	material.shader = preload("res://weapons/blasts.gdshader")
	material.render_priority = 2
	material.set_shader_parameter("births", _row_map)
	material.set_shader_parameter("order", _order_map)
	var quad := QuadMesh.new()
	quad.size = Vector2(2, 2)
	quad.material = material
	_cloud.multimesh = _instances(quad, CAPACITY)
	_cloud.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	_cloud.custom_aabb = AABB(Vector3(-200, -20, -200), Vector3(400, 200, 400))
	_cloud.hide()
	add_child(_cloud)
	var chunk := SphereMesh.new()
	chunk.radius = 1.0
	chunk.height = 2.0
	chunk.radial_segments = 5
	chunk.rings = 1
	var stone := StandardMaterial3D.new()
	stone.vertex_color_use_as_albedo = true
	stone.roughness = 0.92
	chunk.material = preload("res://world/saltworks.gd")._daylit(stone)
	_chips.multimesh = _instances(chunk, 280)
	_chips.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	_chips.custom_aabb = _cloud.custom_aabb
	_chips.hide()
	add_child(_chips)
	for i in 6:
		var light := OmniLight3D.new()
		light.omni_attenuation = 2.0
		light.light_specular = 0.5
		light.hide()
		add_child(light)
		_lamps.append({"node": light, "power": 0.0, "life": 1.0, "age": 0.0})

static func _instances(mesh: Mesh, count: int, custom := false) -> MultiMesh:
	var multi := MultiMesh.new()
	multi.transform_format = MultiMesh.TRANSFORM_3D
	multi.use_colors = true
	multi.use_custom_data = custom
	multi.mesh = mesh
	multi.instance_count = count
	for i in count:
		multi.set_instance_transform(i, Transform3D.IDENTITY)
	multi.visible_instance_count = 0
	return multi

func _load_pages(file: FileAccess, bounds: Array) -> void:
	var pages := {"main": [256, Image.FORMAT_RGB8], "alpha": [256, Image.FORMAT_R8], "low": [128, Image.FORMAT_RG8], "motion": [64, Image.FORMAT_RG8]}
	var stacks := {}
	for kind in pages:
		var blank := Image.create(pages[kind][0], pages[kind][0], true, pages[kind][1])
		var stack: Array[Image] = []
		stack.resize(bounds.size())
		stack.fill(blank)
		stacks[kind] = stack
	for name in _books:
		var book: Dictionary = _books[name]
		for kind in book.maps:
			var sheet := Image.new()
			if sheet.load_webp_from_buffer(file.get_buffer(int(book.maps[kind]))) != OK:
				push_error("Effect flipbook failed: " + name + " " + kind)
				return
			sheet.convert(pages[kind][1])
			var tile: int = pages[kind][0]
			for i in int(book.count):
				var frame := sheet.get_region(Rect2i((i % 8) * tile, (i >> 3) * tile, tile, tile))
				frame.generate_mipmaps()
				stacks[kind][int(book.start) + i] = frame
	for kind in stacks:
		var texture := Texture2DArray.new()
		texture.create_from_images(stacks[kind])
		material.set_shader_parameter(kind + "_page", texture)
	var boxes := Image.create(bounds.size(), 1, false, Image.FORMAT_RGBAF)
	for i in bounds.size():
		boxes.set_pixel(i, 0, Color(bounds[i][0], bounds[i][1], bounds[i][2], bounds[i][3]))
	material.set_shader_parameter("frame_boxes", ImageTexture.create_from_image(boxes))

func set_quality(quality: int) -> void:
	density = [0.4, 0.7, 1.0, 1.6][quality]
	_mark_limit = [60, 100, 160, 260][quality]
	if _holes.multimesh:
		_holes.multimesh.visible_instance_count = mini(_holes.multimesh.visible_instance_count, _mark_limit)
	_mark %= _mark_limit

func set_sun(direction: Vector3) -> void:
	_sun = direction

func clear() -> void:
	for slot in _live: _free.append(slot)
	_live.clear()
	_clouds.clear()
	_pieces.clear()
	_carried.clear()
	if _holes.multimesh: _holes.multimesh.visible_instance_count = 0
	_mark = 0
	for lamp in _lamps:
		lamp.power = 0.0
		lamp.node.hide()
	_cloud.hide()
	_chips.hide()

# --- Pool

func _next(book: String, at: Vector3) -> Birth:
	return _birth.reset(book, at)

func _emit(p: Birth) -> void:
	if _free.is_empty(): return
	var book: Dictionary = _books[p.book]
	var slot := _free[_free.size() - 1]
	_free.resize(_free.size() - 1)
	_live.append(slot)
	var drag := maxf(p.drag, 0.02)
	var still := p.frame >= 0
	var row := [p.at.x, p.at.y, p.at.z, time + p.delay, p.speed.x, p.speed.y, p.speed.z, p.life,
		drag, p.gravity, p.ground, _landing(p.at.y - p.ground, p.speed.y, p.gravity, drag, p.life) if p.ground > -1e5 else 0.0,
		p.size, p.grow, p.ease_, p.stretch, p.paint.x, p.paint.y, p.paint.z, p.opacity,
		book.start + (p.frame if still else 0), 1.0 if still else book.count, p.mode + (8 if book.color else 0), 1.0 if still else p.play,
		p.angle, p.spin, p.swirl, p.heat if book.hot else 0.0, p.fade.x, p.fade.y, p.soft, p.anchor,
		p.aspect, book.motion, randf(), _lit]
	for i in ROW:
		_rows[slot * ROW + i] = row[i]
	_dirty = true

# When a falling particle meets the ground, or 0 when it never does.
static func _landing(height: float, speed: float, gravity: float, k: float, life: float) -> float:
	if height <= 0.001 or gravity >= 0: return 0.0
	var low := 0.0
	var high := life
	for i in 14:
		var t := life if i == 0 else (low + high) * 0.5
		var e := (1.0 - exp(-k * t)) / k
		var above := height + speed * e + gravity * (t - e) / k > 0
		if i == 0 and above: return 0.0
		if above: low = t
		else: high = t
	return high

func _process(dt: float) -> void:
	time += dt
	for i in range(_clouds.size() - 1, -1, -1):
		_burn(_clouds[i], dt)
		if _clouds[i].left <= 0: _clouds.remove_at(i)
	_move_chips(dt)
	_follow_props()
	var spots := []
	var lights := []
	for lamp in _lamps:
		var node: OmniLight3D = lamp.node
		if lamp.power > 0:
			var left: float = 1.0 - lamp.age / lamp.life
			lamp.age += dt
			if left <= 0:
				lamp.power = 0.0
				node.hide()
			else:
				node.light_energy = lamp.power * left / PI
		var hue := node.light_color.srgb_to_linear() * (node.light_energy * PI if lamp.power > 0 else 0.0)
		spots.append(Vector4(node.position.x, node.position.y, node.position.z, node.omni_range))
		lights.append(Vector4(hue.r, hue.g, hue.b, 0))
	_sort()
	if _cloud.visible:
		material.set_shader_parameter("lamp_at", spots)
		material.set_shader_parameter("lamp_light", lights)
		material.set_shader_parameter("now", time)

func _sort() -> void:
	var camera := get_viewport().get_camera_3d()
	_cloud.visible = not _live.is_empty() and camera != null
	if not _cloud.visible: return
	var eye := camera.global_position
	var ahead := -camera.global_basis.z
	var keys := PackedVector2Array()
	for slot in _live:
		var o := slot * ROW
		var t := time - _rows[o + 3]
		if t >= _rows[o + 7]:
			_free.append(slot)
			continue
		if t < 0 or int(_rows[o + 22]) % 8 == AXIS: t = 0.0
		var k := _rows[o + 8]
		var e := (1.0 - exp(-k * t)) / k
		var at := Vector3(_rows[o] + _rows[o + 4] * e, maxf(_rows[o + 1] + _rows[o + 5] * e + _rows[o + 9] * (t - e) / k, _rows[o + 10]), _rows[o + 2] + _rows[o + 6] * e)
		keys.append(Vector2(-ahead.dot(at - eye), slot))
	keys.sort()
	_live.resize(keys.size())
	for i in keys.size():
		_live[i] = int(keys[i].y)
		_order[i] = keys[i].y
	_order_image.set_data(64, _order_image.get_height(), false, Image.FORMAT_RF, _order.to_byte_array())
	_order_map.update(_order_image)
	if _dirty:
		_dirty = false
		_row_image.set_data(9, CAPACITY, false, Image.FORMAT_RGBAF, _rows.to_byte_array())
		_row_map.update(_row_image)
	_cloud.multimesh.visible_instance_count = _live.size()

# --- Helpers

func _detail(at: Vector3) -> float:
	var camera := get_viewport().get_camera_3d()
	if not camera or _books.is_empty(): return 0.0
	var away := camera.global_position.distance_to(at)
	return 0.0 if away > REACH else density * clampf(1.25 - away / 45.0, 0.3, 1.0)

func _ray(from: Vector3, ahead: Vector3, reach: float) -> Dictionary:
	return get_world_3d().direct_space_state.intersect_ray(PhysicsRayQueryParameters3D.create(from, from + ahead * reach, SOLID))

func _below(at: Vector3, normal: Vector3) -> float:
	if normal.y > 0.7: return at.y
	var hit := _ray(at + normal * 0.35, Vector3.DOWN, 8.0)
	return -1e6 if hit.is_empty() else hit.position.y

# One ray to the sun lights a whole effect. The browser asks its shadow map for every particle.
func _shade(at: Vector3) -> void:
	_lit = 1.0 if _ray(at, _sun, 80.0).is_empty() else 0.0

static func surface_of(body: Object) -> String:
	if body == null: return "concrete"
	if "surface" in body: return body.surface
	return body.get_meta("surface", "concrete")

static func _cone(axis: Vector3, spread: float) -> Vector3:
	var off := Vector3(randf() - 0.5, randf() - 0.5, randf() - 0.5).normalized() * (spread * sqrt(randf()) * 1.4)
	return (off + axis).normalized()

static func _vec(v: Array) -> Vector3:
	return Vector3(v[0], v[1], v[2])

func light(at: Vector3, colour: Color, power: float, seconds: float) -> void:
	var best: Dictionary = _lamps[0]
	for lamp in _lamps:
		if lamp.power * (1.0 - lamp.age / lamp.life) < best.power * (1.0 - best.age / best.life): best = lamp
	best.power = power
	best.life = seconds
	best.age = 0.0
	var node: OmniLight3D = best.node
	node.position = at
	node.light_color = colour
	node.light_energy = power / PI
	node.omni_range = clampf(3.0 + sqrt(power) * 1.6, 4.0, 40.0)
	node.show()

func mark(kind: String, at: Vector3, normal: Vector3, half: float, body: Object, upright := false, rough := 0.95, relief := 0.12) -> void:
	if not _marks.has(kind): return
	var side := (Vector3.BACK if absf(normal.y) > 0.9 else Vector3.UP).cross(normal).normalized()
	if not upright: side = side.rotated(normal, randf() * TAU)
	var up := normal.cross(side)
	var i := _mark
	_mark = (_mark + 1) % _mark_limit
	# The tile is cut where the surface ends, so it never hangs over an edge.
	var lift := 0.0015 + (i % 16) * 0.00012 + half * 0.0015
	var pose := Transform3D(Basis(side * half, up * half, normal * half), at + normal * lift)
	_holes.multimesh.set_instance_transform(i, pose)
	_holes.multimesh.set_instance_color(i, Color(_reach(at, -side * half, normal), _reach(at, -up * half, normal), _reach(at, side * half, normal), _reach(at, up * half, normal)))
	_holes.multimesh.set_instance_custom_data(i, Color(int(_marks[kind].pick_random()), rough, relief, 1.0))
	_holes.multimesh.visible_instance_count = maxi(_holes.multimesh.visible_instance_count, i + 1)
	_carried.erase(i)
	if body is RigidBody3D: _carried[i] = [body, body.global_transform.affine_inverse() * pose]

# Share of a side over which the surface continues.
func _reach(at: Vector3, side: Vector3, normal: Vector3) -> float:
	var low := 0.0
	var high := 1.0
	var share := 1.0
	for i in 5:
		var hit := _ray(at + side * share + normal * 0.06, -normal, 0.12)
		var flat: bool = not hit.is_empty() and hit.normal.dot(normal) > 0.85 and (hit.position - at).dot(normal) < 0.04
		if flat and share == 1.0: return 1.0
		if flat: low = share
		else: high = share
		share = (low + high) * 0.5
	return low

func _follow_props() -> void:
	for i in _carried.keys():
		var body = _carried[i][0]
		if not is_instance_valid(body) or body.get("gone"):
			_holes.multimesh.set_instance_transform(i, Transform3D(Basis.from_scale(Vector3.ZERO), Vector3.ZERO))
			_carried.erase(i)
		elif not body.sleeping:
			_holes.multimesh.set_instance_transform(i, body.global_transform * _carried[i][1])

# --- Effects

func impact(at: Vector3, normal: Vector3, direction: Vector3, body: Object) -> void:
	var amount := _detail(at)
	if amount <= 0 or normal.length_squared() < 0.5: return
	var kind := surface_of(body)
	var look: Dictionary = _looks.get(kind, _looks.concrete)
	var dust := _vec(look.dust)
	var away := (normal + direction.bounce(normal) * 0.45).normalized()
	var ground := _below(at, normal)
	var flat := ground if normal.y > 0.7 else -1e6
	_shade(at + normal * 0.15)
	var p: Birth
	if look.has("splash"):
		for i in 2:
			p = _next("splash", at)
			p.speed = Vector3(randf_range(-0.12, 0.12), 1, randf_range(-0.12, 0.12))
			p.mode = AXIS; p.paint = dust * 1.1; p.opacity = 0.85; p.anchor = 0.84; p.size = look.splash * 0.7; p.grow = look.splash * randf_range(0.9, 1.2)
			p.ease_ = 0.4; p.life = randf_range(0.55, 0.7); p.play = 0.75; p.fade = Vector2(0, 0.5); p.soft = 0.14; p.ground = at.y - 0.02
			_emit(p)
		return
	if look.spray > 0:
		for i in 2:
			p = _next("dirt", at)
			p.speed = _cone(away, 0.35)
			p.mode = AXIS; p.paint = dust * (1.0 if i else 0.8); p.opacity = 0.75 if i else 0.95
			p.size = look.spray * randf_range(0.55, 0.8); p.grow = look.spray * randf_range(1.0, 1.35); p.ease_ = 0.35; p.anchor = 0.78
			p.life = randf_range(0.34, 0.5); p.play = 0.8; p.fade = Vector2(0, 0.35); p.soft = 0.05 + 0.2 * maxf(0, normal.y) * look.spray
			_emit(p)
	var puffs := maxi(1, roundi(look.puffs * amount))
	for i in puffs:
		# The first puff is a tight jet, later ones are wider and slower.
		p = _next("puff", at + normal * 0.03)
		p.speed = _cone(away, 0.55) * ((1.0 - 0.75 * i / puffs) * randf_range(2.6, 4.6) * look.puff / 0.3)
		p.paint = dust * randf_range(0.85, 1.1); p.opacity = look.density * randf_range(0.7, 1.0)
		p.drag = 6.5; p.gravity = -0.35; p.size = look.puff * 0.32; p.grow = look.puff * randf_range(1.0, 1.7); p.ease_ = 0.34
		p.life = randf_range(0.8, 1.5); p.play = 0.62; p.spin = randf_range(-0.5, 0.5); p.swirl = 0.03; p.fade = Vector2(0.008, 0.12); p.soft = 0.12; p.ground = flat
		_emit(p)
	if amount > 0.5:
		p = _next("billow", at + normal * 0.12)
		p.speed = away * 0.5
		p.paint = dust; p.opacity = look.haze; p.drag = 1.4; p.swirl = 0.05; p.size = look.puff * 0.9; p.grow = look.puff * 2.7
		p.life = randf_range(2.2, 3.4); p.play = 1.0; p.spin = randf_range(-0.15, 0.15); p.fade = Vector2(0.08, 0.2); p.ground = flat
		_emit(p)
	if look.has("flash"):
		p = _next("sprites", at + normal * 0.02)
		p.frame = 0; p.paint = Vector3(20, 13, 6); p.size = 0.09; p.grow = 0.05; p.life = 0.05; p.fade = Vector2(0, 0.2); p.soft = 0.02
		_emit(p)
		if randf() < 0.5: light(at + normal * 0.12, Color("ffb060"), 3.0, 0.07)
	if look.sparks[0] > 0:
		_sparks(at + normal * 0.01, away, roundi(randf_range(0.5, 1.4) * look.sparks[0] * amount), look.sparks[1], 0.8 if look.has("flash") else 0.6, ground)
	for i in roundi(look.get("glints", 0) * amount):
		p = _next("sprites", at)
		p.speed = _cone(away, 0.8) * randf_range(1.5, 5.0)
		p.frame = 0; p.paint = Vector3(5, 5.6, 5.8) * randf_range(0.4, 1.6); p.size = 0.010; p.grow = 0.006; p.life = randf_range(0.25, 0.7)
		p.drag = 0.8; p.gravity = GRAVITY * 0.7; p.ground = ground; p.fade = Vector2(0, 0.3); p.soft = 0.02
		_emit(p)
	if look.chips[0] > 0:
		var paint := _vec(look.chip)
		for i in roundi(look.chips[0] * amount * randf_range(0.6, 1.3)):
			var speed := _cone(away, 0.8) * randf_range(1.2, 5.2) + Vector3.UP * randf_range(0, 1.6)
			var size := lerpf(look.chips[1], look.chips[2], pow(randf(), 2.2))
			_chip(at + away * 0.02, speed, paint, Vector3(size, size * look.chips[3], size * look.chips[4] * randf_range(0.7, 1.4)), ground, randf_range(1.6, 3.4))
	if look.has("hole"):
		mark(kind, at, normal, look.hole * randf_range(0.8, 1.2), body, look.get("upright", false), 0.35 if kind == "glass" else 0.95, look.get("relief", 0.12))

func _sparks(at: Vector3, axis: Vector3, count: int, speed: float, spread: float, ground: float, size := 0.0045, life := 0.55, gain := 1.0) -> void:
	for i in count:
		var p := _next("sprites", at)
		p.speed = _cone(axis, spread) * (speed * randf_range(0.25, 1.25) * (1.6 if randf() < 0.2 else 1.0))
		p.paint = SPARK * (gain * randf_range(0.5, 1.5)); p.frame = 1; p.mode = STREAK; p.stretch = 0.022; p.aspect = 1.6
		p.life = life * randf_range(0.35, 1.3); p.drag = 1.7; p.gravity = GRAVITY * 0.62; p.ground = ground
		p.size = size * randf_range(0.7, 1.4); p.grow = p.size * 0.35; p.ease_ = 1.4; p.fade = Vector2(0, 0.35); p.soft = 0.02
		_emit(p)

func blood(at: Vector3, direction: Vector3) -> void:
	if _detail(at) <= 0: return
	_shade(at - direction * 0.3)
	var p := _next("puff", at - direction * 0.06)
	p.speed = direction * -0.9
	p.paint = Vector3(0.20, 0.022, 0.018); p.opacity = 0.62; p.drag = 5.0; p.gravity = -1.5; p.size = 0.05; p.grow = 0.21; p.ease_ = 0.35
	p.life = 0.55; p.fade = Vector2(0, 0.15); p.soft = 0.06
	_emit(p)
	for i in 2:
		p = _next("blood", at)
		p.speed = _cone(direction, 0.3) * (-1.0 if i else 1.0)
		p.mode = AXIS; p.paint = Vector3(0.17, 0.012, 0.010); p.opacity = 0.95; p.size = 0.13; p.grow = 0.24 if i else 0.34; p.ease_ = 0.4; p.anchor = 0.16
		p.life = randf_range(0.3, 0.42); p.play = 0.8; p.fade = Vector2(0, 0.4); p.soft = 0.05
		_emit(p)
	if randf() > 0.6: return
	var hit := _ray(at + direction * 0.3, _cone(direction, 0.25), 2.6)
	if hit.is_empty(): hit = _ray(at + direction * randf_range(0.2, 0.9), Vector3.DOWN, 2.4)
	if not hit.is_empty(): mark("blood", hit.position, hit.normal, randf_range(0.12, 0.30), hit.collider, false, 0.32, 0.02)

## Flash, gas and light of a shot by a soldier or by the operator in third person.
func muzzle(at: Vector3, direction: Vector3, power := 1.0) -> void:
	if _detail(at) <= 0: return
	var strength := randf_range(0.65, 1.2) * power
	var p := _next("flash", at + direction * 0.035 * strength)
	p.frame = randi() % 8; p.paint = Vector3(20, 17, 14); p.size = 0.15 * strength; p.grow = 0.20 * strength; p.life = 0.042; p.fade = Vector2(0, 0.15); p.soft = 0.03
	_emit(p)
	for i in 2:
		p = _next("flash", at)
		p.speed = direction
		p.mode = AXIS; p.frame = 8 + randi() % 8; p.paint = Vector3(20, 17, 14) * (0.6 if i else 1.0)
		p.size = (0.19 if i else 0.17) * strength; p.grow = p.size * 1.25; p.aspect = 1.0 if i else 1.35; p.anchor = 0.68
		p.life = 0.042 * randf_range(0.7, 1.1); p.fade = Vector2(0, 0.15); p.soft = 0.03
		_emit(p)
	_lit = 1.0
	for i in 2:
		p = _next("puff", at + direction * (0.05 + i * 0.12))
		p.speed = direction * randf_range(0.8, 2.2) + Vector3.UP * 0.25
		p.paint = Vector3(0.42, 0.41, 0.40); p.opacity = randf_range(0.14, 0.24); p.drag = 5.0; p.size = 0.05 * power; p.grow = randf_range(0.16, 0.30) * power
		p.ease_ = 0.45; p.life = randf_range(0.35, 0.65); p.play = 0.8; p.fade = Vector2(0.06, 0.1); p.soft = 0.15; p.spin = randf_range(-1, 1)
		_emit(p)
	light(at + direction * 0.12, Color("ffa95c"), 26.0 * strength, 0.055)

func tracer(from: Vector3, to: Vector3) -> void:
	var distance := from.distance_to(to)
	if distance < 3.0 or _books.is_empty(): return
	var direction := from.direction_to(to)
	var length := minf(4.2, distance * 0.35)
	for i in 2:
		# A thin white core inside a soft orange sheath.
		var p := _next("sprites", from + direction * (length * 0.5 + 0.4))
		p.speed = direction * 230.0
		p.frame = 1; p.mode = STREAK; p.stretch = length / 230.0; p.drag = 0.0; p.life = maxf(0.02, (distance - length) / 230.0)
		p.size = 0.030 if i else 0.0095; p.grow = p.size; p.paint = Vector3(5, 1.7, 0.45) if i else Vector3(34, 21, 10); p.fade = Vector2(0, 0.96); p.soft = 0.02
		_emit(p)

func explosion(at: Vector3, radius: float) -> void:
	if _books.is_empty(): return
	var s := clampf(radius / 6.0, 0.5, 2.2)
	var amount := maxf(_detail(at), 0.6)
	var hit := _ray(at + Vector3.UP * 0.3, Vector3.DOWN, 3.0)
	var ground: float = at.y - 0.05 if hit.is_empty() else hit.position.y
	var dust := _vec(_looks.get("concrete" if hit.is_empty() else surface_of(hit.collider), _looks.concrete).dust)
	var base := Vector3(at.x, ground, at.z)
	if not hit.is_empty(): mark("scorch", hit.position, hit.normal, 1.75 * s, null, false, 0.9, 0.02)
	_shade(base + Vector3.UP * 1.5)
	# Flash: one or two frames of white.
	var p := _next("sprites", base + Vector3.UP * 0.7 * s)
	p.frame = 0; p.paint = Vector3(13, 8.2, 4.2); p.size = 1.3 * s; p.grow = 1.8 * s; p.life = 0.05; p.fade = Vector2(0, 0.1); p.soft = 1.2
	_emit(p)
	light(base + Vector3.UP * 1.1 * s, Color("ffb070"), 130.0 * s, 0.20)
	light(base + Vector3.UP * (1.1 * s + 0.8), Color("ff7a30"), 26.0 * s, 0.6)
	# Fireball: the simulated burst, layered at different sizes, angles and ages.
	for i in 4:
		var off := Vector3.ZERO if i == 0 else Vector3(randf_range(-1, 1), 0, randf_range(-1, 1)) * 0.85 * s
		var big := (3.3 if i == 0 else randf_range(1.5, 2.3)) * s
		p = _next("explosion", base + off)
		p.speed = off * 1.2; p.drag = 2.5
		p.angle = 0.0 if i == 0 else randf_range(-0.45, 0.45); p.anchor = 0.93; p.size = big * 0.72; p.grow = big; p.ease_ = 0.3
		p.paint = Vector3(0.070, 0.062, 0.055); p.heat = 3.4 if i == 0 else randf_range(2.2, 3.2); p.life = randf_range(1.5, 2.1); p.play = 0.625
		p.fade = Vector2(0, 0.45); p.soft = 0.7
		_emit(p)
	# The crown of earth around the blast, then single clods and grit shot upward.
	p = _next("burst", base)
	p.speed = Vector3.UP
	p.mode = AXIS; p.paint = dust * 0.45; p.anchor = 0.86; p.size = 2.1 * s; p.grow = 3.9 * s; p.ease_ = 0.32
	p.life = 1.15; p.play = 0.7; p.fade = Vector2(0, 0.45)
	_emit(p)
	for i in 5:
		p = _next("dirt", base)
		p.speed = Vector3(randf_range(-0.75, 0.75), 1, randf_range(-0.75, 0.75)).normalized()
		p.mode = AXIS; p.paint = dust * 0.55; p.anchor = 0.8; p.size = randf_range(1.2, 1.7) * s; p.grow = randf_range(2.2, 3.4) * s; p.ease_ = 0.35; p.aspect = randf_range(1, 1.35)
		p.life = randf_range(0.75, 1.15); p.play = 0.75; p.fade = Vector2(0, 0.45); p.soft = 0.25; p.delay = 0.015
		_emit(p)
	_sparks(base + Vector3.UP * 0.3, Vector3.UP, roundi(46 * amount), 17.0 * s, 1.5, ground + 0.01, 0.011, 1.0, 1.2)
	# Shock ring: dust pushed outward along the ground.
	var ring := roundi(24 * amount)
	for i in ring:
		var out := Vector3.RIGHT.rotated(Vector3.UP, (i + randf_range(-0.4, 0.4)) / ring * TAU)
		p = _next("puff", base + out * 0.4 * s + Vector3.UP * randf_range(0.12, 0.35) * s)
		p.speed = out * randf_range(8, 14) * s + Vector3.UP * randf_range(0, 0.7)
		p.paint = dust * randf_range(0.8, 1.05); p.opacity = randf_range(0.45, 0.75); p.drag = 3.6; p.size = 0.35 * s; p.grow = randf_range(1.2, 2.0) * s; p.ease_ = 0.4
		p.ground = ground; p.life = randf_range(1.6, 3.0); p.swirl = 0.08; p.spin = randf_range(-0.4, 0.4); p.fade = Vector2(0.01, 0.15); p.soft = 0.5
		_emit(p)
	# Column: dark at first, then mixed with dust, drifting with the wind.
	var column := roundi(16 * minf(amount, 1.0)) # Large and dense already. More would only cost time.
	for i in column:
		var h := float(i) / column
		p = _next("billow", base + Vector3(randf_range(-0.6, 0.6), 0.4 + h * 1.6, randf_range(-0.6, 0.6)) * s)
		p.speed = WIND * 0.8 + Vector3(randf_range(-0.4, 0.4), (0.8 + h * 3.2) * s, randf_range(-0.4, 0.4))
		p.paint = dust.lerp(Vector3(0.062, 0.058, 0.055), 0.62 + 0.38 * h) * randf_range(0.6, 1.0)
		p.opacity = randf_range(0.6, 0.9); p.drag = 1.1; p.gravity = 0.16; p.size = randf_range(0.7, 1.1) * s; p.grow = randf_range(1.9, 3.1) * s; p.swirl = 0.14
		p.ground = ground; p.life = randf_range(4.5, 9.5); p.play = 0.8; p.spin = randf_range(-0.16, 0.16); p.fade = Vector2(0.06, 0.25); p.soft = 0.9; p.delay = 0.10 + 0.25 * randf()
		_emit(p)
	for i in roundi(34 * amount):
		var size := randf_range(0.008, 0.038) * (1.7 if randf() < 0.15 else 1.0)
		_chip(base + Vector3.UP * 0.15, _cone(Vector3.UP, 1.0) * randf_range(4, 13) * s, dust * 0.5,
			Vector3(size, size * randf_range(0.4, 0.9), size * randf_range(0.8, 1.8)), ground, randf_range(3, 6))

## A smoke grenade: fills within `fill` seconds and holds the cloud for `seconds`.
func smoke(at: Vector3, seconds: float, radius: float, fill: float) -> void:
	_clouds.append({"at": at, "ground": _below(at, Vector3.ZERO), "left": seconds, "due": 0.0, "age": 0.0, "radius": radius, "fill": fill})

func _burn(cloud: Dictionary, dt: float) -> void:
	cloud.left -= dt
	cloud.age += dt
	cloud.due -= dt
	while cloud.due <= 0 and cloud.left > 0:
		cloud.due += 0.032 if cloud.age < cloud.fill else 0.075
		var radius: float = cloud.radius * minf(1.0, 0.2 + cloud.age / cloud.fill)
		var turn := randf() * TAU
		var away := sqrt(randf()) * radius * 0.72
		var top := sqrt(maxf(0, 1 - pow(away / radius, 2))) * radius * 0.85
		var point := Vector3(cloud.at.x + cos(turn) * away, maxf(cloud.ground, cloud.at.y - 0.1) + randf_range(0.25, maxf(0.5, top)), cloud.at.z + sin(turn) * away)
		# Smoke fills a room, not the one behind the wall.
		var from: Vector3 = cloud.at + Vector3.UP * 0.4
		var wall := _ray(from, from.direction_to(point), from.distance_to(point))
		if not wall.is_empty(): point = from.move_toward(wall.position, maxf(0, from.distance_to(wall.position) - 0.4))
		_shade(point)
		var p := _next("billow", point)
		p.speed = Vector3(cos(turn) * 0.35, randf_range(0.05, 0.22), sin(turn) * 0.35) + WIND * 0.12
		p.paint = Vector3(0.47, 0.475, 0.48) * randf_range(0.88, 1.06); p.opacity = 0.96; p.drag = 0.5; p.size = randf_range(0.5, 0.7) * minf(1, radius); p.grow = randf_range(1.5, 2.1); p.ease_ = 0.3
		p.life = randf_range(3.6, 5.2); p.play = 0.55; p.spin = randf_range(-0.16, 0.16); p.swirl = 0.08; p.fade = Vector2(0.07, 0.5); p.soft = 0.7; p.ground = cloud.ground
		_emit(p)

# --- Solid pieces

func _chip(at: Vector3, speed: Vector3, paint: Vector3, size: Vector3, ground: float, life: float) -> void:
	if _pieces.size() >= _chips.multimesh.instance_count: _pieces.pop_front()
	_pieces.append({"at": at, "speed": speed, "size": size, "ground": ground + size.y * 0.5, "left": life, "rest": false,
		"paint": Color(paint.x, paint.y, paint.z), "axis": _cone(Vector3.UP, 1.4), "turn": randf_range(8, 25), "basis": Basis(_cone(Vector3.UP, 1.4), randf() * TAU)})

func _move_chips(dt: float) -> void:
	_chips.visible = not _pieces.is_empty()
	if not _chips.visible: return
	var multi := _chips.multimesh
	var kept := []
	for piece in _pieces:
		piece.left -= dt
		if piece.left <= 0: continue
		if not piece.rest:
			piece.speed = (piece.speed + Vector3.UP * GRAVITY * 0.8 * dt) * exp(-0.7 * dt)
			piece.at += piece.speed * dt
			piece.basis = Basis(piece.axis, piece.turn * dt) * piece.basis
			if piece.at.y < piece.ground and piece.speed.y < 0:
				piece.at.y = piece.ground
				piece.speed *= Vector3(0.55, -0.34, 0.55)
				piece.turn *= 0.6
				piece.rest = piece.speed.y < 0.45
		multi.set_instance_transform(kept.size(), Transform3D(piece.basis.scaled_local(piece.size * minf(1.0, piece.left * 3.0)), piece.at))
		multi.set_instance_color(kept.size(), piece.paint)
		kept.append(piece)
	_pieces = kept
	multi.visible_instance_count = kept.size()
