extends Control

const INK := Color("071419")
const WHITE := Color("f6f4ea")
const MUTED := Color("afc2c5")
const GOLD := Color("ffb653")
const MINT := Color("72e3c7")
const RED := Color("ff6753")
const PANEL := Color("061319cc")
const TEXT := {
	"deploy":"Deploy", "resume":"Resume", "retry":"Retry checkpoint", "settings":"Settings",
	"controls":"Controls", "menu":"Return to title", "back":"Back", "quit":"Quit game",
	"again":"Play again", "restart":"Restart mission", "difficulty":"Difficulty","light":"Time of day", "quality":"Graphics",
	"audio":"Volume", "sense":"Mouse speed", "fov":"Field of view", "fps":"Frame rate",
	"window":"Display", "camera":"Camera view", "bob":"Head bob",
	"pad_sensitivity":"Stick sensitivity", "dead_zone":"Stick dead zone",
	"ads_sensitivity":"Aiming sensitivity", "invert_y":"Invert vertical look",
	"toggle_ads":"Aim down sights", "toggle_crouch":"Crouch", "aim_assist":"Aim assist",
	"vibration":"Vibration"
}
const GENERAL := ["quality","camera","window","fps","fov","bob","sense","audio","back"]
const CONTROLLER := ["pad_sensitivity","dead_zone","ads_sensitivity","invert_y",
	"toggle_ads","toggle_crouch","aim_assist","vibration","back"]
const HELP := {
	"camera":"Switch between first person and a view over your shoulder.",
	"window":"Switch between windowed and fullscreen display.",
	"fps":"Show frames per second and the active renderer.",
	"fov":"Set the horizontal viewing angle in degrees.",
	"bob":"Adjust how much the camera moves as you walk and run.",
	"sense":"Adjust how quickly the camera turns with the mouse.",
	"audio":"Set the volume of all game sounds.",
	"pad_sensitivity":"Adjust how quickly you turn with the right stick.",
	"dead_zone":"Raise this if you move or turn with both sticks at rest.",
	"ads_sensitivity":"Adjust your look speed while aiming down sights.",
	"invert_y":"Push forward on the right stick to look down.",
	"toggle_ads":"Hold to aim or press once to aim and again to stop.",
	"toggle_crouch":"Hold to stay crouched or press once to change stance.",
	"aim_assist":"Slow the right stick over a target and help track it.",
	"vibration":"Feel gunfire, hits and blasts on supported controllers.",
	"back":"Changes are saved automatically."
}
const CONTROLS := [
	["W A S D","Move","Mouse","Look"],
	["Shift","Sprint","Space","Jump or mantle"],
	["C / Ctrl","Crouch or slide","V","Melee"],
	["Left click","Fire","Right click","Aim down sights"],
	["R","Reload","E / F","Hold to interact"],
	["G","Frag grenade","H","Smoke grenade"],
	["Q","Swap weapon","Wheel","Cycle weapons"],
	["1 / 2 / 3","Select weapon","B","Fire mode"],
	["T","Inspect weapon","F5","Camera view"],
	["Tab","Mission stats","Esc / P","Pause"],
	["F3","Frame rate","F11","Fullscreen"]
]
const PAD_CONTROLS := [
	["Left stick","Move","Right stick","Look"],
	["L3","Sprint","R3","Melee"],
	["A","Jump or mantle","B","Crouch or slide"],
	["RT","Fire","LT","Aim down sights"],
	["X","Tap to reload","X","Hold to interact"],
	["RB","Frag grenade","LB","Smoke grenade"],
	["Y","Swap weapon","right","Cycle weapons"],
	["up","Inspect weapon","left","Fire mode"],
	["down","Camera view","View","Mission stats"],
	["Menu","Pause","LB RB","Switch menu tabs"]
]
const BUTTON_COLORS := {"A":Color("a3e878"),"B":Color("ff806c"),"X":Color("73c8ff"),"Y":Color("ffcf62")}
const DIRECTIONS := {"up":Vector2.UP,"down":Vector2.DOWN,"left":Vector2.LEFT,"right":Vector2.RIGHT}
var controller_tab := false
var parent_selection := 0
var tabs: Array[Rect2] = []
var game
var mission
var weapon
var player
var page := ""
var selected := 0
var font := SystemFont.new()
var bold := SystemFont.new()
var display := SystemFont.new()
var gradient := GradientTexture2D.new()
var message := ""
var radio_time := 0.0
var hit_time := 0.0
var hurt_time := 0.0
var attacker: Vector3
var reward := ""
var reward_time := 0.0
var rows := []
var chart: Texture2D
var elapsed := 0.0
var shot_index := 0
var dip := 0.0

