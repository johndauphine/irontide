extends Node3D

## The complete level is built once. Camera culling, prop LOD and instancing
## then run inside the renderer. No script work is scheduled per frame.
const DATA := "res://data/world/"
const SHADERS := {
	"arch": preload("res://world/arch.gdshader"),
	"ground": preload("res://world/ground.gdshader"),
	"prop": preload("res://world/prop.gdshader"),
	"cut": preload("res://world/cut.gdshader"),
	"decal": preload("res://world/decal.gdshader"),
}
var _air := preload("res://world/air.gd").new()
var props := preload("res://world/dynamic_props.gd").new()
var blasts: Node3D
var _materials: Dictionary = {}
var _images: Dictionary = {}
var _maps: Dictionary = {}
var _texture_info: Dictionary
var _map_detail := MAPS_WEB
var _sky := ShaderMaterial.new()
var _env := Environment.new()
var _hdr := RenderingServer.get_current_rendering_method() == "forward_plus"
var _sun := DirectionalLight3D.new()
var _mirror_sun: DirectionalLight3D # The puddles' own, with one cheap shadow map.
var _night := Node3D.new()
var _direction: Vector3
var _small: Array[GeometryInstance3D] = []
var _groups: Array[GeometryInstance3D] = []
var _lamps: Array[OmniLight3D] = []
var _film: CompositorEffect
var _mirror: SubViewport
var _sea := ShaderMaterial.new()
var _light: Dictionary
var _open := PackedByteArray()
var _indoors := 0.0
var _eye := Vector3.INF
var _quality := 1
var _live := preload("res://world/live_light.gd").new()
var _lit_from := Vector3.INF
enum { MAPS_HALF, MAPS_WEB, MAPS_SHARP }
const MIRROR_LIGHT := 1 << 17
static var _dressed := {}

func build(dusk: bool, quality: int) -> void:
	var index: Dictionary = JSON.parse_string(FileAccess.get_file_as_string(DATA + "world.json"))
	var file := FileAccess.open(DATA + "world.bin", FileAccess.READ)
	_direction = _vec(index.sun)
	add_child(_night)
	_night.name = "NightFittings"
	_texture_info = index.textures
	_load_maps(file, _wanted_maps(quality))
	for key in index.images:
		var image := Image.new()
		var error := image.load_webp_from_buffer(_bytes(file, index.images[key]))
		if error != OK:
			push_error("Saltworks could not decode " + key)
		if key == "noise":
			image.generate_mipmaps()
		_images[key] = ImageTexture.create_from_image(image)
	if _hdr:
		_load_light()
	_prepare_materials(index)
	_build_cells(file, index)
	_build_collision(file, index)
	_build_sky()
	if _hdr:
		_build_mirror()
	_build_lamps(index.fixtures)
	if _hdr:
		_live.setup(_lamps)
	add_child(props)
	if _hdr:
		dress(self)
	props.setup(index.get("dynamic", []), _groups, _build_contacts(index.contacts))
	file.close()
	add_child(_air)
	_air.build(_sun)
	if _hdr:
		blasts = preload("res://weapons/blasts.gd").new()
		add_child(blasts)
	set_dusk(dusk)
	set_quality(quality)

static func _vec(v: Array) -> Vector3:
	return Vector3(v[0], v[1], v[2])

static func _bytes(file: FileAccess, span: Array) -> PackedByteArray:
	file.seek(int(span[0]))
	return file.get_buffer(int(span[1]))

# The Performance preset skips mip zero in the file, before any CPU copy or
# GPU upload. A live preset switch restores the full chain from disk.
# High and Ultra take surfaces and props from the sharper pack of
# tools/sharpen.gd, where there is one.
func _load_maps(file: FileAccess, detail: int) -> void:
	_map_detail = detail
	var sharp := {}
	var pack: FileAccess
	if detail == MAPS_SHARP:
		sharp = JSON.parse_string(FileAccess.get_file_as_string(DATA + "sharp.json"))
		pack = FileAccess.open(DATA + "sharp.bin", FileAccess.READ)
	for key in _texture_info:
		if sharp.has(key):
			_maps[key] = _texture_array(pack, sharp[key], false)
		else:
			_maps[key] = _texture_array(file, _texture_info[key], detail == MAPS_HALF)

