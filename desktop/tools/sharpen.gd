extends SceneTree
## Builds sharper copies of the level's textures for the High and Ultra presets: data/world/sharp.bin and sharp.json.
##
## The browser shrinks its textures to load fast. This tool goes back to the same Poly Haven originals (see
## tools/originals.mjs) and lays them out exactly as tools/level_textures.py does, so meshes and shaders stay as they are.
##   surfaces  colour 4096, normal and occlusion/roughness/height 2048 (twice the browser's size)
##   props     colour and normal 2048, occlusion/roughness/metal 1024 (twice the browser's size)
##   cut-outs  plants and wire mesh: colour and alpha 2048, normal and roughness 1024 (twice the browser's size)
## Whatever has no original, such as signs and stains, keeps the browser's picture, enlarged.
##
## godot --headless --path desktop --script res://tools/sharpen.gd

const WORLD := "res://data/world/"
const THUMB := 24
## Mean difference per channel, of 255, below which two thumbnails show the same picture.
const SAME := 2.5
## The same limit for a recoloured surface, whose tones are rounded once more.
const RECOLOURED := 4.0

## Surface: [folder, file, treatment]. A number is the neutral tone of a tintable surface. See ARCH in level_textures.py.
const SURFACES := {
	"brick": ["modular_factory_facade", "modular_factory_facade_brick", "sober"],
	"trim": ["modular_factory_facade", "modular_factory_facade_trim_01", null],
	"windows": ["modular_factory_facade", "modular_factory_facade_windows", null],
	"doors": ["modular_factory_facade", "modular_factory_facade_doors", null],
	"garage": ["modular_factory_facade", "modular_factory_facade_garage", null],
	"objects": ["modular_urban_apartments_facade", "modular_urban_apartments_facade_objects", null],
	"trim_a": ["modular_urban_apartments_facade", "modular_urban_apartments_facade_trim_01", "terracotta"],
	"trim_b": ["modular_urban_apartments_facade", "modular_urban_apartments_facade_trim_02", null],
	"plaster": ["white_plaster_02", "white_plaster_02", 0.74],
	"rubble": ["wall_bricks_plaster", "wall_bricks_plaster", null],
	"paint": ["green_metal_rust", "green_metal_rust", 0.72],
	"rust": ["rust_coarse_01", "rust_coarse_01", null],
	"concrete": ["dirty_concrete", "dirty_concrete", null],
	"concrete_wall": ["concrete_wall_006", "concrete_wall_006", null],
	"bitumen": ["bitumen", "bitumen", null],
	"corrugated": ["worn_corrugated_iron", "worn_corrugated_iron", null],
	"planks": ["old_planks_02", "old_planks_02", null],
	"tread": ["metal_plate", "metal_plate", null],
	"asphalt": ["asphalt_02", "asphalt_02", null],
	"asphalt_fine": ["asphalt_04", "asphalt_04", null],
	"slab": ["concrete_floor_damaged_01", "concrete_floor_damaged_01", 0.60],
	"pavement": ["concrete_pavement", "concrete_pavement", null],
	"gravel": ["brown_mud_rocks_01", "brown_mud_rocks_01", null],
	"dirt": ["stony_dirt_path", "stony_dirt_path", null],
}

var _originals := ""
var _info := {}
var _layers := []
var _web := PackedByteArray()
var _start := 0
var _problems := PackedStringArray()
var _lock := Mutex.new()
var _pictures := PackedStringArray()
var _thumbs := []
var _slots := []
var _cuts := []

