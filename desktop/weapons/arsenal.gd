extends Node3D
## First-person weapons. Clip event times, ballistics and loadout come from src/weapons.
signal sound(cue: String, at: Vector3)
signal hit_confirmed
## One pull of the trigger, and whether any of its rounds met a soldier.
signal fired(landed: bool)
signal recoil(up: float, right: float)
signal feedback(event: String, strength: float)

const View := preload("res://weapons/view.gd")
const Ordnance := preload("res://weapons/ordnance.gd")
const TRIGGER_BUFFER := 0.18
# WeaponSystem.#control processes simultaneous presses in this order.
const PAD_ACTIONS := ["fire", "reload", "melee", "grenade", "smoke", "inspect", "firemode", "swap", "next"]
const KEY_ACTIONS := {KEY_R:"reload", KEY_Q:"swap", KEY_B:"firemode", KEY_T:"inspect",
	KEY_V:"melee", KEY_G:"grenade", KEY_H:"smoke"}
var pad
var _pad_ads := false
var _pad_tick := -1
var _pad_queued := false
var _pad_burst := false
var _pad_stop_loading := false
var _needs_release := false
var _holding_grenade := false
var _melee_contact := false
var player
var squad
var native_player := false
var drawn := {}
var sprint_lock := 0.0
var debug_spec := ""
var previous_ads := 0.0
var mobility := 1.0
var spread := 0.0
var view := View.new()
var ordnance := Ordnance.new()
var brass := preload("res://weapons/brass.gd").new()
var data: Dictionary
var definition: Dictionary
var slots: Array
var slot := 0
var previous := 1
var pending := 0
var weapon_name := ""
var weapon_id := ""
var mode := ""
var ammo := 0
var reserve := 0
var capacity := 0
var frags := 0
var smokes := 0
var ads := 0.0
var zoom := 1.0
var scoped := false
var reloading := false
var inventory := {}
var action := ""
var elapsed := 0.0
var visual_time := 0.0
var event_index := 0
var queued_fire := 0.0
var cooldown := 0.0
var bloom := 0.0
var since_shot := 9.0
var shot_index := 0
var burst := 0
var fuse := 0.0
var smoke := false
var was_empty := false
var stop_loading := false

func setup(body: CharacterBody3D) -> void:
	player = body
	native_player = body.has_method("aim_transform")
	data = JSON.parse_string(FileAccess.get_file_as_string("res://data/weapons/arsenal.json"))
	add_child(view)
	add_child(brass)
	brass.setup(data, player, get_parent())
	add_child(ordnance)
	ordnance.setup(self, data)
	view.setup(data, ordnance.canister, ordnance.canister_surface)
	reset()

func reset(ids: Array = [], selected: int = 0) -> void:
	clear_pad_input()
	_needs_release = false
	_holding_grenade = false
	inventory.clear()
	drawn.clear()
	var clock := view.motion.clock
	view.motion.reset()
	view.motion.clock = clock
	brass.clear()
	view.clear_effects()
	view.motion.frozen = false
	debug_spec = ""
	sprint_lock = 0.0
	slots = data.loadout.duplicate() if ids.is_empty() else ids.duplicate()
	frags = 0
	smokes = 0
	weapon_id = ""
	ordnance.clear()
	restock()
	slot = 0
	previous = 1
	_equip(clampi(selected, 0, slots.size()-1))

func _fill(id: String) -> void:
	var w: Dictionary = data.weapons[id]
	inventory[id] = [int(w.magazine), int(w.reserve), inventory[id][2] if inventory.has(id) else w.modes[0]]
	if id == weapon_id:
		ammo = w.magazine
		reserve = w.reserve

func restock() -> void:
	for id in slots:
		_fill(id)
	view.motion.bolt_held = 0.0
	frags = maxi(frags, data.grenade.count)
	smokes = maxi(smokes, data.smoke.count)

func is_stocked() -> bool:
	if frags < data.grenade.count or smokes < data.smoke.count:
		return false
	for id in slots:
		var w: Dictionary = data.weapons[id]
		var rounds: Array = [ammo, reserve] if id == weapon_id else inventory[id]
		if rounds[0] < w.magazine or rounds[1] < w.reserve:
			return false
	return true

