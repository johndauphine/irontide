extends Control
## The in-game display of the browser: compass, map, objective, weapon, health,
## crosshair, marks in the world and messages. Sizes and times come from
## src/ui/ui.css, src/ui/Hud.js, src/ui/Minimap.js and src/ui/Wayfinding.js.
## Everything is drawn anew each frame from the state of the game.

const Kit := preload("res://ui/kit.gd")
const MODES := {"auto": "Auto", "semi": "Semi", "single": "Semi", "burst": "Burst", "pump": "Pump", "bolt": "Bolt"}
const CARDINALS := {0: "N", 45: "NE", 90: "E", 135: "SE", 180: "S", 225: "SW", 270: "W", 315: "NW"}
const REM_PER_DEGREE := 0.19
const METRES_ACROSS := 46.0
const MAP := 14.5
const MAP_CENTRE := Vector2(0.5, 0.62)
const AIM_RANGE := 90.0
const SHOT_SECONDS := 2.2
const NAME := "Tidewater 1"

var game
var kit: Kit
var player
var weapon
var mission
var now := 0.0
## 0 hidden, 1 shown. The display fades like the page.
var level := 0.0
var brief_lines: PackedStringArray
var brief_time := -1.0
var _brief_level := 0.0
var _map := Control.new()
var _plan: Texture2D
var _bounds: Dictionary
var _blood: Texture2D
var _scrims := {}
var _glow: Texture2D
var _heading := 0.0
var _here := Vector3.ZERO
var _shots := []
var _hits := []
var _arcs := []
var _feed := []
var _notes := []
var _reasons := []
var _sum := 0
var _sum_time := -99.0
var _banner := {}
var _radio := []
var _radio_now := {}
var _radio_until := -99.0
var _seen := {}
var _hurt := 0.0
var _fill := 1.0
var _ghost := 1.0
var _ghost_wait := 0.0
var _gap := 0.0
var _hot := false
var _aim_check := 0.0
var _objective := ["", 0.0]
var _aiming := 0.0
var _frames := 0
var _frame_time := 0.0
var _rate := 0
var _most_grenades := 2

func setup(owner_ui) -> void:
	game = owner_ui.game
	kit = owner_ui.kit
	player = game.player
	weapon = game.arsenal
	mission = game.mission
	mouse_filter = MOUSE_FILTER_IGNORE
	set_anchors_and_offsets_preset(PRESET_FULL_RECT)
	_plan = load(Kit.DATA + "minimap.png")
	_blood = load(Kit.DATA + "blood.png")
	_bounds = kit.source.map
	_map.clip_contents = true
	_map.mouse_filter = MOUSE_FILTER_IGNORE
	add_child(_map)
	_map.draw.connect(_draw_map)
	for spec in [["tl", 0.62, 0.32, Vector2.ZERO], ["br", 0.74, 0.44, Vector2.ONE], ["bl", 0.72, 0.42, Vector2(0, 1)], ["top", 0.6, 0.34, Vector2(0.5, 0)]]:
		var from: Vector2 = spec[3]
		var to := Vector2(0.0, from.y) if from.x > 0.0 else Vector2(1.0, from.y)
		_scrims[spec[0]] = Kit.gradient([[0, Color(Kit.SHADE, spec[1])], [0.5, Color(Kit.SHADE, spec[2])], [1, Color(Kit.SHADE, 0)]], true, from, to, Vector2i(128, 128))
	_glow = Kit.gradient([[0, Color.WHITE], [0.55, Color(1, 1, 1, 0.62)], [1, Color(1, 1, 1, 0)]], true, Vector2(0.5, 0.5), Vector2(1, 0.5), Vector2i(128, 128))
	game.squad.fired.connect(func(_kind, at): shot(at))
	game.squad.struck.connect(func(head): hit_mark("head" if head else "normal"))

# ---------- events ----------

## Forget everything transient when a mission starts, restarts or ends.
func reset() -> void:
	for list in [_shots, _hits, _arcs, _feed, _notes, _reasons, _radio]:
		list.clear()
	_sum_time = -99.0
	_banner = {}
	_radio_now = {}
	_radio_until = -99.0
	_seen.clear()
	_hurt = 0.0
	_objective = ["", now]
	brief([])

func shot(at: Vector3) -> void:
	for entry in _shots:
		if now - entry.time < SHOT_SECONDS and entry.at.distance_squared_to(at) < 4.0:
			entry.at = at
			entry.time = now
			return
	_shots.append({"at": at, "time": now})
	if _shots.size() > 12:
		_shots.pop_front()

func hit_mark(kind: String) -> void:
	_hits = [{"kind": kind, "time": now}]

func damaged(amount: float, from: Vector3) -> void:
	_hurt = minf(1.0, _hurt + amount / 45.0)
	var power := minf(1.0, 0.55 + amount / 60.0)
	for arc in _arcs:
		if arc.until > now and arc.from.distance_squared_to(from) < 4.0:
			arc.merge({"from": from, "until": now + 1.5, "power": power}, true)
			return
	_arcs.append({"from": from, "until": now + 1.5, "power": power})
	if _arcs.size() > 6:
		_arcs.pop_front()

## Points right of the aim point. Quick gains add up to one total.
func score(points: int, reason: String) -> void:
	if points == 0:
		return
	if now > _sum_time + 2.1:
		_sum = 0
	_sum += points
	_sum_time = now
	if reason != "":
		_push(_reasons, {"text": reason, "time": now}, 3)

func kill(kind: String, cause: String, headshot: bool) -> void:
	hit_mark("kill")
	_push(_feed, {"name": kit.source.foes.get(kind, kind.capitalize()), "gun": weapon.weapon_id, "cause": cause, "head": headshot, "time": now}, 5)

func notify(message: String) -> void:
	_push(_notes, {"text": message, "time": now}, 4)

