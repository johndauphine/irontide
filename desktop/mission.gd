extends Node

signal finished
signal announce(message: String)
signal cue(sound: String)
signal scored(points: int, headshot: bool)

var data: Dictionary
var level: Dictionary
var difficulty: Dictionary
var player
var squad
var arsenal
var equipment: Node3D
var sites := {}
var crates := {}
var screens := {}
var target: Vector3
var radius: float
var index := 0
var phase: Dictionary
var wave := -1
var held := 0.0
var planted := false
var arming := 0.0
var started := false
var calm := 0.0
var wait := 0.0
var pending := []
var arrival := 0.0
var reinforcements := 0.0
var recent := []
var quality := 1
var quiet := 0.0
var last_left := 0
var elapsed := 0.0
var score := 0
var kills := 0
var heads := 0
var deaths := 0
var checkpoint: Dictionary
var objective := ""
var detail := ""
var fraction := -1.0
var prompt := ""
var offered := false
var use_fraction := 0.0
var use_lock := false
var last_crate := ""
var approach := 0.0
var beacon := StandardMaterial3D.new()
var use_test := false

func vec(a: Array) -> Vector3:
	return Vector3(a[0],a[1],a[2])

func setup(game, kit: Node3D) -> void:
	data = game.data
	level = game.level
	player = game.player
	squad = game.squad
	arsenal = game.arsenal
	equipment = kit
	beacon.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	equipment.get_node("launch/Beacon").material_override = beacon
	squad.killed.connect(_kill)
	for place in level.objectives:
		sites[place.id] = place
		if place.get("kind") == "ammo":
			crates[place.id] = 0.0
	sites["quay"] = {"position":data.QUAY,"radius":4.0}
	for id in ["manifest","crane","comms"]:
		var lcd := Label3D.new()
		lcd.position = Vector3(-0.018,0.007,0.054)
		lcd.pixel_size = 0.0011
		lcd.font_size = 46
		lcd.outline_size = 0
		lcd.modulate = Color("74ead0")
		equipment.get_node(id).add_child(lcd)
		screens[id] = lcd

func start(mode: String) -> void:
	difficulty = data.DIFFICULTY[mode]
	squad.difficulty = difficulty
	squad.clear()
	arsenal.reset()
	player.respawn(vec(level.spawn.position),level.spawn.yaw)
	kills = 0
	heads = 0
	deaths = 0
	for key in crates:
		crates[key] = 0.0
	score = 0
	elapsed = 0
	_enter(0)

func retry() -> void:
	squad.clear()
	arsenal.reset(checkpoint.slots,checkpoint.selected)
	player.respawn(checkpoint.position,checkpoint.yaw)
	kills = checkpoint.kills
	heads = checkpoint.heads
	crates = checkpoint.crates.duplicate()
	elapsed = checkpoint.elapsed
	score = checkpoint.score
	_enter(index)

func _enter(i: int) -> void:
	checkpoint = {"position":player.position,"yaw":player.rotation.y,"slots":arsenal.slots.duplicate(),"selected":arsenal.slot,
		"crates":crates.duplicate(),"score":score,"kills":kills,"heads":heads,"elapsed":elapsed}
	index = i
	phase = data.PHASES[i]
	wave = -1
	held = 0
	planted = false
	started = false
	arming = 0
	calm = phase.get("calm",0)
	wait = 2.5
	pending.clear()
	recent.clear()
	arrival = 0
	reinforcements = 0
	quiet = 0
	approach = 0
	fraction = -1
	use_fraction = 0
	prompt = ""
	offered = false
	objective = phase.objective
	detail = "Stand by" if i == 0 else "Move to the marked position"
	var site: Dictionary = sites.get(phase.get("place",""),level.spawn)
	target = vec(site.position)
	radius = site.get("radius",3.0)
	last_crate = ""
	use_lock = false
	for id in screens:
		var done: bool = (id == "manifest" and i > 1) or (id == "crane" and i > 2)
		screens[id].text = "DONE" if done else "READY"
	equipment.get_node("comms").visible = false
	equipment.get_node("burnt").visible = i > 3
	equipment.get_node("launch").visible = false
	announce.emit(phase.radio[0][1])

func _award(value: float) -> int:
	var points := roundi(value * difficulty.score)
	score += points
	return points

