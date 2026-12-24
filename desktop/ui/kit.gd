extends RefCounted
## The browser's style sheet as a drawing kit: its units, colours, type, icons
## and easing. Everything is measured in rem, so one page fits every window.
## Colours and sizes in ui/hud.gd and ui/screens.gd come from src/ui/ui.css.

const DATA := "res://data/ui/"
const INK := Color8(9, 12, 14)
const PAPER := Color8(236, 238, 234)
const SIGNAL := Color8(232, 178, 62)
const DANGER := Color8(214, 66, 44)
const DEEP := Color8(96, 124, 130)
const LOW := Color8(240, 104, 78)
const NIGHT := Color8(5, 8, 10)
const SHADE := Color8(4, 7, 9)
const FACES := {
	"c400": "barlow-condensed-latin-400-normal", "c500": "barlow-condensed-latin-500-normal",
	"c600": "barlow-condensed-latin-600-normal", "c700": "barlow-condensed-latin-700-normal",
	"s400": "barlow-semi-condensed-latin-400-normal", "s500": "barlow-semi-condensed-latin-500-normal",
}
## Outlines stand in for the blurred text shadows of the page: [width in rem, alpha].
const SHADOWS := {
	"": [],
	"hud": [[0.62, 0.05], [0.34, 0.09], [0.15, 0.42]],
	"strong": [[0.9, 0.06], [0.5, 0.12], [0.2, 0.5]],
	"soft": [[0.7, 0.05], [0.36, 0.08]],
}
## The fonts of the page have no arrows, so the browser borrows them from Times New
## Roman. These are its directions and widths, and the space between two, in font sizes.
const ARROWS := {"↑": [Vector2.UP, 0.5], "↓": [Vector2.DOWN, 0.5], "←": [Vector2.LEFT, 1.0], "→": [Vector2.RIGHT, 1.0]}
const ARROW_SPACE := 0.2
const LEFT := 0.0
const MIDDLE := 0.5
const RIGHT := 1.0

var source: Dictionary
var fonts := {}
var size := Vector2(1600, 900)
## Canvas units per rem, and screen pixels per canvas unit.
var rem := 13.33
var density := 1.0
## Screen pixels per pixel of the style sheet: 2.5 on a screen that Windows scales to 250%.
var scale := 1.0
## Applies to everything drawn, for pages and marks that fade as one.
var alpha := 1.0
var base := Transform2D.IDENTITY
var shadow := ""
var grain: Texture2D
var _icons := {}
var _guns := {}
var _patterns := []
var _colours := RegEx.create_from_string("rgb\\((\\d+) (\\d+) (\\d+)\\)")

func _init() -> void:
	source = JSON.parse_string(FileAccess.get_file_as_string(DATA + "ui.json"))
	var fallback := SystemFont.new()
	fallback.font_names = PackedStringArray(["Arial Narrow", "Segoe UI", "Arial"])
	for id in FACES:
		var face := FontVariation.new()
		face.base_font = load(DATA + "fonts/" + FACES[id] + ".woff2")
		face.fallbacks = [fallback] as Array[Font]
		fonts[id] = face
	for pair in source.guns:
		_patterns.append([RegEx.create_from_string("(?i)" + pair[0]), pair[1]])
	_make_grain()

## Fine noise over the dark pages, because 8-bit colour shows bands without it.
func _make_grain() -> void:
	var noise := RandomNumberGenerator.new()
	noise.seed = 11
	var pixels := PackedByteArray()
	for i in 128 * 128:
		var v := noise.randi_range(0, 255)
		pixels.append_array([v, v, v, 11])
	grain = ImageTexture.create_from_image(Image.create_from_data(128, 128, false, Image.FORMAT_RGBA8, pixels))

