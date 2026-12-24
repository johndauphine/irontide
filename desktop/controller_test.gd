extends RefCounted
## Full-scene regression adapted from tools/smoke_gamepad.js. Inject real
## Godot events on a virtual device, with no desktop focus or mouse capture.
var suite
var game
var pad
var ui
var player
var weapon
var mission
var effects := []
var screenshots := false

func run(runner, capture: bool) -> void:
	suite = runner
	game = runner.game
	pad = game.pad
	ui = game.hud
	player = game.player
	weapon = game.arsenal
	mission = game.mission
	screenshots = capture and DisplayServer.get_name() != "headless"
	pad.vibration_requested.connect(_effect)
	pad.connection(pad.TEST_DEVICE,true)
	await frames(5)
	await menus()
	if suite.failed or game.state != "playing":
		return
	player.invulnerable = true
	mission.wait = 500
	await frames(100)
	await movement()
	await shooting()
	await equipment()
	await interact()
	await pause_and_retry()
	await assist()
	await hotplug()
	await mixed_input()
	await finish()

func _effect(event: String, _strong: float, _weak: float, _duration: float) -> void:
	effects.append(event)

func check(value: bool, description: String) -> void:
	suite.check(value,description)

func frames(n: int) -> void:
	await suite._frames(n)

func shot(name: String) -> void:
	if screenshots:
		await suite._shot("Xbox-"+name)

func send(event: InputEvent, id := 12) -> void:
	event.device = id
	Input.parse_input_event(event)
	Input.flush_buffered_events()

func button(which: JoyButton, value: bool, id := 12) -> void:
	var event := InputEventJoypadButton.new()
	event.button_index = which
	event.pressed = value
	event.pressure = float(value)
	send(event,id)

func push(which: JoyButton, ticks := 3) -> void:
	button(which,true)
	await frames(ticks)
	button(which,false)
	await frames(3)

func axis(which: JoyAxis, value: float) -> void:
	var event := InputEventJoypadMotion.new()
	event.axis = which
	event.axis_value = value
	send(event)

func mouse() -> void:
	var motion := InputEventMouseMotion.new()
	motion.relative = Vector2(4,1)
	motion.screen_relative = motion.relative
	send(motion)

func row(key: String) -> void:
	var rows: Array = ui._rows()
	if not rows.has(key):
		check(false,"Expected menu entry "+key)
		return
	for i in rows.size():
		if rows[ui.selected] == key:
			break
		await push(JOY_BUTTON_DPAD_DOWN)

func menus() -> void:
	check(pad.connected and game.state == "menu" and not pad.using_pad,"Idle device leaves keyboard prompts active")
	axis(JOY_AXIS_LEFT_Y,0.8)
	await frames(3)
	axis(JOY_AXIS_LEFT_Y,0)
	await frames(3)
	check(ui.selected == 1 and pad.using_pad,"Stick moves focus and switches hints")
	await row("settings")
	await push(JOY_BUTTON_A)
	check(ui.page == "settings","A opens settings")
	if suite.failed: return
	await push(JOY_BUTTON_RIGHT_SHOULDER)
	await push(JOY_BUTTON_RIGHT_SHOULDER)
	check(ui.tab==2 and ui._rows()[0]=="padSensitivity","RB twice opens controller options")
	await push(JOY_BUTTON_DPAD_RIGHT,60)
	check(pad.sensitivity > 1.15,"Holding a direction repeats after the delay")
	await shot("Settings")
	await row("padDeadZone")
	await push(JOY_BUTTON_DPAD_RIGHT)
	check(is_equal_approx(pad.dead_zone,0.13),"Dead zone step")
	await row("vibration")
	await push(JOY_BUTTON_A)
	var saved := ConfigFile.new()
	pad.write_settings(saved)
	var copy := preload("res://gamepad.gd").new()
	copy.read_settings(saved)
	check(not copy.vibration and copy.sensitivity==pad.sensitivity and copy.dead_zone==pad.dead_zone,"Controller preferences round-trip")
	copy.free()
	pad.read_settings(ConfigFile.new())
	await push(JOY_BUTTON_B)
	check(ui.page == "" and game.state=="menu","B returns to title")
	await row("controls")
	await push(JOY_BUTTON_A)
	check(ui.page=="controls" and ui.current()=="controls","Controls page")
	await shot("Controls")
	await push(JOY_BUTTON_B)
	await row("deploy")
	await push(JOY_BUTTON_A,18)
	check(game.state=="playing" and player.on_ground and player.jump_queue==0,"Deploy without leaking A into jump")

