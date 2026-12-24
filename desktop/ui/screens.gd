extends Control
## The full-screen pages of the browser game: title, settings, controls,
## credits, pause, death and report. Layout follows src/ui/ui.css and
## src/ui/Screens.js. Interface.gd owns focus and input. This file only draws
## a page, and reports where its rows are.

const Kit := preload("res://ui/kit.gd")
const PAD_KEYS := {"↑ ↓": "D-pad ↑ ↓", "← →": "D-pad ← →", "Enter": "A", "Esc": "B", "Q E": "LB RB"}
## The least height of a title row and the room of the key hints, in rem.
const ROW_LEAST := 2.55
const HINT_ROOM := 2.4
const TITLES := {"settings": "Settings", "controls": "Controls", "credits": "Credits", "pause": "Paused"}
const LABELS := {
	"deploy": "Deploy", "difficulty": "Difficulty", "light": "Time of day", "settings": "Settings", "controls": "Controls",
	"credits": "Credits", "quit": "Quit game", "resume": "Resume", "retry": "Restart from checkpoint", "menu": "Main menu",
	"restart": "Restart mission", "again": "Play again",
}
## Rows with another name on one page.
const LABELS_ON := {"pause": {"menu": "Abandon mission"}, "death": {"retry": "Redeploy from checkpoint"}}
const HINTS := {
	"title": [["↑ ↓", "Choose"], ["Enter", "Select"]], "death": [["↑ ↓", "Choose"], ["Enter", "Select"]],
	"settings": [["Q E", "Change tab"], ["← →", "Adjust"], ["Esc", "Back"]], "controls": [["Esc", "Back"]],
	"credits": [["↑ ↓", "Scroll"], ["Esc", "Back"]], "pause": [["Esc", "Resume"]], "report": [],
}
## Keys that only the desktop has, added under the columns of the browser.
const EXTRA_BINDS := {"Fight": [["Mission statistics", "Tab", "View"]], "Equipment": [["Full screen", "F11", ""]]}

var ui
var game
var kit: Kit
var options
## Opacity of every page that is visible or still fading.
var shown := {}
## Rows of the current page and their boxes, in canvas units.
var boxes: Array[Rect2] = []
var tab_boxes: Array[Rect2] = []
var tracks := {}
var steppers := {}
var back_box := Rect2()
var scroll := 0.0
var scroll_wanted := 0.0
var scroll_limit := 0.0
var report_time := 0.0
var _focus := {}
## Draw focus bars and tab lines at their end state, for pictures.
var _still := false
var _lines := {}
var _credits_height := 0.0
var _credits := Control.new()
var _halves: Array[Control] = [Control.new(), Control.new()]
var _shades := {}

func setup(owner_ui) -> void:
	ui = owner_ui
	game = ui.game
	kit = ui.kit
	options = ui.options
	mouse_filter = MOUSE_FILTER_IGNORE
	set_anchors_and_offsets_preset(PRESET_FULL_RECT)
	for child in [_credits] + _halves:
		child.mouse_filter = MOUSE_FILTER_IGNORE
		child.clip_contents = true
		child.hide()
		add_child(child)
	_credits.draw.connect(_draw_credits)
	for part in 2:
		_halves[part].draw.connect(_draw_half.bind(part))
	var night := func(a): return Color(Kit.NIGHT, a)
	_shades = {
		"title": [Kit.gradient([[0, night.call(0.86)], [0.26, night.call(0.62)], [0.58, night.call(0.12)], [0.76, night.call(0)]]),
			Kit.gradient([[0, night.call(0.7)], [0.26, night.call(0)]], false, Vector2.DOWN, Vector2.ZERO, Vector2i(8, 256))],
		"solid": [Kit.gradient([[0, night.call(0.95)], [1, night.call(0.84)]])],
		"pause": [Kit.gradient([[0, night.call(0.92)], [0.45, night.call(0.66)], [1, night.call(0.4)]]),
			Kit.gradient([[0, night.call(0.72)], [0.55, night.call(0.5)], [1, night.call(0)]], true, Vector2(1, 0), Vector2.ZERO, Vector2i(128, 128))],
		"death": [Kit.gradient([[0, Color8(20, 4, 3, 89)], [1, Color8(8, 2, 2, 230)]], true, Vector2(0.5, 0.45), Vector2(0.5 + 0.5 * sqrt(2.0), 0.45), Vector2i(128, 128))],
		"report": [Kit.gradient([[0, night.call(0.95)], [0.6, night.call(0.86)], [1, night.call(0.62)]])],
	}