func banner(big: String, small := "", danger := false, seconds := 3.4) -> void:
	_banner = {"big": big, "small": small, "danger": danger, "seconds": seconds, "time": now}

## Radio lines wait for each other, so that speech never overlaps.
func say(who: String, line: String, seconds := 0.0) -> void:
	_radio.append({"who": who, "text": line, "seconds": seconds if seconds > 0.0 else 2.0 + line.length() * 0.045})
	if _radio.size() > 4:
		_radio.pop_front()

## Letterbox with typed lines at the start of the mission. An empty list closes it.
func brief(lines: PackedStringArray) -> void:
	if not lines.is_empty():
		brief_lines = lines
		brief_time = 0.0
	else:
		brief_time = -1.0

func _push(list: Array, item: Dictionary, most: int) -> void:
	list.push_front(item)
	if list.size() > most:
		list.resize(most)

# ---------- per frame ----------

## `dt` stands still on the pause page, `real` never does: the display still fades away there.
func advance(dt: float, real: float, visible_now: bool) -> void:
	now += dt
	if brief_time >= 0.0:
		brief_time += dt
	_brief_level = move_toward(_brief_level, 1.0 if brief_time >= 0.0 else 0.0, dt / 0.5)
	level = move_toward(level, 1.0 if visible_now and brief_time < 0.0 else 0.0, real / 0.35)
	_frames += 1
	_frame_time += dt / maxf(0.01, Engine.time_scale)
	if _frame_time >= 0.5:
		_rate = roundi(_frames / _frame_time)
		_frames = 0
		_frame_time = 0.0
	if level > 0.0:
		_track(dt)
	_map.visible = level > 0.0
	visible = level > 0.0 or _brief_level > 0.0
	queue_redraw()
	_map.queue_redraw()

## Values that ease or need a ray, once per frame.
func _track(dt: float) -> void:
	var facing: Vector3 = -player.camera.global_basis.z
	_heading = atan2(facing.x, -facing.z)
	_here = player.rendered_feet if player.third_person else player.camera.global_position
	var ratio := clampf(player.health / player.tuning.HEALTH.max, 0.0, 1.0)
	_fill = move_toward(_fill, ratio, dt / 0.12)
	_ghost_wait = 0.25 if _fill > ratio else _ghost_wait - dt
	if _ghost < ratio:
		_ghost = ratio
	elif _ghost_wait <= 0.0:
		_ghost = lerpf(_ghost, ratio, 1.0 - exp(-7.0 * dt))
	_hurt = maxf(0.0, _hurt - dt * 0.9)
	_aiming = move_toward(_aiming, 1.0 if weapon.ads > 0.2 else 0.0, dt / 0.12)
	var low := _low()
	if low > 0.1:
		game.heartbeat(low, dt)
	_radio_step()
	_objective_step()
	_aim_step(dt)
	for id in _seen.keys():
		if _seen[id].frame < Engine.get_process_frames() - 2:
			_seen.erase(id)

func _low() -> float:
	var ratio: float = player.health / player.tuning.HEALTH.max
	return (0.45 - ratio) / 0.45 if ratio < 0.45 and player.health > 0.0 else 0.0

func _radio_step() -> void:
	if now < _radio_until + 0.3 or _radio.is_empty():
		return
	_radio_now = _radio.pop_front()
	_radio_now.time = now
	_radio_until = now + _radio_now.seconds
	game.audio.play("squelch", -9)

func _objective_step() -> void:
	if _objective[0] != mission.objective:
		_objective = [mission.objective, now]

## Open the crosshair with the shot cone, and turn it red over a hostile ten times a second.
func _aim_step(dt: float) -> void:
	var half_height := tan(deg_to_rad(player.camera.fov) * 0.5)
	var pixels := tan(minf(0.25, weapon.spread)) / half_height * size.y * 0.5
	_gap = lerpf(_gap, maxf(0.55 * kit.rem, pixels + 0.31 * kit.rem), minf(1.0, dt * 24.0))
	_aim_check -= dt
	if _aim_check > 0.0:
		return
	_aim_check = 0.1
	var eye: Transform3D = player.aim_transform()
	var ray := -eye.basis.z
	var reach := AIM_RANGE
	var wall: Dictionary = player.get_world_3d().direct_space_state.intersect_ray(PhysicsRayQueryParameters3D.create(eye.origin, eye.origin + ray * reach, 1 | 8))
	if not wall.is_empty():
		reach = eye.origin.distance_to(wall.position)
	var target: Dictionary = game.squad.raycast_soldiers(eye.origin, ray, reach)
	_hot = not target.is_empty() and not _smoked(eye.origin, target.position)

func _smoked(from: Vector3, to: Vector3) -> bool:
	for cloud in get_tree().get_nodes_in_group("smoke_cloud"):
		if Geometry3D.get_closest_point_to_segment(cloud.global_position, from, to).distance_to(cloud.global_position) < cloud.get_meta("radius"):
			return true
	return false

## Piecewise linear keyframes: [[offset, value], ...].
static func _keys(t: float, frames: Array) -> float:
	for i in range(1, frames.size()):
		if t <= frames[i][0]:
			return lerpf(frames[i - 1][1], frames[i][1], inverse_lerp(frames[i - 1][0], frames[i][0], t))
	return frames[-1][1]

## `ease-out` of CSS, close enough for a fade.
static func _soft(t: float) -> float:
	return 1.0 - pow(1.0 - clampf(t, 0.0, 1.0), 1.65)

# ---------- drawing ----------

## Ultrawide screens keep the display within reach of the eye.
func _safe() -> Rect2:
	var wide := minf(size.x - 5.2 * kit.rem, 2.0 * size.y)
	return Rect2((size.x - wide) * 0.5, 2.4 * kit.rem, wide, size.y - 4.8 * kit.rem)

