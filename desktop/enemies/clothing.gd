extends RefCounted
## The same atlas, normal, ORM texture and weave are shared by all instances
## of a look, including the optional third-person operator.

static var _materials := {}
static var _weave: ImageTexture

static func apply(model: Node3D, cloth: Array, tile: String) -> void:
	var mesh := model.find_child("Uniform", true, false) as MeshInstance3D
	if not mesh:
		return
	if not _weave:
		var image := Image.create_from_data(128, 128, false, Image.FORMAT_RGB8, Marshalls.base64_to_raw(tile))
		image.generate_mipmaps()
		_weave = ImageTexture.create_from_image(image)
	for surface in mesh.mesh.get_surface_count():
		var source := mesh.mesh.surface_get_material(surface) as StandardMaterial3D
		if not source:
			continue
		var key := source.resource_name
		if not _materials.has(key):
			var fabric := ShaderMaterial.new()
			fabric.shader = preload("res://enemies/cloth.gdshader")
			var repeat_count: Array = cloth[0 if key.ends_with("_body") else 1]
			fabric.set_shader_parameter("repeats", Vector2(repeat_count[0], repeat_count[1]))
			fabric.set_shader_parameter("paint", source.albedo_texture)
			fabric.set_shader_parameter("normals", source.normal_texture)
			fabric.set_shader_parameter("orm", source.roughness_texture)
			fabric.set_shader_parameter("weave", _weave)
			_materials[key] = fabric
		mesh.set_surface_override_material(surface, _materials[key])