func advance(dt: float, current: String) -> void:
	for page in TITLES.keys() + ["title", "death", "report"]:
		var level := move_toward(shown.get(page, 0.0), 1.0 if page == current else 0.0, dt / 0.28)
		if level > 0.0:
			shown[page] = level
		else:
			shown.erase(page)
	for key in _focus.keys():
		_focus[key][0] = move_toward(_focus[key][0], _focus[key][1], dt / 0.16)
		_focus[key][1] = 0.0
	if current == "report":
		report_time += dt
	else:
		report_time = 0.0
	scroll_wanted = clampf(scroll_wanted, 0.0, scroll_limit)
	scroll = lerpf(scroll, scroll_wanted, 1.0 - exp(-18.0 * dt))
	_credits.visible = shown.has("credits")
	_credits.queue_redraw()
	_place_waterline()
	queue_redraw()

## Skip every running transition, for pictures.
func finish_transitions(current: String) -> void:
	shown = {current: 1.0} if current else {}
	report_time = 99.0
	_still = true

func _eased(state: Array) -> float:
	return state[1] if _still else Kit.ease_out(state[0])

## The page area: 10rem narrower than the window, and never wider than 190vh.
func frame() -> Rect2:
	var wide := minf(size.x - 10.0 * kit.rem, 1.9 * size.y)
	return Rect2((size.x - wide) * 0.5, 4.6 * kit.rem, wide, size.y - 8.8 * kit.rem)

func _draw() -> void:
	boxes.clear()
	tab_boxes.clear()
	tracks.clear()
	steppers.clear()
	back_box = Rect2()
	kit.shadow = ""
	kit.base = Transform2D.IDENTITY
	for page in shown:
		kit.alpha = shown[page]
		_shade(page)
		var box := frame()
		match page:
			"title": _title(box)
			"settings": _settings(box)
			"controls": _controls(box)
			"credits": kit.text(self, box.position, "Credits", 4.2, "c700")
			"pause": _pause(box)
			"death": _death(box)
			"report": _report(box)
		_hints(page, box)
	kit.alpha = 1.0

func _live(page: String) -> bool:
	return page == ui.current()

func _shade(page: String) -> void:
	var all := Rect2(Vector2.ZERO, size)
	var id: String = page if _shades.has(page) else "solid"
	for i in range(_shades[id].size() - 1, -1, -1):
		kit.texture(self, _shades[id][i], all)
	kit.texture(self, kit.grain, all, Color.WHITE, true)

func _head(box: Rect2, page: String) -> void:
	kit.text(self, box.position, TITLES[page], 4.2, "c700")

# ---------- shared parts ----------

