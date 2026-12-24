extends Node3D

const MODES := ["recruit","regular","veteran"]
const PRESETS := ["Performance","Balanced","Quality"]
const SCALES := [0.67,0.85,1.0]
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
var volume := 7
var fps := false
var testing := false
var preferences := ConfigFile.new()
var high_score := 0

func _ready() -> void:
	var args := OS.get_cmdline_user_args()
	enhanced = RenderingServer.get_current_rendering_method() == "forward_plus"
	if enhanced and (RenderingServer.get_video_adapter_type() == RenderingDevice.DEVICE_TYPE_DISCRETE_GPU or "RTX" in RenderingServer.get_video_adapter_name()):
		quality = 2
	testing = "--look" in args or "--gamepad" in args or "--combat" in args or "--death" in args or "--paired" in args or "--smoke" in args or "--capture" in args or "--benchmark" in args
	if not testing and preferences.load("user://settings.cfg") == OK:
		pad.read_settings(preferences)
		quality = clampi(preferences.get_value("display","quality",quality),0,2)
		dusk = preferences.get_value("display","dusk",false)
		difficulty = clampi(preferences.get_value("game","difficulty",1),0,2)
		volume = clampi(preferences.get_value("game","volume",7),0,10)
		player.sensitivity = clampf(preferences.get_value("game","sensitivity",1.0),0.2,3.0)
		# Older builds stored a vertical angle. Use the web horizontal convention.
		player.field_of_view = clampf(preferences.get_value("game","horizontal_fov",80.0),65,110)
		player.head_bob = clampf(preferences.get_value("game","head_bob",1.0),0,1.5)
		third = preferences.get_value("display","shoulder",false)
		fps = preferences.get_value("display","fps",false)
	# A shortcut may request full quality without changing the saved default.
	if "--quality-plus" in args:
		quality = 2
	print("Irontide | ",Engine.get_architecture_name()," | ",RenderingServer.get_video_adapter_name()," | ",RenderingServer.get_current_rendering_method())
	data = JSON.parse_string(FileAccess.get_file_as_string("res://data/game.json"))
	level = JSON.parse_string(FileAccess.get_file_as_string("res://data/world/level.json"))
	add_child(harbour)
	harbour.build(dusk,quality)
	var kit: Node3D = load("res://data/equipment.glb").instantiate()
	add_child(kit)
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
	player.damaged.connect(hud.incoming)
	player.footstep.connect(audio.step)
	player.movement_cue.connect(func(key): audio.play(key,-14))
	arsenal.sound.connect(_weapon_cue)
	player.died.connect(_died)
	squad.fired.connect(audio.hostile)
	mission.announce.connect(hud.radio)
	mission.cue.connect(audio.play)
	mission.scored.connect(hud.points)
	mission.finished.connect(_won)
	get_window().focus_exited.connect(_blur)
	apply_settings(false)
	menu()
	if DisplayServer.get_name() != "headless":
		RenderingServer.frame_post_draw.connect(_first_frame,CONNECT_ONE_SHOT)
	if testing:
		var runner := preload("res://verify.gd").new()
		runner.process_mode = Node.PROCESS_MODE_ALWAYS
		add_child(runner)
		runner.call_deferred("run",self,args)

func _first_frame() -> void:
	print("Ready to play at ",Time.get_ticks_msec()," ms, preset ",hud._value("quality"),
		", renderer ",RenderingServer.get_current_rendering_method(),", driver ",RenderingServer.get_current_rendering_driver_name())

func apply_settings(save_preferences := true) -> void:
	harbour.set_quality(quality)
	harbour.set_dusk(dusk)
	picture.visible = quality > 0
	finish.set_shader_parameter("sharpen",quality == 1)
	finish.set_shader_parameter("dusk",dusk)
	mission.quality = quality
	if state in ["playing","paused"] and shoulder.active != third:
		shoulder.set_active(third)
		if state == "paused":
			player._process(0.0)
			arsenal.view.visible = not shoulder.shown
	var viewport := get_viewport()
	viewport.scaling_3d_scale = SCALES[quality]
	viewport.msaa_3d = [Viewport.MSAA_DISABLED,Viewport.MSAA_2X,Viewport.MSAA_4X][quality]
	AudioServer.set_bus_volume_db(0,linear_to_db(float(volume)/10.0))
	if not pad.vibration:
		pad.stop_vibration()
	if save_preferences and not testing:
		pad.write_settings(preferences)
		preferences.set_value("display","quality",quality)
		preferences.set_value("display","dusk",dusk)
		preferences.set_value("display","fps",fps)
		preferences.set_value("game","difficulty",difficulty)
		preferences.set_value("game","volume",volume)
		preferences.set_value("game","horizontal_fov",player.field_of_view)
		preferences.set_value("game","head_bob",player.head_bob)
		preferences.set_value("display","shoulder",third)
		preferences.set_value("game","sensitivity",player.sensitivity)
		preferences.save("user://settings.cfg")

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
		Input.mouse_mode = Input.MOUSE_MODE_CAPTURED if state == "playing" else Input.MOUSE_MODE_VISIBLE
	hud.page = ""
	hud.selected = 0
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

func deploy(retry := false) -> void:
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
		mission.start(MODES[difficulty])
	_state("playing")
	audio.play("ui.start")

func _blur() -> void:
	if state == "playing" and not testing:
		_state("paused")

func _died() -> void:
	pad.feedback("died")
	mission.deaths += 1
	arsenal.view.hide()
	fall_time = 0.0
	_state("falling")

func _process(dt: float) -> void:
	if state == "falling":
		fall_time += dt
		if fall_time >= 0.88:
			_state("dead")

func _weapon_cue(key: String, at: Vector3) -> void:
	if key == "blast":
		var near := maxf(0.0,1.0-player.eye.distance_to(at)/35.0)
		player.add_shake(near*near*1.1,0.35+near*0.6)

func _won() -> void:
	var mode: String = MODES[difficulty]
	high_score = maxi(mission.score,preferences.get_value("scores",mode,0))
	if not testing:
		preferences.set_value("scores",mode,high_score)
		preferences.save("user://settings.cfg")
	arsenal.hide()
	shoulder.hide()
	squad.clear()
	lookout.position = Vector3(mission.target.x-5.5,1.83,40.2)
	lookout.look_at(Vector3(mission.target.x-0.85,1.53,48.7))
	lookout.current = true
	_state("won")
