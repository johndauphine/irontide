extends RefCounted
## The same atlas, normal, ORM texture and weave are shared by all instances
## of a look, including the optional third-person operator.

static var _materials := {}
static var _weave: ImageTexture
static var _grime: ImageTexture

static func apply(model: Node3D, tile: String) -> void:
	var mesh := model.find_child("Uniform", true, false) as MeshInstance3D
	if not mesh:
		return
	if not _weave:
		var image := Image.create_from_data(128, 128, false, Image.FORMAT_RGB8, Marshalls.base64_to_raw(tile))
		image.generate_mipmaps()
		_weave = ImageTexture.create_from_image(image)
		var noise := FastNoiseLite.new()
		noise.seed = 5
		noise.frequency = 0.02
		noise.fractal_octaves = 5
		var stains := noise.get_seamless_image(256, 256)
		stains.generate_mipmaps()
		_grime = ImageTexture.create_from_image(stains)
	for surface in mesh.mesh.get_surface_count():
		var source := mesh.mesh.surface_get_material(surface) as StandardMaterial3D
		if not source:
			continue
		var key := source.resource_name
		if not _materials.has(key):
			var fabric := ShaderMaterial.new()
			fabric.shader = preload("res://enemies/cloth.gdshader")
			fabric.set_shader_parameter("leather", key.ends_with("_gear"))
			fabric.set_shader_parameter("grime", _grime)
			fabric.set_shader_parameter("paint", source.albedo_texture)
			fabric.set_shader_parameter("normals", source.normal_texture)
			fabric.set_shader_parameter("orm", source.roughness_texture)
			fabric.set_shader_parameter("weave", _weave)
			_materials[key] = fabric
		mesh.set_surface_override_material(surface, _materials[key])
