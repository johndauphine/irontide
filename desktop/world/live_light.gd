extends RefCounted
## Real lamps at dusk for the desktop's Ultra preset. Start the game with `-- --no-live-light` to compare without them.
##
## Without them, the light of the lamps is a coarse volume copied from the browser (day_lamps in
## daylight.gdshaderinc). That volume shines through walls, casts no shadows and makes no highlights.
## With them, the fixtures near the camera are real lights, and the nearest ones cast shadows.
## The afternoon, the other presets and the Compatibility renderer are unchanged.
##
## Tried and left out, because each looked worse than the baked light it replaced or added to:
## SDFGI (darker rooms, bright leaks along walls), SSIL (darker shadows in the afternoon) and a grid of
## reflection probes (darker shaded surfaces). The last two together took 600 MiB more video memory.

## The volume and the real lights must not add up. This share of the volume remains as scattered light.
const FILL := 0.6
## Fixtures that cast shadows at the same time. Each draws the level around it into six pictures.
const SHADOWED := 3

var _lamps: Array[OmniLight3D] = []
var _active := false
var _shadowed := SHADOWED

func setup(lamps: Array[OmniLight3D]) -> void:
	_lamps = lamps
	for argument in OS.get_cmdline_user_args(): # To measure the cost: --lamp-shadows=0
		if argument.begins_with("--lamp-shadows="):
			_shadowed = maxi(0, argument.get_slice("=", 1).to_int())

## Follow the preset and return whether the lamps are lit. Any preset but Ultra restores the volume.
func apply(ultra: bool) -> bool:
	_active = ultra and "--no-live-light" not in OS.get_cmdline_user_args()
	RenderingServer.global_shader_parameter_set("day_lamp_fill", FILL if _active else 1.0)
	return _active

## Move the shadows to the fixtures nearest to the camera. Called when it has gone a metre.
func follow(eye: Vector3) -> void:
	if not _active:
		return
	var near := _lamps.duplicate()
	near.sort_custom(func(a: OmniLight3D, b: OmniLight3D) -> bool:
		return a.global_position.distance_squared_to(eye) < b.global_position.distance_squared_to(eye))
	for i in near.size():
		near[i].shadow_enabled = i < _shadowed
