extends Node3D

const MODES := ["recruit","regular","veteran"]
const PRESETS := ["Low","Medium","High","Ultra"]
## Help for a preset whose browser text does not fit the desktop.
const PRESET_NOTES := {
	"high": "High: full resolution, long shadows, reflections and hazy sunlight. For a current laptop or desktop.",
	"ultra": "Ultra: the finest textures, light shafts, shadows and reflections. For a dedicated graphics card.",
}
## From the end of the player's fall to the page about it, in game time, and to the report in real time.
const FALL_SECONDS := 0.6
## Time after which the falling camera lies still.
const REST_SECONDS := 0.9
const SCALES := [0.67,0.85,1.0,1.0]
var data: Dictionary
var level: Dictionary
var harbour := preload("res://world/saltworks.gd").new()
var shoulder := preload("res://operator/shoulder.gd").new()
var third := false
var fall_time := 0.0
var player := preload("res://player.gd").new()
var pad := preload("res://gamepad.gd").new()
var squad := preload("res://enemies/squad.gd").new()
var arsenal := preload("res://weapons/arsenal.gd").new()
var mission := preload("res://mission.gd").new()
var audio := preload("res://audio.gd").new()
var hud := preload("res://interface.gd").new()
var lookout := Camera3D.new()
var finish := ShaderMaterial.new()
var picture := ColorRect.new()
var state := "menu"
var quality := 1
var enhanced := false
var dusk := false
var difficulty := 1
## True while the game chooses the preset for this computer.
var automatic := true
var volume := 0.8
var effects_volume := 1.0
var music_volume := 0.5
var hud_scale := 1.0
var crosshair := true
var map_turns := true
var subtitles := true
var fps := false
var testing := false
var preferences := ConfigFile.new()
var pace := preload("res://world/pace.gd").new()
var _beat := 0.0
var _damage_pulse := 0.0
var _grey_pulse := 0.0