func setup(root) -> void:
	game = root
	player = root.player
	mission = root.mission
	weapon = root.arsenal
	set_anchors_and_offsets_preset(PRESET_FULL_RECT)
	mouse_filter = Control.MOUSE_FILTER_IGNORE
	font.font_names = PackedStringArray(["Bahnschrift","Segoe UI","Arial"])
	bold.font_names = font.font_names
	bold.font_weight = 700
	display.font_names = PackedStringArray(["Impact","Bahnschrift","Arial Black"])
	gradient.gradient = Gradient.new()
	gradient.gradient.offsets = PackedFloat32Array([0.0,0.25,0.48,0.72,1.0])
	gradient.gradient.colors = PackedColorArray([Color("051217fc"),Color("07171de5"),Color("06141a77"),Color("09172015"),Color("06141a22")])
	var nav: Dictionary = root.level.nav
	var map := Image.create_empty(int(nav.size[0]),int(nav.size[1]),false,Image.FORMAT_RGBA8)
	for i in range(0,nav.nodes.size(),3):
		map.set_pixel(int(nav.nodes[i]),int(nav.nodes[i+1]),Color("77999b") if nav.nodes[i+2] < 70 else Color("adc4b8"))
	chart = ImageTexture.create_from_image(map)

func clear() -> void:
	hit_time = 0
	hurt_time = 0
	reward_time = 0
	radio_time = 0

func radio(text: String) -> void:
	message = text
	radio_time = 6.0

func incoming(at: Vector3) -> void:
	attacker = at
	hurt_time = 0.85
	game.audio.play("hurtflesh",-9)

func points(value: int, head: bool) -> void:
	reward_time = 1.35
	reward = "+%d    %s" % [value,"HEADSHOT" if head else "ELIMINATION"]

func hit() -> void:
	hit_time = 0.18
	game.audio.play("hit",-10)

func _process(dt: float) -> void:
	if game.state == "playing":
		hit_time -= dt
		hurt_time -= dt
		reward_time -= dt
		radio_time -= dt
	elif game.state == "menu":
		elapsed += dt
		var shot: Dictionary = game.data.shots[shot_index]
		if elapsed >= shot.duration:
			elapsed -= shot.duration
			shot_index = (shot_index + 1) % game.data.shots.size()
			shot = game.data.shots[shot_index]
		var start: Vector3 = player.vec(shot.from)
		var finish: Vector3 = player.vec(shot.to)
		game.lookout.fov = shot.fov
		game.lookout.look_at_from_position(start.lerp(finish,elapsed/shot.duration),player.vec(shot.target))
		dip = clampf(1.0 - minf(elapsed,shot.duration - elapsed)/0.7,0.0,1.0)
	queue_redraw()

func _rows() -> Array:
	if page == "controls":
		return ["back"]
	if page == "settings":
		return CONTROLLER if controller_tab else GENERAL
	match game.state:
		"menu": return ["deploy","difficulty","light","quality","settings","controls","quit"]
		"paused": return ["resume","retry","settings","controls","menu"]
		"dead": return ["retry","restart","menu"]
		"won": return ["again","menu"]
	return []

func _value(key: String) -> String:
	match key:
		"difficulty": return game.MODES[game.difficulty].capitalize()
		"light": return "Dusk" if game.dusk else "Afternoon"
		"quality": return "Quality +" if game.quality == 2 and game.enhanced else game.PRESETS[game.quality]
		"camera": return "Third person" if game.third else "First person"
		"bob": return "%d%%" % roundi(player.head_bob*100)
		"fps": return "On" if game.fps else "Off"
		"fov": return "%d°" % int(player.field_of_view)
		"sense": return "%.1f" % player.sensitivity
		"audio": return "%d%%" % (game.volume*10)
		"window": return "Windowed" if get_window().mode == Window.MODE_WINDOWED else "Fullscreen"
		"pad_sensitivity": return "%.2f×" % game.pad.sensitivity
		"dead_zone": return "%d%%" % roundi(game.pad.dead_zone * 100.0)
		"ads_sensitivity": return "%.2f×" % game.pad.ads_sensitivity
		"invert_y","aim_assist","vibration": return "On" if game.pad.get(key) else "Off"
		"toggle_ads","toggle_crouch": return "Toggle" if game.pad.get(key) else "Hold"
	return ""

