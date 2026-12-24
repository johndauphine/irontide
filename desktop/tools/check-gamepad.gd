extends SceneTree
## Compare real gamepad.gd event handling with the web game's reference frames.
## Input events go directly to a detached node. No hardware or settings are used.
const Pad := preload("res://gamepad.gd")
const Assist := preload("res://aim_assist.gd")
const TRACE := "res://.tools/gamepad-reference.json"
const STICKS := [JOY_AXIS_LEFT_X,JOY_AXIS_LEFT_Y,JOY_AXIS_RIGHT_X,JOY_AXIS_RIGHT_Y]
const TRIGGERS := {"LT":JOY_AXIS_TRIGGER_LEFT,"RT":JOY_AXIS_TRIGGER_RIGHT}
# Map physical labels, independently of the native button-to-action bindings.
const BUTTONS := {
	"A":JOY_BUTTON_A,"B":JOY_BUTTON_B,"X":JOY_BUTTON_X,"Y":JOY_BUTTON_Y,
	"LB":JOY_BUTTON_LEFT_SHOULDER,"RB":JOY_BUTTON_RIGHT_SHOULDER,
	"VIEW":JOY_BUTTON_BACK,"MENU":JOY_BUTTON_START,
	"L3":JOY_BUTTON_LEFT_STICK,"R3":JOY_BUTTON_RIGHT_STICK,
	"UP":JOY_BUTTON_DPAD_UP,"DOWN":JOY_BUTTON_DPAD_DOWN,
	"LEFT":JOY_BUTTON_DPAD_LEFT,"RIGHT":JOY_BUTTON_DPAD_RIGHT,
}

class Host:
	var testing := true
	var state := "playing"
	var third := false
	var mission := {"offered":false}
	var hud:
		get: return self
	var arsenal:
		get: return self
	var player:
		get: return self
	func clear_pad_input() -> void: pass
	func queue_redraw() -> void: pass
	func pad_action(_action: String) -> void: pass
	func _state(value: String) -> void: state = value
	func apply_settings() -> void: pass

class Target extends CharacterBody3D:
	var _head: Vector3
	var health: float

class Squad:
	var alive := []
	var clear := true
	func sees(_eye: Vector3, _chest: Vector3) -> bool: return clear

var host := Host.new()
var pad := Pad.new()
var failed := false
var stick_error := 0.0
var look_error := 0.0
var aim_error := 0.0

func _initialize() -> void:
	call_deferred("_run")

func _run() -> void:
	if not FileAccess.file_exists(TRACE):
		printerr("FAIL Missing gamepad reference. Run node tools/gamepad-reference.mjs from desktop.")
		pad.free()
		quit(1)
		return
	var trace: Dictionary = JSON.parse_string(FileAccess.get_file_as_string(TRACE))
	pad.setup(host)
	pad.connection(Pad.TEST_DEVICE,true)
	_check_frames(trace.frames)
	_check_motors(trace.rumble)
	_check_aim(trace.aim)
	pad.free()
	print("Controller: %d input frames, %d vibration events, %d aim scenarios. Max errors: sticks %.9f, look %.9f rad, assist %.9f" %
		[trace.frames.size(),trace.rumble.size(),trace.aim.size(),stick_error,look_error,aim_error])
	quit(1 if failed else 0)

func _check(ok: bool, label: String) -> void:
	if not ok:
		if not failed: printerr("FAIL Controller reference mismatch at " + label)
		failed = true

func _axis(axis: JoyAxis, value: float) -> void:
	var input := InputEventJoypadMotion.new()
	input.device = Pad.TEST_DEVICE
	input.axis = axis
	input.axis_value = value
	pad._input(input)

func _button(id: String, value: float) -> void:
	if TRIGGERS.has(id):
		_axis(TRIGGERS[id],value)
	else:
		var input := InputEventJoypadButton.new()
		input.device = Pad.TEST_DEVICE
		input.button_index = BUTTONS[id]
		input.pressed = value > 0
		pad._input(input)

func _check_frames(frames: Array) -> void:
	var actions := {}
	for frame in frames:
		for action in frame.pressed: actions[action] = true
	_check(actions.size() >= 17,"button coverage")
	for i in frames.size():
		var f: Dictionary = frames[i]
		var label := "frame %d, %s" % [i,f.button]
		host.state = "playing" if f.enabled else "paused"
		host.mission.offered = f.offered
		if not f.enabled: pad.block_held()
		pad.dead_zone = f.dead
		pad.invert_y = f.invert
		pad.sensitivity = f.sensitivity
		for axis in STICKS.size(): _axis(STICKS[axis],f.axes[axis])
		if f.button: _button(f.button,f.value)
		pad._physics_process(1.0/f.hz)
		for action in actions:
			_check(pad.pressed(action) == f.pressed.has(action),label+" pressed "+action)
			_check(pad.down(action) == f.down.has(action),label+" held "+action)
		_check(pad.using_pad == f.using,label+" active device")
		var left := pad.shape(Vector2(f.axes[0],f.axes[1]))
		var right := pad.shape(Vector2(f.axes[2],f.axes[3]))
		stick_error = maxf(stick_error,left.distance_to(Vector2(f.left[0],f.left[1])))
		stick_error = maxf(stick_error,right.distance_to(Vector2(f.right[0],f.right[1])))
		stick_error = maxf(stick_error,pad.move.distance_to(Vector2(f.move[0],f.move[1])))
		look_error = maxf(look_error,pad.look.distance_to(Vector2(f.look[0],f.look[1])))
		_check(stick_error < 0.000002 and look_error < 0.000002,label+" stick response")

func _check_motors(cases: Array) -> void:
	var requests := []
	pad.vibration_requested.connect(func(event: String, strong: float, weak: float, seconds: float):
		requests.append([event,Vector3(strong,weak,seconds)]))
	for row in cases:
		requests.clear()
		if not row.chain: pad.stop_vibration()
		pad.vibration = row.vibration
		pad.using_pad = row.using
		pad.feedback(row.event,row.value)
		_check(requests.size() == row.expected.size(),row.event+" motor priority")
		if not requests.is_empty() and not row.expected.is_empty():
			_check(requests[0][0] == row.event and requests[0][1].distance_to(_v3(row.expected[0])) < 0.000002,
				row.event+" motor strength or duration")
	pad.stop_vibration()

func _v3(values: Array) -> Vector3:
	return Vector3(values[0],values[1],values[2])

func _check_aim(cases: Array) -> void:
	var soldier := Target.new()
	root.add_child(soldier)
	var squad := Squad.new()
	squad.alive.append(soldier)
	for row in cases:
		var assist := Assist.new()
		pad.using_pad = row.using
		pad.aim_assist = row.enabled
		pad.look = Vector2(row.look,0)
		pad.move = Vector2(row.move,0)
		soldier.global_position = _v3(row.at)
		soldier.velocity = _v3(row.speed)
		soldier._head = soldier.global_position + Vector3.UP * row.head
		soldier.health = 100.0 if row.alive else 0.0
		var motor := {"pad":pad,"velocity":_v3(row.playerSpeed),"yaw":row.yaw,"pitch":row.pitch,
			"eye":_v3(row.eye),"third_person":row.camera != null}
		if motor.third_person: motor.camera = {"global_position":_v3(row.camera)}
		for step in row.steps:
			squad.clear = step[0]
			assist.update(1.0/row.hz,motor,squad)
			aim_error = maxf(aim_error,maxf(absf(assist.slow-step[1]),absf(assist.yaw-step[2])))
			_check(aim_error < 0.000002,row.name+" aim slowdown or follow")
	soldier.free()