func _wanted_maps(quality: int) -> int:
	if quality == 0:
		return MAPS_HALF
	var sharp := _hdr and quality >= 2 and not OS.get_cmdline_user_args().has("--web-textures")
	return MAPS_SHARP if sharp and FileAccess.file_exists(DATA + "sharp.bin") and FileAccess.file_exists(DATA + "sharp.json") else MAPS_WEB

static func _texture_array(file: FileAccess, info: Dictionary, reduced: bool) -> Texture2DArray:
	var layers: Array[Image] = []
	var format := Image.FORMAT_DXT5 if info.alpha else Image.FORMAT_DXT1
	var width := int(info.width)
	var height := int(info.height)
	var stride := int(info.stride)
	var skip := 0
	if reduced:
		# One 4 × 4 block is eight bytes for BC1 or sixteen for BC3.
		skip = (width >> 2) * (height >> 2) * (16 if info.alpha else 8)
		width >>= 1
		height >>= 1
	for i in int(info.count):
		file.seek(int(info.offset) + stride * i + skip)
		layers.append(Image.create_from_data(width, height, true,
			format, file.get_buffer(stride - skip)))
	var result := Texture2DArray.new()
	var error := result.create_from_images(layers)
	if error != OK:
		push_error("Saltworks texture array failed: " + error_string(error))
	return result

func _bind_maps() -> void:
	for key in SHADERS:
		var mat: ShaderMaterial = _materials[key]
		var page: String = {"ground":"arch", "decal":"cut"}.get(key, key)
		mat.set_shader_parameter("pigment", _maps[page + "_c"])
		mat.set_shader_parameter("slopes", _maps[page + "_n"])
		if page != "cut":
			mat.set_shader_parameter("packed_maps", _maps[page + "_r"])

func _prepare_materials(index: Dictionary) -> void:
	for key in SHADERS:
		var mat := ShaderMaterial.new()
		mat.shader = SHADERS[key]
		mat.set_shader_parameter("light_bake", _images.light)
		mat.set_shader_parameter("bake_range", index.range)
		mat.set_shader_parameter("grain", _images.noise)
		_materials[key] = mat
	_bind_maps()
	var metal := PackedFloat32Array(index.metal)
	metal.resize(32)
	_materials.arch.set_shader_parameter("metals", metal)
	_materials.arch.set_shader_parameter("fabric_page", float(index.layers.find("tarp")))
	_materials.own = _materials.arch
	var rect: Array = index.ground
	_materials.ground.set_shader_parameter("ground_map", _images.ground)
	_materials.ground.set_shader_parameter("area", Vector4(rect[0], rect[2], 1.0 / (rect[1]-rect[0]), 1.0 / (rect[3]-rect[2])))
	_materials.ground.set_shader_parameter("roads", Vector4(index.layers.find("asphalt"), index.layers.find("slab"),
		index.layers.find("gravel"), index.layers.find("dirt")))
	_materials.ground.set_shader_parameter("fine_page", float(index.layers.find("asphalt_fine")))
	var glass := StandardMaterial3D.new()
	glass.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
	glass.albedo_color = Color(0.2235, 0.2627, 0.2471, 0.38)
	glass.roughness = 0.18
	glass.cull_mode = BaseMaterial3D.CULL_DISABLED
	_materials.glass = glass