func give_weapon(id: String) -> bool:
	if not data.weapons.has(id):
		return false
	_fill(id)
	if not slots.has(id):
		if slots.size() < data.max_slots:
			slots.append(id)
		else:
			slots[slot] = id
	_equip(slots.find(id), true)
	return true

func _equip(index: int, first := false) -> void:
	if weapon_id != "":
		inventory[weapon_id] = [ammo, reserve, mode]
	if index != slot:
		previous = slot
	slot = index
	weapon_id = slots[slot]
	definition = data.weapons[weapon_id]
	capacity = definition.magazine
	mobility = definition.mobility
	spread = definition.spread.hip
	weapon_name = definition.name
	var rounds: Array = inventory[weapon_id]
	ammo = rounds[0]
	reserve = rounds[1]
	mode = rounds[2]
	cooldown = 0
	bloom = 0
	shot_index = 0
	queued_fire = 0
	_pad_queued = false
	ads = 0
	previous_ads = 0.0
	zoom = 1
	scoped = false
	view.equip(definition)
	view.motion.bolt_held = 0.88 if ammo == 0 and definition.get("locksOpen",false) else 0.0
	_play("firstDraw" if (first or not drawn.has(weapon_id)) and ammo > 0 else "draw")
	drawn[weapon_id] = true

func select(index: int) -> void:
	if index != slot and index >= 0 and index < slots.size() and action not in ["holster", "grenade"]:
		pending = index
		_play("holster")

func _play(clip: String) -> void:
	action = clip
	elapsed = 0.0
	visual_time = 0.0
	event_index = 0
	reloading = clip.begins_with("reload") or clip.begins_with("shell")
	burst = 0
	_pad_burst = false
	view.play(clip)

func reload() -> void:
	var extra := 1 if ammo > 0 and weapon_id != "shotgun" else 0
	if reserve <= 0 or ammo >= capacity + extra or action not in ["", "inspect"]:
		return
	was_empty = ammo == 0
	stop_loading = false
	_pad_stop_loading = false
	_play("shellStart" if weapon_id == "shotgun" else ("reloadEmpty" if was_empty else "reload"))

func clear_pad_input() -> void:
	# A disconnect during sprint-out or a shotgun reload must not fire later.
	if _pad_queued: queued_fire = 0.0
	if _pad_burst: burst = 0
	if _pad_stop_loading: stop_loading = false
	_pad_queued = false
	_pad_burst = false
	_pad_stop_loading = false
	_pad_ads = false
	_pad_tick = Engine.get_physics_frames()

func aiming() -> bool:
	var mouse := Input.mouse_mode == Input.MOUSE_MODE_CAPTURED and Input.is_mouse_button_pressed(MOUSE_BUTTON_RIGHT)
	if not pad: return mouse
	if not pad.toggle_ads: return mouse or pad.down("ads")
	# The player motor can run before the arsenal. Read this tick's requested
	# toggle without consuming it or applying a press twice.
	if _pad_tick != Engine.get_physics_frames() and pad.pressed("ads"):
		return not _pad_ads
	return _pad_ads

func _trigger_held() -> bool:
	return (Input.mouse_mode == Input.MOUSE_MODE_CAPTURED and Input.is_mouse_button_pressed(MOUSE_BUTTON_LEFT)) or (pad and pad.down("fire"))

func _poll_pad() -> void:
	_pad_tick = Engine.get_physics_frames()
	if not pad.toggle_ads: _pad_ads = false
	elif pad.pressed("ads"): _pad_ads = not _pad_ads
	for command in PAD_ACTIONS:
		if pad.pressed(command): _press(command, true)

