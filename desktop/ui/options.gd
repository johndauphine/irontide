extends RefCounted
## The rows of the settings page. Labels, ranges and help text come from
## src/ui/settingsRows.js through the bake. This file joins each row to the
## place where the desktop keeps the value, and adds what only a window has.

const ON_OFF := [[true, "On"], [false, "Off"]]
const DISPLAY := {"key": "window", "label": "Display", "options": [["window", "Window"], ["full", "Full screen"]],
	"about": "Play in a window or on the whole screen. F11 switches at any time."}
const AUTOMATIC := "auto"
## Rows whose browser help speaks about browsers.
const ABOUT := {"vibration": "Shots, hits and explosions shake the controller."}
## Where each value lives: the owner within the game, and its property.
const PLACES := {
	"fov": ["player", "field_of_view"], "headBob": ["player", "head_bob"], "sensitivity": ["player", "sensitivity"],
	"showFps": ["", "fps"], "adsSensitivity": ["pad", "ads_sensitivity"], "invertY": ["pad", "invert_y"],
	"toggleAds": ["pad", "toggle_ads"], "toggleCrouch": ["pad", "toggle_crouch"], "padSensitivity": ["pad", "sensitivity"],
	"padDeadZone": ["pad", "dead_zone"], "aimAssist": ["pad", "aim_assist"], "vibration": ["pad", "vibration"],
	"masterVolume": ["", "volume"], "effectsVolume": ["", "effects_volume"], "musicVolume": ["", "music_volume"],
	"hudScale": ["", "hud_scale"], "crosshair": ["", "crosshair"], "minimapRotate": ["", "map_turns"], "subtitles": ["", "subtitles"],
}

var game
var tabs := []
var rows := {}
var notes: Dictionary

func setup(root, source: Dictionary) -> void:
	game = root
	notes = source.preset_notes
	for tab in source.settings:
		var list: Array = tab.rows.duplicate()
		if tab.tab == "Graphics":
			list.insert(1, DISPLAY)
		for row in list:
			rows[row.key] = row
			if ABOUT.has(row.key):
				row.about = ABOUT[row.key]
		tabs.append({"tab": tab.tab, "keys": list.map(func(row): return row.key)})

func _owner(key: String) -> Object:
	var where: String = PLACES[key][0]
	return game if where.is_empty() else game.get(where)

func read(key: String) -> Variant:
	match key:
		"quality": return AUTOMATIC if game.automatic else game.quality
		"cameraView": return "third" if game.third else "first"
		"window": return "window" if game.get_window().mode == Window.MODE_WINDOWED else "full"
	return _owner(key).get(PLACES[key][1])

func write(key: String, value: Variant) -> void:
	match key:
		"quality": game.choose_quality(-1 if value is String else value)
		"cameraView": game.third = value == "third"
		"window": game.get_window().mode = Window.MODE_WINDOWED if value == "window" else Window.MODE_FULLSCREEN
		_: _owner(key).set(PLACES[key][1], value)
	game.apply_settings()

func choices(key: String) -> Array:
	if key == "quality":
		var list := [[AUTOMATIC, "Automatic"]]
		for i in game.preset_count():
			list.append([i, game.PRESETS[i]])
		return list
	return rows[key].get("options", [])

## One press of left or right. Lists go round and sliders stop at their ends.
func step(key: String, by: int) -> void:
	var list := choices(key)
	if list.is_empty():
		var span: Array = rows[key].range
		slide(key, (float(read(key)) + by * float(span[2]) - span[0]) / (span[1] - span[0]))
		return
	var now := 0
	for i in list.size():
		if list[i][0] is String == read(key) is String and list[i][0] == read(key):
			now = i
	write(key, list[posmod(now + by, list.size())][0])

## Set a slider from a share of its length, on the nearest step.
func slide(key: String, share: float) -> void:
	var span: Array = rows[key].range
	var value := snappedf(lerpf(span[0], span[1], clampf(share, 0.0, 1.0)), span[2])
	if not is_equal_approx(value, read(key)):
		write(key, value)

func share(key: String) -> float:
	var span: Array = rows[key].range
	return clampf(inverse_lerp(span[0], span[1], float(read(key))), 0.0, 1.0)

func shown(key: String) -> String:
	var value: Variant = read(key)
	if key == "quality" and game.automatic:
		return "Automatic (%s)" % game.PRESETS[game.quality]
	for choice in choices(key):
		if choice[0] is String == value is String and choice[0] == value:
			return choice[1]
	match rows[key].get("format", ""):
		"percent": return "%d%%" % roundi(value * 100.0)
		"times": return "%.2f" % value
		"degrees": return "%d°" % roundi(value)
	return str(value)

func about(key: String) -> String:
	if key != "quality":
		return rows[key].about
	var id: String = game.PRESETS[game.quality].to_lower()
	var lead := "The game looked at this computer's graphics and chose %s. " % game.PRESETS[game.quality] if game.automatic else ""
	return lead + game.PRESET_NOTES.get(id, notes.get(id, ""))