## Follow the window as UiSystem.#resize does, with the same smallest size in real pixels.
func resize(canvas: Vector2, pixels: float, hud_scale: float, screen: float) -> void:
	scale = maxf(1.0, screen)
	var smallest := 11.8 * scale / maxf(0.01, pixels)
	var next := maxf(smallest, 16.0 * minf(canvas.y / 1080.0, canvas.x / 1600.0)) * hud_scale
	if not is_equal_approx(next * pixels, rem * density):
		_icons.clear()
	size = canvas
	density = pixels
	rem = next

## cubic-bezier(.2, .75, .2, 1), solved for x with Newton's method.
static func ease_out(x: float) -> float:
	if x <= 0.0 or x >= 1.0:
		return clampf(x, 0.0, 1.0)
	var t := x
	for i in 5:
		var u := 1.0 - t
		var error := 0.6 * u * u * t + 0.6 * u * t * t + t * t * t - x
		t -= error / maxf(0.05, 0.6 * u * u + 1.8 * t * t)
	var v := 1.0 - t
	return 2.25 * v * v * t + 3.0 * v * t * t + t * t * t

static func clock(seconds: float) -> String:
	var s := maxi(0, roundi(seconds))
	return "%d:%02d" % [s / 60, s % 60]

## 12500 -> "12,500".
static func thousands(value: float) -> String:
	var digits := str(absi(roundi(value)))
	var at := digits.length() - 3
	while at > 0:
		digits = digits.insert(at, ",")
		at -= 3
	return digits if value > -0.5 else "-" + digits

func paper(opacity := 1.0) -> Color:
	return Color(PAPER, opacity)

func _fade(colour: Color) -> Color:
	return Color(colour, colour.a * alpha)

## Rest on whole screen pixels. Text and thin lines blur between them.
func snap(at: Vector2) -> Vector2:
	return (at * density).round() / density

func rect(on: CanvasItem, box: Rect2, colour: Color) -> void:
	on.draw_set_transform_matrix(base)
	on.draw_rect(box, _fade(colour))

## The thickness of a border of so many style sheet pixels. Like the browser, it
## grows with the screen scale and rounds down to whole screen pixels.
func stroke(pixels := 1.0) -> float:
	return maxf(1.0, floorf(pixels * scale)) / density

## The height of the window in style sheet pixels, for the rules that depend on it.
func window_height() -> float:
	return size.y * density / scale

## A line as thick as a `1px` border in the browser.
func hair(on: CanvasItem, from: Vector2, length: float, colour: Color) -> void:
	from = snap(from)
	rect(on, Rect2(from, Vector2(length, stroke())), colour)

func texture(on: CanvasItem, picture: Texture2D, box: Rect2, colour := Color.WHITE, tile := false) -> void:
	on.draw_set_transform_matrix(base)
	on.draw_texture_rect(picture, box, tile, _fade(colour))

func _size_in_pixels(rems: float) -> int:
	return maxi(4, roundi(rems * rem * density))

func width(string: String, rems: float, face: String) -> float:
	var pixels := _size_in_pixels(rems)
	return fonts[face].get_string_size(string, HORIZONTAL_ALIGNMENT_LEFT, -1, pixels).x * rems * rem / pixels

## One line of text. `at` is the top of the CSS line box and `line` its height in font sizes.
## `anchor` puts the left edge, the middle or the right edge of the text at that point.
func text(on: CanvasItem, at: Vector2, string: String, rems: float, face: String, colour := PAPER, anchor := LEFT, line := 1.0) -> void:
	if string.is_empty() or colour.a * alpha < 0.004:
		return
	var pixels := _size_in_pixels(rems)
	var unit := rems * rem / pixels
	# Both families rise 1.0 and fall 0.2 of their size, so the baseline sits here.
	at.y += (line * 0.5 + 0.4) * rems * rem
	if anchor > 0.0:
		at.x -= width(string, rems, face) * anchor
	if base.is_equal_approx(Transform2D(0.0, base.origin)):
		at = snap(at + base.origin) - base.origin
	on.draw_set_transform_matrix(base * Transform2D(0.0, Vector2(unit, unit), 0.0, at))
	for ring in SHADOWS[shadow]:
		var reach := maxi(1, roundi(ring[0] * rem * density))
		on.draw_string_outline(fonts[face], Vector2(0, 0.07 * rem / unit), string, HORIZONTAL_ALIGNMENT_LEFT, -1, pixels, reach, _fade(Color(0, 0, 0, ring[1] * colour.a)), TextServer.JUSTIFICATION_NONE, TextServer.DIRECTION_LTR, TextServer.ORIENTATION_HORIZONTAL, 1.0)
	on.draw_string(fonts[face], Vector2.ZERO, string, HORIZONTAL_ALIGNMENT_LEFT, -1, pixels, _fade(colour), TextServer.JUSTIFICATION_NONE, TextServer.DIRECTION_LTR, TextServer.ORIENTATION_HORIZONTAL, 1.0)

