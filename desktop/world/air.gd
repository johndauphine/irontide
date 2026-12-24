extends Node3D

## Three batched web flipbooks, a single dust cloud and short-range firelights.
## No CPU particle simulation. tools/air.mjs records the source emission schedule.
const DATA := "res://data/world/air.bin"
const SHADER := preload("res://world/air.gdshader")
const DUST := preload("res://world/motes.gdshader")
var _batches: Array[MultiMesh] = []
var _materials: Array[ShaderMaterial] = []
var _lights: Array[OmniLight3D] = []
var _tracks: Array = []
var _cursors := PackedInt32Array()
var _sun: DirectionalLight3D
var _period := 48.0
var _elapsed := 0.0
var _power := 0.24

func build(sun: DirectionalLight3D) -> void:
	_sun = sun
	var physical := RenderingServer.get_current_rendering_method() == "forward_plus"
	if physical: _power = 1.0 / PI
	var file := FileAccess.open(DATA, FileAccess.READ)
	if not file:
		push_warning("Run desktop/tools/air.mjs to generate atmospheric effects.")
		set_process(false)
		return
	var size := file.get_32()
	var header: Dictionary = JSON.parse_string(file.get_buffer(size).get_string_from_utf8())
	_period = header.period
	var bounds := _vectors(file, int(header.layers), 1)
	for item in header.batches:
		var mat := ShaderMaterial.new()
		mat.shader = SHADER
		mat.set_shader_parameter("period", _period)
		mat.set_shader_parameter("frame_boxes", bounds)
		mat.set_shader_parameter("grid", Vector2(item.grid[0], item.grid[1]))
		mat.set_shader_parameter("start", item.start)
		mat.set_shader_parameter("births", _vectors(file, 320, ceili(item.count / 32.0)))
		for key in item.maps:
			var image := Image.new()
			if image.load_webp_from_buffer(file.get_buffer(int(item.maps[key]))) != OK:
				push_error("Atmospheric flipbook failed: " + item.name + " " + key)
				return
			if key == "alpha":
				image.convert(Image.FORMAT_R8)
			image.generate_mipmaps()
			mat.set_shader_parameter(key + "_sheet", ImageTexture.create_from_image(image))
		_batch(item.name, int(item.count), mat)
	if file.get_position() != file.get_length():
		push_error("Wrong air.bin layout")
	file.close()
	var dust := ShaderMaterial.new()
	dust.shader = DUST
	dust.set_shader_parameter("wind", Vector3(header.wind[0], header.wind[1], header.wind[2]))
	_batch("motes", 1500, dust)
	for source in header.lights:
		var lamp := OmniLight3D.new()
		lamp.position = Vector3(source.position[0], source.position[1], source.position[2])
		lamp.light_color = Color.hex((int(source.color) << 8) | 255)
		lamp.omni_range = 3.6
		if physical: # As the browser's lights.
			lamp.omni_attenuation = 2.0
			lamp.omni_range = 7.0
		lamp.distance_fade_enabled = true
		lamp.distance_fade_begin = 17.0
		lamp.distance_fade_length = 5.0
		add_child(lamp)
		_lights.append(lamp)
		_tracks.append(source.pulses)
		_cursors.append(0)

static func _vectors(file: FileAccess, width: int, height: int) -> ImageTexture:
	var bytes := file.get_buffer(width * height * 16)
	return ImageTexture.create_from_image(Image.create_from_data(width, height, false, Image.FORMAT_RGBAF, bytes))

func _batch(label: String, count: int, mat: ShaderMaterial) -> void:
	var cloud := MultiMeshInstance3D.new()
	cloud.name = label
	var quad := QuadMesh.new()
	quad.material = mat
	var multi := MultiMesh.new()
	multi.transform_format = MultiMesh.TRANSFORM_3D
	multi.mesh = quad
	multi.instance_count = count
	# Vertex shaders generate positions from INSTANCE_ID. Keep the parent
	# transforms nonsingular and let the GPU cull expired or distant births.
	var transforms := PackedFloat32Array()
	transforms.resize(12 * count)
	for i in count:
		transforms[12*i] = 1
		transforms[12*i+5] = 1
		transforms[12*i+10] = 1
	multi.buffer = transforms
	cloud.multimesh = multi
	cloud.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	cloud.custom_aabb = AABB(Vector3(-210,-10,-120), Vector3(400,180,300))
	add_child(cloud)
	_batches.append(multi)
	_materials.append(mat)

func set_quality(quality: int) -> void:
	for i in _batches.size():
		var batch := _batches[i]
		var density: float = [0.4,0.7,1.0,1.0][quality]
		if _materials[i].shader == SHADER:
			# Preserve flame continuity even on the lightest preset.
			if i == 1:
				density = 1.0
			_materials[i].set_shader_parameter("detail", quality)
			_materials[i].set_shader_parameter("gain", 1.0 / sqrt(density))
		batch.visible_instance_count = roundi(density * batch.instance_count)
	for lamp in _lights:
		lamp.visible = quality > 0

func set_dusk(dusk: bool, film: CompositorEffect) -> void:
	for mat in _materials:
		light_smoke(mat, dusk, film)

func light_smoke(mat: ShaderMaterial, dusk: bool, film: CompositorEffect) -> void:
	var colour := _sun.light_color.srgb_to_linear()
	mat.set_shader_parameter("sun_dir", _sun.basis.z.normalized())
	mat.set_shader_parameter("sun_light", Vector3(colour.r, colour.g, colour.b) * _sun.light_energy)
	if mat.shader == DUST:
		return
	mat.set_shader_parameter("sky", 0.28 if dusk else 0.52)
	if film: # Forward+ works in the browser's units.
		mat.set_shader_parameter("sky", 0.18 if dusk else 0.62)
		for key in ["fog", "fog_colour", "fog_sun"]:
			mat.set_shader_parameter(key, film.get(key))

func _process(delta: float) -> void:
	_elapsed += delta
	var time := fmod(_elapsed, _period)
	for mat in _materials:
		mat.set_shader_parameter("elapsed", _elapsed)
	for i in _lights.size():
		if not _lights[i].visible:
			continue
		var pulses: Array = _tracks[i]
		var cursor := _cursors[i]
		if time < pulses[cursor][0]:
			cursor = 0
		while cursor + 1 < pulses.size() and pulses[cursor+1][0] <= time:
			cursor += 1
		_cursors[i] = cursor
		var lamp := _lights[i]
		lamp.light_energy = lerpf(lamp.light_energy, pulses[cursor][1] * _power, 1.0-exp(-delta*18.0))