## A menu row. A paper bar slides in under the focused one.
func _item(at: Vector2, key: String, page: String, options_: Dictionary = {}) -> Rect2:
	var rem := kit.rem
	var tall: float = options_.get("height", 3.35)
	var rems: float = options_.get("size", 1.75)
	var face: String = options_.get("face", "c600")
	var box := Rect2(at, Vector2(options_.get("width", 25.0), tall) * rem)
	var index := boxes.size()
	if _live(page):
		boxes.append(box)
	var id := page + ":" + key
	var state: Array = _focus.get_or_add(id, [0.0, 0.0])
	var focused: bool = _live(page) and ui.focused() == key
	state[1] = 1.0 if focused else 0.0
	var slide := _eased(state)
	if slide > 0.0:
		kit.rect(self, Rect2(box.position, Vector2(box.size.x * slide, box.size.y)), Kit.PAPER)
	var tint := Kit.INK if focused else kit.paper(options_.get("tint", 0.84))
	var middle := box.position.y + (tall - rems) * 0.5 * rem
	kit.text(self, Vector2(box.position.x + (1.1 + 0.35 * slide) * rem, middle), LABELS_ON.get(page, {}).get(key, LABELS[key]), rems, face, tint)
	if options_.has("value"):
		var right := box.end.x - 1.1 * rem
		var chevron := Vector2(0.8, 0.8 * kit.aspect("chevron_left")) * rem
		var line := box.position.y + box.size.y * 0.5
		var after := Rect2(Vector2(right - chevron.x, line - chevron.y * 0.5), chevron)
		kit.icon(self, "chevron_right", after, tint)
		var words := kit.width(options_.value, 1.25, "c500")
		kit.text(self, Vector2(after.position.x - 0.8 * rem, line - 0.625 * rem), options_.value, 1.25, "c500", tint, Kit.RIGHT)
		var before := Rect2(Vector2(after.position.x - 1.6 * rem - words - chevron.x, line - chevron.y * 0.5), chevron)
		kit.icon(self, "chevron_left", before, tint)
		if _live(page):
			steppers[index] = [before.grow(0.4 * rem)]
	return box

func _menu(at: Vector2, page: String) -> void:
	for key in ui.rows_of(page):
		at.y += _item(at, key, page).size.y

func _hints(page: String, box: Rect2) -> void:
	var rem := kit.rem
	var pad: bool = game.pad.using_pad
	var x := box.position.x
	var y := box.end.y - 1.5 * rem
	for pair in HINTS[page]:
		var start := x
		x += kit.key(self, Vector2(x, y), PAD_KEYS.get(pair[0], pair[0]) if pad else pair[0], 1.5, 0.95, pad) + 0.5 * rem
		kit.text(self, Vector2(x, y + 0.21 * rem), pair[1], 1.08, "c500", kit.paper(0.86))
		x += kit.width(pair[1], 1.08, "c500")
		if pair[0] == "Esc" and _live(page):
			back_box = Rect2(start, y, x - start, 1.5 * rem).grow(0.4 * rem)
		x += 1.7 * rem
	if page == "controls":
		kit.text(self, Vector2(x, y + 0.21 * rem), "Solid keys are keyboard and mouse. Outlined keys are the gamepad.", 1.08, "c500", kit.paper(0.86))

# ---------- pages ----------

## The sizes of the title block in rem. A window lower than 630 pixels gets smaller
## ones, by the `max-height` rule of the style sheet.
func _title_sizes() -> Dictionary:
	if kit.window_height() > 630.0:
		return {"name": 11.5, "place": 1.4, "above_place": 1.4, "above_menu": 3.4, "deploy": 4.3, "deploy_size": 2.5, "row": 3.35, "row_size": 1.75, "least": ROW_LEAST}
	var em := minf(1.0, 0.0185 * size.y / kit.rem)
	return {"name": 10.0 * em, "place": 1.4 * em, "above_place": 1.4 * em, "above_menu": 2.0 * em, "deploy": 4.255 * em, "deploy_size": 2.3 * em, "row": 3.182 * em, "row_size": 1.72 * em, "least": minf(ROW_LEAST, 2.6 * em)}

