extends SubViewport
## Draws the level as the puddles see it: from an eye mirrored in the paving, y = 0.
## Everything on layer 19 (paving and water) stays out. Shaders recognise this view by the
## missing layer 20 and lift whatever reaches below the paving, which has no clip plane here.
const PAVING := 1 << 18
const MIRROR_BLIND := PAVING | 1 << 19
const MOST := 1080 # Lines. Ripples hide anything finer.
var materials: Array[ShaderMaterial] = []
var level := 0 # Lines of the picture as a share of the window, 0 switches it off.
var share := 0.6
var _eye := Camera3D.new()

func build(environment: Environment, surfaces: Array[ShaderMaterial]) -> void:
	materials = surfaces
	use_hdr_2d = true
	positional_shadow_atlas_size = 0
	handle_input_locally = false
	gui_disable_input = true
	mesh_lod_threshold = 3.0
	render_target_update_mode = SubViewport.UPDATE_DISABLED
	var plain := environment.duplicate() as Environment
	plain.tonemap_mode = Environment.TONE_MAPPER_LINEAR
	plain.tonemap_exposure = 1.0
	for effect in ["ssao", "ssil", "ssr", "glow", "fog", "volumetric_fog"]:
		plain.set(effect + "_enabled", false)
	_eye.environment = plain
	_eye.compositor = Compositor.new()
	_eye.cull_mask = 0xFFFFF & ~MIRROR_BLIND
	add_child(_eye)
	_eye.current = true
	process_mode = Node.PROCESS_MODE_ALWAYS
	process_priority = 100 # After the player's camera has moved.
	for mat in materials:
		mat.set_shader_parameter("mirror", get_texture())

func _process(_dt: float) -> void:
	var window := get_parent().get_viewport() as Viewport
	var camera := window.get_camera_3d()
	var seen := level > 0 and camera != null and camera.global_position.y > 0.09
	if seen:
		seen = -camera.global_basis.z.y < sin(deg_to_rad(camera.fov * 0.5))
	render_target_update_mode = SubViewport.UPDATE_ALWAYS if seen else SubViewport.UPDATE_DISABLED
	if not seen:
		for mat in materials:
			mat.set_shader_parameter("mirror_gain", 0.0)
		return
	var full := window.get_visible_rect().size
	if window is Window:
		full = Vector2((window as Window).size)
	var lines := clampi(roundi(full.y * share), 180, MOST)
	var wanted := Vector2i(roundi(lines * full.x / full.y), lines)
	if size != wanted:
		size = wanted
	var flip := Vector3(1, -1, 1)
	var at := camera.global_position * flip
	var ahead := -camera.global_basis.z * flip
	_eye.look_at_from_position(at, at + ahead, camera.global_basis.y * flip)
	_eye.fov = minf(130.0, camera.fov + 10.0)
	_eye.near = 0.05
	_eye.far = camera.far
	var lens := Projection.create_perspective(_eye.fov, float(wanted.x) / wanted.y, _eye.near, _eye.far)
	var matrix := lens * Projection(_eye.global_transform.affine_inverse())
	for mat in materials:
		mat.set_shader_parameter("mirror_projection", matrix)
		mat.set_shader_parameter("mirror_gain", 1.0)