func _act(key: String, step := 1) -> void:
	match key:
		"deploy","again","restart": game.deploy()
		"resume": game._state("playing")
		"retry": game.deploy(true)
		"menu": game.menu()
		"settings","controls":
			parent_selection = selected
			page = key
			_switch_tab(key == "controls" and game.pad.using_pad)
		"back":
			page = ""
			tabs.clear()
			selected = clampi(parent_selection, 0, _rows().size()-1)
		"quit": get_tree().quit()
		"difficulty": game.difficulty = posmod(game.difficulty+step,3)
		"light": game.dusk = not game.dusk
		"quality": game.quality = posmod(game.quality+step,3)
		"audio": game.volume = posmod(game.volume+step,11)
		"camera": game.third = not game.third
		"bob": player.head_bob = posmod(roundi(player.head_bob*4)+step,7)*0.25
		"fps": game.fps = not game.fps
		"sense": player.sensitivity = clampf(player.sensitivity+0.1*step,0.2,3.0)
		"fov": player.field_of_view = clampf(player.field_of_view+3*step,65,110)
		"window": get_window().mode = Window.MODE_FULLSCREEN if get_window().mode == Window.MODE_WINDOWED else Window.MODE_WINDOWED
		"pad_sensitivity":
			game.pad.sensitivity = clampf(snappedf(game.pad.sensitivity + step * 0.05, 0.05), 0.3, 3.0)
		"dead_zone":
			game.pad.dead_zone = clampf(snappedf(game.pad.dead_zone + step * 0.01, 0.01), 0.04, 0.35)
		"ads_sensitivity":
			game.pad.ads_sensitivity = clampf(snappedf(game.pad.ads_sensitivity + step * 0.05, 0.05), 0.1, 2.0)
		"invert_y","toggle_ads","toggle_crouch","aim_assist","vibration":
			game.pad.set(key, not game.pad.get(key))
	if not _value(key).is_empty():
		game.apply_settings()
	rows.clear()

func _switch_tab(to_controller: bool) -> void:
	controller_tab = to_controller
	selected = 0
	rows.clear()
	queue_redraw()

# The pad reader owns press edges and directional repeat. Keyboard and
# controller share this focus path, including focus restoration on Back.
func pad_action(action: String) -> void:
	var keys := _rows()
	if keys.is_empty():
		return
	selected = clampi(selected, 0, keys.size()-1)
	match action:
		"up","down":
			selected = posmod(selected + (1 if action == "down" else -1), keys.size())
		"left","right":
			var step := 1 if action == "right" else -1
			if page == "controls":
				_switch_tab(not controller_tab)
			elif not _value(keys[selected]).is_empty():
				_act(keys[selected], step)
			elif game.state in ["won","dead"] and page == "":
				selected = posmod(selected + step, keys.size())
		"accept": _act(keys[selected])
		"lb","rb":
			if page in ["settings","controls"]:
				_switch_tab(not controller_tab)
		"menu","back":
			if not page.is_empty():
				_act("back")
			elif game.state == "paused":
				_act("resume")
	queue_redraw()

func _input(event: InputEvent) -> void:
	if not game or game.testing:
		return
	var keys := _rows()
	if event is InputEventKey and event.pressed:
		var command := ""
		match event.keycode:
			KEY_ESCAPE,KEY_P,KEY_BACKSPACE:
				if event.echo:
					return
				if game.state == "playing" and event.keycode != KEY_BACKSPACE:
					game._state("paused")
					get_viewport().set_input_as_handled()
					return
				command = "back"
			KEY_F11,KEY_F3,KEY_F5:
				if not event.echo:
					_act({KEY_F11:"window", KEY_F3:"fps", KEY_F5:"camera"}[event.keycode])
				return
			KEY_UP,KEY_W: command = "up"
			KEY_DOWN,KEY_S: command = "down"
			KEY_LEFT,KEY_A: command = "left"
			KEY_RIGHT,KEY_D: command = "right"
			KEY_TAB: command = "up" if event.shift_pressed else "down"
			KEY_Q: command = "lb"
			KEY_E: command = "rb"
			KEY_ENTER,KEY_KP_ENTER,KEY_SPACE: command = "accept"
		if keys.is_empty() or command == "" or (event.echo and command not in DIRECTIONS):
			return
		pad_action(command)
		get_viewport().set_input_as_handled()
	if keys.is_empty() or not event is InputEventMouse:
		return
	var click: bool = event is InputEventMouseButton and event.pressed and event.button_index == MOUSE_BUTTON_LEFT
	if click and not page.is_empty():
		for i in tabs.size():
			if tabs[i].has_point(event.position):
				_switch_tab(i == 1)
				get_viewport().set_input_as_handled()
				return
	for i in mini(rows.size(), keys.size()):
		var box: Rect2 = rows[i]
		if not box.has_point(event.position):
			continue
		selected = i
		if click:
			var right: float = box.end.x - event.position.x
			_act(keys[i], -1 if right > 122 and right < 252 else 1)
			get_viewport().set_input_as_handled()
		break