func _draw() -> void:
	kit.base = Transform2D.IDENTITY
	if level > 0.0:
		kit.alpha = level
		kit.shadow = "hud"
		_draw_scrims()
		_draw_blood()
		_draw_marks()
		var safe := _safe()
		_draw_compass(safe)
		_draw_map_frame(safe)
		_draw_objective(safe)
		_draw_weapon(safe)
		_draw_vitals(safe)
		_draw_feed(safe)
		_draw_notes(safe)
		_draw_centre()
		_draw_banner()
		_draw_radio()
		if game.stats_held():
			_draw_statistics(safe)
	if _brief_level > 0.0:
		_draw_brief()
	kit.base = Transform2D.IDENTITY
	kit.alpha = 1.0
	kit.shadow = ""

func _draw_scrims() -> void:
	var rem := kit.rem
	var inset := maxf(0.0, (size.x - 2.0 * size.y) * 0.5)
	kit.texture(self, _scrims.tl, Rect2(0, 0, 34.0 * rem + inset, 30.0 * rem))
	kit.texture(self, _scrims.br, Rect2(size.x - 44.0 * rem - inset, size.y - 20.0 * rem, 44.0 * rem + inset, 20.0 * rem))
	kit.texture(self, _scrims.bl, Rect2(0, size.y - 18.0 * rem, 36.0 * rem + inset, 18.0 * rem))
	kit.texture(self, _scrims.top, Rect2(size.x * 0.5 - 30.0 * rem, 0, 60.0 * rem, 9.5 * rem))

func _draw_blood() -> void:
	var low := _low()
	var pulse := 0.86 + 0.14 * sin(now * 6.2) if low > 0.0 else 1.0
	var strength := minf(1.0, (low * 0.95 + (0.12 if low > 0.0 else 0.0)) * pulse + _hurt * 0.4)
	if strength > 0.01:
		kit.texture(self, _blood, Rect2(Vector2.ZERO, size), Color(1, 1, 1, strength))

func _draw_compass(safe: Rect2) -> void:
	var rem := kit.rem
	var degrees := fposmod(rad_to_deg(_heading), 360.0)
	var middle := size.x * 0.5
	var top := safe.position.y
	var step := REM_PER_DEGREE * rem
	kit.icon(self, "needle", Rect2(middle - 0.35 * rem, top - 0.55 * rem, 0.7 * rem, 0.45 * rem))
	var first := int(floorf((degrees - 95.0) / 5.0)) * 5
	for d in range(first, first + 195, 5):
		var x := middle + (d - degrees) * step
		# The strip fades over the outer 22% on both sides.
		var edge := clampf((18.0 * rem - absf(x - middle)) / (0.22 * 36.0 * rem), 0.0, 1.0)
		if edge <= 0.0:
			continue
		var major := d % 15 == 0
		var at := kit.snap(Vector2(x, top + 0.1 * rem))
		kit.rect(self, Rect2(at, Vector2(1.0 / kit.density, (0.75 if major else 0.45) * rem)), kit.paper((0.95 if major else 0.55) * edge))
		if major:
			var value := posmod(d, 360)
			if CARDINALS.has(value):
				kit.text(self, Vector2(x, top + 0.8 * rem), CARDINALS[value], 1.22, "c700", kit.paper(edge), Kit.MIDDLE)
			else:
				kit.text(self, Vector2(x, top + 0.85 * rem), str(value), 0.95, "c600", kit.paper(0.92 * edge), Kit.MIDDLE)
	for mark in mission.marks():
		if mark.kind != "supply":
			var x := middle + _bearing(mark.position, degrees) * step
			_mark_icon(Rect2(x - 0.5 * rem, top + 2.15 * rem, rem, rem), mark)
	for entry in _shots:
		var fresh := clampf((entry.time + 1.6 - now) * 1.5, 0.0, 1.0)
		if fresh > 0.0:
			var x := middle + _bearing(entry.at, degrees) * step
			kit.rect(self, Rect2(x - 0.16 * rem, top + 0.05 * rem, 0.32 * rem, 0.8 * rem), Color(Kit.DANGER, fresh))

func _bearing(at: Vector3, degrees: float) -> float:
	var bearing := rad_to_deg(atan2(at.x - _here.x, -(at.z - _here.z)))
	return clampf(wrapf(bearing - degrees, -180.0, 180.0), -76.0, 76.0)

## A mark with its letter, which the baked icon leaves out.
func _mark_icon(box: Rect2, mark: Dictionary, colour := Color.WHITE) -> void:
	var lettered: bool = mark.kind == "objective" and mark.get("letter", "") != ""
	kit.icon(self if not mark.has("on") else mark.on, "mark_letter" if lettered else "mark_" + mark.kind, box, colour)
	if lettered:
		var kept := kit.shadow
		kit.shadow = ""
		# 16 units high on a grid of 32, with the baseline at 21.6.
		var rems: float = box.size.x * 0.5 / kit.rem
		kit.text(self if not mark.has("on") else mark.on, box.position + Vector2(0.5, 21.6 / 32.0 - 0.45) * box.size, mark.letter, rems, "c700", Color(Kit.INK, colour.a), Kit.MIDDLE)
		kit.shadow = kept

func _draw_map_frame(safe: Rect2) -> void:
	var box := Rect2(safe.position, Vector2.ONE * MAP * kit.rem)
	_map.position = box.position
	_map.size = box.size
	kit.rect(self, box, Color(Kit.INK, 0.66))
	var line := 1.0 / kit.density
	for side in [Rect2(box.position - Vector2(line, line), Vector2(box.size.x + 2 * line, line)), Rect2(box.position.x - line, box.end.y, box.size.x + 2 * line, line),
		Rect2(box.position.x - line, box.position.y, line, box.size.y), Rect2(box.end.x, box.position.y, line, box.size.y)]:
		kit.rect(self, side, kit.paper(0.28))

