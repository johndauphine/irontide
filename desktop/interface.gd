extends Control
## The interface of the desktop client. It looks and reads like the browser's:
##   ui/kit.gd      units, colours, type and icons of the shared style sheet
##   ui/hud.gd      the display during play
##   ui/screens.gd  the full-screen pages
##   ui/options.gd  the settings and where their values live
## This file decides which page is open, moves the focus and takes input.

const Kit := preload("res://ui/kit.gd")
const DIRECTIONS := ["up", "down", "left", "right"]
const PAGES := {"menu": "title", "paused": "pause", "dead": "death", "won": "report"}
const ROWS := {
	"title": ["deploy", "difficulty", "light", "settings", "controls", "credits", "quit"],
	"pause": ["resume", "retry", "settings", "controls", "credits", "menu"],
	"death": ["retry", "restart", "menu"],
	"report": ["again", "menu", "credits"],
}
## After the last objective the picture fades to black, then the report opens.
const REPORT := {"fade": 1.2, "open": 1.9}
const FADE_SECONDS := 0.5

var game
var mission
var weapon
var player
var kit: Kit
var options := preload("res://ui/options.gd").new()
var display := preload("res://ui/hud.gd").new()
var veil := ColorRect.new()
var screens := preload("res://ui/screens.gd").new()
## The page opened from a menu: settings, controls, credits, or nothing.
var page := ""
var selected := 0
var tab := 0
var last_setting := "quality"
## Title camera.
var elapsed := 0.0
var shot_index := 0
var _parents := 0
var _dragging := -1
var _since_state := 0.0
var _black := 0.0

func setup(root) -> void:
	game = root
	player = root.player
	mission = root.mission
	weapon = root.arsenal
	set_anchors_and_offsets_preset(PRESET_FULL_RECT)
	mouse_filter = MOUSE_FILTER_IGNORE
	kit = Kit.new()
	options.setup(game, kit.source)
	veil.color = Color(Color8(3, 5, 6), 0.0)
	veil.mouse_filter = MOUSE_FILTER_IGNORE
	for layer in [display, veil, screens]:
		add_child(layer)
	veil.set_anchors_and_offsets_preset(PRESET_FULL_RECT)
	display.setup(self)
	screens.setup(self)
	_resize()

## Set by look.gd to draw the pages as on a screen with this scale.
var screen_scale := 0.0

func _resize() -> void:
	var pixels := get_viewport().get_screen_transform().get_scale().x if is_inside_tree() else 1.0
	kit.resize(size if size.x > 0 else Vector2(1600, 900), pixels, game.hud_scale, screen_scale if screen_scale > 0.0 else DisplayServer.screen_get_scale())

# ---------- what the game reports ----------

func clear() -> void:
	display.reset()

func radio(who: String, line: String) -> void:
	display.say(who, line)

func notify(message: String) -> void:
	display.notify(message)

func banner(title: String, line: String) -> void:
	display.banner(title, line, true)

func brief(lines: PackedStringArray) -> void:
	display.brief(lines)

func killed(kind: String, cause: String, headshot: bool) -> void:
	display.kill(kind, cause, headshot)

func points(value: int, reason: String) -> void:
	display.score(value, reason)

func incoming(amount: float, at: Vector3) -> void:
	display.damaged(amount, at)

func hit() -> void:
	game.audio.play("hit", -10)

## The game moved on: a menu, play, pause, death or the report.
func changed(state: String) -> void:
	page = ""
	selected = 0
	_dragging = -1
	_since_state = 0.0
	if state == "menu":
		display.reset()

# ---------- pages and focus ----------

## The page on screen, or an empty name during play.
func current() -> String:
	if not page.is_empty():
		return page
	if game.state == "won" and _since_state < REPORT.open and not game.testing:
		return ""
	return PAGES.get(game.state, "")

func rows_of(which: String) -> Array:
	return ROWS.get(which, [])

func _rows() -> Array:
	var open := page if not page.is_empty() else str(PAGES.get(game.state, ""))
	return options.tabs[tab].keys if open == "settings" else rows_of(open)

func focused() -> String:
	var keys := _rows()
	return keys[clampi(selected, 0, keys.size() - 1)] if not keys.is_empty() else ""

func _value(key: String) -> bool:
	return key in ["difficulty", "light"] or page == "settings"

func _focus(index: int) -> void:
	if index != selected:
		selected = index
		_sound("ui.hover")
	if page == "settings":
		last_setting = focused()

func _sound(cue: String) -> void:
	game.audio.play(cue, -14)

func _open(which: String) -> void:
	_parents = selected
	page = which
	selected = 0
	if which == "credits":
		screens.scroll = 0.0
		screens.scroll_wanted = 0.0
	if which == "settings":
		last_setting = focused()

func _act(key: String) -> void:
	_sound("ui.click")
	match key:
		"deploy": game.deploy(false, not game.testing)
		"again", "restart": game.deploy()
		"resume": game._state("playing")
		"retry": game.deploy(true)
		"menu": game.menu()
		"settings", "controls", "credits": _open(key)
		"quit": get_tree().quit()
		_: _adjust(key, 1)

func _adjust(key: String, by: int) -> void:
	match key:
		"difficulty": game.difficulty = posmod(game.difficulty + by, 3)
		"light": game.dusk = not game.dusk
		_:
			options.step(key, by)
			return
	game.apply_settings()

func _back() -> void:
	if not page.is_empty():
		page = ""
		selected = clampi(_parents, 0, maxi(0, _rows().size() - 1))
		_dragging = -1
		_sound("ui.back")
	elif game.state == "paused":
		game._state("playing")

