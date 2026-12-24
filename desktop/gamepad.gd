extends Node
## One snapshot per physics step, including when the mission is paused.
## Godot's standardized buttons differ from the browser's Gamepad indices.
signal vibration_requested(event: String, strong: float, weak: float, seconds: float)

const BUTTONS := {
	JOY_BUTTON_A:"jump", JOY_BUTTON_B:"crouch", JOY_BUTTON_X:"use", JOY_BUTTON_Y:"swap",
	JOY_BUTTON_LEFT_SHOULDER:"smoke", JOY_BUTTON_RIGHT_SHOULDER:"grenade",
	JOY_BUTTON_BACK:"scoreboard", JOY_BUTTON_START:"pause",
	JOY_BUTTON_LEFT_STICK:"sprint", JOY_BUTTON_RIGHT_STICK:"melee",
	JOY_BUTTON_DPAD_UP:"inspect", JOY_BUTTON_DPAD_DOWN:"view",
	JOY_BUTTON_DPAD_LEFT:"firemode", JOY_BUTTON_DPAD_RIGHT:"next",
}
const NAV := {"jump":"accept","crouch":"back","smoke":"lb","grenade":"rb","pause":"menu",
	"inspect":"up","view":"down","firemode":"left","next":"right"}
const DIRECTIONS := ["up","down","left","right"]
const TRIGGERS := {JOY_AXIS_TRIGGER_LEFT:"ads", JOY_AXIS_TRIGGER_RIGHT:"fire"}
const RELOAD_TAP := 0.25
const STICK_EDGE := 0.96
const FIRST_REPEAT := 0.4
const REPEAT := 0.09

var game
var device := -1
var connected: bool:
	get: return device >= 0
var using_pad := false
var lost := false
var sensitivity := 1.0
var dead_zone := 0.12
var ads_sensitivity := 0.75
var invert_y := false
var toggle_ads := false
var toggle_crouch := true
var aim_assist := true
var vibration := true
var move := Vector2.ZERO
var look := Vector2.ZERO
var _left := Vector2.ZERO
var _right := Vector2.ZERO
var _raw := {}
var _blocked := {}
var _queued := {}
var _pressed := {}
var _held := {}
var _menu_held := {}
var _tap_age := INF
var _power := 0.0
var _until := 0
var _focused := true
# Automated runs use Godot's event queue, never the user's physical devices.
const TEST_DEVICE := 12

func setup(root) -> void:
	game = root
	process_mode = Node.PROCESS_MODE_ALWAYS
	process_physics_priority = -100
	if not game.testing:
		Input.joy_connection_changed.connect(connection)
		get_window().focus_exited.connect(_focus.bind(false))
		get_window().focus_entered.connect(_focus.bind(true))
		_focused = get_window().has_focus()
		_choose()

func read_settings(cfg: ConfigFile) -> void:
	sensitivity = clampf(cfg.get_value("controller","sensitivity",1.0),0.3,3.0)
	dead_zone = clampf(cfg.get_value("controller","dead_zone",0.12),0.04,0.35)
	ads_sensitivity = clampf(cfg.get_value("controller","ads_sensitivity",0.75),0.1,2.0)
	invert_y = cfg.get_value("controller","invert_y",false)
	toggle_ads = cfg.get_value("controller","toggle_ads",false)
	toggle_crouch = cfg.get_value("controller","toggle_crouch",true)
	aim_assist = cfg.get_value("controller","aim_assist",true)
	vibration = cfg.get_value("controller","vibration",true)

func write_settings(cfg: ConfigFile) -> void:
	for key in ["sensitivity","dead_zone","ads_sensitivity","invert_y","toggle_ads","toggle_crouch","aim_assist","vibration"]:
		cfg.set_value("controller",key,get(key))

func _choose(exclude := -1) -> void:
	if game.testing:
		return
	var fallback := -1
	for id in Input.get_connected_joypads():
		if id == exclude:
			continue
		if Input.is_joy_known(id):
			_select(id)
			return
		if fallback < 0:
			fallback = id
	if fallback >= 0:
		_select(fallback)

func connection(id: int, present: bool) -> void:
	if present:
		if device < 0 or (not game.testing and not using_pad and Input.is_joy_known(id) and not Input.is_joy_known(device)):
			_select(id)
	elif id == device:
		var pause_on_loss: bool = using_pad and game.state == "playing"
		_reset()
		device = -1
		using_pad = false
		lost = pause_on_loss
		if pause_on_loss:
			game._state("paused")
		_choose(id)
	game.hud.queue_redraw()