func movement() -> void:
	var spawn: Vector3 = player.position
	var yaw: float = player.yaw
	axis(JOY_AXIS_LEFT_X,0.06)
	axis(JOY_AXIS_LEFT_Y,-0.07)
	await frames(6)
	check(pad.move == Vector2.ZERO,"Radial dead zone ignores diagonal drift")
	axis(JOY_AXIS_LEFT_X,0)
	axis(JOY_AXIS_LEFT_Y,-0.54)
	await frames(20)
	check(absf(pad.move.y-0.5)<0.001 and player.speed > 0.25 and player.speed < 3.5,"Half stick moves at partial speed")
	axis(JOY_AXIS_LEFT_Y,-1)
	await push(JOY_BUTTON_LEFT_STICK,22)
	await frames(8)
	check(player.sprinting and player.speed>6,"L3 sprint stays latched")
	axis(JOY_AXIS_LEFT_Y,0)
	await frames(12)
	player.respawn(spawn,yaw)
	axis(JOY_AXIS_LEFT_Y,-1)
	await push(JOY_BUTTON_LEFT_STICK)
	await push(JOY_BUTTON_LEFT_STICK)
	check(player.tactical,"Double click L3 for tactical sprint")
	await frames(18)
	await push(JOY_BUTTON_B)
	check(player.stance=="slide","B slides during sprint")
	axis(JOY_AXIS_LEFT_Y,0)
	player.respawn(spawn,yaw)
	await frames(12)
	await push(JOY_BUTTON_B)
	check(player.stance=="crouch","B toggles crouch")
	await push(JOY_BUTTON_B)
	check(player.stance=="stand","Second B stands")
	pad.toggle_crouch = false
	button(JOY_BUTTON_B,true)
	await frames(5)
	check(player.stance=="crouch","Hold crouch option")
	button(JOY_BUTTON_B,false)
	await frames(5)
	check(player.stance=="stand","Releasing hold crouch stands")
	pad.toggle_crouch = true
	await push(JOY_BUTTON_A)
	await frames(8)
	check(player.position.y>0.5,"A jumps in play")
	await frames(55)
	axis(JOY_AXIS_RIGHT_X,1)
	await frames(12)
	axis(JOY_AXIS_RIGHT_X,0)
	check(player.yaw < yaw-0.45,"Right stick turns right")
	pad.invert_y = true
	axis(JOY_AXIS_RIGHT_Y,-1)
	await frames(7)
	axis(JOY_AXIS_RIGHT_Y,0)
	check(player.pitch < -0.1,"Inverted vertical stick")
	pad.invert_y = false
	player.respawn(spawn,yaw)
	await frames(8)

func shooting() -> void:
	var initial: int = weapon.ammo
	axis(JOY_AXIS_TRIGGER_LEFT,0.32)
	await frames(24)
	axis(JOY_AXIS_TRIGGER_LEFT,0.24)
	await frames(4)
	check(weapon.ads>0.95,"LT aims and stays on inside hysteresis")
	axis(JOY_AXIS_TRIGGER_RIGHT,0.28)
	await frames(3)
	check(weapon.ammo==initial,"RT ignores partial squeeze below 30 percent")
	axis(JOY_AXIS_TRIGGER_RIGHT,0.31)
	await frames(4)
	axis(JOY_AXIS_TRIGGER_RIGHT,0.23)
	await frames(16)
	axis(JOY_AXIS_TRIGGER_RIGHT,0)
	axis(JOY_AXIS_TRIGGER_LEFT,0)
	await frames(30)
	check(weapon.ammo < initial-1 and weapon.ads < 0.01 and effects.has("shot"),"RT repeats fire, requests rumble and releases with LT")
	pad.toggle_ads = true
	for aiming in [true,false]:
		axis(JOY_AXIS_TRIGGER_LEFT,1)
		await frames(2)
		axis(JOY_AXIS_TRIGGER_LEFT,0)
		await frames(25)
		check((weapon.ads>0.95)==aiming,"Toggle aim "+str(aiming))
	pad.toggle_ads = false
	button(JOY_BUTTON_X,true)
	await frames(3)
	check(weapon.reloading,"X reloads immediately without offer")
	button(JOY_BUTTON_X,false)
	await frames(190)
	var mode: String = weapon.mode
	await push(JOY_BUTTON_DPAD_LEFT,15)
	check(weapon.mode != mode,"D-pad left changes fire mode once")
	await push(JOY_BUTTON_DPAD_UP)
	check(weapon.action=="inspect","D-pad up inspects")
	await push(JOY_BUTTON_RIGHT_STICK)
	check(weapon.action=="melee","R3 cancels inspect with melee")
	await frames(80)
	await push(JOY_BUTTON_Y)
	await frames(140)
	check(weapon.slot==1,"Y draws sidearm")
	await push(JOY_BUTTON_DPAD_RIGHT)
	await frames(140)
	check(weapon.slot==0,"D-pad right cycles weapons")
	await push(JOY_BUTTON_DPAD_DOWN,30)
	check(player.third_person and game.third,"D-pad down enters shoulder view once")
	await shot("Shoulder")
	await push(JOY_BUTTON_DPAD_DOWN)
	check(not game.third,"D-pad down returns to first person")
	button(JOY_BUTTON_BACK,true)
	await frames(3)
	check(pad.down("scoreboard"),"View holds field stats")
	button(JOY_BUTTON_BACK,false)