func _surface(file: FileAccess, item: Dictionary) -> ArrayMesh:
	file.seek(int(item.start))
	var count := int(item.count)
	var arrays := []
	arrays.resize(Mesh.ARRAY_MAX)
	arrays[Mesh.ARRAY_VERTEX] = file.get_buffer(count * 12).to_vector3_array()
	arrays[Mesh.ARRAY_NORMAL] = file.get_buffer(count * 12).to_vector3_array()
	arrays[Mesh.ARRAY_TEX_UV] = file.get_buffer(count * 8).to_vector2_array()
	arrays[Mesh.ARRAY_TEX_UV2] = file.get_buffer(count * 8).to_vector2_array()
	arrays[Mesh.ARRAY_COLOR] = file.get_buffer(count * 16).to_color_array()
	arrays[Mesh.ARRAY_CUSTOM0] = file.get_buffer(count * 4)
	arrays[Mesh.ARRAY_INDEX] = file.get_buffer(int(item.lengths[0]) * 4).to_int32_array()
	var lods := {}
	for i in range(1, item.lengths.size()):
		var distance: float = item.size * (0.014 if i == 1 else 0.036)
		var indices := file.get_buffer(int(item.lengths[i]) * 4).to_int32_array()
		if indices.size() < item.lengths[0]:
			lods[distance] = indices
	var result := ArrayMesh.new()
	result.add_surface_from_arrays(Mesh.PRIMITIVE_TRIANGLES, arrays, [], lods,
		Mesh.ARRAY_CUSTOM_RGBA8_UNORM << Mesh.ARRAY_FORMAT_CUSTOM0_SHIFT)
	result.surface_set_material(0, _materials[item.material])
	return result

func _build_cells(file: FileAccess, index: Dictionary) -> void:
	var details := preload("res://world/details.gd").new()
	details.build(self, _night, _images.noise)
	for cell in index.cells:
		var fixed := MeshInstance3D.new()
		fixed.mesh = _surface(file, cell)
		if cell.material in ["ground", "glass", "decal"]:
			fixed.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
		if cell.material == "ground":
			fixed.layers = preload("res://world/mirror.gd").PAVING
		add_child(fixed)
	var library := {}
	for key in index.meshes:
		library[key] = _surface(file, index.meshes[key])
	var steel := StandardMaterial3D.new()
	steel.vertex_color_use_as_albedo = true
	steel.vertex_color_is_srgb = true
	steel.metallic = 0.21
	steel.roughness = 0.65
	var box := BoxMesh.new()
	box.material = steel
	var pipe := CylinderMesh.new()
	pipe.top_radius = 0.5
	pipe.bottom_radius = 0.5
	pipe.height = 1.0
	pipe.radial_segments = 12
	pipe.rings = 0
	pipe.material = steel
	var lens := QuadMesh.new()
	var lit := StandardMaterial3D.new()
	lit.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	lit.vertex_color_use_as_albedo = true
	lit.vertex_color_is_srgb = true
	lens.material = lit
	library.box = box
	library.pipe = pipe
	library.lens = lens
	for group in index.groups:
		var multi := MultiMesh.new()
		multi.transform_format = MultiMesh.TRANSFORM_3D
		multi.use_colors = true
		multi.mesh = library[group.key]
		multi.instance_count = int(group.buffer[1]) >> 6
		var data := _bytes(file, group.buffer).to_float32_array()
		multi.buffer = details.exclude_parked(data) if group.key.begins_with("car/") else data
		var cluster := MultiMeshInstance3D.new()
		cluster.multimesh = multi
		if group.key == "lens":
			cluster.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
			_night.add_child(cluster)
		else:
			add_child(cluster)
		if group.small:
			_small.append(cluster)
		_groups.append(cluster)

func _build_collision(file: FileAccess, index: Dictionary) -> void:
	for key in index.collision:
		var body := StaticBody3D.new()
		body.name = "Collision_" + key.replace("*", "_open")
		body.set_meta("surface", key.replace("*", ""))
		body.collision_layer = 1
		body.collision_mask = 0
		var shape := ConcavePolygonShape3D.new()
		shape.set_faces(_bytes(file, index.collision[key]).to_vector3_array())
		shape.backface_collision = true
		var hit := CollisionShape3D.new()
		hit.shape = shape
		body.add_child(hit)
		add_child(body)