func _init() -> void:
	_originals = ProjectSettings.globalize_path("res://.tools/originals")
	if not DirAccess.dir_exists_absolute(_originals):
		printerr("Run tools/originals.mjs first: ", _originals, " is missing.")
		quit(1)
		return
	# Drop the old pack first. If this run fails, the game falls back to the browser's textures.
	for old in ["sharp.json", "sharp.bin"]:
		if FileAccess.file_exists(WORLD + old):
			DirAccess.remove_absolute(WORLD + old)
	var index: Dictionary = JSON.parse_string(FileAccess.get_file_as_string(WORLD + "world.json"))
	_info = index.textures
	_layers = index.layers
	_read_web()
	_find_props()
	var file := FileAccess.open(WORLD + "sharp.tmp", FileAccess.WRITE)
	var sharp := {}
	_store(file, sharp, "arch", _layers.size(), _surface)
	_store(file, sharp, "prop", int(_info.prop_c.count), _page)
	_store(file, sharp, "cut", int(_info.cut_c.count), _cut_page)
	file.close()
	if not _problems.is_empty():
		printerr("Sharp textures failed:\n", "\n".join(_problems))
		DirAccess.remove_absolute(WORLD + "sharp.tmp")
		quit(1)
		return
	DirAccess.rename_absolute(WORLD + "sharp.tmp", WORLD + "sharp.bin")
	var out := FileAccess.open(WORLD + "sharp.json", FileAccess.WRITE)
	out.store_string(JSON.stringify(sharp))
	print("Sharp textures: %d surfaces, %d prop materials, %d cut-outs, %d MiB" % [SURFACES.size(), _slots.size(), _cuts.size(),
		FileAccess.open(WORLD + "sharp.bin", FileAccess.READ).get_length() / 1048576])
	quit()

func _problem(text: String) -> void:
	_lock.lock()
	_problems.append(text)
	_lock.unlock()

## Keep the texture part of world.bin in memory, because the workers read it at the same time.
func _read_web() -> void:
	var file := FileAccess.open(WORLD + "world.bin", FileAccess.READ)
	_start = int(_info.arch_c.offset)
	var last: Dictionary = _info.cut_n
	file.seek(_start)
	_web = file.get_buffer(int(last.offset) + int(last.stride) * int(last.count) - _start)

## The browser's picture of one layer, without mipmaps.
func _web_layer(key: String, layer: int) -> Image:
	var info: Dictionary = _info[key]
	var from := int(info.offset) - _start + int(info.stride) * layer
	var image := Image.create_from_data(int(info.width), int(info.height), true,
		Image.FORMAT_DXT5 if info.alpha else Image.FORMAT_DXT1, _web.slice(from, from + int(info.stride)))
	image.decompress()
	image.clear_mipmaps()
	if key == "cut_c":
		image.convert(Image.FORMAT_RGBA8)
		return image
	if info.alpha:
		# Normal X and Y come in green and alpha.
		var data := image.get_data()
		var rgb := PackedByteArray()
		rgb.resize(data.size() / 4 * 3)
		for i in data.size() / 4:
			rgb[i * 3] = data[i * 4 + 1]
			rgb[i * 3 + 1] = data[i * 4 + 3]
			rgb[i * 3 + 2] = 255
		return Image.create_from_data(image.get_width(), image.get_height(), false, Image.FORMAT_RGB8, rgb)
	image.convert(Image.FORMAT_RGB8)
	return image

func _open(folder: String, name: String, size: int) -> Image:
	var path := _originals.path_join(folder).path_join(name)
	if not FileAccess.file_exists(path):
		return null
	var image := Image.load_from_file(path)
	image.convert(Image.FORMAT_RGB8)
	if image.get_width() != size or image.get_height() != size:
		image.resize(size, size, Image.INTERPOLATE_LANCZOS)
	return image

static func _thumb(image: Image) -> PackedByteArray:
	var small: Image = image.duplicate()
	small.generate_mipmaps()
	small.resize(THUMB, THUMB, Image.INTERPOLATE_TRILINEAR)
	return small.get_data()

static func _apart(a: PackedByteArray, b: PackedByteArray) -> float:
	var sum := 0.0
	for i in a.size():
		sum += absf(a[i] - b[i])
	return sum / a.size()

static func _each(count: int, work: Callable) -> void:
	WorkerThreadPool.wait_for_group_task_completion(WorkerThreadPool.add_group_task(work, count))

# ---- compression