func equipment() -> void:
	var frags: int = weapon.frags
	var smokes: int = weapon.smokes
	button(JOY_BUTTON_RIGHT_SHOULDER,true)
	await frames(50)
	check(weapon.action=="grenade" and weapon.fuse>0 and weapon.frags==frags,"RB holds the primed grenade")
	button(JOY_BUTTON_RIGHT_SHOULDER,false)
	await frames(125)
	check(weapon.frags==frags-1 and weapon.smokes==smokes,"RB release throws one frag")
	await push(JOY_BUTTON_LEFT_SHOULDER,40)
	await frames(245)
	check(weapon.smokes==smokes-1 and weapon.frags==frags-1 and not game.get_tree().get_nodes_in_group("smoke_cloud").is_empty(),"LB creates one smoke cloud")

func interact() -> void:
	player.respawn(mission.vec(mission.sites.ammo_yard.position),0)
	weapon.ammo -= 4
	await frames(10)
	check(mission.offered and "Hold" in mission.prompt and pad.using_pad,"Crate shows Xbox interaction")
	mouse()
	await frames(3)
	check(not pad.using_pad and "Hold" in mission.prompt,"Mouse restores keyboard hints")
	button(JOY_BUTTON_X,true)
	await frames(6)
	check(not weapon.reloading and mission.use_fraction > 0,"Offered X starts interaction without reload")
	button(JOY_BUTTON_X,false)
	await frames(3)
	check(weapon.reloading,"Short X release reloads at a crate")
	await frames(190)
	await push(JOY_BUTTON_X,55)
	check(weapon.is_stocked() and not weapon.reloading,"Hold X resupplies without reload")
	mission._enter(1)
	await frames(5)
	await push(JOY_BUTTON_X,55)
	check(weapon.slots.size()==3,"Hold X requisitions a third weapon")
	game.squad.clear()
	mission._enter(3)
	player.respawn(mission.target,0)
	await frames(10)
	button(JOY_BUTTON_X,true)
	await frames(30)
	check(mission.arming>0.1 and "Hold" in mission.prompt and pad.using_pad,"Relay charge progress")
	await shot("Relay")
	await frames(ceili(mission.phase.plantSeconds * 60))
	button(JOY_BUTTON_X,false)
	await frames(4)
	check(mission.planted,"Hold X arms the relay")

func pause_and_retry() -> void:
	await push(JOY_BUTTON_START,20)
	check(game.state=="paused","Holding Menu pauses only once")
	await push(JOY_BUTTON_START,20)
	check(game.state=="playing","Menu resumes")
	await push(JOY_BUTTON_START)
	axis(JOY_AXIS_TRIGGER_RIGHT,1)
	var before: int = weapon.ammo
	await push(JOY_BUTTON_A,14)
	check(game.state=="playing" and player.on_ground and weapon.ammo==before,"Resume consumes A and blocks held RT")
	axis(JOY_AXIS_TRIGGER_RIGHT,0)
	await frames(3)
	await push(JOY_BUTTON_START)
	await row("retry")
	await push(JOY_BUTTON_A)
	check(game.state=="playing" and not mission.planted and mission.index==3,"Retry checkpoint from pause")
	player.invulnerable = false
	player.hurt(200,Vector3.ZERO)
	await frames(185)
	check(game.state=="dead" and effects.has("died"),"Death rumble and checkpoint screen")
	await push(JOY_BUTTON_A)
	check(game.state=="playing" and player.health==100,"A restarts after death")
	player.hurt(200,Vector3.ZERO)
	await frames(185)
	await row("restart")
	await push(JOY_BUTTON_A)
	check(game.state=="playing" and mission.index==0 and mission.deaths==0,"Restart entire mission after death")
	player.invulnerable = true
	mission.wait = 500
	await frames(100)