## Break a paragraph at spaces. `balance` evens out the lines like `text-wrap: balance`.
func wrap(string: String, rems: float, face: String, limit: float, balance := false) -> PackedStringArray:
	var lines := _break(string, rems, face, limit)
	if balance and lines.size() > 1:
		var low := limit / lines.size() * 0.8
		var high := limit
		for i in 8:
			var middle := (low + high) * 0.5
			if _break(string, rems, face, middle).size() > lines.size():
				low = middle
			else:
				high = middle
		lines = _break(string, rems, face, high)
	return lines

func _break(string: String, rems: float, face: String, limit: float) -> PackedStringArray:
	var lines := PackedStringArray()
	var current := ""
	for word in string.split(" "):
		var next := word if current.is_empty() else current + " " + word
		if not current.is_empty() and width(next, rems, face) > limit:
			lines.append(current)
			next = word
		# An address without spaces breaks anywhere.
		while width(next, rems, face) > limit and next.length() > 1:
			var cut := next.length() - 1
			while cut > 1 and width(next.left(cut), rems, face) > limit:
				cut -= 1
			lines.append(next.left(cut))
			next = next.substr(cut)
		current = next
	lines.append(current)
	return lines

## Draw a paragraph and return its height.
func paragraph(on: CanvasItem, at: Vector2, lines: PackedStringArray, rems: float, face: String, colour := PAPER, anchor := LEFT, line := 1.35) -> float:
	for i in lines.size():
		text(on, at + Vector2(0, i * line * rems * rem), lines[i], rems, face, colour, anchor, line)
	return lines.size() * line * rems * rem

## An icon of the page, drawn from its vector shape at the exact size on this screen.
func icon(on: CanvasItem, name: String, box: Rect2, colour := Color.WHITE) -> void:
	if colour.a * alpha < 0.004:
		return
	var pixels := maxi(4, ceili(box.size.x * density))
	var key := name + str(pixels)
	if not _icons.has(key):
		_icons[key] = _rasterise(source.icons[name], pixels)
	texture(on, _icons[key], box, colour)

func _rasterise(shape: Array, pixels: int) -> Texture2D:
	var view: PackedStringArray = shape[0].split(" ")
	var markup: String = shape[1].replace("currentColor", "#fff")
	for found in _colours.search_all(shape[1]):
		markup = markup.replace(found.get_string(), "#%02x%02x%02x" % [int(found.get_string(1)), int(found.get_string(2)), int(found.get_string(3))])
	var image := Image.new()
	image.load_svg_from_string('<svg xmlns="http://www.w3.org/2000/svg" width="%s" height="%s" viewBox="%s">%s</svg>' % [view[2], view[3], shape[0], markup], pixels / float(view[2]))
	return ImageTexture.create_from_image(image)

## Height over width of an icon, to place it without stretching.
func aspect(name: String) -> float:
	var view: PackedStringArray = source.icons[name][0].split(" ")
	return float(view[3]) / float(view[2])