## Block compressed bytes with mipmaps, in the layout that Saltworks._texture_array expects.
func _pack(image: Image, kind: String) -> PackedByteArray:
	if kind == "n":
		# Two channels read as grey and alpha land in green and alpha, where the shaders look for them.
		image.convert(Image.FORMAT_RG8)
		image = Image.create_from_data(image.get_width(), image.get_height(), false, Image.FORMAT_LA8, image.get_data())
		image.convert(Image.FORMAT_RGBA8)
	image.generate_mipmaps()
	var four := kind == "n" or kind == "a"
	image.compress_from_channels(Image.COMPRESS_S3TC, Image.USED_CHANNELS_RGBA if four else Image.USED_CHANNELS_RGB)
	var wanted := Image.FORMAT_DXT5 if four else Image.FORMAT_DXT1
	if image.get_format() != wanted:
		_problem("Unexpected texture format %d" % image.get_format())
	return image.get_data()

## Make `count` layers of colour, normal and packed maps, a few at a time, and write them one array after another.
func _store(file: FileAccess, sharp: Dictionary, set_name: String, count: int, make: Callable) -> void:
	var done := []
	done.resize(count)
	_each(count, func(i: int) -> void:
		var images: Array = make.call(i)
		if set_name == "arch" and images[0] != null:
			var off := _apart(_thumb(images[0]), _thumb(_web_layer("arch_c", i)))
			if off > RECOLOURED:
				_problem("%s differs from the browser's picture by %.1f" % [_layers[i], off])
		# The packed bytes of every map, then the size of every map.
		var kinds := "ar" if set_name == "cut" else "cnr"
		done[i] = [[], []]
		for channel in kinds.length():
			done[i][0].append(_pack(images[channel], kinds[channel]))
			done[i][1].append(images[channel].get_width()))
	for channel in done[0][0].size():
		var key: String = set_name + "_" + "cnr"[channel]
		sharp[key] = {"offset": file.get_position(), "alpha": _info[key].alpha, "count": count,
			"width": done[0][1][channel], "height": done[0][1][channel], "stride": done[0][0][channel].size()}
		for layer in done:
			if layer[0][channel].size() != sharp[key].stride:
				_problem("Unequal layers in " + key)
			file.store_buffer(layer[0][channel])

# ---- surfaces

func _enlarged(key: String, layer: int, size: int) -> Image:
	var image := _web_layer(key, layer)
	image.resize(size, size, Image.INTERPOLATE_CUBIC)
	return image

func _surface(i: int) -> Array:
	var name: String = _layers[i]
	if not SURFACES.has(name):
		return [_enlarged("arch_c", i, 4096), _enlarged("arch_n", i, 2048), _enlarged("arch_r", i, 2048)]
	var source: Array = SURFACES[name]
	var colour := _open(source[0], source[1] + "_diff_4k.jpg", 4096)
	var normal := _open(source[0], source[1] + "_nor_gl_4k.jpg", 2048)
	var arm := _open(source[0], source[1] + "_arm_4k.jpg", 2048)
	if not colour or not normal or not arm:
		_problem("Missing original of " + name)
		return [_enlarged("arch_c", i, 4096), _enlarged("arch_n", i, 2048), _enlarged("arch_r", i, 2048)]
	if source[2] != null:
		colour = _treat(colour, source[2])
	var height := _open(source[0], source[1] + "_disp_4k.jpg", 2048)
	if not height:
		height = colour.duplicate()
		height.resize(2048, 2048, Image.INTERPOLATE_BILINEAR)
	return [colour, normal, _with_height(arm, height)]

