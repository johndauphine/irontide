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
	"again":"Play again", "difficulty":"Difficulty","light":"Time of day", "quality":"Graphics",
	"audio":"Volume", "sense":"Mouse speed", "fov":"Field of view", "fps":"Frame rate",
	"window":"Display", "camera":"Camera view", "bob":"Head bob"
}
const CONTROLS := [
	["W A S D    /    Mouse","Move and look"],["Left    /    Right mouse","Fire and aim"],
	["Shift    /    Space","Sprint and jump or climb"],["C    /    Ctrl","Slide or crouch"],
	["Q    /    Wheel    /    1–3","Switch weapon"],["R    /    B    /    T","Reload, fire mode, inspect"],
	["G    /    H    /    V","Frag, smoke, melee"],["Hold E or F","Use supply or plant charge"],
	["Esc    /    P","Pause     •     F5   Camera"],["F3    /    F11","FPS and fullscreen"]
]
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
		return ["quality","camera","window","fps","fov","bob","sense","audio","back"]
	match game.state:
		"menu": return ["deploy","difficulty","light","quality","settings","controls","quit"]
		"paused": return ["resume","retry","settings","controls","menu"]
		"dead": return ["retry","menu"]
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
	return ""

func _act(key: String, step := 1) -> void:
	match key:
		"deploy","again": game.deploy()
		"resume": game._state("playing")
		"retry": game.deploy(true)
		"menu": game.menu()
		"settings","controls":
			page = key
			selected = 0
		"back":
			page = ""
			selected = 0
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
	if not _value(key).is_empty():
		game.apply_settings()
	rows.clear()

func _input(event: InputEvent) -> void:
	if not game or game.testing:
		return
	var keys := _rows()
	if event is InputEventKey and event.pressed and not event.echo:
		match event.keycode:
			KEY_ESCAPE,KEY_P:
				if page != "":
					_act("back")
				elif game.state == "playing":
					game._state("paused")
				elif game.state == "paused":
					_act("resume")
			KEY_F11: _act("window")
			KEY_F3: _act("fps")
			KEY_F5: _act("camera")
			KEY_UP,KEY_DOWN:
				if keys.size():
					selected = posmod(selected + (1 if event.keycode == KEY_DOWN else -1),keys.size())
			KEY_ENTER,KEY_KP_ENTER,KEY_SPACE:
				if keys.size():
					_act(keys[selected])
					get_viewport().set_input_as_handled()
			KEY_LEFT,KEY_RIGHT:
				if keys.size() and not _value(keys[selected]).is_empty():
					_act(keys[selected],1 if event.keycode == KEY_RIGHT else -1)
	if keys.is_empty() or (not event is InputEventMouse):
		return
	for i in mini(rows.size(),keys.size()):
		if not rows[i].has_point(event.position):
			continue
		selected = i
		if event is InputEventMouseButton and event.pressed and event.button_index == MOUSE_BUTTON_LEFT:
			var local_x: float = event.position.x - rows[i].position.x
			_act(keys[i],-1 if local_x >= 215 and local_x < 286 else 1)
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

