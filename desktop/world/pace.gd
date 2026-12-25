extends Node
## Holds 60 frames a second on High and Ultra, as src/render/resolution.js does in the browser: when the
## graphics chip needs too long, the 3D picture gets a few pixels less. Menus and text keep every pixel.
const LEAST := 0.6
const STEP := 0.05
const SLOW := 15.4 # Milliseconds. A frame at 60 Hz has 16.7, and the rest of the system needs some.
const AIM := 14.4
const FAST := 12.4
var mirror: SubViewport
var full := 1.0 # The preset's own scale.
var scale := 1.0
var active := false
var _load := 0.0
var _late := 0
var _early := 0

func _ready() -> void:
	process_mode = Node.PROCESS_MODE_ALWAYS

func start(share: float, on: bool) -> void:
	if not on or not active or share != full: scale = share
	active = on
	full = share
	_load = 0.0
	_late = 0
	_early = 0
	for view in [get_viewport(), mirror]:
		if view: RenderingServer.viewport_set_measure_render_time(view.get_viewport_rid(), on)
	_apply()

func _apply() -> void:
	var viewport := get_viewport()
	viewport.scaling_3d_mode = Viewport.SCALING_3D_MODE_FSR if active and scale < 1.0 else Viewport.SCALING_3D_MODE_BILINEAR
	viewport.scaling_3d_scale = scale

func _process(_dt: float) -> void:
	if not active: return
	var spent := RenderingServer.viewport_get_measured_render_time_gpu(get_viewport().get_viewport_rid())
	if mirror and mirror.render_target_update_mode != SubViewport.UPDATE_DISABLED:
		spent += RenderingServer.viewport_get_measured_render_time_gpu(mirror.get_viewport_rid())
	if spent <= 0.0: return
	_load = lerpf(_load, spent, 0.25) if _load > 0.0 else spent
	_late = _late + 1 if _load > SLOW else 0
	_early = _early + 1 if _load < FAST else 0
	var next := scale
	if _late > 6: # Straight to the size that fits. Pixels grow with the square.
		next = floorf(scale * sqrt(AIM / _load) / STEP + 0.01) * STEP
	elif _early > 90:
		next = scale + STEP
	else:
		return
	next = clampf(next, minf(LEAST, full), full)
	_late = 0
	_early = 0
	if is_equal_approx(next, scale): return
	scale = next
	_load = 0.0
	_apply()