func _input(event: InputEvent) -> void:
	if not player or debug_spec or not event.is_pressed() or event.is_echo():
		return
	if (Input.mouse_mode != Input.MOUSE_MODE_CAPTURED or player.get("held_still")) and not (pad and pad.simulated_capture(event)):
		return
	if event is InputEventMouseButton:
		match event.button_index:
			MOUSE_BUTTON_LEFT: _press("fire")
			MOUSE_BUTTON_RIGHT:
				if pad and pad.toggle_ads: _pad_ads = not _pad_ads
			MOUSE_BUTTON_WHEEL_UP: select(posmod(slot - 1, slots.size()))
			MOUSE_BUTTON_WHEEL_DOWN: _press("next")
	elif event is InputEventKey:
		if event.physical_keycode in [KEY_1, KEY_2, KEY_3]:
			select(event.physical_keycode - KEY_1)
		elif KEY_ACTIONS.has(event.physical_keycode):
			_press(KEY_ACTIONS[event.physical_keycode])

func _press(command: String, from_pad := false) -> void:
	match command:
		"fire":
			queued_fire = TRIGGER_BUFFER + sprint_lock
			_pad_queued = from_pad
			cooldown = maxf(0.0, cooldown)
			_needs_release = false
			if reloading and weapon_id == "shotgun":
				stop_loading = true
				_pad_stop_loading = from_pad
			if action == "inspect": _play("")
		"reload": reload()
		"swap": select(previous if previous != slot and previous < slots.size() else (slot+1)%slots.size())
		"next": select((slot+1)%slots.size())
		"firemode":
			if action or definition.modes.size() < 2: return
			var modes: Array = definition.modes
			mode = modes[(modes.find(mode) + 1) % modes.size()]
			burst = 0
		"inspect":
			if action == "": _play("inspect")
		"melee":
			if action in ["", "inspect", "cycle"] or reloading: _play("melee")
		"grenade", "smoke":
			var use_smoke := command == "smoke"
			if (smokes if use_smoke else frags) > 0 and (action in ["", "inspect"] or reloading):
				smoke = use_smoke
				view.smoke = smoke
				_holding_grenade = true
				fuse = 0
				_play("grenade")

func _on_event(event: String) -> void:
	var cue := ""
	match event:
		"magout", "magin", "charge":
			cue = event + (".pistol" if weapon_id == "pistol" else ".long")
			if weapon_id == "shotgun": cue = "insert" if event == "magin" else "pumpforward"
			if weapon_id == "marksman" and event == "charge": cue = "boltforward"
		"pumpback", "pumpforward", "boltback", "boltforward": cue = event
	if cue: sound.emit(cue, global_position)
	match event:
		"magin":
			var room := 1 if weapon_id == "shotgun" else capacity + (0 if was_empty else 1) - ammo
			var moved := mini(room, reserve)
			if ammo < capacity or (ammo == capacity and not was_empty and weapon_id != "shotgun"):
				ammo += moved
				reserve -= moved
		"charge":
			view.motion.bolt_held = 0
		"eject":
			_eject()
		"strike":
			sound.emit("melee", global_position)
			_melee_contact = false
			for offset in [Vector2.ZERO, Vector2(0.14,0), Vector2(-0.14,0), Vector2(0,-0.2), Vector2(0.26,-0.05), Vector2(-0.26,-0.05)]:
				if _trace(Vector3(offset.x, offset.y, -1), true):
					break
			if _melee_contact:
				view.motion.springs.kickMove.velocity.z += 1.6
				feedback.emit("melee", 1.0)
			if native_player: player.add_shake(0.16 if _melee_contact else 0.05, 0.16)
		"pin":
			fuse = data.smoke.fuse if smoke else data.grenade.fuse
			sound.emit("grenade", global_position)
		"throw":
			if smoke: smokes -= 1
			else: frags -= 1
			ordnance.launch(_aim(), player.velocity, fuse, smoke)
			fuse = 0