## The recolouring that arch_layer() in level_textures.py applies.
static func _treat(image: Image, how: Variant) -> Image:
	var data := image.get_data()
	var count := data.size() / 3
	if how is float:
		# Tintable: remove the hue, set the average tone, keep the contrast and a trace of warm dirt.
		var bins := PackedInt32Array()
		bins.resize(256)
		var warm := Vector3.ZERO
		var samples := 0
		for i in range(0, data.size() - 2, 3 * 7):
			var tone := (data[i] * 0.3 + data[i + 1] * 0.59 + data[i + 2] * 0.11)
			bins[int(tone)] += 1
			warm += Vector3(data[i], data[i + 1], data[i + 2]) / maxf(tone, 5.1)
			samples += 1
		warm /= samples
		var middle := 0
		var seen := 0
		while seen < samples / 2:
			seen += bins[middle]
			middle += 1
		var gain := float(how) * 255.0 / maxf(middle - 0.5, 1.0)
		for i in count:
			var at := i * 3
			var r := data[at]
			var g := data[at + 1]
			var b := data[at + 2]
			var tone := r * 0.3 + g * 0.59 + b * 0.11
			var share := 1.0 / maxf(tone, 5.1)
			var base := tone * gain
			data[at] = int(clampf(base * (0.65 + 0.35 * clampf(r * share / warm.x, 0.5, 1.8)), 0.0, 255.0))
			data[at + 1] = int(clampf(base * (0.65 + 0.35 * clampf(g * share / warm.y, 0.5, 1.8)), 0.0, 255.0))
			data[at + 2] = int(clampf(base * (0.65 + 0.35 * clampf(b * share / warm.z, 0.5, 1.8)), 0.0, 255.0))
	elif how == "terracotta":
		for i in count:
			var at := i * 3
			var red := clampf((data[at] - data[at + 2]) / 25.5 - 1.0, 0.0, 1.0)
			if red > 0.0:
				var grey := (data[at] * 0.3 + data[at + 1] * 0.59 + data[at + 2] * 0.11) / 0.47 * 0.74 * red
				for k in 3:
					data[at + k] = int(minf(data[at + k] * (1.0 - red) + grey, 255.0))
	elif how == "sober":
		for i in count:
			var at := i * 3
			var grey := (data[at] * 0.3 + data[at + 1] * 0.59 + data[at + 2] * 0.11) * 0.38
			data[at] = int((grey + data[at] * 0.62) * 0.97)
			data[at + 1] = int((grey + data[at + 1] * 0.62) * 0.96)
			data[at + 2] = int((grey + data[at + 2] * 0.62) * 0.95)
	return Image.create_from_data(image.get_width(), image.get_height(), false, Image.FORMAT_RGB8, data)

## Put the height, stretched between its first and last percentile, into the blue channel.
static func _with_height(arm: Image, height: Image) -> Image:
	var data := arm.get_data()
	var relief := height.get_data()
	var bins := PackedInt32Array()
	bins.resize(256)
	var tones := PackedByteArray()
	tones.resize(relief.size() / 3)
	for i in tones.size():
		var tone := int(relief[i * 3] * 0.3 + relief[i * 3 + 1] * 0.59 + relief[i * 3 + 2] * 0.11 + 0.5)
		tones[i] = tone
		bins[tone] += 1
	var low := 0
	var seen := bins[0]
	while seen < tones.size() / 100:
		low += 1
		seen += bins[low]
	var high := 255
	seen = bins[255]
	while seen < tones.size() / 100:
		high -= 1
		seen += bins[high]
	var scale := 255.0 / maxf(high - low, 1.0)
	for i in tones.size():
		data[i * 3 + 2] = int(clampf((tones[i] - low) * scale, 0.0, 255.0))
	return Image.create_from_data(arm.get_width(), arm.get_height(), false, Image.FORMAT_RGB8, data)

# ---- props

## Find the original behind every square of the browser's prop pages by comparing thumbnails.
func _find_props() -> void:
	for folder in DirAccess.get_directories_at(_originals):
		for name in DirAccess.get_files_at(_originals.path_join(folder)):
			if name.ends_with("_diff_2k.jpg"):
				_pictures.append(folder + "/" + name)
	_thumbs.resize(_pictures.size())
	_each(_pictures.size(), func(i: int) -> void:
		_thumbs[i] = _thumb(_open(_pictures[i].get_slice("/", 0), _pictures[i].get_slice("/", 1), 256)))
	_each(int(_info.prop_c.count), func(page: int) -> void:
		_search(_slots, page, _web_layer("prop_c", page), Rect2i(0, 0, 1024, 1024)))
	_each(int(_info.cut_c.count), func(page: int) -> void:
		# The originals of cut-outs are black around the outline, so compare with a black surround.
		var image := _web_layer("cut_c", page)
		image.premultiply_alpha()
		image.convert(Image.FORMAT_RGB8)
		_search(_cuts, page, image, Rect2i(0, 0, 1024, 1024)))