func label(at: Vector2, text: String, px := 20, color := WHITE, face: Font = null, align := HORIZONTAL_ALIGNMENT_LEFT, width := -1.0, shadow := false) -> void:
	if face == null:
		face = font
	if shadow:
		draw_string_outline(face,at,text,align,width,px,4,Color("031015aa"))
	draw_string(face,at,text,align,width,px,color)

func _draw() -> void:
	if not game:
		return
	if game.state == "falling":
		draw_rect(Rect2(Vector2.ZERO,size),Color(0.12,0.01,0.01,0.33*(1.0-game.fall_time)))
	elif game.state == "playing":
		_hud()
	else:
		if game.state == "menu" and dip > 0:
			draw_rect(Rect2(Vector2.ZERO,size),Color(0,0,0,dip))
		_menu()

func _insignia(pos: Vector2) -> void:
	draw_rect(Rect2(pos,Vector2(40,5)),GOLD)
	for side in [-1,1]:
		var center := pos + Vector2(20,0)
		draw_rect(Rect2(center + Vector2(side*6-4,8),Vector2(8,17)),GOLD)
		draw_line(center+Vector2(-side,36),center+Vector2(side*20,24),WHITE,4,true)

# A compact set of vector button glyphs, shared by menus and live prompts.
func _chip(at: Vector2, key: String, pad: bool) -> float:
	if pad and BUTTON_COLORS.has(key):
		var center := at + Vector2(14,0)
		var tint: Color = BUTTON_COLORS[key]
		draw_circle(center,14,INK)
		draw_circle(center,13,tint,false,2.0,true)
		label(at+Vector2(0,6),key,18,tint,bold,HORIZONTAL_ALIGNMENT_CENTER,28)
		return 28.0
	if pad and DIRECTIONS.has(key):
		var center := at + Vector2(14,0)
		draw_rect(Rect2(center-Vector2(5,14),Vector2(10,28)),MUTED)
		draw_rect(Rect2(center-Vector2(14,5),Vector2(28,10)),MUTED)
		var d: Vector2 = DIRECTIONS[key]
		draw_rect(Rect2(center+d*9-Vector2(5,5),Vector2(10,10)),GOLD)
		draw_circle(center,2.5,INK)
		return 28.0
	var symbol := pad and key in ["View","Menu"]
	var width := 36.0 if symbol else maxf(30.0,bold.get_string_size(key,HORIZONTAL_ALIGNMENT_LEFT,-1,16).x+15)
	var box := Rect2(at-Vector2(0,12),Vector2(width,25))
	draw_rect(box,INK if pad else WHITE)
	if pad:
		draw_rect(box,MUTED,false,1.5)
	if symbol:
		if key == "Menu":
			for i in [-1,0,1]:
				draw_line(at+Vector2(9,i*5),at+Vector2(27,i*5),WHITE,2)
		else:
			draw_rect(Rect2(at+Vector2(9,-7),Vector2(12,10)),WHITE,false,1.5)
			var front := Rect2(at+Vector2(15,-2),Vector2(12,10))
			draw_rect(front,INK)
			draw_rect(front,WHITE,false,1.5)
	else:
		label(at+Vector2(0,6),key,16,WHITE if pad else INK,bold,HORIZONTAL_ALIGNMENT_CENTER,width)
	return width

func _menu_tabs(x: float, y: float, width: float) -> void:
	var pad: bool = game.pad.using_pad
	var names := ["General" if page == "settings" else "Keyboard & mouse","Controller"]
	for i in 2:
		var box := Rect2(x+i*(width+6)*0.5,y,(width-6)*0.5,46)
		tabs.append(box)
		var active := controller_tab == (i == 1)
		draw_rect(box,Color("27414a") if active else PANEL)
		if active:
			draw_rect(Rect2(box.position+Vector2(0,43),Vector2(box.size.x,3)),GOLD)
		var key: String = (["LB","RB"] if pad else ["Q","E"])[i]
		var side := box.position.x+13 if i == 0 else box.end.x-51
		_chip(Vector2(side,y+22),key,pad)
		label(Vector2(box.position.x+10 if i == 0 else box.position.x-10,y+30),
			names[i],21,WHITE if active else MUTED,bold,HORIZONTAL_ALIGNMENT_CENTER,box.size.x)

func _control_guide(x: float, y: float, width: float) -> float:
	var bindings := PAD_CONTROLS if controller_tab else CONTROLS
	var h := 44.0 if controller_tab else 40.0
	for row in bindings:
		for i in 2:
			var left := x + i * (width+6) * 0.5
			draw_rect(Rect2(left,y,(width-6)*0.5,h-2),PANEL)
			var key: String = row[2*i]
			_chip(Vector2(left+14,y+h*0.5-1),key,controller_tab)
			if controller_tab and (key in DIRECTIONS or key in ["View","Menu"]):
				label(Vector2(left+60,y+h*0.5+5),key.capitalize(),16,MUTED,bold)
			label(Vector2(left+136,y+h*0.5+6),row[2*i+1],19,WHITE,font)
		y += h
	return y + 10