func _kill(kind: String, at: Vector3, headshot: bool) -> void:
	kills += 1
	heads += int(headshot)
	var value: float = data.SCORE.kill + (data.SCORE.headshot if headshot else 0)
	if kind in ["heavy","marksman"]:
		value += data.SCORE[kind]
	if at.distance_to(player.position) > data.SCORE.longShotMetres:
		value += data.SCORE.longShot
	scored.emit(_award(value),headshot)
	cue.emit("headshot" if headshot else "kill")

func _complete() -> void:
	_award(data.SCORE.objective)
	cue.emit("ui.notify")
	if index + 1 < data.PHASES.size():
		_enter(index + 1)
	else:
		_award(maxf(0,data.SCORE.parSeconds-elapsed)*data.SCORE.perSecond)
		if deaths == 0:
			_award(data.SCORE.noDeaths)
		finished.emit()

func _request(amount: int, mix: Dictionary) -> void:
	var weights := PackedFloat32Array(mix.values())
	var total := 0.0
	for w in weights:
		total += w
	for i in amount:
		var pick := randf() * total
		for kind in mix:
			pick -= float(mix[kind])
			if pick <= 0:
				pending.append(kind)
				break

func _arrive(dt: float) -> void:
	arrival -= dt
	var cap: int = int(data.LIVING_CAP[["low","medium","high"][quality]]) + int(difficulty.cap)
	if pending.is_empty() or arrival > 0 or squad.count_alive() >= cap:
		return
	var eye: Vector3 = player.camera.global_position
	var best := -INF
	var point := Vector3.ZERO
	var space: PhysicsDirectSpaceState3D = player.get_world_3d().direct_space_state
	for spot in level.enemy:
		var pos := vec(spot)
		var d := pos.distance_to(player.position)
		if d < 16:
			continue
		var rank := randf_range(0,12) - absf(d-27) * 0.48 - pos.distance_to(target) * 0.22
		if pos in recent:
			rank -= 18
		if rank <= best:
			continue
		var head := pos + Vector3.UP * 1.6
		if space.intersect_ray(PhysicsRayQueryParameters3D.create(eye,head,1)).is_empty():
			if player.camera.is_position_in_frustum(head):
				continue
			rank -= 30
		if rank > best:
			best = rank
			point = pos
	arrival = randf_range(0.64,1.02)
	if best == -INF:
		return
	squad.spawn(pending.pop_front(),point)
	recent.append(point)
	if recent.size() > 2:
		recent.pop_front()

func _inside(pos: Vector3, distance: float) -> bool:
	var d := target - pos
	return absf(d.y) < 2.4 and Vector2(d.x,d.z).length() < distance

func _using() -> bool:
	return use_test or player.pad.down("use") or (not player.testing and (Input.is_physical_key_pressed(KEY_E) or Input.is_physical_key_pressed(KEY_F)))

func _offer(text: String) -> void:
	offered = true
	prompt = ("Hold X" if player.pad.using_pad else "Hold E") + "  /  " + text

func _supplies(dt: float) -> void:
	prompt = ""
	offered = false
	var near := ""
	for id in crates:
		equipment.get_node(id).visible = elapsed >= crates[id]
		if vec(sites[id].position).distance_to(player.position) < 2.4:
			near = id
	if last_crate != near or not _using():
		use_lock = false
		use_fraction = 0
	last_crate = near
	if near.is_empty():
		return
	var refill: bool = elapsed >= crates[near] and not arsenal.is_stocked()
	var offer: Dictionary = data.REQUISITION[near]
	if offer.id in arsenal.slots:
		offer = data.REQUISITION.spare
	if refill:
		_offer("Resupply")
	elif index >= data.REQUISITION.fromPhase and offer.id not in arsenal.slots:
		_offer("Take " + offer.name)
	else:
		prompt = "Fully stocked" if arsenal.is_stocked() else "Crate refills in %d s" % ceili(crates[near]-elapsed)
		return
	if not _using() or use_lock:
		return
	use_fraction += dt / 0.7
	if use_fraction >= 1.0:
		use_lock = true
		use_fraction = 0.0
		if refill:
			arsenal.restock()
			crates[near] = elapsed + 50
		else:
			arsenal.give_weapon(offer.id)
		cue.emit("ui.pickup")