func _search(slots: Array, page: int, image: Image, area: Rect2i) -> void:
	var thumb := _thumb(image.get_region(area))
	if thumb.count(thumb[0]) == thumb.size():
		return # Nothing here.
	var best := SAME
	var found := -1
	for i in _thumbs.size():
		var off := _apart(thumb, _thumbs[i])
		if off < best:
			best = off
			found = i
	if found >= 0:
		_lock.lock()
		slots.append([page, area, _pictures[found]])
		_lock.unlock()
	elif area.size.x > 256:
		var half := area.size / 2
		for corner in 4:
			_search(slots, page, image, Rect2i(area.position + Vector2i(corner % 2, corner / 2) * half, half))

func _page(page: int) -> Array:
	var sheets := [_enlarged("prop_c", page, 2048), _enlarged("prop_n", page, 2048), _enlarged("prop_r", page, 1024)]
	for slot in _slots:
		if slot[0] != page:
			continue
		var folder: String = slot[2].get_slice("/", 0)
		var name: String = slot[2].get_slice("/", 1)
		for channel in 3:
			var scale: int = sheets[channel].get_width() / 1024
			var size: int = slot[1].size.x * scale
			var image := _open(folder, name.replace("_diff_", ["_diff_", "_nor_gl_", "_arm_"][channel]), size)
			if not image:
				continue # The material has no such map. The enlarged page holds its plain value.
			if channel == 2 and _dark(image):
				_open_occlusion(image)
			sheets[channel].blit_rect(image, Rect2i(0, 0, size, size), slot[1].position * scale)
	return sheets

func _cut_page(page: int) -> Array:
	var colour := _enlarged("cut_c", page, 2048)
	var bend := _enlarged("cut_n", page, 1024)
	for slot in _cuts:
		if slot[0] != page:
			continue
		var folder: String = slot[2].get_slice("/", 0)
		var name: String = slot[2].get_slice("/", 1)
		var area: Rect2i = slot[1]
		var size := area.size.x * 2
		var picture := _open(folder, name, size)
		var under := colour.get_region(Rect2i(area.position * 2, Vector2i(size, size)))
		colour.blit_rect(_cut_out(picture, under), Rect2i(0, 0, size, size), area.position * 2)
		var normal := _open(folder, name.replace("_diff_", "_nor_gl_"), area.size.x)
		var arm := _open(folder, name.replace("_diff_", "_arm_"), area.size.x)
		if normal and arm:
			var data := normal.get_data()
			var rough := arm.get_data()
			for i in range(0, data.size(), 3):
				data[i + 2] = rough[i + 1]
			normal.set_data(area.size.x, area.size.x, false, Image.FORMAT_RGB8, data)
			bend.blit_rect(normal, Rect2i(Vector2i.ZERO, area.size), area.position)
	return [colour, bend]

## Alpha from the black surround, as source_material() in level_textures.py. The surround keeps the browser's
## spread colour, so that smaller mipmaps have no dark fringe. An opaque square stays opaque.
static func _cut_out(picture: Image, under: Image) -> Image:
	var data := under.get_data()
	var fresh := picture.get_data()
	var solid := true
	for i in range(3, data.size(), 4 * 13):
		if data[i] < 128:
			solid = false
			break
	for i in data.size() / 4:
		var at := i * 3
		var level := maxi(fresh[at], maxi(fresh[at + 1], fresh[at + 2]))
		var alpha := 255 if solid else int(clampf((level - 14.0) / 17.85, 0.0, 1.0) * 255.0)
		if alpha > 127:
			data[i * 4] = fresh[at]
			data[i * 4 + 1] = fresh[at + 1]
			data[i * 4 + 2] = fresh[at + 2]
		data[i * 4 + 3] = alpha
	return Image.create_from_data(under.get_width(), under.get_height(), false, Image.FORMAT_RGBA8, data)

## Some originals have no occlusion, which reads as black.
static func _dark(image: Image) -> bool:
	var data := image.get_data()
	var sum := 0
	for i in range(0, data.size(), 3 * 31):
		sum += data[i]
	return sum / (data.size() / (3.0 * 31)) < 12.0

static func _open_occlusion(image: Image) -> void:
	var data := image.get_data()
	for i in range(0, data.size(), 3):
		data[i] = 255
	image.set_data(image.get_width(), image.get_height(), false, Image.FORMAT_RGB8, data)