## The floor plan turns and slides under the player, inside its own clipped control.
func _draw_map() -> void:
	var kept := [kit.alpha, kit.shadow, kit.base]
	kit.alpha = level
	kit.shadow = "hud"
	var rem := kit.rem
	var wide := MAP * rem
	var scale_ := wide / METRES_ACROSS
	var turn := -_heading if game.map_turns else 0.0
	var centre := MAP_CENTRE * wide
	kit.base = Transform2D(turn, centre)
	var corner := Vector2(_bounds.minX - _here.x, _bounds.minZ - _here.z) * scale_
	kit.texture(_map, _plan, Rect2(corner, Vector2(_bounds.sizeX, _bounds.sizeZ) * scale_))
	kit.base = Transform2D(0.0 if game.map_turns else _heading, centre)
	kit.icon(_map, "cone", Rect2(-6.0 * rem, -9.0 * rem, 12.0 * rem, 9.0 * rem))
	kit.base = Transform2D.IDENTITY
	for entry in _shots:
		var fresh := clampf(entry.time + SHOT_SECONDS - now, 0.0, 1.0)
		if fresh > 0.0:
			var at := _on_map(entry.at, turn, scale_, false)
			_map.draw_set_transform_matrix(kit.base)
			_map.draw_circle(at, 0.41 * rem, Color(Kit.INK, 0.7 * fresh * level), true, -1.0, true)
			_map.draw_circle(at, 0.31 * rem, Color(Kit.DANGER, fresh * level), true, -1.0, true)
	for mark in mission.marks():
		var at := _on_map(mark.position, turn, scale_, mark.kind != "supply")
		mark.on = _map
		_mark_icon(Rect2(at - Vector2.ONE * 0.675 * rem, Vector2.ONE * 1.35 * rem), mark)
	kit.base = Transform2D(0.0 if game.map_turns else _heading, centre)
	kit.icon(_map, "player", Rect2(-0.75 * rem, -0.75 * rem, 1.5 * rem, 1.5 * rem))
	kit.base = Transform2D.IDENTITY
	kit.text(_map, _on_map(_here + Vector3(0, 0, -1000), turn, scale_, true, 0.75) - Vector2(0, 0.475 * rem), "N", 0.95, "c700", Kit.PAPER, Kit.MIDDLE)
	kit.alpha = kept[0]
	kit.shadow = kept[1]
	kit.base = kept[2]

func _on_map(at: Vector3, turn: float, scale_: float, clamped: bool, inset := 0.95) -> Vector2:
	var wide := MAP * kit.rem
	var p := (Vector2(at.x - _here.x, at.z - _here.z) * scale_).rotated(turn)
	if clamped:
		var margin := inset * kit.rem
		var up := wide * MAP_CENTRE.y - margin
		var down := wide * (1.0 - MAP_CENTRE.y) - margin
		var k := minf(1.0, minf((wide * 0.5 - margin) / maxf(0.001, absf(p.x)), (up if p.y < 0 else down) / maxf(0.001, absf(p.y))))
		p *= k
	return p + MAP_CENTRE * wide

func _draw_objective(safe: Rect2) -> void:
	if mission.objective == "":
		return
	var rem := kit.rem
	var at := safe.position + Vector2(0, 15.7 * rem)
	kit.icon(self, "now", Rect2(at + Vector2(0, 0.12 * rem), Vector2.ONE * 1.3 * rem))
	var arrive := Kit.ease_out((now - _objective[1]) / 0.32)
	var x := at.x + 1.85 * rem
	kit.text(self, Vector2(x - 0.8 * rem * (1.0 - arrive), at.y), mission.objective, 1.35, "c600", kit.paper(arrive), Kit.LEFT, 1.15)
	at.y += (1.35 * 1.15 + 0.12) * rem
	kit.text(self, Vector2(x, at.y), mission.detail, 1.12, "s500", Color8(240, 120, 96) if mission.alert else kit.paper(0.95), Kit.LEFT, 1.3)
	at.y += (1.12 * 1.3 + 0.45) * rem
	if mission.fraction >= 0.0:
		_bar(Rect2(x, at.y, 14.0 * rem, 0.3 * rem), mission.fraction)

func _bar(box: Rect2, share: float) -> void:
	kit.rect(self, box.grow(1.0 / kit.density), Color(0, 0, 0, 0.25))
	kit.rect(self, box, Color(Kit.INK, 0.6))
	kit.rect(self, Rect2(box.position, Vector2(box.size.x * clampf(share, 0.0, 1.0), box.size.y)), Kit.SIGNAL)

func _draw_weapon(safe: Rect2) -> void:
	var rem := kit.rem
	var right := safe.end.x
	var foot := safe.end.y - 1.6 * rem
	var row := foot - 0.85 * rem
	var ticks := row - 3.75 * rem - 0.75 * rem
	var low: bool = weapon.ammo <= ceili(weapon.capacity * 0.25)
	kit.text(self, Vector2(right, ticks - (0.72 + 0.75 + 1.15) * rem), weapon.weapon_name, 1.15, "c500", kit.paper(0.92), Kit.RIGHT)
	# One tick per round.
	var count := mini(weapon.capacity, 60)
	var live := ceili(minf(weapon.ammo, weapon.capacity) / maxf(1.0, weapon.capacity) * count)
	for i in count:
		var x := right - (count - i) * 0.42 * rem + 0.22 * rem
		var spent := i < count - live
		var tall := 0.72 * rem * (0.4 if spent else 1.0)
		if not spent:
			kit.rect(self, Rect2(x, ticks - tall, 0.2 * rem, tall).grow(0.05 * rem), Color(0, 0, 0, 0.3))
		kit.rect(self, Rect2(x, ticks - tall, 0.2 * rem, tall), kit.paper(0.26) if spent else (Kit.LOW if low else kit.paper(0.92)))
	var reserve := str(weapon.reserve)
	kit.text(self, Vector2(right, row - 1.9 * 0.95 * rem), reserve, 1.9, "c500", kit.paper(0.9), Kit.RIGHT, 0.95)
	var x := right - kit.width(reserve, 1.9, "c500") - 0.55 * rem
	kit.text(self, Vector2(x, row - 3.6 * rem), str(weapon.ammo), 4.5, "c600", Kit.LOW if low else Kit.PAPER, Kit.RIGHT, 0.8)
	x -= maxf(4.4 * rem, kit.width(str(weapon.ammo), 4.5, "c600")) + 1.3 * rem
	kit.gun(self, weapon.weapon_id, Rect2(x - 11.0 * rem, row - 3.75 * rem, 11.0 * rem, 3.6 * rem), kit.paper(0.94), 1.0)
	_draw_equipment(right, foot)