func _ready() -> void:
	var args := OS.get_cmdline_user_args()
	enhanced = RenderingServer.get_current_rendering_method() == "forward_plus"
	quality = best_preset()
	testing = "--look" in args or "--gamepad" in args or "--combat" in args or "--death" in args or "--paired" in args or "--smoke" in args or "--capture" in args or "--benchmark" in args
	if not testing and preferences.load("user://settings.cfg") == OK:
		pad.read_settings(preferences)
		_read_preferences()
	# A shortcut may request full quality without changing the saved default.
	if "--quality-plus" in args:
		quality = preset_count()-1
	print("Irontide | ",Engine.get_architecture_name()," | ",RenderingServer.get_video_adapter_name()," | ",RenderingServer.get_current_rendering_method())
	data = JSON.parse_string(FileAccess.get_file_as_string("res://data/game.json"))
	level = JSON.parse_string(FileAccess.get_file_as_string("res://data/world/level.json"))
	add_child(harbour)
	harbour.build(dusk,quality)
	var kit: Node3D = load("res://data/equipment.glb").instantiate()
	add_child(kit)
	harbour.dress(kit)
	add_child(player)
	player.pad = pad
	arsenal.pad = pad
	player.testing = testing
	player.setup(data,level)
	player.arsenal = arsenal
	player.camera.add_child(arsenal)
	arsenal.setup(player)
	arsenal.squad = squad
	arsenal.ordnance.props = harbour.props
	arsenal.ordnance.blasts = harbour.blasts
	squad.blasts = harbour.blasts
	harbour.props.detonated.connect(arsenal.ordnance.blast)
	add_child(shoulder)
	shoulder.setup(player,arsenal)
	player.shoulder = shoulder
	add_child(squad)
	squad.bone_damage = data.BONE_DAMAGE
	squad.setup(player,level,data.TYPES)
	add_child(mission)
	mission.setup(self,kit)
	add_child(audio)
	audio.setup(data)
	harbour.props.impact.connect(audio.play, CONNECT_DEFERRED)
	add_child(lookout)
	lookout.far = 550
	lookout.fov = 58
	# A single display-space pass before the 2D HUD and optics.
	finish.shader = preload("res://world/finish.gdshader")
	picture.material = finish
	picture.mouse_filter = Control.MOUSE_FILTER_IGNORE
	picture.z_index = -1
	add_child(picture)
	picture.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	var layer := CanvasLayer.new()
	layer.process_mode = Node.PROCESS_MODE_ALWAYS
	add_child(layer)
	layer.add_child(hud)
	hud.setup(self)
	add_child(pad)
	pad.setup(self)
	arsenal.feedback.connect(pad.feedback)
	player.impact.connect(func(amount, _from): pad.feedback("hurt",amount))
	player.landed.connect(func(speed): pad.feedback("land",speed))
	arsenal.sound.connect(audio.effect)
	arsenal.recoil.connect(player.recoil)
	arsenal.hit_confirmed.connect(hud.hit)
	player.impact.connect(hud.incoming)
	player.footstep.connect(audio.step)
	player.movement_cue.connect(func(key): audio.play(key,-14))
	arsenal.sound.connect(_weapon_cue)
	player.died.connect(_died)
	player.impact.connect(audio.hurt)
	squad.fired.connect(audio.hostile)
	squad.killed.connect(audio.fell)
	mission.said.connect(hud.radio)
	mission.noted.connect(hud.notify)
	mission.bannered.connect(hud.banner)
	mission.briefed.connect(hud.brief)
	mission.killed.connect(hud.killed)
	mission.turned.connect(audio.turn)
	mission.cue.connect(audio.play)
	mission.stats.scored.connect(hud.points)
	mission.finished.connect(_won)
	get_window().focus_exited.connect(_blur)
	get_window().size_changed.connect(apply_settings.bind(false),CONNECT_DEFERRED)
	if not testing or "--fit" in args:
		_fit_window()
	pace.mirror = harbour._mirror
	add_child(pace)
	apply_settings(false)
	menu()
	if DisplayServer.get_name() != "headless":
		RenderingServer.frame_post_draw.connect(_first_frame,CONNECT_ONE_SHOT)
	if testing:
		var runner := preload("res://verify.gd").new()
		runner.process_mode = Node.PROCESS_MODE_ALWAYS
		add_child(runner)
		runner.call_deferred("run",self,args)

## The window is measured in pixels. On a screen with enlarged text it would be too small for the menus.
func _fit_window() -> void:
	var window := get_window()
	var grow := DisplayServer.screen_get_scale(window.current_screen)
	var usual := Vector2i(1440,810)
	if window.mode != Window.MODE_WINDOWED or window.size != usual or grow <= 1.0:
		return
	var room := DisplayServer.screen_get_usable_rect(window.current_screen)
	# The title bar and borders lie outside the window's own size and position.
	var frame := window.get_size_with_decorations()-window.size
	var inset := window.position-window.get_position_with_decorations()
	var tall := minf(minf(usual.y*grow,0.93*room.size.y),room.size.y-frame.y)
	window.size = Vector2i(roundi(minf(tall*usual.x/usual.y,0.9*room.size.x)),roundi(tall))
	window.position = room.position+(room.size-window.size-frame)/2+inset

func _first_frame() -> void:
	print("Ready to play at ",Time.get_ticks_msec()," ms, preset ",hud.options.shown("quality"),
		", renderer ",RenderingServer.get_current_rendering_method(),", driver ",RenderingServer.get_current_rendering_driver_name())