func _select(id: int) -> void:
	_reset()
	device = id
	lost = false
	if not game.testing:
		_sync()

func _sync() -> void:
	# Rebuild the state at startup and on focus return. An action already
	# held while the window was inactive must be released before firing.
	_left = Vector2(Input.get_joy_axis(device,JOY_AXIS_LEFT_X),Input.get_joy_axis(device,JOY_AXIS_LEFT_Y))
	_right = Vector2(Input.get_joy_axis(device,JOY_AXIS_RIGHT_X),Input.get_joy_axis(device,JOY_AXIS_RIGHT_Y))
	for button in BUTTONS:
		if Input.is_joy_button_pressed(device,button):
			_raw[BUTTONS[button]] = true
	for axis in TRIGGERS:
		if Input.get_joy_axis(device,axis) > 0.3:
			_raw[TRIGGERS[axis]] = true
	block_held()
	for command in _commands():
		_menu_held[command] = INF

func _focus(value: bool) -> void:
	_focused = value
	_reset()
	if value and connected:
		_sync()

func _reset() -> void:
	stop_vibration()
	_raw.clear()
	_menu_held.clear()
	_left = Vector2.ZERO
	_right = Vector2.ZERO
	block_held()

func block_held() -> void:
	_blocked = _raw.duplicate()
	_queued.clear()
	_pressed.clear()
	_held.clear()
	_tap_age = INF
	move = Vector2.ZERO
	look = Vector2.ZERO
	if game:
		game.arsenal.clear_pad_input()
		game.player.clear_pad_input()

func _set_active(value: bool) -> void:
	if using_pad == value:
		return
	using_pad = value
	if not value:
		stop_vibration()
	game.hud.queue_redraw()

# The regression can exercise mouse-look and weapons without moving or
# capturing the user's desktop cursor.
func simulated_capture(event: InputEvent) -> bool:
	return game.testing and game.state == "playing" and event.device == TEST_DEVICE

func _input(event: InputEvent) -> void:
	if not _focused:
		return
	if event is InputEventKey or event is InputEventMouse:
		if game.testing and event.device != TEST_DEVICE:
			return
		if (event is InputEventMouseMotion and not event.relative.is_zero_approx()) or event.is_pressed():
			_set_active(false)
		return
	if not (event is InputEventJoypadButton or event is InputEventJoypadMotion):
		return
	if game.testing and (device < 0 or event.device not in [TEST_DEVICE,TEST_DEVICE+1]):
		return
	var id := event.device
	if id != device:
		# Ignore idle/worn devices. A real press can transfer control.
		var engaged: bool = event.pressed if event is InputEventJoypadButton else (
			event.axis_value > 0.3 if TRIGGERS.has(event.axis) else absf(event.axis_value) > 0.4)
		if not engaged or (not game.testing and not Input.is_joy_known(id) and connected and Input.is_joy_known(device)):
			return
		_select(id)
		# The event which chose the new controller is a genuine press.
		if event is InputEventJoypadButton:
			_allow(BUTTONS.get(event.button_index,""))
		elif TRIGGERS.has(event.axis):
			_allow(TRIGGERS[event.axis])
	if event is InputEventJoypadButton:
		if BUTTONS.has(event.button_index):
			_button(BUTTONS[event.button_index], event.pressed)
	else:
		var v: float = event.axis_value
		match event.axis:
			JOY_AXIS_LEFT_X: _left.x = v
			JOY_AXIS_LEFT_Y: _left.y = v
			JOY_AXIS_RIGHT_X: _right.x = v
			JOY_AXIS_RIGHT_Y: _right.y = v
			JOY_AXIS_TRIGGER_LEFT, JOY_AXIS_TRIGGER_RIGHT:
				var action: String = TRIGGERS[event.axis]
				var threshold := 0.2 if _raw.has(action) else 0.3
				_button(action,v > threshold and not is_equal_approx(v,threshold))
				return
			_: return
		if _left.length() > 0.4 or _right.length() > 0.4:
			_set_active(true)

func _allow(action: String) -> void:
	_raw.erase(action)
	_blocked.erase(action)
	_menu_held.erase(NAV.get(action,""))

func _button(action: String, pushed: bool) -> void:
	if pushed:
		_set_active(true)
		if not _raw.has(action):
			_queued[action] = true
			_raw[action] = true
	else:
		_raw.erase(action)
		_blocked.erase(action)

func down(action: String) -> bool:
	return _held.has(action)