func _draw_equipment(right: float, foot: float) -> void:
	var rem := kit.rem
	_most_grenades = maxi(_most_grenades, weapon.frags)
	var x := right
	for i in range(_most_grenades - 1, -1, -1):
		x -= 1.25 * rem
		kit.icon(self, "grenade", Rect2(x, foot + 0.09 * rem, 1.25 * rem, 1.42 * rem), Color(1, 1, 1, 1.0 if i < weapon.frags else 0.22))
		x -= 0.3 * rem
	for i in range(1, -1, -1):
		x -= 1.25 * rem
		kit.icon(self, "smoke", Rect2(x, foot + 0.09 * rem, 1.25 * rem, 1.42 * rem), Color(1, 1, 1, 1.0 if i < weapon.smokes else 0.22))
		x -= 0.3 * rem
	x -= 0.9 * rem
	var line := foot + 0.23 * rem
	var mode: String = MODES.get(weapon.mode, weapon.mode.capitalize())
	kit.text(self, Vector2(x, line), mode, 1.14, "c600", kit.paper(0.95), Kit.RIGHT)
	x -= kit.width(mode, 1.14, "c600") + (0.45 + 1.7) * rem
	kit.icon(self, "mode_" + (weapon.mode if weapon.mode in ["auto", "burst"] else "semi"), Rect2(x, foot + 0.375 * rem, 1.7 * rem, 0.85 * rem), kit.paper(0.95))
	x -= 1.2 * rem
	var other: int = weapon.previous
	if other == weapon.slot or other >= weapon.slots.size():
		other = 1 if weapon.slot == 0 else 0
	if other >= weapon.slots.size():
		return
	var spare: String = weapon.data.weapons[weapon.slots[other]].name
	kit.text(self, Vector2(x, line), spare, 1.14, "c600", kit.paper(0.95), Kit.RIGHT)
	x -= kit.width(spare, 1.14, "c600") + 0.5 * rem + 1.75 * rem
	kit.key(self, Vector2(x, foot - 0.075 * rem), "Y" if game.pad.using_pad else str(other + 1))

func _draw_vitals(safe: Rect2) -> void:
	var rem := kit.rem
	var left := safe.position.x
	var foot := safe.end.y
	var x := left
	for field in [["Score", Kit.thousands(mission.score)], ["Kills", str(mission.kills)], ["Time", Kit.clock(mission.elapsed)]]:
		kit.text(self, Vector2(x, foot - 5.13 * rem), field[0], 1.14, "c600", kit.paper(0.92))
		x += kit.width(field[0], 1.14, "c600") + 0.3 * rem
		kit.text(self, Vector2(x, foot - 5.13 * rem), field[1], 1.14, "c700")
		x += kit.width(field[1], 1.14, "c700") + 1.1 * rem
	var wide := 17.0 * rem
	kit.text(self, Vector2(left, foot - 2.94 * rem), NAME, 1.22, "c600")
	kit.text(self, Vector2(left + wide, foot - 3.24 * rem), str(ceili(maxf(0.0, player.health))), 1.9, "c600", Kit.PAPER, Kit.RIGHT, 0.8)
	var bar := Rect2(left, foot - 1.12 * rem, wide, 0.5 * rem)
	kit.rect(self, bar.grow(1.0 / kit.density), Color(0, 0, 0, 0.3))
	kit.rect(self, bar, Color(Kit.INK, 0.62))
	kit.rect(self, Rect2(bar.position, Vector2(wide * _ghost, bar.size.y)), Kit.DANGER)
	kit.rect(self, Rect2(bar.position, Vector2(wide * _fill, bar.size.y)), Kit.LOW if player.health < 0.4 * player.tuning.HEALTH.max else Kit.PAPER)
	for i in 21:
		var tick := kit.snap(Vector2(left + (wide - 1.0 / kit.density) * i / 20.0, foot - 0.4 * rem))
		kit.rect(self, Rect2(tick, Vector2(1.0 / kit.density, (0.4 if i % 2 == 0 else 0.22) * rem)), kit.paper(0.6))