func _advance(dt: float) -> void:
	var clip: Dictionary = data.clips[weapon_id][action]
	elapsed += dt
	if action == "grenade":
		if fuse > 0 and not smoke:
			fuse -= dt
			if fuse <= 0:
				frags -= 1
				_play("")
				ordnance.blast(_aim().origin)
				return
		if _holding_grenade and event_index < 2:
			var key_held := Input.mouse_mode == Input.MOUSE_MODE_CAPTURED and Input.is_physical_key_pressed(KEY_H if smoke else KEY_G)
			_holding_grenade = key_held or (pad and pad.down("smoke" if smoke else "grenade"))
			if _holding_grenade: elapsed = minf(elapsed, clip.seconds * clip.hold)
	while event_index < clip.events.size() and elapsed >= clip.events[event_index][0] * clip.seconds:
		_on_event(clip.events[event_index][1])
		event_index += 1
	if elapsed < clip.seconds:
		return
	match action:
		"holster": _equip(pending)
		"shellStart", "shell":
			if ammo >= capacity or reserve <= 0 or (stop_loading and ammo > 0):
				_play("shellEndEmpty" if was_empty else "shellEnd")
			else:
				_play("shell")
		_:
			if reloading: view.motion.bolt_held = 0.0
			if action.begins_with("shellEnd") and stop_loading:
				queued_fire = TRIGGER_BUFFER
				_pad_queued = _pad_stop_loading
				stop_loading = false
				_pad_stop_loading = false
			_play("")

func _aim() -> Transform3D:
	return player.aim_transform() if native_player else global_transform

func _state(weight: float) -> Dictionary:
	var state := {"yaw": 0.0, "pitch": 0.0, "velocity": player.velocity, "ads": weight,
		"sprint": false, "tactical": false, "climbing": false, "grounded": player.is_on_floor()}
	if native_player:
		state.yaw = player.yaw
		state.pitch = player.pitch
		state.grounded = player.on_ground
		state.stance = player.stance
		state.climbing = player.climbing
		state.sprint = player.sprinting and not action and weight < 0.1 and queued_fire <= 0 and since_shot > 0.15
		state.tactical = state.sprint and player.tactical
		state.phase = PI * player.visual_phase
		state.headBob = player.head_bob
	state.trigger = _trigger_held() and not action
	return state

## Comparison hook matching WeaponSystem.debugPose. Empty spec releases the pose.
func debug_pose(spec: String, id := "") -> void:
	if id and weapon_id != id: give_weapon(id)
	debug_spec = spec
	_play("")
	queued_fire = 0
	sprint_lock = 0
	var clock := view.motion.clock
	view.motion.reset()
	view.motion.clock = clock
	brass.clear()
	view.clear_effects()
	view.motion.frozen = false
	view.motion.rig = Transform3D.IDENTITY
	view.motion.bolt_held = 0.0
	ads = 0.0
	previous_ads = 0.0
	zoom = 1.0
	scoped = false
	if not spec: return
	var items := spec.split(":")
	var tag := items[0]
	ads = 1.0 if tag == "ads" else 0.0
	previous_ads = ads
	zoom = lerpf(1.0,definition.zoom,ads)
	scoped = ads > 0.9 and definition.get("scoped", false)
	var state := _state(ads)
	state.trigger = false
	state.sprint = tag in ["sprint","tactical"]
	state.tactical = tag == "tactical"
	state.climbing = false
	view.motion.sprint = float(state.sprint)
	view.motion.tactical = float(state.tactical)
	view.motion.frozen = true
	if items.size() > 1 and data.clips[weapon_id].has(tag):
		_play(tag)
		elapsed = clampf(items[1].to_float(), 0, 1) * view.clip.seconds
		view.motion.bolt_held = 1.0 if tag == "reloadEmpty" and weapon_id == "pistol" else 0.0
	visual_time = elapsed
	view.pose(0, elapsed, state)

func _process(dt: float) -> void:
	if not player: return
	view.third_person = native_player and player.third_person
	brass.tick(dt,view.lens)
	if debug_spec:
		var state := _state(ads)
		state.trigger = false
		state.sprint = debug_spec in ["sprint","tactical"]
		state.tactical = debug_spec == "tactical"
		state.climbing = false
		view.pose(dt, elapsed, state)
		return
	var alpha := clampf(Engine.get_physics_interpolation_fraction(), 0, 1)
	# Advance visuals at render frequency. Keep them within one physics tick
	# of gameplay events, including the hold before a grenade is released.
	var ahead := 1.0 / Engine.physics_ticks_per_second
	visual_time = clampf(visual_time + dt, maxf(0.0, elapsed-ahead), elapsed+ahead)
	if action == "grenade" and event_index == 1:
		visual_time = minf(visual_time, view.clip.seconds*view.clip.hold + maxf(0,elapsed-view.clip.seconds*view.clip.hold))
	view.pose(dt, visual_time, _state(lerpf(previous_ads, ads, alpha)))