## Where the title block starts, and how much of its spacing is left. The desktop
## has one row more than the browser. When that row would reach the key hints, the
## space between the letters gives way and the letters keep their size.
func _title_place(sizes: Dictionary) -> Array:
	var rem := kit.rem
	var box := frame()
	var rows: int = ui.rows_of("title").size()
	# Letters that must stay, and spacing that may shrink, both in rem.
	var fixed: float = sizes.name * 0.82 + sizes.place * 1.4 * _place_lines(sizes).size() + sizes.deploy * 0.7 + sizes.least * (rows - 1)
	var spare: float = sizes.above_place + sizes.above_menu + sizes.deploy * 0.3 + (sizes.row - sizes.least) * (rows - 1)
	var room := box.size.y / rem
	# The block is centred, so it needs the room of the hints above it too.
	if fixed + spare <= room - 2.0 * HINT_ROOM:
		return [Vector2(box.position.x, box.position.y + (room - fixed - spare) * 0.5 * rem), 1.0]
	var loose := clampf((room - HINT_ROOM - fixed) / spare, 0.0, 1.0)
	return [Vector2(box.position.x, box.position.y + maxf(0.0, room - HINT_ROOM - fixed - spare * loose) * 0.5 * rem), loose]

func _place_lines(sizes: Dictionary) -> PackedStringArray:
	return _wrapped("Take the Saltworks depot, hold it against the Sable Group, and get out by sea.", sizes.place, "s500", 30.0 * kit.rem)

func _title(box: Rect2) -> void:
	var rem := kit.rem
	var sizes := _title_sizes()
	var place := _title_place(sizes)
	var at: Vector2 = place[0]
	var loose: float = place[1]
	var y: float = at.y + (sizes.name * 0.82 + sizes.above_place * loose) * rem
	y += kit.paragraph(self, Vector2(at.x, y), _place_lines(sizes), sizes.place, "s500", kit.paper(0.86), Kit.LEFT, 1.4)
	y += sizes.above_menu * loose * rem
	var row := Vector2(at.x - 1.1 * rem, y)
	for key in ui.rows_of("title"):
		var extra := {"height": lerpf(sizes.least, sizes.row, loose), "size": sizes.row_size}
		match key:
			"deploy": extra = {"height": sizes.deploy * lerpf(0.7, 1.0, loose), "size": sizes.deploy_size, "face": "c700", "tint": 1.0}
			"difficulty": extra.value = _difficulty()
			"light": extra.value = "Dusk" if game.dusk else "Afternoon"
		row.y += _item(row, key, "title", extra).size.y
	var id: String = game.MODES[game.difficulty]
	var note: String = kit.source.difficulty_notes[id]
	var best := int(game.best_score(id))
	if best > 0:
		note += " Best score %s." % Kit.thousands(best)
	var lines := _wrapped(note, 1.12, "s500", 23.0 * rem)
	var foot := box.end.y - 3.6 * rem - lines.size() * 1.12 * 1.45 * rem
	kit.shadow = "soft"
	kit.text(self, Vector2(box.end.x, foot - 1.5 * 1.3 * rem), _difficulty() + " difficulty", 1.5, "c600", Kit.PAPER, Kit.RIGHT, 1.3)
	kit.paragraph(self, Vector2(box.end.x, foot), lines, 1.12, "s500", kit.paper(0.9), Kit.RIGHT, 1.45)
	kit.shadow = ""

func _difficulty() -> String:
	return kit.source.difficulties[game.difficulty][1]

## The name is cut at the waterline. Its lower part sits slightly shifted, as if
## seen through water. Each half is a control that clips the same letters.
func _place_waterline() -> void:
	var sizes := _title_sizes()
	var em: float = sizes.name * kit.rem
	var at: Vector2 = _title_place(sizes)[0]
	var letters := kit.width("IRONTIDE", sizes.name, "c700") + 0.012 * em * 7.0
	for part in 2:
		var half := _halves[part]
		var shift := at + Vector2(0.055, 0.035) * em * part
		var top := 0.82 * em * (0.6 if part else -0.1)
		half.visible = shown.has("title")
		half.position = shift + Vector2(-0.05 * letters, top)
		half.size = Vector2(letters * 1.1, 0.82 * em * (0.5 if part else 0.7))
		half.set_meta("at", shift - half.position)
		half.queue_redraw()