func assist() -> void:
	var where := Vector3(-9.0,0,13.25)
	var squad = game.squad
	squad.spawn("rifleman",where)
	var enemy = squad.alive.back()
	enemy.set_physics_process(false)
	enemy.global_position = where
	enemy._head = where + Vector3.UP * player.eye.y / 0.8
	enemy.velocity = Vector3.BACK * 2
	player._base_yaw = -PI/2
	player._base_pitch = 0.0
	await frames(3)
	check(absf(player.assist.slow-0.55)<0.01 and player.assist.yaw == 0,"Visible chest slows aim without idle rotation")
	axis(JOY_AXIS_RIGHT_X,0.2)
	await frames(2)
	check(player.assist.yaw < 0 and player.assist.slow < 0.61,"Follow tracks relative motion while aiming")
	axis(JOY_AXIS_RIGHT_X,0)
	var cloud := Node3D.new()
	game.add_child(cloud)
	cloud.global_position = player.eye.lerp(where,0.5)
	cloud.add_to_group("smoke_cloud")
	cloud.set_meta("radius",2.0)
	await frames(10)
	check(player.assist.slow==1,"Smoke blocks assistance")
	cloud.queue_free()
	await frames(12)
	mouse()
	await frames(3)
	check(player.assist.slow==1 and not pad.using_pad,"Mouse receives no assistance")
	squad.clear()

func hotplug() -> void:
	axis(JOY_AXIS_TRIGGER_RIGHT,1)
	axis(JOY_AXIS_LEFT_Y,-1)
	await frames(4)
	pad.connection(pad.TEST_DEVICE,false)
	await frames(4)
	check(game.state=="paused" and pad.lost and not pad.connected and pad.move==Vector2.ZERO and not pad.down("fire") and weapon.queued_fire==0 and weapon.burst==0,"Disconnect while firing releases inputs and pauses")
	await shot("Disconnected")
	pad.connection(pad.TEST_DEVICE,true)
	await frames(3)
	var ammo: int = weapon.ammo
	await push(JOY_BUTTON_A)
	await frames(25)
	check(game.state=="playing" and weapon.ammo==ammo and pad.connected and not pad.lost,"Reconnect and resume without a stray shot")
	mouse()
	await frames(2)
	pad.connection(pad.TEST_DEVICE,false)
	await frames(3)
	check(game.state=="playing","Disconnect idle controller while using mouse")
	var start: Vector3 = player.position
	player.test_keys = [KEY_W]
	await frames(15)
	player.test_keys = []
	check(start.distance_to(player.position)>0.5,"Keyboard movement remains usable")
	pad.connection(pad.TEST_DEVICE,true)

func mixed_input() -> void:
	var yaw: float = player.yaw
	mouse()
	await frames(2)
	check(not pad.using_pad and player.yaw < yaw-0.001,"Mouse look remains usable after reconnect")
	var before: int = weapon.ammo
	var click := InputEventMouseButton.new()
	click.button_index = MOUSE_BUTTON_LEFT
	click.pressed = true
	send(click)
	await frames(2)
	click.pressed = false
	send(click)
	await frames(20)
	check(weapon.ammo < before,"Mouse click fires with a controller connected")
	var key := InputEventKey.new()
	key.keycode = KEY_R
	key.physical_keycode = KEY_R
	key.pressed = true
	send(key)
	await frames(2)
	key.pressed = false
	send(key)
	check(weapon.reloading,"Keyboard R reloads")
	await frames(165)
	pad.connection(pad.TEST_DEVICE+1,true)
	button(JOY_BUTTON_START,true,pad.TEST_DEVICE+1)
	await frames(4)
	button(JOY_BUTTON_START,false,pad.TEST_DEVICE+1)
	await frames(3)
	check(game.state=="paused" and pad.device==pad.TEST_DEVICE+1,"Active controller takes priority over idle pad")
	await push(JOY_BUTTON_B)
	check(game.state=="playing" and pad.device==pad.TEST_DEVICE,"B resumes from another controller")
	pad.connection(pad.TEST_DEVICE+1,false)
	check(pad.connected and game.state=="playing","Losing an inactive device leaves game running")

func finish() -> void:
	mission._enter(5)
	player.respawn(mission.target,0.0)
	mission.held = mission.phase.seconds - 0.1
	await frames(15)
	check(game.state=="won","Extraction reaches the report")
	await push(JOY_BUTTON_A)
	check(game.state=="playing" and mission.index==0,"A starts a fresh mission from report")
	await push(JOY_BUTTON_START)
	await row("menu")
	await push(JOY_BUTTON_A)
	check(game.state=="menu","Return to title from pause")