func _physics_process(dt: float) -> void:
	if not player or debug_spec: return
	if pad: _poll_pad()
	var held := _trigger_held()
	if not held: _needs_release = false
	var aim_button := aiming()
	var climbing: bool = native_player and player.climbing
	var sprinting: bool = native_player and player.sprinting
	if action != "": _advance(dt)
	var wants_ads := aim_button and action in ["","cycle"] and not climbing
	if action == "inspect" and aim_button: _play("")
	previous_ads = ads
	ads = move_toward(ads, 1.0 if wants_ads else 0.0, dt / (definition.timing.ads * (1.0 if wants_ads else 0.85)))
	zoom = lerpf(1.0, definition.zoom, smoothstep(0, 1, ads))
	scoped = definition.get("scoped", false) and ads > 0.9
	if sprinting and queued_fire <= 0 and not held:
		sprint_lock = definition.timing.sprintOut
	else:
		sprint_lock = maxf(0.0, sprint_lock-dt)
	cooldown = maxf(-dt, cooldown - dt)
	since_shot += dt
	if climbing:
		burst = 0
	elif action == "" and sprint_lock <= 0.000001 and (queued_fire > 0 or burst > 0 or (held and mode == "auto")):
		if ammo <= 0:
			burst = 0
			if not _needs_release:
				_needs_release = true
				feedback.emit("empty", 1.0)
				reload()
			queued_fire = 0.0
		elif cooldown <= 0:
			if cooldown <= -dt: cooldown = 0.0
			if burst == 0: _pad_burst = mode == "burst" and _pad_queued
			_fire()
			queued_fire = 0.0
	queued_fire = maxf(0.0, queued_fire - dt)
	if queued_fire == 0: _pad_queued = false
	if burst == 0: _pad_burst = false
	_recover(dt)

func _recover(dt: float) -> void:
	var s: Dictionary = definition.spread
	if since_shot > 0.16:
		bloom *= exp(-s.recover * minf(dt, since_shot-0.16))
	if shot_index and since_shot > 0.32:
		var age := since_shot - 0.32
		var recovered := floori(age*26) - floori(maxf(0, age-dt)*26)
		shot_index = maxi(0, shot_index - recovered)
	var moving := minf(1.0, Vector2(player.velocity.x,player.velocity.z).length()/6)
	var crouched: bool = native_player and player.stance == "crouch"
	var air: float = s.jump if native_player and not player.on_ground else 0
	var hip: float = s.hip * (s.crouch if crouched else 1) + s.move * moving + air
	var aimed: float = s.ads + s.move*0.05*moving + air*0.5
	spread = lerpf(hip, aimed, clampf(ads*1.15-0.15,0,1)) + bloom

func explosion(at: Vector3) -> void:
	ordnance.explosion(at, 7.0)
	if ordnance.props: ordnance.props.explode(at, 7.0, 14.0)

func _eject() -> void:
	var outside: bool = native_player and player.third_person
	if outside and (not player.shoulder or not player.shoulder.gun): return
	var gun: Transform3D = player.shoulder.gun.global_transform if outside else view.transform * view.grip.transform
	brass.eject(gun,definition,outside)