func pressed(action: String) -> bool:
	return _pressed.has(action)

func shape(stick: Vector2) -> Vector2:
	var length := stick.length()
	if length <= dead_zone:
		return Vector2.ZERO
	return stick / length * minf(1,(length-dead_zone)/(STICK_EDGE-dead_zone))

func _commands() -> Dictionary:
	var commands := {}
	for action in NAV:
		if _raw.has(action) or _queued.has(action):
			commands[NAV[action]] = true
	if _left.y < -0.6: commands.up = true
	if _left.y >  0.6: commands.down = true
	if _left.x < -0.6: commands.left = true
	if _left.x >  0.6: commands.right = true
	return commands

func _navigation(dt: float, opened: bool) -> String:
	var commands := _commands()
	var choice := ""
	for action in _menu_held.keys():
		if not commands.has(action):
			_menu_held.erase(action)
	for action in commands:
		if not _menu_held.has(action):
			_menu_held[action] = FIRST_REPEAT if opened and action in DIRECTIONS else INF
		else:
			_menu_held[action] -= dt
			if _menu_held[action] > 0.000001:
				continue
			_menu_held[action] += REPEAT
		if opened and choice == "":
			choice = action
	return choice

func _physics_process(dt: float) -> void:
	if not connected or not _focused:
		return
	var playing: bool = game.state == "playing"
	var command := _navigation(dt,not playing and game.state != "falling")
	if not playing:
		_blocked = _raw.duplicate()
		_queued.clear()
		if command:
			_set_active(true)
			game.hud.pad_action(command)
		return
	_pressed.clear()
	for action in _queued:
		if not _blocked.has(action):
			_pressed[action] = true
	_queued.clear()
	_held.clear()
	if game.player.get("held_still"):
		# The briefing plays. Only Menu is heard, and a held button waits for a new press.
		_blocked = _raw.duplicate()
		var menu := _pressed.has("pause")
		_pressed.clear()
		move = Vector2.ZERO
		look = Vector2.ZERO
		if menu:
			game._state("paused")
		return
	for action in _raw:
		if not _blocked.has(action):
			_held[action] = true
	if pressed("pause"):
		game._state("paused")
		return
	if pressed("view"):
		game.third = not game.third
		game.apply_settings()
	# X reloads immediately except during an actionable prompt. A tap then
	# reloads on release, while a hold goes straight to the interaction.
	if pressed("use"):
		_tap_age = 0.0 if game.mission.offered else INF
		if not game.mission.offered:
			_pressed.reload = true
	elif down("use"):
		_tap_age += dt
	if not down("use") and _tap_age != INF:
		if _tap_age < RELOAD_TAP:
			_pressed.reload = true
		_tap_age = INF
	move = shape(_left)
	move.y = -move.y
	var right := shape(_right)
	look = right * right.length() * sensitivity * dt * Vector2(-3.6,2.4 if invert_y else -2.4)

func feedback(event: String, value: float = 1.0) -> void:
	if not connected or not using_pad or not vibration:
		return
	# Godot exposes the two grip motors. Use the web dual-rumble fallback.
	var strong := 0.0
	var weak := 0.0
	var ms := 0.0
	match event:
		"shot":
			ms = 45.0+45.0*value
			strong = minf(1,0.32*pow(value,1.6))
			weak = minf(1,0.45*value)
		"empty":
			ms = 40
			weak = 0.35
		"melee":
			ms = 110
			strong = 0.7
			weak = 0.3
		"hurt":
			ms = 180
			strong = minf(1,0.35+value/60.0)
			weak = 0.4
		"died":
			ms = 600
			strong = 1
			weak = 0.6
		"land":
			if value <= 7.5: return
			ms = 130
			strong = minf(1,value/16.0)
			weak = 0.2
		"blast":
			if value <= 0: return
			ms = 200+350*value
			strong = minf(1,0.25+value)
			weak = 0.7*value
		_: return
	var now := Time.get_ticks_msec()
	var power := maxf(strong,weak*0.6)
	if now < _until and power < _power:
		return
	_until = now + roundi(ms)
	_power = power
	vibration_requested.emit(event,strong,weak,ms/1000.0)
	if not game.testing and Input.has_joy_vibration(device):
		Input.start_joy_vibration(device,weak,strong,ms/1000.0)

func stop_vibration() -> void:
	if _until > 0 and connected and not game.testing:
		Input.stop_joy_vibration(device)
	_until = 0

func _exit_tree() -> void:
	stop_vibration()