## The silhouette of a gun, fitted into a box like `mask: contain`.
func gun(on: CanvasItem, id: String, box: Rect2, colour: Color, anchor := MIDDLE) -> void:
	if not _guns.has(id):
		var file := "carbine"
		for pair in _patterns:
			if pair[0].search(id):
				file = pair[1]
				break
		_guns[id] = load(DATA + "guns/" + file + ".webp")
	var picture: Texture2D = _guns[id]
	var fitted := picture.get_size() * minf(box.size.x / picture.get_width(), box.size.y / picture.get_height())
	texture(on, picture, Rect2(box.position + (box.size - fitted) * Vector2(anchor, 0.5), fitted), colour)

## A key cap. Outlined and round for the controller. Returns its width.
func key(on: CanvasItem, at: Vector2, name: String, height := 1.75, rems := 1.05, pad := false, outlined := false) -> float:
	var padding := 0.45 if height > 1.6 else 0.38
	var cap := maxf(height, width(name, rems, "c600") / rem + padding * 2.0) * rem
	var arrows := name.replace(" ", "")
	var only_arrows := not arrows.is_empty() and arrows.lstrip("←→↑↓").is_empty()
	if only_arrows:
		cap = maxf(height, _arrows_width(arrows) * rems + padding * 2.0) * rem
	var box := Rect2(at, Vector2(cap, height * rem))
	var style := StyleBoxFlat.new()
	style.bg_color = Color.TRANSPARENT if outlined else _fade(PAPER)
	style.set_corner_radius_all(roundi(height * rem * 0.5) if pad else 0)
	style.anti_aliasing_size = 0.6
	if outlined:
		style.border_color = _fade(paper(0.5))
		style.set_border_width_all(1)
	on.draw_set_transform_matrix(base)
	on.draw_style_box(style, box)
	var ink := PAPER if outlined else INK
	var kept := shadow
	shadow = ""
	if only_arrows:
		var x := cap * 0.5 - _arrows_width(arrows) * 0.5 * rems * rem
		for arrow in arrows:
			var wide: float = ARROWS[arrow][1] * rems * rem
			_arrow(on, at + Vector2(x + wide * 0.5, (height * 0.5 + 0.155 * rems) * rem), ARROWS[arrow][0], rems * rem, ink)
			x += wide + ARROW_SPACE * rems * rem
	else:
		text(on, at + Vector2(cap * 0.5, (height - rems) * 0.5 * rem), name, rems, "c600", ink, MIDDLE)
	shadow = kept
	return cap

func _arrows_width(arrows: String) -> float:
	var total := (arrows.length() - 1) * ARROW_SPACE
	for arrow in arrows:
		total += ARROWS[arrow][1]
	return total

## A thin arrow with an open head, `em` high or wide.
func _arrow(on: CanvasItem, at: Vector2, d: Vector2, em: float, colour: Color) -> void:
	var side := d.orthogonal()
	var line := maxf(1.0 / density, 0.075 * em)
	var tip := at + d * em * 0.43
	on.draw_set_transform_matrix(base)
	on.draw_line(at - d * em * 0.43, tip, _fade(colour), line, true)
	on.draw_polyline(PackedVector2Array([tip + (side * 0.17 - d * 0.24) * em, tip + (side * 0.06 - d * 0.09) * em, tip, tip - (side * 0.06 + d * 0.09) * em, tip - (side * 0.17 + d * 0.24) * em]), _fade(colour), line, true)

## CSS gradients. `stops` is [[offset, colour], ...].
static func gradient(stops: Array, radial := false, from := Vector2.ZERO, to := Vector2.RIGHT, pixels := Vector2i(256, 8)) -> GradientTexture2D:
	var ramp := Gradient.new()
	ramp.offsets = PackedFloat32Array(stops.map(func(s): return s[0]))
	ramp.colors = PackedColorArray(stops.map(func(s): return s[1]))
	var picture := GradientTexture2D.new()
	picture.gradient = ramp
	picture.width = pixels.x
	picture.height = pixels.y
	picture.fill_from = from
	picture.fill_to = to
	if radial:
		picture.fill = GradientTexture2D.FILL_RADIAL
	return picture