func _fire() -> void:
	var s: Dictionary = definition.spread
	if native_player and player.third_person: player.shoulder.fire()
	elif ordnance.blasts: ordnance.blasts.light(_aim() * Vector3(0.05, -0.05, -0.95), Color("ffa95c"), 26.0 * definition.flash * randf_range(0.65, 1.2), 0.055)
	var landed := false
	for i in int(definition.get("pellets", 1)):
		var drift := Vector2.from_angle(randf() * TAU) * tan(spread) * sqrt(randf()) * randf_range(0.55,1.0)
		landed = _trace(Vector3(drift.x, drift.y, -1), false) or landed
	fired.emit(landed)
	var r: Dictionary = definition.recoil
	var step := shot_index
	if step >= r.pattern.size():
		step = int(r.loop) + (step - int(r.loop)) % (r.pattern.size() - int(r.loop))
	var amount := deg_to_rad(lerpf(r.hip, 1.0, ads))
	if native_player and player.stance == "crouch": amount *= 0.85
	var jitter: float = r.jitter * 0.5
	recoil.emit((r.pattern[step][0] + randf_range(-jitter,jitter)) * amount,
		(r.pattern[step][1] + randf_range(-jitter,jitter)) * amount)
	bloom = minf(s.bloomMax, bloom + lerpf(s.bloom, s.bloomAds, ads))
	shot_index += 1
	since_shot = 0
	ammo -= 1
	var interval: float = 60.0 / definition.rpm
	cooldown += interval
	if mode == "burst":
		burst = burst - 1 if burst > 0 else 2
		if not burst: cooldown += interval * 1.6
	if mode in ["bolt", "pump"] and ammo > 0:
		_play("cycle")
	sound.emit(weapon_id, global_position)
	feedback.emit("shot", definition.flash)
	if ammo == 0:
		burst = 0
		if definition.get("locksOpen", false): view.motion.bolt_held = 0.88
	if mode not in ["bolt","pump"]: _eject()
	if native_player: player.add_shake(lerpf(0.05,0.028,ads)*definition.flash, 0.10)
	view.shoot(lerpf(1,0.72,ads)*randf_range(0.92,1.08), 1 if r.pattern[step][1] >= 0 else -1, ads)

func _trace(local_direction: Vector3, melee: bool) -> bool:
	var eye := _aim()
	var direction := (eye.basis * local_direction).normalized()
	var max_range: float = data.melee.range if melee else definition.range
	var anatomical: bool = squad != null and squad.has_method("raycast_soldiers")
	var mask := (1 | 8) if anatomical else (1 | 2 | 8)
	var ray := PhysicsRayQueryParameters3D.create(eye.origin, eye.origin + direction * max_range, mask)
	ray.collide_with_areas = true
	var result := get_world_3d().direct_space_state.intersect_ray(ray)
	if anatomical:
		var limit := max_range if result.is_empty() else eye.origin.distance_to(result.position)
		var target: Dictionary = squad.raycast_soldiers(eye.origin, direction, limit)
		if not target.is_empty(): result = target
	if result.is_empty():
		return false
	if melee: _melee_contact = true
	if result.collider.has_method("strike_prop"):
		var force: float = data.melee.impulse if melee else definition.damage * _falloff(eye.origin.distance_to(result.position)) * 0.045
		result.collider.strike_prop(result.position, direction * force, not melee, melee or definition.get("pellets", 1) == 1)
		if not melee: ordnance.impact(result.position, result.normal, direction, result.collider)
		return melee
	if not result.collider.has_method("hit"):
		if not melee:
			ordnance.impact(result.position, result.normal, direction, result.collider)
			if definition.get("pellets", 1) == 1: sound.emit("impact", result.position)
		return false
	var damage: float = data.melee.damage if melee else definition.damage * _falloff(eye.origin.distance_to(result.position))
	if ordnance.blasts and not melee: ordnance.blasts.blood(result.position, direction)
	if squad: squad.set("cause", "melee" if melee else "")
	if result.has("zone"):
		result.collider.hit(damage, result.position, direction, {} if melee else definition, result.zone)
	else:
		result.collider.hit(damage, result.position, direction, {} if melee else definition)
	if squad: squad.set("cause", "")
	hit_confirmed.emit()
	return true

func _falloff(distance: float) -> float:
	var points: Array = definition.falloff
	for i in range(1, points.size()):
		var a: Array = points[i-1]
		var b: Array = points[i]
		if distance <= b[0]:
			return lerpf(a[1], b[1], inverse_lerp(a[0], b[0], distance))
	return points.back()[1]
