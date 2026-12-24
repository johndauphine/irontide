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
var _materials: Dictionary = {}
var _images: Dictionary = {}
var _maps: Dictionary = {}
var _texture_info: Dictionary
var _reduced: bool
var _sky := ShaderMaterial.new()
var _env := Environment.new()
var _hdr := RenderingServer.get_current_rendering_method() == "forward_plus"
var _sun := DirectionalLight3D.new()
var _night := Node3D.new()
var _direction: Vector3
var _small: Array[GeometryInstance3D] = []
var _groups: Array[GeometryInstance3D] = []
var _lamps: Array[OmniLight3D] = []

func build(dusk: bool, quality: int) -> void:
	var index: Dictionary = JSON.parse_string(FileAccess.get_file_as_string(DATA + "world.json"))
	var file := FileAccess.open(DATA + "world.bin", FileAccess.READ)
	_direction = _vec(index.sun)
	add_child(_night)
	_night.name = "NightFittings"
	_texture_info = index.textures
	_load_maps(file, quality == 0)
	for key in index.images:
		var image := Image.new()
		var error := image.load_webp_from_buffer(_bytes(file, index.images[key]))
		if error != OK:
			push_error("Saltworks could not decode " + key)
		if key == "noise":
			image.generate_mipmaps()
		_images[key] = ImageTexture.create_from_image(image)
	_prepare_materials(index)
	_build_cells(file, index)
	_build_collision(file, index)
	_build_sky()
	_build_lamps(index.fixtures)
	add_child(props)
	props.setup(index.get("dynamic", []), _groups, _build_contacts(index.contacts))
	file.close()
	add_child(_air)
	_air.build(_sun)
	set_dusk(dusk)
	set_quality(quality)

static func _vec(v: Array) -> Vector3:
	return Vector3(v[0], v[1], v[2])

static func _bytes(file: FileAccess, span: Array) -> PackedByteArray:
	file.seek(int(span[0]))
	return file.get_buffer(int(span[1]))

# The Performance preset skips mip zero in the file, before any CPU copy or
# GPU upload. A live preset switch restores the full chain from disk.
func _load_maps(file: FileAccess, reduced: bool) -> void:
	_reduced = reduced
	for key in _texture_info:
		_maps[key] = _texture_array(file, _texture_info[key], reduced)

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
	var glass := StandardMaterial3D.new()
	glass.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
	glass.albedo_color = Color(0.22, 0.26, 0.25, 0.38)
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
	add_child(atmosphere)
	add_child(_sun)
	_sun.directional_shadow_pancake_size = 65.0
	_sun.shadow_bias = 0.028
	_sun.shadow_normal_bias = 0.95
	_sun.directional_shadow_blend_splits = true
	var water := MeshInstance3D.new()
	var plane := PlaneMesh.new()
	plane.size = Vector2(600, 300)
	var sea := ShaderMaterial.new()
	sea.shader = preload("res://world/channel.gdshader")
	sea.set_shader_parameter("grain", _images.noise)
	plane.material = sea
	water.mesh = plane
	water.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	water.position = Vector3(0,-2,194.9)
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
	if _reduced != (quality == 0):
		var file := FileAccess.open(DATA + "world.bin", FileAccess.READ)
		_load_maps(file, quality == 0)
		file.close()
		_bind_maps()
	_air.set_quality(quality)
	_sun.shadow_enabled = quality > 0
	_sun.shadow_blur = 1.35 if quality == 2 else 1.0
	_sun.directional_shadow_split_1 = 0.115 if quality == 2 else 0.33
	_sun.directional_shadow_split_2 = 0.28
	_sun.directional_shadow_split_3 = 0.58
	_sun.directional_shadow_mode = DirectionalLight3D.SHADOW_PARALLEL_4_SPLITS if quality == 2 else DirectionalLight3D.SHADOW_PARALLEL_2_SPLITS
	_sun.directional_shadow_max_distance = 65.0 if quality == 2 else 40.0
	if _hdr:
		_forward_light(quality)
	for key in SHADERS:
		_materials[key].set_shader_parameter("quality", quality)
	for item in _groups:
		item.lod_bias = [0.48, 1.0, 1.6][quality]
	for item in _small:
		item.visibility_range_end = [16.0, 30.0, 48.0][quality]
		item.visibility_range_end_margin = 2.0
		item.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_ON if quality == 2 else GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	for light in _lamps:
		light.visible = quality > 0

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
		_sun.light_energy = 1.98 if dusk else 3.35
		_sun.light_color = Color("ffae74") if dusk else Color("ffe2ba")
		_env.ambient_light_color = Color("8eaed4") if dusk else Color("e0e7f3")
		_env.ambient_light_energy = 0.48 if dusk else 0.40
		_env.fog_density = 0.0035 if dusk else 0.00092
		_sky.set_shader_parameter("linear_light",true)
	_air.set_dusk(dusk)
	_sky.set_shader_parameter("direction", direction)
	_sky.set_shader_parameter("dusk", dusk)
	_night.visible = dusk
	for key in SHADERS:
		_materials[key].set_shader_parameter("dusk", dusk)
		_materials[key].set_shader_parameter("sun_axis",direction)

# The high-end renderer resolves in HDR. Set the indoor and outdoor
# contrast in linear light before the final display-space grade.
func _forward_light(quality: int) -> void:
	var high := quality == 2
	RenderingServer.directional_soft_shadow_filter_set_quality(
		RenderingServer.SHADOW_QUALITY_SOFT_HIGH if high else RenderingServer.SHADOW_QUALITY_SOFT_LOW)
	# Filter the cascade edges without stochastic PCSS grain around moving targets.
	_sun.light_angular_distance = 0.0
	_sun.shadow_blur = 1.34 if high else 0.95
	_env.tonemap_mode = Environment.TONE_MAPPER_ACES
	_env.tonemap_white = 5.5
	_env.tonemap_exposure = 1.05
	_env.ssao_enabled = quality > 0
	_env.ssao_radius = 0.69
	_env.ssao_intensity = 1.3
	_env.ssao_power = 1.45
	_env.ssao_detail = 0.5
	_env.ssao_light_affect = 0.16
	_env.ssao_sharpness = 0.92
	_env.ssil_enabled = high
	_env.ssil_radius = 2.8
	_env.ssil_intensity = 0.72
	_env.ssil_normal_rejection = 1.0
	_env.ssr_enabled = high
	_env.ssr_max_steps = 64
	_env.ssr_depth_tolerance = 0.15
	_env.glow_enabled = quality > 0
	_env.glow_normalized = true
	_env.glow_intensity = 0.32
	_env.glow_hdr_threshold = 1.15
	_env.glow_hdr_scale = 1.25
	_env.glow_bloom = 0.0
	_env.glow_blend_mode = Environment.GLOW_BLEND_MODE_ADDITIVE