func _build_sky() -> void:
	_sky.shader = preload("res://world/sky.gdshader")
	_sky.set_shader_parameter("panorama", _images.sky)
	var sky := Sky.new()
	sky.sky_material = _sky
	sky.radiance_size = Sky.RADIANCE_SIZE_128
	sky.process_mode = Sky.PROCESS_MODE_QUALITY
	_env.background_mode = Environment.BG_SKY
	_env.sky = sky
	_env.ambient_light_source = Environment.AMBIENT_SOURCE_COLOR
	_env.reflected_light_source = Environment.REFLECTION_SOURCE_SKY
	_env.fog_enabled = true
	_env.fog_sky_affect = 0
	_env.fog_sun_scatter = 0.14
	var atmosphere := WorldEnvironment.new()
	atmosphere.environment = _env
	if _hdr:
		_film = preload("res://world/film.gd").new()
		_film.sun = _direction
		atmosphere.compositor = Compositor.new()
		atmosphere.compositor.compositor_effects = [_film] as Array[CompositorEffect]
	add_child(atmosphere)
	add_child(_sun)
	_sun.directional_shadow_pancake_size = 65.0
	_sun.shadow_bias = 0.028
	_sun.shadow_normal_bias = 0.95
	_sun.directional_shadow_blend_splits = true
	var water := MeshInstance3D.new()
	var plane := PlaneMesh.new()
	plane.size = Vector2(600, 300)
	_sea.shader = preload("res://world/channel.gdshader")
	_sea.set_shader_parameter("grain", _images.noise)
	plane.material = _sea
	water.mesh = plane
	water.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	water.position = Vector3(0,-2,194.9)
	water.layers = preload("res://world/mirror.gd").PAVING
	add_child(water)

func _build_lamps(fixtures: Array) -> void:
	var glows := MultiMesh.new()
	glows.transform_format = MultiMesh.TRANSFORM_3D
	glows.use_custom_data = true
	var quad := QuadMesh.new()
	var material := ShaderMaterial.new()
	material.shader = preload("res://world/halo.gdshader")
	quad.material = material
	glows.mesh = quad
	glows.instance_count = fixtures.size()
	for i in fixtures.size():
		var f: Array = fixtures[i]
		var at := _vec(f[0])
		var hue := Color(f[1][0], f[1][1], f[1][2], f[4])
		glows.set_instance_transform(i, Transform3D(Basis.IDENTITY.scaled(Vector3.ONE * f[3]), at))
		glows.set_instance_custom_data(i, hue)
		if f[2] == 0.0 or at.y > 8.0 or at.y < 2.0:
			continue
		var light := OmniLight3D.new()
		light.position = at + Vector3(0, -0.34, 0)
		light.light_color = Color(hue, 1.0)
		light.light_energy = 4.5 if at.y > 4.0 else 2.4
		light.omni_range = f[2]
		light.omni_attenuation = 1.4
		light.distance_fade_enabled = true
		light.distance_fade_begin = 28
		light.distance_fade_length = 10
		_night.add_child(light)
		_lamps.append(light)
	var haloes := MultiMeshInstance3D.new()
	haloes.multimesh = glows
	haloes.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	_night.add_child(haloes)