func open_tab(index: int) -> void:
	tab = posmod(index, options.tabs.size())
	selected = 0
	_dragging = -1
	last_setting = focused()

## One navigation step from the keyboard or the controller. The pad reader owns
## press edges and the repeat of a held direction.
func pad_action(action: String) -> void:
	if current().is_empty():
		return
	var keys := _rows()
	match action:
		"up", "down":
			var step := 1 if action == "down" else -1
			if page == "credits":
				screens.scroll_wanted += step * 90.0
			elif not keys.is_empty():
				_focus(posmod(selected + step, keys.size()))
		"left", "right":
			var step := 1 if action == "right" else -1
			if _value(focused()):
				_adjust(focused(), step)
				_sound("ui.hover")
			elif page.is_empty() and game.state == "won":
				_focus(posmod(selected + step, keys.size()))
		"accept":
			if not keys.is_empty():
				_act(focused())
		"lb", "rb":
			if page == "settings":
				open_tab(tab + (1 if action == "rb" else -1))
		"menu", "back":
			_back()

# ---------- input ----------

func _input(event: InputEvent) -> void:
	if not game or game.testing:
		return
	if event is InputEventKey and event.pressed:
		_key(event)
	elif event is InputEventMouse and not current().is_empty():
		_mouse(event)

func _key(event: InputEventKey) -> void:
	match event.keycode:
		KEY_F11, KEY_F3, KEY_F5:
			if not event.echo:
				options.step({KEY_F11: "window", KEY_F3: "showFps", KEY_F5: "cameraView"}[event.keycode], 1)
			return
	if game.state == "playing":
		if event.keycode in [KEY_ESCAPE, KEY_P] and not event.echo:
			game._state("paused")
			get_viewport().set_input_as_handled()
		return
	var command: String = {KEY_ESCAPE: "back", KEY_P: "back", KEY_BACKSPACE: "back", KEY_UP: "up", KEY_W: "up", KEY_DOWN: "down", KEY_S: "down",
		KEY_LEFT: "left", KEY_A: "left", KEY_RIGHT: "right", KEY_D: "right", KEY_TAB: "up" if event.shift_pressed else "down",
		KEY_Q: "lb", KEY_E: "rb", KEY_ENTER: "accept", KEY_KP_ENTER: "accept", KEY_SPACE: "accept"}.get(event.keycode, "")
	if command.is_empty() or (event.echo and command not in DIRECTIONS):
		return
	pad_action(command)
	get_viewport().set_input_as_handled()

func _mouse(event: InputEventMouse) -> void:
	var at := event.position
	var button := event as InputEventMouseButton
	var click := button != null and button.pressed and button.button_index == MOUSE_BUTTON_LEFT
	if button and page == "credits" and button.button_index in [MOUSE_BUTTON_WHEEL_UP, MOUSE_BUTTON_WHEEL_DOWN]:
		screens.scroll_wanted += 90.0 if button.button_index == MOUSE_BUTTON_WHEEL_DOWN else -90.0
		return
	if button and not button.pressed:
		_dragging = -1
	if _dragging >= 0 and event is InputEventMouseMotion:
		_drag(at)
		return
	if click and screens.back_box.has_point(at):
		_back()
		return
	if click:
		for i in screens.tab_boxes.size():
			if screens.tab_boxes[i].has_point(at):
				open_tab(i)
				return
	for i in mini(screens.boxes.size(), _rows().size()):
		if not screens.boxes[i].has_point(at):
			continue
		_focus(i)
		if click:
			_click(i, at)
			get_viewport().set_input_as_handled()
		return

func _click(index: int, at: Vector2) -> void:
	if screens.tracks.has(index):
		if screens.tracks[index].grow(0.5 * kit.rem).has_point(at):
			_dragging = index
			_drag(at)
	elif screens.steppers.has(index) and screens.steppers[index][0].has_point(at):
		_sound("ui.click")
		_adjust(focused(), -1)
	else:
		_act(focused())

func _drag(at: Vector2) -> void:
	var track: Rect2 = screens.tracks.get(_dragging, Rect2())
	if track.has_area():
		options.slide(focused(), (at.x - track.position.x) / track.size.x)

# ---------- per frame ----------

func _process(dt: float) -> void:
	if not game:
		return
	game.settle(dt)
	var real := dt / maxf(0.01, Engine.time_scale)
	_since_state += real
	_resize()
	if game.state == "menu":
		_title_camera(real)
	elif game.state == "won" and not game.testing:
		# Black between the last picture and the report, half a second each way.
		var dark: bool = _since_state >= REPORT.fade and _since_state < REPORT.open
		_black = move_toward(_black, 1.0 if dark else 0.0, real / FADE_SECONDS)
	else:
		_black = move_toward(_black, 0.0, real / FADE_SECONDS)
	veil.color.a = _black
	veil.visible = _black > 0.0
	display.advance(real if game.state != "paused" else 0.0, real, game.state in ["playing", "falling"])
	screens.advance(real, current())

## Slow moves over the level behind the title. Each view dips to black at its ends.
func _title_camera(dt: float) -> void:
	elapsed += dt
	var shot: Dictionary = game.data.shots[shot_index]
	if elapsed >= shot.duration:
		elapsed -= shot.duration
		shot_index = (shot_index + 1) % game.data.shots.size()
		shot = game.data.shots[shot_index]
	var start: Vector3 = player.vec(shot.from)
	var finish: Vector3 = player.vec(shot.to)
	game.lookout.fov = shot.fov
	game.lookout.look_at_from_position(start.lerp(finish, elapsed / shot.duration), player.vec(shot.target))
	_black = clampf(1.0 - minf(elapsed, shot.duration - elapsed) / 0.7, 0.0, 1.0)