func _menu_help(key: String, at: Vector2, width: float) -> void:
	var hint: String = HELP.get(key,"")
	if key == "quality":
		var shadows: String = ["No shadows","Near shadows","Forward+ lighting" if game.enhanced else "Extended shadows"][game.quality]
		hint = "3D resolution   %d%%       /       %s" % [roundi(game.SCALES[game.quality]*100),shadows]
	draw_rect(Rect2(at,Vector2(width,54)),PANEL)
	draw_rect(Rect2(at,Vector2(3,54)),MINT)
	label(at+Vector2(16,34),hint,18,MUTED,font)

func _menu_hints(x: float) -> void:
	var pad: bool = game.pad.using_pad
	var actions := []
	if page != "controls":
		actions.append(["D-pad" if pad else "↑  ↓","Choose"])
		if page == "settings" or game.state == "menu":
			actions.append(["←  →","Adjust"])
		actions.append(["A" if pad else "Enter","Select"])
	if page == "controls":
		actions.append(["LB  RB" if pad else "Q  E","Switch tabs"])
	if not page.is_empty() or game.state == "paused":
		actions.append(["B" if pad else "Esc","Resume" if page.is_empty() else "Back"])
	for pair in actions:
		x += _chip(Vector2(x,size.y-53),pair[0],pad)+10
		label(Vector2(x,size.y-46),pair[1],18,WHITE,bold,HORIZONTAL_ALIGNMENT_LEFT,-1,true)
		x += bold.get_string_size(pair[1],HORIZONTAL_ALIGNMENT_LEFT,-1,18).x+28

func _menu() -> void:
	draw_texture_rect(gradient,Rect2(Vector2.ZERO,size),false)
	var x := 92.0
	var y := size.y * 0.5 - 378
	var width := 466.0 if page.is_empty() else (684.0 if page == "controls" else 572.0)
	_insignia(Vector2(x,y))
	label(Vector2(x+60,y+26),"K E S T R E L    /    S O U N D",18,MUTED,bold)
	var title: String = {"menu":"IRONTIDE","paused":"PAUSED","won":"EXTRACTED","dead":"K.I.A."}[game.state]
	var cursor := y + 239
	tabs.clear()
	if not page.is_empty():
		label(Vector2(x-3,y+131),page.to_upper(),85,WHITE,display)
		_menu_tabs(x,y+155,width)
		cursor = y + 214
		if controller_tab:
			var connected: bool = game.pad.connected
			var color := MINT if connected else GOLD
			draw_rect(Rect2(x+width-171,y+1,171,36),PANEL)
			draw_circle(Vector2(x+width-154,y+19),4.5,color)
			label(Vector2(x+width-140,y+26),"Connected" if connected else "Not connected",18,color,bold)
		if page == "controls":
			cursor = _control_guide(x,cursor,width)
	else:
		label(Vector2(x-3,y+156),title,120 if title == "IRONTIDE" else 93,WHITE,display)
		draw_rect(Rect2(x,y+181,46,4),GOLD)
		label(Vector2(x+60,y+191),"OPERATION   /   COLD HARBOUR",20,GOLD,bold)
		if game.state in ["won","dead","paused"]:
			label(Vector2(x,cursor+15),"%02d / 06    %s" % [mission.index+1,mission.phase.title],23,WHITE,bold)
			var stats := "%d pts     /     %d kills     /     %d headshots     /     %02d:%02d" % [mission.score,mission.kills,mission.heads,floori(mission.elapsed/60.0),int(mission.elapsed)%60]
			label(Vector2(x,cursor+54),stats,19,MUTED)
			if game.state == "won":
				label(Vector2(x,cursor+92),"Personal best     %d pts" % game.high_score,21,GOLD,bold)
			cursor += 124 if game.state == "won" else 84
	if game.state == "paused" and game.pad.lost:
		var notice := Rect2(size.x-427,58,351,52)
		draw_rect(notice,PANEL)
		draw_rect(Rect2(notice.position,Vector2(4,52)),RED)
		label(notice.position+Vector2(22,34),"Controller disconnected",22,WHITE,bold)
	var keys := _rows()
	rows.clear()
	for i in keys.size():
		var key: String = keys[i]
		var active := selected == i
		var value := _value(key)
		var main_action := key in ["deploy","resume","retry","again"] and i == 0
		var h := 68.0 if main_action else (45.0 if page == "settings" else 54.0)
		var box := Rect2(x,cursor,width,h)
		rows.append(box)
		if active or main_action:
			draw_rect(box,GOLD if active else Color("26373deb"))
		else:
			draw_rect(box,PANEL if not page.is_empty() else Color("08182065"))
		var color := INK if active else WHITE
		var baseline := cursor+h*0.5+8
		label(Vector2(x+20,baseline),TEXT[key].to_upper() if main_action else TEXT[key],26 if main_action else 22,color,bold)
		if value != "":
			label(Vector2(box.end.x-205,baseline),value,21,INK if active else GOLD,bold,HORIZONTAL_ALIGNMENT_CENTER,166)
			for side in [-1,1]:
				var p := Vector2(box.end.x-122+side*103,baseline-8)
				draw_polyline(PackedVector2Array([p+Vector2(-side*6,-6),p,p+Vector2(-side*6,6)]),INK if active else MUTED,2,true)
		elif main_action or active:
			var arrow := Vector2(box.end.x-33,baseline-8)
			if game.pad.using_pad:
				_chip(arrow-Vector2(14,0),"B" if key == "back" else "A",true)
			else:
				draw_line(arrow-Vector2(23,0),arrow,color,3,true)
				draw_polyline(PackedVector2Array([arrow+Vector2(-8,-8),arrow,arrow+Vector2(-8,8)]),color,3,true)
		cursor += h + (15 if main_action else 3)
	if page == "settings":
		_menu_help(keys[selected],Vector2(x,cursor+12),width)
	_menu_hints(x)
	var edge := size.x-76
	label(Vector2(edge-420,size.y-75),"SALTWORKS DEPOT",26,WHITE,bold,HORIZONTAL_ALIGNMENT_RIGHT,420,true)
	label(Vector2(edge-420,size.y-45),"TIDEWATER  1     /     " + ("19:26" if game.dusk else "17:42"),18,WHITE,font,HORIZONTAL_ALIGNMENT_RIGHT,420,true)