func apply_settings(save_preferences := true) -> void:
	harbour.set_quality(quality)
	harbour.set_dusk(dusk)
	picture.visible = quality > 0 or enhanced
	finish.set_shader_parameter("film",enhanced)
	finish.set_shader_parameter("sharpen",quality == 1)
	finish.set_shader_parameter("dusk",dusk)
	mission.quality = quality
	if state in ["playing","paused"] and shoulder.active != third:
		shoulder.set_active(third)
		if state == "paused":
			player._process(0.0)
			arsenal.view.visible = not shoulder.shown
	var viewport := get_viewport()
	pace.start(SCALES[quality],enhanced and quality > 1 and (not testing or "--adapt" in OS.get_cmdline_user_args()))
	# Above 1600 lines the pixels are so small that two samples give the same edges.
	var fine: bool = enhanced and get_window().size.y*SCALES[quality] > 1600
	viewport.msaa_3d = [Viewport.MSAA_DISABLED,Viewport.MSAA_2X,Viewport.MSAA_4X,Viewport.MSAA_4X][mini(quality,1) if fine else quality]
	audio.set_volumes(volume,effects_volume,music_volume)
	if not pad.vibration:
		pad.stop_vibration()
	if save_preferences and not testing:
		pad.write_settings(preferences)
		_write_preferences()
		preferences.save("user://settings.cfg")

## Ultra on a graphics card of its own, Medium on a chip that shares memory.
func best_preset() -> int:
	var dedicated: bool = RenderingServer.get_video_adapter_type() == RenderingDevice.DEVICE_TYPE_DISCRETE_GPU or "RTX" in RenderingServer.get_video_adapter_name()
	return preset_count()-1 if enhanced and dedicated else 1

## Presets above High need Forward+.
func preset_count() -> int:
	return PRESETS.size() if enhanced else mini(3,PRESETS.size())

## Take a preset by its number, or -1 to let the game choose.
func choose_quality(index: int) -> void:
	automatic = index < 0
	quality = best_preset() if automatic else clampi(index,0,preset_count()-1)

func best_score(mode: String) -> int:
	return preferences.get_value("scores",mode,0)

func stats_held() -> bool:
	return pad.down("scoreboard") or (not testing and Input.is_physical_key_pressed(KEY_TAB))

## Each heartbeat of a badly hurt player darkens the picture for a moment.
func heartbeat(strength: float, dt: float) -> void:
	_beat -= dt
	if _beat <= 0:
		_beat = 1.02-strength*0.35
		pulse(0.18+strength*0.3,strength*0.7)

## Post-processing beat: `damage` reddens the edges, `grey` takes colour away. Both fade by themselves.
func pulse(damage: float, grey: float) -> void:
	_damage_pulse = maxf(_damage_pulse,damage)
	_grey_pulse = maxf(_grey_pulse,grey)

func _read_preferences() -> void:
	# "preset" replaced "quality" when Ultra was added, so old saves choose anew.
	choose_quality(preferences.get_value("display","preset",-1))
	dusk = preferences.get_value("display","dusk",false)
	difficulty = clampi(preferences.get_value("game","difficulty",1),0,2)
	volume = clampf(preferences.get_value("sound","master",0.8),0,1)
	effects_volume = clampf(preferences.get_value("sound","effects",1.0),0,1)
	music_volume = clampf(preferences.get_value("sound","music",0.5),0,1)
	player.sensitivity = clampf(preferences.get_value("game","sensitivity",1.0),0.1,4.0)
	# Older builds stored a vertical angle. Use the web horizontal convention.
	player.field_of_view = clampf(preferences.get_value("game","horizontal_fov",80.0),65,110)
	player.head_bob = clampf(preferences.get_value("game","head_bob",1.0),0,1)
	third = preferences.get_value("display","shoulder",false)
	fps = preferences.get_value("display","fps",false)
	hud_scale = clampf(preferences.get_value("interface","scale",1.0),0.8,1.3)
	crosshair = preferences.get_value("interface","crosshair",true)
	map_turns = preferences.get_value("interface","map_turns",true)
	subtitles = preferences.get_value("interface","subtitles",true)
	if preferences.get_value("display","fullscreen",false):
		get_window().mode = Window.MODE_FULLSCREEN

