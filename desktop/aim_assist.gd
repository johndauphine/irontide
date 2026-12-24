extends RefCounted
## Native counterpart of src/player/AimAssist.js. The best chest inside the
## angular zone slows stick input. Only relative sideways motion contributes
## to follow, so a still stick and a stationary player cannot turn the view.

const RANGE := 45.0
const SIZE := 0.85
const MIN_ANGLE := 0.018
const MAX_ANGLE := 0.13
const SLOWDOWN := 0.45
const FOLLOW := 0.4
const CHEST := 0.8
const SIGHT_EVERY := 0.12

var slow := 1.0
var yaw := 0.0
var _target_id := 0
var _visible := false
var _sight_age := 0.0

func reset() -> void:
	slow = 1.0
	yaw = 0.0
	_target_id = 0
	_visible = false
	_sight_age = 0.0

func update(dt: float, player, squad, moving := false) -> void:
	var pad = player.pad
	if not pad or not pad.using_pad or not pad.aim_assist or not squad or squad.alive.is_empty():
		reset()
		return
	slow = 1.0
	yaw = 0.0
	# Over the shoulder the reticle originates at the camera, but the
	# shooter's eye must still have a clear line through walls and smoke.
	var origin: Vector3 = player.camera.global_position if player.third_person else player.eye
	var best: CharacterBody3D
	var closeness := 0.0
	var chest := Vector3.ZERO
	for enemy in squad.alive:
		if enemy.health <= 0:
			continue
		var point: Vector3 = enemy.global_position
		point.y = lerpf(point.y, enemy._head.y, CHEST)
		var delta := point - origin
		var flat := Vector2(delta.x, delta.z).length()
		var distance := delta.length()
		if distance > RANGE or flat < 0.5:
			continue
		var zone := clampf(atan(SIZE / distance), MIN_ANGLE, MAX_ANGLE)
		var turn := wrapf(atan2(-delta.x, -delta.z) - player.yaw, -PI, PI)
		var miss := Vector2(turn, atan2(delta.y, flat) - player.pitch).length()
		var near := 1.0 - miss / zone
		if near > closeness:
			best = enemy
			closeness = near
			chest = point
	if not best:
		reset()
		return
	_sight_age += dt
	if best.get_instance_id() != _target_id or _sight_age > SIGHT_EVERY:
		_target_id = best.get_instance_id()
		_sight_age = 0.0
		_visible = squad.sees(player.eye, chest)
	if not _visible:
		return
	slow = 1.0 - SLOWDOWN * closeness
	if not moving and pad.move == Vector2.ZERO and pad.look == Vector2.ZERO:
		return
	var relative: Vector3 = best.velocity - player.velocity
	var aim := chest - origin
	yaw = (relative.x * aim.z - aim.x * relative.z) / (aim.x * aim.x + aim.z * aim.z) * FOLLOW * closeness * dt
