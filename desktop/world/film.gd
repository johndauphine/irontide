extends CompositorEffect
## Runs film.glsl after the last transparent object, before bloom and the tone curve.
var fog := Vector4(0.0046, 1.0 / 22.0, 14.0, 0.0)
var fog_colour := Vector3.ZERO
var fog_sun := Vector3.ZERO
var sun := Vector3.UP
var key := 1.0
var snap := 3
var _device: RenderingDevice
var _shader: RID
var _pipeline: RID
var _sampler: RID
var _meter: RID
var _frame: RID
var _ticks := 0

func _init() -> void:
	effect_callback_type = EFFECT_CALLBACK_TYPE_POST_TRANSPARENT
	access_resolved_color = true
	access_resolved_depth = true
	RenderingServer.call_on_render_thread(_prepare)

func _prepare() -> void:
	_device = RenderingServer.get_rendering_device()
	if not _device:
		return
	_shader = _device.shader_create_from_spirv(preload("res://world/film.glsl").get_spirv())
	_pipeline = _device.compute_pipeline_create(_shader)
	_sampler = _device.sampler_create(RDSamplerState.new())
	_meter = _device.storage_buffer_create(4, PackedFloat32Array([0.0]).to_byte_array())
	_frame = _device.uniform_buffer_create(160)

func _notification(what: int) -> void:
	if what == NOTIFICATION_PREDELETE and _device:
		for rid in [_shader, _sampler, _meter, _frame]:
			if rid.is_valid():
				_device.free_rid(rid)

static func _uniform(type: int, slot: int, ids: Array) -> RDUniform:
	var result := RDUniform.new()
	result.uniform_type = type
	result.binding = slot
	for id in ids:
		result.add_id(id)
	return result

func _render_callback(_type: int, data: RenderData) -> void:
	var buffers := data.get_render_scene_buffers() as RenderSceneBuffersRD
	var scene := data.get_render_scene_data()
	if not _pipeline.is_valid() or not buffers or not scene:
		return
	var size := buffers.get_internal_size()
	if size.x < 1 or size.y < 1:
		return
	var now := Time.get_ticks_usec()
	var dt := clampf((now - _ticks) / 1000000.0, 0.0, 0.1)
	_ticks = now
	var lens := scene.get_cam_projection()
	var at := scene.get_cam_transform()
	var b := at.basis
	var values := PackedFloat32Array([
		b.x.x,b.x.y,b.x.z,0, b.y.x,b.y.y,b.y.z,0, b.z.x,b.z.y,b.z.z,0, at.origin.x,at.origin.y,at.origin.z,1,
		1.0/absf(lens.x.x),1.0/absf(lens.y.y),lens.z.z,lens.w.z,
		fog.x,fog.y,fog.z,fog.w, fog_colour.x,fog_colour.y,fog_colour.z,0, fog_sun.x,fog_sun.y,fog_sun.z,0,
		sun.x,sun.y,sun.z,0, 1.0-exp(-dt*1.1),key,1.0 if snap > 0 else 0.0,0])
	snap = maxi(snap - 1, 0)
	_device.buffer_update(_frame, 0, 160, values.to_byte_array())
	var uniforms: Array[RDUniform] = [
		_uniform(RenderingDevice.UNIFORM_TYPE_IMAGE, 0, [buffers.get_color_layer(0)]),
		_uniform(RenderingDevice.UNIFORM_TYPE_SAMPLER_WITH_TEXTURE, 1, [_sampler, buffers.get_depth_layer(0)]),
		_uniform(RenderingDevice.UNIFORM_TYPE_STORAGE_BUFFER, 2, [_meter]),
		_uniform(RenderingDevice.UNIFORM_TYPE_UNIFORM_BUFFER, 3, [_frame])]
	var bound := UniformSetCacheRD.get_cache(_shader, 0, uniforms)
	var list := _device.compute_list_begin()
	_device.compute_list_bind_compute_pipeline(list, _pipeline)
	_device.compute_list_bind_uniform_set(list, bound, 0)
	for mode in 2:
		var push := PackedInt32Array([size.x, size.y, mode, 0]).to_byte_array()
		_device.compute_list_set_push_constant(list, push, 16)
		if mode == 0:
			_device.compute_list_dispatch(list, 1, 1, 1)
			_device.compute_list_add_barrier(list)
		else:
			_device.compute_list_dispatch(list, ceili(size.x / 8.0), ceili(size.y / 8.0), 1)
	_device.compute_list_end()