func _draw_half(part: int) -> void:
	kit.alpha = shown.get("title", 0.0)
	kit.base = Transform2D.IDENTITY
	var x := 0.0
	var rems: float = _title_sizes().name
	var at: Vector2 = _halves[part].get_meta("at")
	var tint := kit.paper(0.62 if part else 1.0)
	# Letter spacing of .012em, so each letter is placed by itself.
	for letter in "IRONTIDE":
		kit.text(_halves[part], at + Vector2(x, 0), letter, rems, "c700", tint, Kit.LEFT, 0.82)
		x += kit.width(letter, rems, "c700") + 0.012 * rems * kit.rem
	kit.alpha = 1.0

func _settings(box: Rect2) -> void:
	var rem := kit.rem
	_head(box, "settings")
	var y := box.position.y + (4.2 + 1.5) * rem
	var x := box.position.x - rem
	for i in options.tabs.size():
		var name: String = options.tabs[i].tab
		var wide := kit.width(name, 1.5, "c600") + 2.0 * rem
		var on: bool = ui.tab == i
		kit.text(self, Vector2(x + rem, y + 0.6 * rem), name, 1.5, "c600", kit.paper(1.0 if on else 0.7))
		var state: Array = _focus.get_or_add("tab:" + name, [0.0, 0.0])
		state[1] = 1.0 if on else 0.0
		kit.rect(self, Rect2(x + rem, y + 2.7 * rem - kit.stroke(3.0), (wide - 2.0 * rem) * _eased(state), kit.stroke(3.0)), Kit.SIGNAL)
		if _live("settings"):
			tab_boxes.append(Rect2(x, y, wide, 2.7 * rem))
		x += wide + 0.4 * rem
	y += (2.7 + 1.3) * rem
	var wide_rows := minf(56.0 * rem, box.size.x * 0.62)
	for key in options.tabs[ui.tab].keys:
		_setting(Rect2(box.position.x, y, wide_rows, 3.4 * rem), key)
		y += 3.4 * rem
	var side := box.size.x * 0.3
	var at := box.position + Vector2(box.size.x - side, 12.6 * rem)
	var focused: String = ui.focused() if _live("settings") else ui.last_setting
	if options.rows.has(focused):
		kit.text(self, at, options.rows[focused].label, 1.9, "c600", Kit.PAPER, Kit.LEFT, 1.2)
		kit.paragraph(self, at + Vector2(0, (1.9 * 1.2 + 0.6) * rem), _wrapped(options.about(focused), 1.25, "s400", side), 1.25, "s400", kit.paper(0.84), Kit.LEFT, 1.5)

func _setting(box: Rect2, key: String) -> void:
	var rem := kit.rem
	var focused: bool = _live("settings") and ui.focused() == key
	var index := boxes.size()
	if _live("settings"):
		boxes.append(box)
	kit.rect(self, box, Kit.PAPER if focused else Color(Kit.INK, 0.25))
	kit.hair(self, Vector2(box.position.x, box.end.y - kit.stroke()), box.size.x, kit.paper(0.13))
	var tint := Kit.INK if focused else Kit.PAPER
	var middle := box.position.y + (3.4 - 1.35) * 0.5 * rem
	kit.text(self, Vector2(box.position.x + 1.1 * rem, middle), options.rows[key].label, 1.35, "s500", tint)
	var control := Rect2(box.end.x - 24.1 * rem, box.position.y, 23.0 * rem, box.size.y)
	var value: String = options.shown(key)
	if not options.choices(key).is_empty():
		var chevron := Vector2(0.8, 0.8 * kit.aspect("chevron_left")) * rem
		var top := control.position.y + (control.size.y - chevron.y) * 0.5
		var left := Rect2(Vector2(control.position.x + 0.4 * rem, top), chevron)
		var right := Rect2(Vector2(control.end.x - 1.2 * rem, top), chevron)
		kit.icon(self, "chevron_left", left, Color(tint, 1.0 if focused else 0.6))
		kit.icon(self, "chevron_right", right, Color(tint, 1.0 if focused else 0.6))
		kit.text(self, Vector2(control.get_center().x, middle), value, 1.35, "c600", tint, Kit.MIDDLE)
		if _live("settings"):
			steppers[index] = [left.grow(0.6 * rem)]
		return
	kit.text(self, Vector2(control.end.x, middle), value, 1.35, "c600", tint, Kit.RIGHT)
	var track := Rect2(control.position.x, control.get_center().y - rem, control.size.x - 5.3 * rem, 2.0 * rem)
	var line := track.get_center().y - 0.11 * rem
	var share: float = options.share(key)
	kit.rect(self, Rect2(track.position.x, line, track.size.x, 0.22 * rem), Color(tint, 0.28))
	kit.rect(self, Rect2(track.position.x, line, track.size.x * share, 0.22 * rem), tint)
	kit.rect(self, Rect2(track.position.x + track.size.x * share - 0.25 * rem, track.get_center().y - 0.65 * rem, 0.5 * rem, 1.3 * rem), tint)
	if _live("settings"):
		tracks[index] = track