func _waves(dt: float) -> void:
	if wave < 0 and phase.has("place") and not _inside(player.position,radius*2.5):
		return
	var left: int = squad.count_alive() + pending.size()
	if started and left > 0:
		detail = "Wave %d / %d     •     %d hostile%s" % [wave+1,phase.waves.size(),left,"" if left == 1 else "s"]
		quiet = quiet + dt if left == last_left and left <= 2 else 0.0
		last_left = left
		# Like the browser mission, let unreachable stragglers retreat after 70s.
		if quiet > 70 and pending.is_empty():
			var space: PhysicsDirectSpaceState3D = player.get_world_3d().direct_space_state
			for enemy in squad.alive:
				if space.intersect_ray(PhysicsRayQueryParameters3D.create(player.camera.global_position,enemy.position+Vector3.UP*1.5,1)).is_empty():
					return
			squad.clear()
		return
	if started:
		if wave+1 >= phase.waves.size():
			_complete()
			return
		_award(data.SCORE.wave)
		wait = 10.0
		started = false
	wait -= dt
	detail = "Contact in %d s" % maxi(1,ceili(wait))
	if wait <= 0:
		wave += 1
		started = true
		var entry: Dictionary = phase.waves[wave]
		_request(roundi(entry.count*difficulty.numbers),entry.mix)
		if wave > 0:
			announce.emit(entry.text)
		cue.emit("ui.notify")

func _defend(dt: float) -> void:
	var inside := _inside(player.position,radius)
	if phase.kind == "plant" and not planted:
		var close := _inside(player.position,2.35)
		detail = "Approach the green cabinet"
		if close:
			_offer("Arm relay charge")
			arming = clampf(arming + dt * (1 if _using() else -3),0,phase.plantSeconds)
			use_fraction = arming / phase.plantSeconds
		else:
			arming = 0
		equipment.get_node("comms").visible = arming > 0
		if arming >= phase.plantSeconds:
			planted = true
			objective = phase.defend
			announce.emit(phase.armed[0][1])
			cue.emit("ui.pickup")
		return
	if not started:
		if phase.kind == "hold" and not inside:
			return
		started = true
		_request(roundi(phase.opening*difficulty.numbers),phase.mix)
	reinforcements += dt
	if reinforcements >= phase.flow / difficulty.numbers and pending.size() < 3:
		reinforcements = 0
		_request(1,phase.mix)
	var contested := false
	if phase.kind != "extract":
		for enemy in squad.alive:
			if _inside(enemy.position,radius+1.0):
				contested = true
				break
	if (inside or planted) and not contested:
		held += dt
	fraction = clampf(held/phase.seconds,0,1)
	var remaining := maxi(0,ceili(phase.seconds-held))
	var status := "Contested" if contested else ("Linked" if inside or planted else "Return to the marker")
	detail = "%s     •     %d s" % [status,remaining]
	if phase.kind == "extract":
		objective = phase.hold if inside else phase.objective
		if held > 0:
			approach += dt
			var t := minf(1,approach/phase.seconds)
			var u := clampf((t-0.39)/0.61,0,1)
			var turn := u*u*u*(u*(u*6.0-15.0)+10.0)
			var pulse := pow(maxf(0,cos(approach*4.3)),9)
			beacon.albedo_color = Color(1.0,0.43+0.48*pulse,0.04+0.38*pulse)
			var boat: Node3D = equipment.get_node("launch")
			boat.visible = true
			boat.position = Vector3(target.x + 53*pow(1-t,2),-2 + 0.082*sin(approach*1.78),53.5-4.8*turn)
			boat.rotation = Vector3(0.018*sin(approach*1.51),-0.23*sin(turn*PI),0.011*cos(approach*1.78))
			if approach >= phase.seconds-4 and approach-dt < phase.seconds-4:
				cue.emit("horn")
	else:
		var lcd: Label3D = screens[phase.place]
		var state := "JAMMED" if contested else ("LIVE" if planted else ("LINKED" if inside else "PAUSED"))
		lcd.text = "%s\n%02d:%02d" % [state,floori(remaining/60.0),remaining%60]
		lcd.modulate = Color("ff724d") if contested or planted else Color("74ead0")
	if held >= phase.seconds:
		if planted:
			arsenal.explosion(equipment.get_node("comms").global_position)
			for enemy in squad.alive.duplicate():
				if _inside(enemy.position,7.0):
					enemy.hit(160,enemy.position,Vector3.UP)
		_complete()

func _physics_process(dt: float) -> void:
	elapsed += dt
	_supplies(dt)
	if calm > 0 and not _inside(player.position,radius * 1.6):
		calm -= dt
		return
	calm = 0
	if phase.kind == "clear":
		_waves(dt)
	else:
		_defend(dt)
	if not get_tree().paused:
		_arrive(dt)