func _pin(world: Vector3, text: String, tint: Color, clamp_edge := true) -> void:
	var camera: Camera3D = player.camera
	var p := camera.unproject_position(world)
	var behind := camera.is_position_behind(world)
	if behind:
		p = Vector2(0 if camera.to_local(world).x < 0 else size.x,size.y*0.5)
	var limit := p.clamp(Vector2(74,154),size-Vector2(74,164))
	if (behind or p != limit) and not clamp_edge:
		return
	p = limit
	var diamond := PackedVector2Array([p+Vector2(-18,0),p+Vector2(0,-18),p+Vector2(18,0),p+Vector2(0,18),p+Vector2(-18,0)])
	draw_colored_polygon(diamond,PANEL)
	draw_polyline(diamond,tint,2,true)
	label(p+Vector2(-18,7),text,19,tint,bold,HORIZONTAL_ALIGNMENT_CENTER,36)
	if clamp_edge:
		label(p+Vector2(-55,42),"%d m" % roundi(world.distance_to(player.position)),18,WHITE,bold,HORIZONTAL_ALIGNMENT_CENTER,110,true)

func _radar() -> void:
	var corner := Vector2(45,size.y-231)
	var dim := Vector2(200,150)
	draw_rect(Rect2(corner-Vector2(4,4),dim+Vector2(8,8)),PANEL)
	draw_texture_rect(chart,Rect2(corner,dim),false,Color("ffffffa0"))
	var center := corner + dim/2
	var ratio := dim.x/90
	for id in mission.crates:
		var at: Vector3 = mission.vec(mission.sites[id].position)
		var spot := center + Vector2(at.x,at.z)*ratio
		draw_rect(Rect2(spot-Vector2(4,4),Vector2(8,8)),MINT)
	for enemy in game.squad.alive:
		var location: Vector3 = enemy.position
		if player.position.distance_to(location) < 18 or mission.phase.kind == "clear" and game.squad.count_alive() <= 2:
			draw_circle(center+Vector2(location.x,location.z)*ratio,4,RED)
	if mission.phase.has("place"):
		draw_circle(center+Vector2(mission.target.x,mission.target.z)*ratio,7,GOLD,false,3,true)
	var p := center + Vector2(player.position.x,player.position.z)*ratio
	var forward := Vector2.UP.rotated(-player.rotation.y)
	draw_colored_polygon(PackedVector2Array([p+forward*10,p+forward.rotated(2.45)*8,p+forward.rotated(-2.45)*8]),WHITE)

