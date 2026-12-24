extends RefCounted

## The merged, procedurally modelled fittings from the web game.
## Only the parked cars replace an existing model. Keep their collision
## and ground contact stamps, as in VehicleDetail.js.
const DATA := "res://data/world/details.bin"
const FINISHES := ["yard", "steel", "market", "vehicle", "lamp", "stencil"]
var parked := PackedVector3Array()

func build(parent: Node3D, night: Node3D, grain: Texture2D) -> void:
	var file := FileAccess.open(DATA, FileAccess.READ)
	if not file:
		push_warning("Missing Saltworks hardware. Run desktop/tools/details.mjs to generate it.")
		return
	var size := file.get_32()
	var header: Dictionary = JSON.parse_string(file.get_buffer(size).get_string_from_utf8())
	for row in header.parked:
		parked.append(Vector3(row[0], row[1], row[2]))
	for item in header.meshes:
		var fixture := MeshInstance3D.new()
		fixture.name = item.name
		fixture.mesh = _mesh(file, item)
		fixture.material_override = _material(file, item, grain)
		if not item.shadow:
			fixture.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
		var owner_node := night if item.finish == "lamp" else parent
		owner_node.add_child(fixture)
	if file.get_position() != file.get_length():
		push_error("Wrong Saltworks details.bin layout")
	file.close()

func exclude_parked(buffer: PackedFloat32Array) -> PackedFloat32Array:
	# Preserve all group and instance indices used by the dynamic prop system.
	# Collapse just the basis of the replaced car's 3x4 transform.
	for start in range(0, buffer.size(), 16):
		var position := Vector3(buffer[start+3], buffer[start+7], buffer[start+11])
		if position in parked:
			for row in 3:
				for col in 3:
					buffer[start + 4*row + col] = 0.0
	return buffer

static func _mesh(file: FileAccess, item: Dictionary) -> ArrayMesh:
	var count := int(item.count)
	var arrays := []
	arrays.resize(Mesh.ARRAY_MAX)
	arrays[Mesh.ARRAY_VERTEX] = file.get_buffer(count * 12).to_vector3_array()
	arrays[Mesh.ARRAY_NORMAL] = file.get_buffer(count * 12).to_vector3_array()
	arrays[Mesh.ARRAY_COLOR] = file.get_buffer(count * 16).to_color_array()
	arrays[Mesh.ARRAY_TEX_UV] = file.get_buffer(count * 8).to_vector2_array()
	if item.coating:
		arrays[Mesh.ARRAY_TEX_UV2] = file.get_buffer(count * 8).to_vector2_array()
	arrays[Mesh.ARRAY_INDEX] = file.get_buffer(int(item.indices) * 4).to_int32_array()
	var result := ArrayMesh.new()
	result.add_surface_from_arrays(Mesh.PRIMITIVE_TRIANGLES, arrays)
	return result

static func _material(file: FileAccess, item: Dictionary, grain: Texture2D) -> ShaderMaterial:
	var mat := ShaderMaterial.new()
	mat.shader = preload("res://world/details.gdshader")
	mat.set_shader_parameter("finish", FINISHES.find(item.finish))
	mat.set_shader_parameter("grain", grain)
	mat.set_shader_parameter("tint", Vector3(item.tint[0], item.tint[1], item.tint[2]))
	mat.set_shader_parameter("coating", Vector2(item.roughness, item.metalness))
	mat.set_shader_parameter("cutoff", item.alphaTest)
	if item.png > 0:
		var image := Image.new()
		if image.load_png_from_buffer(file.get_buffer(int(item.png))) != OK:
			push_error("Saltworks paint decoding failed for " + item.name)
		else:
			image.generate_mipmaps()
			mat.set_shader_parameter("paint", ImageTexture.create_from_image(image))
	return mat