func _write_preferences() -> void:
	var values := {
		"display": {"preset":-1 if automatic else quality,"dusk":dusk,"fps":fps,"shoulder":third,"fullscreen":get_window().mode != Window.MODE_WINDOWED},
		"game": {"difficulty":difficulty,"horizontal_fov":player.field_of_view,"head_bob":player.head_bob,"sensitivity":player.sensitivity},
		"sound": {"master":volume,"effects":effects_volume,"music":music_volume},
		"interface": {"scale":hud_scale,"crosshair":crosshair,"map_turns":map_turns,"subtitles":subtitles},
	}
	for section in values:
		for key in values[section]:
			preferences.set_value(section,key,values[section][key])

func _state(next: String) -> void:
	pad.block_held()
	if next not in ["playing","falling","dead"]:
		pad.stop_vibration()
	state = next
	get_tree().paused = state not in ["playing","falling"]
	Engine.time_scale = 0.35 if state == "falling" else 1.0
	arsenal.process_mode = Node.PROCESS_MODE_DISABLED if state == "falling" else Node.PROCESS_MODE_INHERIT
	mission.process_mode = Node.PROCESS_MODE_DISABLED if state == "falling" else Node.PROCESS_MODE_INHERIT
	if not testing:
		Input.mouse_mode = Input.MOUSE_MODE_CAPTURED if state in ["playing","falling"] else Input.MOUSE_MODE_VISIBLE
	hud.changed(state)
	audio.state_changed(state)
	arsenal.view.overlay.visible = state == "playing"
	Engine.max_fps = 60 if state != "playing" else 0

func menu() -> void:
	audio.stop()
	squad.clear()
	arsenal.hide()
	shoulder.hide()
	mission.equipment.hide()
	hud.elapsed = 0.0
	hud.shot_index = 0
	lookout.position = Vector3(20.4,14.2,11.4)
	lookout.look_at(Vector3(-7.5,7.4,34.3))
	lookout.current = true
	_state("menu")

## Begin the mission, or return to its last checkpoint. `brief` opens with the letterbox.
func deploy(retry := false, brief := false) -> void:
	audio.stop()
	arsenal.show()
	shoulder.set_active(third)
	arsenal.view.visible = not third
	mission.equipment.show()
	player.camera.current = true
	hud.clear()
	harbour.props.reset()
	if retry:
		mission.retry()
	else:
		mission.start(MODES[difficulty],dusk,brief)
	_state("playing")
	audio.play("ui.start")

func _blur() -> void:
	if state == "playing" and not testing:
		_state("paused")

func _died() -> void:
	pad.feedback("died")
	mission.fallen()
	arsenal.view.hide()
	fall_time = 0.0
	_state("falling")

func _process(dt: float) -> void:
	_damage_pulse = maxf(0,_damage_pulse-dt*1.3)
	_grey_pulse = maxf(0,_grey_pulse-dt*0.6)
	finish.set_shader_parameter("damage",_damage_pulse)
	finish.set_shader_parameter("grey",_grey_pulse)
	player.held_still = mission.briefing > 0
	if state == "playing":
		audio.follow(mission.tension(),player.health/100.0,dt)
	if state == "falling":
		fall_time += dt
		if fall_time >= FALL_SECONDS:
			_state("dead")

## The death page is up and the game is paused. Behind it the operator still
## comes to rest in slow motion. The interface calls this, because it never pauses.
func settle(dt: float) -> void:
	if state == "dead" and fall_time < REST_SECONDS:
		fall_time += dt*0.35
		player._process(dt*0.35)

func _weapon_cue(key: String, at: Vector3) -> void:
	if key == "blast":
		var near := maxf(0.0,1.0-player.eye.distance_to(at)/35.0)
		player.add_shake(near*near*1.1,0.35+near*0.6)

func _won() -> void:
	var mode: String = MODES[difficulty]
	var best := best_score(mode)
	mission.report.best = best
	mission.report.record = mission.score > best
	if mission.score > best and not testing:
		preferences.set_value("scores",mode,mission.score)
		preferences.save("user://settings.cfg")
	arsenal.hide()
	shoulder.hide()
	squad.clear()
	lookout.position = Vector3(mission.target.x-5.5,1.83,40.2)
	lookout.look_at(Vector3(mission.target.x-0.85,1.53,48.7))
	lookout.current = true
	_state("won")