func _menu() -> void:
	draw_texture_rect(gradient,Rect2(Vector2.ZERO,size),false)
	var x := 92.0
	var y := size.y * 0.5 - 378
	_insignia(Vector2(x,y))
	label(Vector2(x+60,y+26),"K E S T R E L    /    S O U N D",18,MUTED,bold)
	var title: String = {"menu":"IRONTIDE","paused":"PAUSED","won":"EXTRACTED","dead":"K.I.A."}[game.state]
	if not page.is_empty():
		title = page.to_upper()
	label(Vector2(x-3,y+156),title,120 if title == "IRONTIDE" else 93,WHITE,display)
	draw_rect(Rect2(x,y+181,46,4),GOLD)
	label(Vector2(x+60,y+191),"OPERATION   /   COLD HARBOUR",20,GOLD,bold)
	var cursor := y + 239
	if page == "controls":
		for pair in CONTROLS:
			label(Vector2(x,cursor+20),pair[0],20,WHITE,bold)
			label(Vector2(x+226,cursor+20),pair[1],20,MUTED)
			cursor += 39
		cursor += 17
	elif page == "settings":
		label(Vector2(x,cursor+14),"3D resolution     %d%%      /      %s" % [roundi(game.SCALES[game.quality]*100),["No shadows","Near shadows","Forward+ lighting" if game.enhanced else "Extended shadows"][game.quality]],20,MUTED)
		cursor += 42
	elif game.state in ["won","dead","paused"]:
		label(Vector2(x,cursor+15),"%02d / 06    %s" % [mission.index+1,mission.phase.title],23,WHITE,bold)
		var stats := "%d pts     /     %d kills     /     %d headshots     /     %02d:%02d" % [mission.score,mission.kills,mission.heads,floori(mission.elapsed/60.0),int(mission.elapsed)%60]
		label(Vector2(x,cursor+54),stats,19,MUTED)
		if game.state == "won":
			label(Vector2(x,cursor+92),"Personal best     %d pts" % game.high_score,21,GOLD,bold)
		cursor += 124 if game.state == "won" else 84
	var keys := _rows()
	rows.clear()
	for i in keys.size():
		var key: String = keys[i]
		var active := selected == i
		var value := _value(key)
		var main_action := key in ["deploy","resume","retry","again","back"] and i == 0
		var h := 68.0 if main_action else (46.0 if page == "settings" else 54.0)
		var box := Rect2(x,cursor,466,h)
		rows.append(box)
		if active or main_action:
			draw_rect(box,GOLD if active else Color("26373deb"))
		else:
			draw_rect(box,Color("08182065"))
		var color := INK if active else WHITE
		var baseline := cursor+h*0.5+8
		label(Vector2(x+20,baseline),TEXT[key].to_upper() if main_action else TEXT[key],26 if main_action else 22,color,bold)
		if value != "":
			label(Vector2(x+261,baseline),value,21,INK if active else GOLD,bold,HORIZONTAL_ALIGNMENT_CENTER,166)
			for side in [-1,1]:
				var p := Vector2(x+344+side*103,baseline-8)
				draw_polyline(PackedVector2Array([p+Vector2(-side*6,-6),p,p+Vector2(-side*6,6)]),INK if active else MUTED,2,true)
		elif main_action or active:
			var arrow := Vector2(x+433,baseline-8)
			draw_line(arrow-Vector2(23,0),arrow,color,3,true)
			draw_polyline(PackedVector2Array([arrow+Vector2(-8,-8),arrow,arrow+Vector2(-8,8)]),color,3,true)
		cursor += h + (15 if main_action else 3)
	label(Vector2(x,size.y-48),"S A L T W O R K S     /     0 1",16,MUTED,bold)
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
	label(Vector2(w-370,65),"%06d     /     %02d:%02d" % [mission.score,floori(mission.elapsed/60.0),int(mission.elapsed)%60],23,WHITE,bold,HORIZONTAL_ALIGNMENT_RIGHT,328,true)
	if game.fps:
		label(Vector2(w-370,95),"%d FPS    %s    %s" % [Engine.get_frames_per_second(),game.PRESETS[game.quality],"Forward+" if game.enhanced else "OpenGL"],17,MINT,bold,HORIZONTAL_ALIGNMENT_RIGHT,328,true)
	if radio_time > 0:
		var width := minf(738,w-850)
		var area := Vector2(maxf(508,center.x-width/2),46)
		draw_rect(Rect2(area,Vector2(width,94)),PANEL)
		label(area+Vector2(20,26),"LIGHTHOUSE   /   RADIO",16,MINT,bold)
		draw_multiline_string(font,area+Vector2(20,53),message,HORIZONTAL_ALIGNMENT_LEFT,width-40,19,2,WHITE)
	if mission.prompt != "":
		draw_rect(Rect2(center+Vector2(-164,98),Vector2(328,46)),PANEL)
		label(center+Vector2(-164,128),mission.prompt,21,WHITE,bold,HORIZONTAL_ALIGNMENT_CENTER,328)
		draw_rect(Rect2(center+Vector2(-164,141),Vector2(328*mission.use_fraction,3)),GOLD)
	var health_color := RED if player.health < 35 else WHITE
	draw_rect(Rect2(41,h-68,208,31),PANEL)
	label(Vector2(51,h-45),"+  %03d" % ceili(player.health),18,health_color,bold)
	for n in 10:
		draw_rect(Rect2(115+n*12.5,h-57,10,9),health_color if player.health > n*10 else Color("617073"))
	var origin := Vector2(w-331,h-154)
	draw_rect(Rect2(origin,Vector2(289,115)),PANEL)
	draw_rect(Rect2(origin,Vector2(4,115)),GOLD)
	label(origin+Vector2(19,29),weapon.weapon_name.to_upper(),20,WHITE,bold)
	label(origin+Vector2(17,87),"%02d" % weapon.ammo,56,GOLD if weapon.ammo<6 else WHITE,display)
	label(origin+Vector2(91,83),"/ %03d" % weapon.reserve,23,MUTED,bold)
	label(origin+Vector2(178,63),"G   %d     H   %d" % [weapon.frags,weapon.smokes],18,MINT,bold)
	label(origin+Vector2(178,89),("RELOAD" if weapon.reloading or weapon.ammo == 0 else weapon.mode.to_upper()),18,GOLD,bold)