func _draw_feed(safe: Rect2) -> void:
	var rem := kit.rem
	var line := 1.65 * rem
	_feed = _feed.filter(func(entry): return now - entry.time < 5.2)
	for i in _feed.size():
		var entry: Dictionary = _feed[i]
		var t: float = (now - entry.time) / 5.2
		# Older lines slide up when a new one arrives.
		var slide := i - 1.0 + Kit.ease_out((now - _feed[0].time) / 0.18) if i > 0 else 0.0
		var y := safe.end.y - 6.6 * rem - line - slide * 1.18 * line
		var fade := _keys(t, [[0, 0], [0.03, 1], [0.9, 1], [1, 0]])
		var x := safe.position.x
		kit.text(self, Vector2(x, y), NAME, 1.1, "c600", kit.paper(fade), Kit.LEFT, 1.5)
		x += kit.width(NAME, 1.1, "c600") + 0.55 * rem
		var small := Rect2(x, y + 0.3 * rem, 1.05 * rem, 1.05 * rem)
		if entry.cause in ["grenade", "explosion", "charge", "barrel"]:
			var id: String = "barrel" if entry.cause == "barrel" else "grenade"
			var wide := small.size.y / kit.aspect(id)
			kit.icon(self, id, Rect2(small.position + Vector2((small.size.x - wide) * 0.5, 0), Vector2(wide, small.size.y)), Color(1, 1, 1, fade))
			x += 1.6 * rem
		else:
			kit.gun(self, entry.gun, Rect2(x, y + 0.275 * rem, 3.6 * rem, 1.1 * rem), kit.paper(fade))
			x += 4.15 * rem
		if entry.head:
			kit.icon(self, "skull", Rect2(x, y + 0.3 * rem, 1.05 * rem, 1.05 * rem), Color(1, 1, 1, fade))
			x += 1.6 * rem
		kit.text(self, Vector2(x, y), entry.name, 1.1, "c600", Color(Color8(243, 143, 118), fade), Kit.LEFT, 1.5)

func _draw_notes(safe: Rect2) -> void:
	var rem := kit.rem
	var top := safe.position.y
	if game.fps:
		kit.text(self, Vector2(safe.end.x, top), "%d fps" % _rate, 0.95, "c500", kit.paper(0.8), Kit.RIGHT)
		top += 1.5 * rem
	_notes = _notes.filter(func(entry): return now - entry.time < 3.6)
	for i in _notes.size():
		var slide := i - 1.0 + Kit.ease_out((now - _notes[0].time) / 0.18) if i > 0 else 0.0
		var fade := _keys((now - _notes[i].time) / 3.6, [[0, 0], [0.05, 1], [0.88, 1], [1, 0]])
		kit.text(self, Vector2(safe.end.x, top + slide * 1.1 * 1.61 * rem), _notes[i].text, 1.15, "c500", kit.paper(fade), Kit.RIGHT, 1.4)

# ---------- around the aim point ----------

func _draw_centre() -> void:
	var rem := kit.rem
	var centre := size * 0.5
	for arc in _arcs:
		var fade := clampf((arc.until - now) * 1.6, 0.0, 1.0) * float(arc.power)
		if fade > 0.0:
			kit.base = Transform2D(atan2(arc.from.x - _here.x, -(arc.from.z - _here.z)) - _heading, centre)
			kit.icon(self, "arc", Rect2(-13.0 * rem, -13.0 * rem, 26.0 * rem, 26.0 * rem), Color(1, 1, 1, fade))
	kit.base = Transform2D(0.0, centre)
	_draw_crosshair()
	for mark in _hits:
		var kill: bool = mark.kind == "kill"
		var t := _soft((now - mark.time) / (0.3 if kill else 0.18))
		var fade := _keys(t, [[0, 1], [0.55, 1], [1, 0]])
		var grow := _keys(t, [[0, 1.35 if kill else 1.18], [0.3, 1], [0.55, 1], [1, 1.12 if kill else 0.94]])
		if fade > 0.0 and now - mark.time < 0.3:
			kit.icon(self, "hit_" + mark.kind, Rect2(Vector2.ONE * -2.0 * rem * grow, Vector2.ONE * 4.0 * rem * grow), Color(1, 1, 1, fade))
	var drop := 0.09 * size.y if weapon.ads > 0.2 else 0.0
	_draw_hint(drop)
	_draw_prompt(drop)
	_draw_points()
	kit.base = Transform2D.IDENTITY

func _draw_crosshair() -> void:
	var outside: bool = player.third_person
	if not game.crosshair or (weapon.ads > 0.35 and not outside) or player.health <= 0 or (player.sprinting and player.stance != "slide"):
		return
	var rem := kit.rem
	var blocked: bool = outside and game.shoulder.blocked and not _hot
	var tint := Color8(236, 84, 60) if _hot else (Color(Color8(236, 84, 60), 0.8) if blocked else Kit.PAPER)
	var kept := kit.base
	if blocked:
		kit.base = kit.base * Transform2D(PI * 0.25, Vector2.ZERO)
	var line := 1.0 / kit.density
	var thick := maxf(line, 0.125 * rem)
	var reach := 0.62 * rem
	var bars := [Rect2(-thick * 0.5, -_gap - reach * 0.5, thick, reach), Rect2(-thick * 0.5, _gap - reach * 0.5, thick, reach),
		Rect2(-_gap - reach * 0.5, -thick * 0.5, reach, thick), Rect2(_gap - reach * 0.5, -thick * 0.5, reach, thick), Rect2(-0.07 * rem, -0.07 * rem, 0.14 * rem, 0.14 * rem)]
	for bar in bars:
		kit.rect(self, bar.grow(line), Color(0, 0, 0, 0.5))
		kit.rect(self, bar, tint)
	kit.base = kept

func _draw_hint(drop: float) -> void:
	if weapon.reloading or player.health <= 0:
		return
	var key := "X" if game.pad.using_pad else "R"
	var message := ""
	if weapon.ammo == 0:
		message = "No ammunition" if weapon.reserve == 0 else "Reload  [%s]" % key
	elif weapon.ammo <= ceili(weapon.capacity * 0.25) and weapon.reserve > 0:
		message = "Low ammo  [%s]" % key
	kit.text(self, Vector2(0, 5.2 * kit.rem + drop), message, 1.15, "c600", Color8(246, 122, 96) if weapon.ammo == 0 else Kit.PAPER, Kit.MIDDLE, 1.4)