func _hud() -> void:
	var center := size * 0.5
	var w := size.x
	var h := size.y
	if hurt_time > 0:
		var alpha := clampf(hurt_time*1.6,0,1)
		draw_rect(Rect2(Vector2.ZERO,size),Color(0.7,0.03,0.01,alpha*0.14))
		var d: Vector3 = player.to_local(attacker)
		var a := Vector2(d.x,d.z).angle()
		draw_arc(center,118,a-0.38,a+0.38,32,Color(RED,alpha),7,true)
	if not weapon.scoped:
		_radar()
		for id in mission.crates:
			var site: Vector3 = mission.vec(mission.sites[id].position)
			if site.distance_to(player.position) < 16 and site.distance_to(player.position) > 2.5:
				_pin(site+Vector3.UP*0.92,"+",MINT,false)
		if mission.phase.has("place") and player.position.distance_to(mission.target) >= mission.radius:
			_pin(mission.target+Vector3.UP*1.9,mission.phase.letter,GOLD)
		if mission.phase.kind == "clear" and mission.pending.is_empty() and game.squad.count_alive() <= 2:
			for enemy in game.squad.alive:
				_pin(enemy.position+Vector3.UP*2.2,"!",RED)
		if player.third_person and game.shoulder.blocked:
			for slope in [-1,1]:
				var line := Vector2(10,10*slope)
				draw_line(center-line,center+line,RED,3,true)
		elif (player.third_person or weapon.ads < 0.7) and not weapon.reloading:
			for d in [Vector2.UP,Vector2.RIGHT,Vector2.DOWN,Vector2.LEFT]:
				var offset := 7.0+minf(10,player.velocity.length())
				draw_line(center+d*offset,center+d*(offset+8),PANEL,4)
				draw_line(center+d*offset,center+d*(offset+8),WHITE,2)
			draw_circle(center,2,WHITE)
	if hit_time > 0:
		for n in 4:
			var d := Vector2.RIGHT.rotated(PI*0.25+n*PI*0.5)
			draw_line(center+d*7,center+d*18,RED if reward_time>1.18 else WHITE,3,true)
	if reward_time > 0:
		label(center+Vector2(54,-28),reward,20,GOLD,bold,HORIZONTAL_ALIGNMENT_LEFT,-1,true)
	draw_rect(Rect2(40,38,444,110),PANEL)
	draw_rect(Rect2(40,38,4,110),GOLD)
	label(Vector2(63,67),"COLD HARBOUR     /     %02d    OF    06" % (mission.index+1),16,GOLD,bold)
	label(Vector2(62,101),mission.objective,25,WHITE,bold)
	label(Vector2(63,129),mission.detail,18,MUTED)
	if mission.fraction >= 0:
		draw_rect(Rect2(44,144,440*mission.fraction,4),MINT)
	_vitals(w)
	if game.fps:
		label(Vector2(w-369,99),"%d FPS    %s    %s" % [Engine.get_frames_per_second(),game.PRESETS[game.quality],"Forward+" if game.enhanced else "OpenGL"],17,MINT,bold,HORIZONTAL_ALIGNMENT_RIGHT,315)
	if radio_time > 0:
		# Keep a clear gutter on each side, including with the View button.
		var width := minf(738,w-914)
		var area := Vector2(maxf(508,center.x-width/2),38)
		draw_rect(Rect2(area,Vector2(width,94)),PANEL)
		label(area+Vector2(20,26),"LIGHTHOUSE   /   RADIO",16,MINT,bold)
		draw_multiline_string(font,area+Vector2(20,53),message,HORIZONTAL_ALIGNMENT_LEFT,width-40,19,2,WHITE)
	_prompt(center)
	var health_color := RED if player.health < 35 else WHITE
	draw_rect(Rect2(41,h-68,208,31),PANEL)
	label(Vector2(51,h-45),"+  %03d" % ceili(player.health),18,health_color,bold)
	for n in 10:
		draw_rect(Rect2(115+n*12.5,h-57,10,9),health_color if player.health > n*10 else Color("617073"))
	_ammunition(Vector2(w-388,h-177))