# A single instanced draw anchors props too small for the sun shadow map.
func _build_contacts(contacts: Array) -> MultiMesh:
	var stamps := MultiMesh.new()
	stamps.transform_format = MultiMesh.TRANSFORM_3D
	stamps.use_custom_data = true
	var plane := PlaneMesh.new()
	var material := ShaderMaterial.new()
	material.shader = preload("res://world/contact.gdshader")
	material.render_priority = 1
	plane.material = material
	plane.size = Vector2(2,2)
	stamps.mesh = plane
	stamps.instance_count = contacts.size()
	for i in contacts.size():
		var contact: Array = contacts[i]
		var center := _vec(contact[0])
		var shape: Array = contact[1]
		var axis := Vector3(contact[2][0],0,contact[2][1])
		var bounds := Basis(axis, Vector3.UP, axis.cross(Vector3.UP))
		var spread: float = 0.09 + 0.32 * minf(shape[0],shape[1]) * shape[2] + 0.18 * maxf(shape[0],shape[1])
		bounds.x *= shape[0] + spread
		bounds.z *= shape[1] + spread
		stamps.set_instance_transform(i, Transform3D(bounds,center))
		stamps.set_instance_custom_data(i, Color(shape[0],shape[1],shape[2],shape[3] * contact[0][3]))
	var instance := MultiMeshInstance3D.new()
	instance.multimesh = stamps
	instance.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	add_child(instance)
	return stamps

func set_quality(quality: int) -> void:
	if _map_detail != _wanted_maps(quality):
		var file := FileAccess.open(DATA + "world.bin", FileAccess.READ)
		_load_maps(file, _wanted_maps(quality))
		file.close()
		_bind_maps()
	_air.set_quality(quality)
	if blasts: blasts.set_quality(quality)
	_sun.shadow_enabled = quality > 0
	_quality = quality
	_sun.shadow_blur = 1.35 if quality >= 2 else 1.0
	_sun.directional_shadow_split_1 = 0.115 if quality >= 2 else 0.33
	_sun.directional_shadow_split_2 = 0.28
	_sun.directional_shadow_split_3 = 0.58
	_sun.directional_shadow_mode = DirectionalLight3D.SHADOW_PARALLEL_4_SPLITS if quality >= 2 else DirectionalLight3D.SHADOW_PARALLEL_2_SPLITS
	_sun.directional_shadow_max_distance = [40.0, 40.0, 65.0, 90.0][quality]
	if _hdr:
		_forward_light(quality)
	for key in SHADERS:
		_materials[key].set_shader_parameter("quality", quality)
	for item in _groups:
		item.lod_bias = [0.48, 1.0, 1.6, 3.0][quality]
	for item in _small:
		item.visibility_range_end = [16.0, 30.0, 48.0, 90.0][quality]
		item.visibility_range_end_margin = 2.0
		item.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_ON if quality >= 2 else GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	# Forward+ reads the browser's lamp field, unless live_light.gd lights the fixtures themselves.
	var lit := _live.apply(quality == 3) if _hdr else quality > 0
	_lit_from = Vector3.INF
	for light in _lamps:
		light.visible = lit