func _draw_prompt(drop: float) -> void:
	if mission.prompt == "":
		return
	var rem := kit.rem
	var key: String = mission.prompt_key
	if key == "":
		key = "X" if game.pad.using_pad else "E"
	var cap := maxf(1.75 * rem, kit.width(key, 1.05, "c600") + 0.9 * rem)
	var wide := cap + 0.65 * rem + kit.width(mission.prompt, 1.35, "c600")
	var at := Vector2(-wide * 0.5, 10.0 * rem + drop)
	kit.key(self, at, key)
	kit.text(self, at + Vector2(cap + 0.65 * rem, 0.2 * rem), mission.prompt, 1.35, "c600")
	if mission.use_fraction > 0.0:
		_bar(Rect2(-6.0 * rem, at.y + 2.3 * rem, 12.0 * rem, 0.3 * rem), mission.use_fraction)

func _draw_points() -> void:
	var age := now - _sum_time
	var rem := kit.rem
	var aside := lerpf(6.0 * rem, minf(0.26 * size.y, 0.27 * size.x), _soft(_aiming))
	var kept := kit.shadow
	kit.shadow = "strong"
	if age < 2.1:
		var t := _soft(age / 2.1)
		var grow := _keys(t, [[0, 1.22], [0.09, 1], [1, 1]])
		var base := kit.base
		kit.base = base * Transform2D(0.0, Vector2(grow, grow), 0.0, Vector2(aside, -4.25 * rem))
		kit.text(self, Vector2(0, -1.15 * rem), "+" + Kit.thousands(_sum), 2.3, "c700", Color(Kit.SIGNAL, _keys(t, [[0, 1], [0.86, 1], [1, 0]])))
		kit.base = base
	_reasons = _reasons.filter(func(entry): return now - entry.time < 2.0)
	for i in _reasons.size():
		var slide := i - 1.0 + Kit.ease_out((now - _reasons[0].time) / 0.18) if i > 0 else 0.0
		var fade := _keys((now - _reasons[i].time) / 2.0, [[0, 0], [0.05, 1], [0.85, 1], [1, 0]])
		kit.text(self, Vector2(aside, (-5.4 + 2.3 + 0.2 + slide * 1.56) * rem), _reasons[i].text, 1.2, "c600", kit.paper(fade), Kit.LEFT, 1.3)
	kit.shadow = kept

# ---------- messages ----------

func _draw_banner() -> void:
	if _banner.is_empty() or now - _banner.time >= _banner.seconds:
		return
	var rem := kit.rem
	var t: float = (now - _banner.time) / _banner.seconds
	var early: float = 0.24 / _banner.seconds
	var fade := _keys(t, [[0, 0], [0.02, 1], [0.9, 1], [1, 0]])
	var top := 0.12 * size.y
	var middle := size.x * 0.5
	var tall := (3.5 * 1.22 + 0.15 + 0.5 + 1.4 * 1.4) * rem + 2.0 / kit.density
	kit.texture(self, _glow, Rect2(middle - 30.0 * rem, top - rem, 60.0 * rem, tall + 2.0 * rem), Color(Color8(5, 9, 13), 0.56 * fade))
	var kept := kit.shadow
	kit.shadow = "strong"
	var rise := 1.0 - Kit.ease_out(t / early)
	kit.text(self, Vector2(middle, top + rise * 0.6 * rem), _banner.big, 3.5, "c700", kit.paper(fade * (1.0 - rise)), Kit.MIDDLE, 1.22)
	var y := top + (3.5 * 1.22 + 0.15) * rem
	var wide := 22.0 * rem * Kit.ease_out(t / (early * 1.6))
	kit.rect(self, Rect2(middle - wide * 0.5, y, wide, 2.0 / kit.density), Color(Kit.DANGER if _banner.danger else Kit.SIGNAL, fade))
	if weapon.ads <= 0.2:
		kit.text(self, Vector2(middle, y + 0.5 * rem + 2.0 / kit.density), _banner.small, 1.4, "s500", kit.paper(0.92 * fade * clampf((t - early) / early, 0.0, 1.0)), Kit.MIDDLE, 1.4)
	kit.shadow = kept

func _draw_radio() -> void:
	if _radio_now.is_empty() or not game.subtitles:
		return
	var rem := kit.rem
	var fade := clampf(minf((now - _radio_now.time) / 0.2, 1.0 - (now - _radio_until) / 0.2), 0.0, 1.0)
	if fade <= 0.0:
		return
	var who: String = _radio_now.who + ":"
	if not _radio_now.has("lines") or _radio_now.rem != rem:
		_radio_now.lines = kit.wrap(who + " " + _radio_now.text, 1.35, "s500", 45.0 * rem, true)
		_radio_now.rem = rem
	var lines: PackedStringArray = _radio_now.lines
	var step := 1.35 * 1.4 * rem
	var top := size.y - 3.4 * rem - lines.size() * step
	kit.texture(self, _glow, Rect2(size.x * 0.5 - 28.0 * rem, top - 1.3 * rem, 56.0 * rem, lines.size() * step + 2.6 * rem), Color(Kit.SHADE, 0.62 * fade))
	for i in lines.size():
		var line := lines[i]
		var name_width := kit.width(who, 1.35, "s500") + 0.4 * rem if i == 0 else 0.0
		var rest := line.trim_prefix(who).strip_edges() if i == 0 else line
		var x := (size.x - name_width - kit.width(rest, 1.35, "s500")) * 0.5
		if i == 0:
			kit.text(self, Vector2(x, top), who, 1.35, "s500", Color(Kit.SIGNAL, fade), Kit.LEFT, 1.4)
		kit.text(self, Vector2(x + name_width, top + i * step), rest, 1.35, "s500", kit.paper(fade), Kit.LEFT, 1.4)