func _controls(box: Rect2) -> void:
	var rem := kit.rem
	_head(box, "controls")
	var wide := (box.size.x - 8.0 * rem) / 3.0
	for i in kit.source.binds.size():
		var column: Array = kit.source.binds[i]
		var x: float = box.position.x + i * (wide + 4.0 * rem)
		var y := box.position.y + (4.2 + 2.2) * rem
		kit.text(self, Vector2(x, y), column[0], 1.7, "c600")
		y += 2.6 * rem
		for bind in column[1] + EXTRA_BINDS.get(column[0], []):
			kit.hair(self, Vector2(x, y), wide, kit.paper(0.16))
			kit.text(self, Vector2(x, y + 1.05 * rem), bind[0], 1.4, "s500")
			var caps := []
			if bind[1] != "" or bind[0] == "First or third person":
				caps.append([bind[1] if bind[1] != "" else "F5", false])
			if bind[2] != "":
				caps.append([bind[2], true])
			var right: float = x + wide
			caps.reverse()
			for cap in caps:
				right -= _cap_width(cap[0])
				kit.key(self, Vector2(right, y + 0.875 * rem), cap[0], 1.75, 1.05, false, cap[1])
				right -= 0.35 * rem
			y += 3.5 * rem

func _cap_width(name: String) -> float:
	return maxf(1.75 * kit.rem, kit.width(name, 1.05, "c600") + 0.9 * kit.rem)

func _pause(box: Rect2) -> void:
	var rem := kit.rem
	_head(box, "pause")
	_menu(box.position + Vector2(-1.1, 4.2 + 2.6) * rem, "pause")
	var at := Vector2(box.end.x - 28.0 * rem, box.position.y)
	kit.text(self, at, "Mission", 1.9, "c600", Kit.PAPER, Kit.LEFT, 1.2)
	at.y += (1.9 * 1.2 + 1.0) * rem
	for step in game.mission.steps():
		var now: bool = step.state == "now"
		var tint := kit.paper(1.0 if now else 0.72)
		kit.hair(self, at, 28.0 * rem, kit.paper(0.16))
		kit.icon(self, {"done": "tick", "now": "now", "todo": "todo"}[step.state], Rect2(at + Vector2(0, 0.82) * rem, Vector2(1.2, 1.2) * rem), tint if step.state == "todo" else Color.WHITE)
		kit.text(self, at + Vector2(2.3, 0.62) * rem, step.title, 1.22, "s500", tint, Kit.LEFT, 1.3)
		if step.time > 0:
			kit.text(self, at + Vector2(28.0, 0.62) * rem, Kit.clock(step.time), 1.22, "s500", tint, Kit.RIGHT, 1.3)
		at.y += (1.24 + 1.22 * 1.3) * rem + kit.stroke()
	if game.pad.lost:
		kit.icon(self, "now", Rect2(at + Vector2(0, 1.6) * rem, Vector2(1.2, 1.2) * rem))
		kit.text(self, at + Vector2(2.3, 1.42) * rem, "Controller disconnected", 1.22, "s500", Kit.PAPER, Kit.LEFT, 1.3)