func set_dusk(dusk: bool) -> void:
	var direction := _direction
	if dusk:
		direction.y = 0.15
	direction = direction.normalized()
	_sun.basis = Basis.looking_at(-direction)
	_sun.light_color = Color("ff985b") if dusk else Color("ffdaa1")
	_sun.light_energy = 1.06 if dusk else 1.58
	_env.ambient_light_color = Color("839fc4") if dusk else Color("d6dfed")
	_env.ambient_light_energy = 0.69 if dusk else 0.58
	_env.fog_density = 0.0069 if dusk else 0.0022
	_env.fog_light_color = Color("52627c") if dusk else Color("bdc1c3")
	if _hdr:
		# Radiance units of src/render/lighting.js. Godot leaves out the division by pi.
		_sun.light_energy = (1.85 if dusk else 14.5) / PI
		_sun.light_color = (Color(1.0, 0.48, 0.24) if dusk else Color(1.0, 0.76, 0.50)).linear_to_srgb()
		_env.fog_enabled = false
		var haze := Vector3(0.095, 0.145, 0.23) if dusk else _vec(_light.haze)
		_film.fog_colour = haze
		_film.fog_sun = Vector3(0.34, 0.165, 0.090) if dusk else Vector3(0.95, 0.74, 0.50)
		_film.fog.x = 0.0102 if dusk else 0.0046
		_film.key = 0.64 if dusk else 1.0
		_film.sun = direction
		_film.snap = 3
		_sky.set_shader_parameter("linear_light", true)
		for mat in [_sky, _sea]:
			mat.set_shader_parameter("haze_colour", haze)
		_sea.set_shader_parameter("dusk", dusk)
		RenderingServer.global_shader_parameter_set("day_dusk", 1.0 if dusk else 0.0)
	_air.set_dusk(dusk, _film)
	if _mirror_sun:
		_mirror_sun.basis = _sun.basis
		_mirror_sun.light_color = _sun.light_color
		_mirror_sun.light_energy = _sun.light_energy
	if blasts:
		blasts.set_sun(direction)
		_air.light_smoke(blasts.material, dusk, _film)
	_sky.set_shader_parameter("direction", direction)
	_sky.set_shader_parameter("dusk", dusk)
	_night.visible = dusk
	for key in SHADERS:
		_materials[key].set_shader_parameter("dusk", dusk)
		_materials[key].set_shader_parameter("sun_axis",direction)

# The high-end renderer resolves in HDR. film.gd meters the light, then the browser's tone curve follows.
func _forward_light(quality: int) -> void:
	var high := quality >= 2
	var ultra := quality == 3
	RenderingServer.directional_soft_shadow_filter_set_quality(
		[RenderingServer.SHADOW_QUALITY_SOFT_LOW, RenderingServer.SHADOW_QUALITY_SOFT_LOW,
		RenderingServer.SHADOW_QUALITY_SOFT_HIGH, RenderingServer.SHADOW_QUALITY_SOFT_HIGH][quality])
	RenderingServer.directional_shadow_atlas_set_size(8192 if ultra else 4096, false)
	# Filter the cascade edges without stochastic PCSS grain around moving targets.
	_sun.light_angular_distance = 0.0
	_sun.shadow_blur = [0.95, 0.95, 1.34, 1.2][quality]
	_env.ambient_light_source = Environment.AMBIENT_SOURCE_SKY
	_env.ambient_light_sky_contribution = 1.0
	_env.ambient_light_energy = 1.0
	_env.tonemap_mode = Environment.TONE_MAPPER_ACES
	# Godot's fitted curve multiplies by 1.8 first and scales by its white point. Undo both.
	_env.tonemap_white = 200.0
	_env.tonemap_exposure = 1.0 / 1.8
	_env.ssao_enabled = quality > 0
	_env.ssao_radius = 0.75
	_env.ssao_intensity = 1.6
	_env.ssao_power = 1.45
	_env.ssao_detail = 0.5
	_env.ssao_light_affect = 0.16
	_env.ssao_sharpness = 0.92
	_env.ssil_enabled = false # The probe grid and the lightmap already hold the bounced light.
	_env.ssr_enabled = ultra
	_env.ssr_max_steps = 96
	_env.ssr_depth_tolerance = 0.15
	_env.glow_enabled = true
	_env.glow_normalized = true
	_env.glow_intensity = 0.32
	_env.glow_hdr_threshold = 2.6
	_env.glow_hdr_scale = 1.25
	_env.glow_bloom = 0.0
	_env.glow_blend_mode = Environment.GLOW_BLEND_MODE_ADDITIVE
	_env.volumetric_fog_enabled = high
	_env.volumetric_fog_albedo = Color.WHITE
	_env.volumetric_fog_length = 34.0
	_env.volumetric_fog_ambient_inject = 0.0
	_env.volumetric_fog_gi_inject = 0.0
	_env.volumetric_fog_density = 0.002
	_env.volumetric_fog_sky_affect = 1.0
	RenderingServer.environment_set_volumetric_fog_volume_size(128 if ultra else 96, 96 if ultra else 64)
	_mirror.level = quality if high else 0
	_mirror.share = 1.0 if ultra else 0.6
	_film.snap = 3