func _vitals(w: float) -> void:
	var pad: bool = game.pad.using_pad
	var clock := "%02d:%02d" % [floori(mission.elapsed/60.0),int(mission.elapsed)%60]
	var at := Vector2(w-382,38)
	var stats := "%06d   /   %d %s   /   %s" % [mission.score,mission.kills,"KILL" if mission.kills == 1 else "KILLS",clock]
	var height := 74.0 if game.fps else 46.0
	draw_rect(Rect2(at,Vector2(342,height)),PANEL)
	_chip(at+Vector2(13,23),"View" if pad else "Tab",pad)
	label(at+Vector2(55,30),stats,20,WHITE,bold,HORIZONTAL_ALIGNMENT_RIGHT,273)
	if not (game.pad.down("scoreboard") or (not game.testing and Input.is_physical_key_pressed(KEY_TAB))):
		return
	at.y += height + 4
	draw_rect(Rect2(at,Vector2(342,227)),Color("061319ef"))
	draw_rect(Rect2(at,Vector2(342,3)),GOLD)
	label(at+Vector2(18,33),"MISSION STATS",20,GOLD,bold)
	label(at+Vector2(134,32),game.MODES[game.difficulty].to_upper(),16,MUTED,bold,HORIZONTAL_ALIGNMENT_RIGHT,174)
	var entries := [["Score",mission.score],["Kills",mission.kills],["Headshots",mission.heads],
		["Deaths",mission.deaths],["Time",clock]]
	for i in entries.size():
		var y := 69.0 + i*35
		label(at+Vector2(18,y),entries[i][0],19,MUTED)
		label(at+Vector2(150,y),str(entries[i][1]),20,WHITE,bold,HORIZONTAL_ALIGNMENT_RIGHT,158)

func _prompt(center: Vector2) -> void:
	var pad: bool = game.pad.using_pad
	var hint: String = mission.prompt
	var key := ""
	var tint := WHITE
	if hint.begins_with("Hold ") and "/" in hint:
		key = "X" if pad else "E"
		var action := hint.get_slice("/",1).strip_edges()
		hint = "Hold to " + action.left(1).to_lower() + action.substr(1)
	elif hint == "":
		if weapon.reloading or weapon.ammo > ceili(weapon.capacity * 0.25):
			return
		if weapon.reserve <= 0 and weapon.ammo > 0:
			return
		tint = RED if weapon.ammo == 0 else GOLD
		if weapon.reserve == 0:
			hint = "No ammunition"
		else:
			hint = "Reload" if weapon.ammo == 0 else "Low ammo"
			key = "X" if pad else "R"
	var width := bold.get_string_size(hint,HORIZONTAL_ALIGNMENT_LEFT,-1,21).x + (80 if not key.is_empty() else 42)
	var at := center+Vector2(-width*0.5,98)
	draw_rect(Rect2(at,Vector2(width,46)),PANEL)
	if not key.is_empty():
		_chip(at+Vector2(18,23),key,pad)
	label(at+Vector2(60 if not key.is_empty() else 21,30),hint,21,tint,bold)
	if mission.prompt != "":
		draw_rect(Rect2(at+Vector2(0,43),Vector2(width*mission.use_fraction,3)),GOLD)

func _ammunition(at: Vector2) -> void:
	var pad: bool = game.pad.using_pad
	var low: bool = weapon.ammo <= ceili(weapon.capacity * 0.25)
	var tint := GOLD if low else WHITE
	draw_rect(Rect2(at,Vector2(346,137)),PANEL)
	draw_rect(Rect2(at,Vector2(4,137)),GOLD)
	label(at+Vector2(19,27),weapon.weapon_name.to_upper(),20,WHITE,bold)
	label(at+Vector2(17,87),"%02d" % weapon.ammo,53,tint,display)
	label(at+Vector2(87,85),"/ %03d" % weapon.reserve,22,MUTED,bold)
	var ticks := clampi(weapon.capacity,1,32)
	var stride := 142.0 / ticks
	var live := ceili(weapon.ammo * float(ticks)/maxi(weapon.capacity,1))
	for i in ticks:
		draw_rect(Rect2(at+Vector2(19+i*stride,34),Vector2(stride-1,3)),tint if i < live else Color("3a545d"))
	var other: int = weapon.previous
	if other == weapon.slot or other >= weapon.slots.size():
		other = 1 if weapon.slot == 0 else 0
	if other < weapon.slots.size():
		var alternate: String = weapon.data.weapons[weapon.slots[other]].name
		_chip(at+Vector2(18,112),"Y" if pad else str(other+1),pad)
		label(at+Vector2(58,118),alternate,17,WHITE,bold)
	var mode: String = "RELOADING" if weapon.reloading else weapon.mode.to_upper()
	label(at+Vector2(200,27),mode,17,GOLD,bold,HORIZONTAL_ALIGNMENT_RIGHT,127)
	_chip(at+Vector2(198,66),"RB" if pad else "G",pad)
	_chip(at+Vector2(198,108),"LB" if pad else "H",pad)
	label(at+Vector2(245,72),"Frag",17,MUTED)
	label(at+Vector2(245,114),"Smoke",17,MUTED)
	label(at+Vector2(306,72),str(weapon.frags),18,MINT,bold,HORIZONTAL_ALIGNMENT_RIGHT,21)
	label(at+Vector2(306,114),str(weapon.smokes),18,MINT,bold,HORIZONTAL_ALIGNMENT_RIGHT,21)