func _death(box: Rect2) -> void:
	var rem := kit.rem
	var tall: float = (6.6 + 0.7 + 1.45 * 1.4 + 2.1 + 3.35 * ui.rows_of("death").size()) * rem
	var at := Vector2(box.position.x, box.end.y - 5.6 * rem - tall)
	kit.text(self, at, "Killed in action", 6.6, "c700")
	at.y += 7.3 * rem
	kit.text(self, at, game.mission.death_text, 1.45, "s500", kit.paper(0.9), Kit.LEFT, 1.4)
	at.y += (1.45 * 1.4 + 2.1) * rem
	_menu(at - Vector2(1.1 * rem, 0), "death")

func _report(box: Rect2) -> void:
	var rem := kit.rem
	var r: Dictionary = game.mission.report
	if r.is_empty():
		return
	var at := box.position
	kit.text(self, at, "Extraction complete", 4.2, "c700")
	at.y += 4.7 * rem
	kit.text(self, at, "Saltworks depot, %s difficulty" % r.difficulty, 1.4, "s500", kit.paper(0.86), Kit.LEFT, 1.4)
	at.y += (1.4 * 1.4 + 2.2) * rem
	var count := clampf(report_time / 1.1, 0.0, 1.0)
	var score := Kit.thousands(r.score * (1.0 - pow(1.0 - count, 3.0)))
	kit.text(self, at, score, 8.0, "c700", Kit.PAPER, Kit.LEFT, 0.78)
	var note := at + Vector2(kit.width(score, 8.0, "c700") + 2.6 * rem, (8.0 * 0.78 - 1.7 * 1.1 - 1.25 * 1.4) * rem)
	kit.text(self, note, "New best score" if r.record else "Mission score", 1.7, "c600", Kit.SIGNAL, Kit.LEFT, 1.1)
	kit.text(self, note + Vector2(0, 1.87 * rem), "This run beats every earlier one at this difficulty." if r.record else "Best at this difficulty: " + Kit.thousands(r.best), 1.25, "s500", kit.paper(0.84), Kit.LEFT, 1.4)
	at.y += (8.0 * 0.78 + 2.2) * rem
	var wide := (box.size.x - 5.0 * rem) * 0.5
	var share := roundi(100.0 * r.headshots / r.kills) if r.kills else 0
	_stats(at, wide, "Performance", [["Kills", str(r.kills)], ["Headshots", "%d (%d%%)" % [r.headshots, share]], ["Accuracy", "%d%%" % roundi(r.accuracy * 100.0)],
		["Longest streak", str(r.streak)], ["Damage taken", Kit.thousands(r.damage)], ["Deaths", str(r.deaths)]])
	var times: Array = r.steps.map(func(step): return [step.title, Kit.clock(step.time)])
	times.append(["Total time", Kit.clock(r.time)])
	_stats(at + Vector2(wide + 5.0 * rem, 0), wide, "Timeline", times)
	var row := Vector2(box.position.x - 1.1 * rem, box.end.y - 3.35 * rem)
	for key in ui.rows_of("report"):
		row.x += _item(row, key, "report", {"width": 19.0}).size.x + 0.6 * rem

func _stats(at: Vector2, wide: float, title: String, rows: Array) -> void:
	var rem := kit.rem
	kit.text(self, at, title, 1.6, "c600")
	at.y += 2.4 * rem
	for row in rows:
		kit.hair(self, at, wide, kit.paper(0.18))
		at.y += kit.stroke()
		# Both texts stand on one baseline.
		kit.text(self, at + Vector2(0, 1.075 * rem), row[0], 1.25, "s500", kit.paper(0.84), Kit.LEFT)
		kit.text(self, at + Vector2(wide, 0.67 * rem), row[1], 1.7, "c600", Kit.PAPER, Kit.RIGHT)
		at.y += (1.36 + 1.82) * rem