func _draw_brief() -> void:
	var rem := kit.rem
	kit.alpha = 1.0
	var close := Kit.ease_out(clampf(brief_time / 0.9, 0.0, 1.0)) if brief_time >= 0.0 else _brief_level
	var cut := 0.11 * size.y
	kit.alpha = _brief_level
	kit.rect(self, Rect2(0, -cut * (1.0 - close), size.x, cut), Color8(3, 5, 6))
	kit.rect(self, Rect2(0, size.y - cut * close, size.x, cut), Color8(3, 5, 6))
	var wide := minf(size.x - 10.0 * rem, 1.9 * size.y)
	var line := 1.5 * 1.45 * rem
	var at := Vector2((size.x - wide) * 0.5, size.y * 0.83 - 3.0 * line - 4.9 * rem)
	kit.shadow = "soft"
	var left := maxi(0, floori((brief_time - 0.7) * 34.0)) if brief_time >= 0.0 else 999
	for i in brief_lines.size():
		var typed := brief_lines[i].left(left)
		left = maxi(0, left - brief_lines[i].length() - 8)
		if i == 0:
			kit.text(self, at, typed, 4.4, "c700")
			at.y += 4.9 * rem
		else:
			kit.text(self, at, typed, 1.5, "s500", Kit.PAPER, Kit.LEFT, 1.45)
			at.y += line

## Held on Tab or View: how the mission goes. Only the desktop has this panel.
func _draw_statistics(safe: Rect2) -> void:
	var rem := kit.rem
	var rows := [["Difficulty", kit.source.difficulties[game.difficulty][1]], ["Score", Kit.thousands(mission.score)], ["Kills", str(mission.kills)],
		["Headshots", str(mission.heads)], ["Accuracy", "%d%%" % roundi(mission.stats.accuracy() * 100.0)], ["Deaths", str(mission.deaths)], ["Time", Kit.clock(mission.elapsed)]]
	var box := Rect2(safe.end.x - 19.0 * rem, safe.position.y + 4.0 * rem, 19.0 * rem, (3.9 + rows.size() * 2.5) * rem)
	kit.rect(self, box, Color(Kit.INK, 0.72))
	kit.text(self, box.position + Vector2(1.2, 1.0) * rem, "Mission", 1.6, "c600")
	var y := box.position.y + 3.2 * rem
	for row in rows:
		kit.hair(self, Vector2(box.position.x + 1.2 * rem, y), 16.6 * rem, kit.paper(0.18))
		kit.text(self, Vector2(box.position.x + 1.2 * rem, y + 0.68 * rem), row[0], 1.15, "s500", kit.paper(0.84))
		kit.text(self, Vector2(box.end.x - 1.2 * rem, y + 0.55 * rem), row[1], 1.35, "c600", Kit.PAPER, Kit.RIGHT)
		y += 2.5 * rem

# ---------- marks in the world ----------

func _draw_marks() -> void:
	var rem := kit.rem
	var camera: Camera3D = player.camera
	var half := tan(deg_to_rad(camera.fov) * 0.5)
	var lens := camera.global_transform.affine_inverse()
	var limit := Vector2(0.5 * minf(1.0, size.y * 1.7 / size.x) - 0.06, 0.36)
	for mark in mission.marks():
		var supply: bool = mark.kind == "supply"
		var distance: float = camera.global_position.distance_to(mark.position)
		var local: Vector3 = lens * mark.position
		var behind := local.z > -0.05
		var depth := maxf(0.05, absf(local.z))
		var p := Vector2(local.x / (half * size.x / size.y), -local.y / half) * 0.5 / depth
		if behind:
			p.y = absf(p.y) + 0.5
		var reach := (p / limit).length()
		var clamped := behind or reach > 1.0
		if clamped and reach > 0.0001:
			p /= reach
		var radius := (p * size).length() / size.y
		if _hidden(mark, distance, clamped, radius):
			continue
		var fade := 0.3 if weapon.ads > 0.5 else (0.5 if radius < 0.09 else (minf(0.9, (28.0 - distance) / 8.0) if supply else 1.0))
		var seen: Dictionary = _seen.get_or_add(mark.id, {"time": now, "frame": 0})
		seen.frame = Engine.get_process_frames()
		var arrive := Kit.ease_out((now - seen.time) / 0.26)
		fade *= arrive
		var grow := lerpf(1.8, 1.0, arrive)
		var at := kit.snap((p + Vector2(0.5, 0.5)) * size)
		if clamped:
			kit.base = Transform2D(Vector2(p.x * size.x, p.y * size.y).angle() + PI * 0.5, at)
			kit.icon(self, "edge", Rect2(Vector2.ONE * -1.7 * rem, Vector2.ONE * 3.4 * rem), Color(1, 1, 1, fade))
		kit.base = Transform2D.IDENTITY
		_mark_icon(Rect2(at - Vector2.ONE * 1.05 * rem * grow, Vector2.ONE * 2.1 * rem * grow), mark, Color(1, 1, 1, fade))
		if not clamped and not (supply and distance > 12.0):
			kit.text(self, at + Vector2(0, -2.35 * rem), mark.label, 1.16, "c600", kit.paper(fade), Kit.MIDDLE)
		if not supply and distance >= 1.5:
			kit.text(self, at + Vector2(0, 1.35 * rem), "%d m" % roundi(distance), 1.16, "c500", kit.paper(fade), Kit.MIDDLE)

func _hidden(mark: Dictionary, distance: float, clamped: bool, radius: float) -> bool:
	if weapon.ads > 0.3 and radius < 0.24:
		return true
	if mark.kind == "supply":
		return distance >= 28.0 or clamped or weapon.ads > 0.3 or weapon.action in ["draw", "firstDraw"]
	# At the terminal its own screen and the objective take over.
	return mark.kind == "objective" and distance < 2.6