func _load_light() -> void:
	_light = JSON.parse_string(FileAccess.get_file_as_string(DATA + "light.json"))
	var file := FileAccess.open(DATA + "light.bin", FileAccess.READ)
	var span := _vec(_light.size)
	RenderingServer.global_shader_parameter_set("day_probes", _volume(file, span, Image.FORMAT_RGBAH, 8))
	_open = file.get_buffer(int(span.x * span.y * span.z) * 2)
	var shore := Image.create_from_data(int(_light.coastWidth), 1, false, Image.FORMAT_RG8, file.get_buffer(int(_light.coastWidth) * 2))
	_images.coast = ImageTexture.create_from_image(shore)
	RenderingServer.global_shader_parameter_set("day_lamps", _volume(file, _vec(_light.lampSize), Image.FORMAT_RGBA8, 4))
	RenderingServer.global_shader_parameter_set("day_corner", _vec(_light.origin))
	RenderingServer.global_shader_parameter_set("day_extent", _vec(_light.spacing) * Vector3(span.x, span.y * 0.5, span.z))

static func _volume(file: FileAccess, span: Vector3, format: Image.Format, texel: int) -> ImageTexture3D:
	var slices: Array[Image] = []
	for i in int(span.z):
		slices.append(Image.create_from_data(int(span.x), int(span.y), false, format, file.get_buffer(int(span.x * span.y) * texel)))
	var result := ImageTexture3D.new()
	result.create(format, int(span.x), int(span.y), int(span.z), false, slices)
	_dressed[result] = result # Shader globals keep no reference of their own.
	return result

func _build_mirror() -> void:
	_sky.set_shader_parameter("coast", _images.coast)
	_sky.set_shader_parameter("ground", _vec(_light.ground))
	_mirror = preload("res://world/mirror.gd").new()
	add_child(_mirror)
	_mirror.build(_env, [_materials.ground, _sea] as Array[ShaderMaterial])
	# Each view draws the shadows of the lights it sees. The mirror does not see layer 20, other cameras leave out 18.
	_mirror_sun = DirectionalLight3D.new()
	_mirror_sun.layers = MIRROR_LIGHT
	_sun.layers = 1 << 19
	_mirror_sun.sky_mode = DirectionalLight3D.SKY_MODE_LIGHT_ONLY
	_mirror_sun.directional_shadow_mode = DirectionalLight3D.SHADOW_ORTHOGONAL
	_mirror_sun.directional_shadow_max_distance = 60.0
	_mirror_sun.directional_shadow_pancake_size = 65.0
	_mirror_sun.shadow_bias = 0.05
	_mirror_sun.shadow_normal_bias = 1.5
	_mirror_sun.shadow_enabled = true
	_mirror_sun.light_volumetric_fog_energy = 0.0
	add_child(_mirror_sun)

## Share of open sky around a point. Beams of light only stand out where it is low.
func openness(at: Vector3) -> float:
	var span := _vec(_light.size)
	var cell := ((at - _vec(_light.origin)) / _vec(_light.spacing)).floor()
	if cell.x < 0 or cell.y < 0 or cell.z < 0 or cell.x >= span.x or cell.y >= span.y * 0.5 or cell.z >= span.z:
		return 1.0
	return _open.decode_float(4 * int(cell.x + span.x * (cell.y + span.y * 0.5 * cell.z)))

func _ready() -> void:
	if _hdr: # Menus pause the game and still move the camera.
		get_tree().process_frame.connect(func() -> void: follow(get_process_delta_time()))

func _exit_tree() -> void:
	_dressed.clear() # Static, so it would outlive the renderer.