# ---------- credits ----------

func _wrapped(string: String, rems: float, face: String, limit: float) -> PackedStringArray:
	var id := "%s|%.2f|%s|%d" % [string, rems, face, roundi(limit)]
	if not _lines.has(id):
		if _lines.size() > 900:
			_lines.clear()
		_lines[id] = kit.wrap(string, rems, face, limit)
	return _lines[id]

## Two balanced columns. Each entry is measured first, then drawn when it is in view.
func _draw_credits() -> void:
	var rem := kit.rem
	var box := frame()
	_credits.position = Vector2(box.position.x, box.position.y + 7.0 * rem)
	_credits.size = Vector2(box.size.x, box.size.y - 11.0 * rem)
	kit.alpha = shown.get("credits", 0.0)
	kit.base = Transform2D.IDENTITY
	var wide := (box.size.x - 5.5 * rem) * 0.5
	var blocks := []
	var total := 0.0
	for section in kit.source.credits:
		blocks.append([(1.8 * 1.2 + 0.5) * rem, "title", section.title])
		for i in section.entries.size():
			var entry: Dictionary = section.entries[i]
			var parts := []
			if entry.has("text"):
				parts.append([_wrapped(entry.text, 1.08, "s400", wide), "s400", 0.86])
			else:
				parts.append([_wrapped(entry.title, 1.08, "s500", wide), "s500", 1.0])
				if entry.get("by", "") != "":
					parts.append([_wrapped(entry.by, 1.08, "s400", wide), "s400", 0.86])
				for link in entry.get("links", []):
					parts.append([_wrapped(link.trim_prefix("https://").trim_prefix("http://").trim_prefix("www."), 1.08, "s400", wide), "s400", 0.62])
				if entry.get("used", "") != "":
					parts.append([_wrapped("Used for: " + entry.used, 1.08, "s400", wide), "s400", 0.62])
			var tall := 0.8 * rem
			for part in parts:
				tall += part[0].size() * 1.62 * rem
			if i == section.entries.size() - 1:
				tall += 2.0 * rem
			blocks.append([tall, "entry", parts])
	for block in blocks:
		total += block[0]
	var x := 0.0
	var y := 0.0
	var longest := 0.0
	for i in blocks.size():
		var block: Array = blocks[i]
		# A heading stays with the entry below it.
		var needed: float = block[0] + (blocks[i + 1][0] if block[1] == "title" and i + 1 < blocks.size() else 0.0)
		if x == 0.0 and y + needed * 0.5 > total * 0.5:
			x = wide + 4.0 * rem
			y = 0.0
		var top := y - scroll
		if top < _credits.size.y and top + block[0] > 0.0:
			if block[1] == "title":
				kit.text(_credits, Vector2(x, top), block[2], 1.8, "c600", Kit.PAPER, Kit.LEFT, 1.2)
			else:
				kit.hair(_credits, Vector2(x, top), wide, kit.paper(0.13))
				var line := top + 0.4 * rem
				for part in block[2]:
					line += kit.paragraph(_credits, Vector2(x, line), part[0], 1.08, part[1], kit.paper(part[2]), Kit.LEFT, 1.5)
		y += block[0]
		longest = maxf(longest, y)
	scroll_limit = maxf(0.0, longest - _credits.size.y)
	if scroll_limit > 0.0:
		var bar := _credits.size.y * _credits.size.y / longest
		kit.rect(_credits, Rect2(_credits.size.x - 0.35 * rem, (_credits.size.y - bar) * scroll / scroll_limit, 0.35 * rem, bar), kit.paper(0.4))
	kit.alpha = 1.0