func follow(dt: float) -> void:
	if _light.is_empty():
		return
	var camera := get_viewport().get_camera_3d()
	if not camera:
		return
	camera.cull_mask &= ~MIRROR_LIGHT
	if camera.global_position.distance_squared_to(_eye) > 25.0:
		_film.snap = 3 # A respawn or a new view, not a step: meter the light at once.
	_eye = camera.global_position
	if _eye.distance_squared_to(_lit_from) > 1.0:
		_lit_from = _eye
		_live.follow(_eye)
	var open := openness(_eye)
	var closed := 1.0 - minf(1.0, open * 2.0)
	var blend := 1.0 if _film.snap > 0 else minf(1.0, dt * 2.0)
	_indoors = lerpf(_indoors, closed, blend)
	_film.fog.z = lerpf(_film.fog.z, lerpf(30.0, 14.0, smoothstep(0.12, 0.45, open)), blend)
	# The two phase functions and strengths of the shafts in src/render/post.js, fitted to Godot's fog.
	_env.volumetric_fog_anisotropy = lerpf(0.64, 0.28, _indoors)
	_sun.light_volumetric_fog_energy = lerpf(0.33, 2.2, _indoors)

## Give imported surfaces the light of their place. Unlit, glowing and see-through ones stay as they are.
static func dress(root: Node) -> void:
	if RenderingServer.get_current_rendering_method() != "forward_plus":
		return
	for node in root.find_children("*", "MeshInstance3D", true, false):
		if node.material_override is BaseMaterial3D:
			node.material_override = _daylit(node.material_override)
		if node.mesh and not node.material_override:
			for i in node.mesh.get_surface_count():
				var own: Material = node.get_active_material(i)
				if own is BaseMaterial3D and _daylit(own) != own:
					node.set_surface_override_material(i, _daylit(own))
	for node in root.find_children("*", "MultiMeshInstance3D", true, false):
		var mesh: Mesh = node.multimesh.mesh
		if not node.material_override and mesh and mesh.get_surface_count() == 1 and mesh.surface_get_material(0) is BaseMaterial3D:
			var own := _daylit(mesh.surface_get_material(0))
			if own is ShaderMaterial:
				node.material_override = own

static func _daylit(source: BaseMaterial3D) -> Material:
	if source.shading_mode == BaseMaterial3D.SHADING_MODE_UNSHADED or source.emission_enabled:
		return source
	var glass := source.transparency == BaseMaterial3D.TRANSPARENCY_ALPHA
	if source.transparency != BaseMaterial3D.TRANSPARENCY_DISABLED and not glass:
		return source
	if _dressed.has(source):
		return _dressed[source]
	var key := "shader %s %d" % [glass, source.cull_mode]
	if not _dressed.has(key):
		var shader: Shader = preload("res://world/object.gdshader").duplicate()
		var code := shader.code.replace("cull_back", ["cull_back", "cull_front", "cull_disabled"][source.cull_mode])
		shader.code = code.replace("shader_type spatial;", "shader_type spatial;\n#define GLASS") if glass else code
		_dressed[key] = shader
	var mat := ShaderMaterial.new()
	mat.shader = _dressed[key]
	mat.set_shader_parameter("tint", source.albedo_color)
	mat.set_shader_parameter("opacity", source.albedo_color.a)
	mat.set_shader_parameter("coating", Vector2(source.roughness, source.metallic))
	mat.set_shader_parameter("vertex_paint", (2 if source.vertex_color_is_srgb else 1) if source.vertex_color_use_as_albedo else 0)
	for row in [["paint", source.albedo_texture], ["rough_map", source.roughness_texture], ["metal_map", source.metallic_texture],
			["normals", source.normal_texture if source.normal_enabled else null], ["ao_map", source.ao_texture if source.ao_enabled else null]]:
		if row[1]:
			mat.set_shader_parameter(row[0], row[1])
	_dressed[source] = mat
	return mat
