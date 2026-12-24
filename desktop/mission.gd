extends Node
## Runs Cold Harbour like src/game/GameMode.js: the same phases, words, scores
## and checkpoints. The content is baked from src/game/mission.js.

signal finished
## The interface shows these. `said` is a radio line, `noted` a line at the top right.
signal said(who: String, line: String)
signal noted(message: String)
signal bannered(title: String, line: String)
signal briefed(lines: PackedStringArray)
signal cue(sound: String)
signal killed(kind: String, cause: String, headshot: bool)
## A new attack, a new objective and a finished one, for the score.
signal turned(moment: String)

const BRIEF_SECONDS := 7.5
const REVEAL_LAST := 2
const PLACE_HEIGHT := 1.7
const CAPS := ["low", "medium", "high", "ultra"]
const DEATHS := {"barrel": "Killed by an exploding fuel barrel.", "player": "Killed by your own grenade.",
	"grenade": "Killed by a grenade.", "explosion": "Killed by an explosion."}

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
var stats := preload("res://score.gd").new()
var score: int:
	get: return stats.score
var kills: int:
	get: return stats.kills
var heads: int:
	get: return stats.heads
var deaths: int:
	get: return stats.deaths
## Seconds left of the opening letterbox. Nothing moves until it ends.
var briefing := 0.0
var times := []
var phase_start := 0.0
var report := {}
var death_text := ""
var alert := false
var prompt_key := ""
var last_tick := 0
var signal_smoke := -99.0
var called := false
var _offer_id := ""
var _marks := []
var _marks_frame := -1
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
	arsenal.fired.connect(stats.fired)
	player.impact.connect(func(amount, _from): stats.damage += amount)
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

func start(mode: String, dusk := false, brief := false) -> void:
	difficulty = data.DIFFICULTY[mode]
	squad.difficulty = difficulty
	squad.clear()
	arsenal.reset()
	player.respawn(vec(level.spawn.position),level.spawn.yaw)
	for key in crates:
		crates[key] = 0.0
	stats.reset(data.SCORE,difficulty.score)
	times = []
	report = {}
	elapsed = 0
	briefing = BRIEF_SECONDS if brief else 0.0
	if brief:
		var lines := PackedStringArray(data.BRIEFING)
		if dusk:
			lines[1] = "Kestrel Sound, 19:26"
		briefed.emit(lines)
	_enter(0)

func retry() -> void:
	squad.clear()
	arsenal.reset(checkpoint.slots,checkpoint.selected)
	player.respawn(checkpoint.position,checkpoint.yaw)
	stats.restore(checkpoint.stats)
	crates = checkpoint.crates.duplicate()
	times = checkpoint.times.duplicate()
	elapsed = checkpoint.elapsed
	briefing = 0.0
	_enter(index,true)

## Progress for the pause page.
func steps() -> Array:
	var list := []
	for i in data.PHASES.size():
		var state := "done" if i < index else ("now" if i == index else "todo")
		var seconds: float = times[i] if i < times.size() else (elapsed - phase_start if i == index else 0.0)
		list.append({"title":data.PHASES[i].title,"state":state,"time":seconds})
	return list

func _enter(i: int, again := false) -> void:
	if not again:
		# Tests jump ahead. Fill the phases that they skip.
		times.resize(i)
		for k in i:
			times[k] = times[k] if times[k] != null else 0.0
		checkpoint = {"position":player.position,"yaw":player.rotation.y,"slots":arsenal.slots.duplicate(),"selected":arsenal.slot,
			"crates":crates.duplicate(),"stats":stats.snapshot(),"times":times.duplicate(),"elapsed":elapsed}
		if i > 0:
			noted.emit("Checkpoint reached")
	index = i
	phase = data.PHASES[i]
	phase_start = elapsed
	wave = -1
	held = 0
	planted = false
	started = false
	arming = 0
	calm = minf(6.0,phase.get("calm",0)) if again else float(phase.get("calm",0))
	wait = 2.5
	pending.clear()
	recent.clear()
	arrival = 0
	reinforcements = 0
	quiet = 0
	approach = 0
	last_tick = 0
	signal_smoke = -99.0
	called = false
	alert = false
	use_fraction = 0
	prompt = ""
	prompt_key = ""
	offered = false
	_objective(phase.objective,-1.0,"Stay alert" if i == 0 else "Move to the marked position")
	var site: Dictionary = sites.get(phase.get("place",""),level.spawn)
	target = vec(site.position)
	radius = site.get("radius",3.0)
	last_crate = ""
	_offer_id = ""
	use_lock = false
	for id in screens:
		var done: bool = (id == "manifest" and i > 1) or (id == "crane" and i > 2)
		screens[id].text = "DONE" if done else "READY"
	equipment.get_node("comms").visible = false
	equipment.get_node("burnt").visible = i > 3
	equipment.get_node("launch").visible = false
	_say("radio")

func _say(moment: String) -> void:
	for line in phase.get(moment,[]):
		said.emit(line[0],line[1])

func _objective(text: String, progress: float, line: String, urgent := false) -> void:
	if text != objective:
		turned.emit("objective")
	objective = text
	fraction = clampf(progress,0,1) if progress >= 0 else -1.0
	detail = line
	alert = urgent

func _kill(kind: String, at: Vector3, headshot: bool) -> void:
	var cause: String = squad.cause if squad.cause != "" else "player"
	stats.kill(kind,headshot,cause,at.distance_to(player.position),elapsed)
	killed.emit(kind,cause,headshot)
	cue.emit("headshot" if headshot else "kill")

## The player is down. Say by whom, how far away, or by what.
func fallen() -> void:
	stats.died()
	var threat: Dictionary = player.threat
	var kind: String = threat.get("kind","")
	death_text = DEATHS.get(kind,"Killed by the garrison.")
	if data.TYPES.has(kind):
		var metres := roundi(threat.at.distance_to(player.position))
		death_text = "Killed by a %s%s." % ["raider" if kind == "rusher" else kind,", %d m away" % metres if metres > 1 else ""]

func _complete() -> void:
	times.append(elapsed-phase_start)
	stats.award(data.SCORE.objective,phase.title)
	turned.emit("complete")
	_say("done")
	if index + 1 < data.PHASES.size():
		_enter(index + 1)
		return
	stats.award(maxf(0,data.SCORE.parSeconds-elapsed)*data.SCORE.perSecond,"Time bonus")
	if deaths == 0:
		stats.award(data.SCORE.noDeaths,"No deaths")
	report = {"score":score,"best":0,"record":true,"kills":kills,"headshots":heads,"accuracy":stats.accuracy(),"streak":stats.best,
		"damage":stats.damage,"deaths":deaths,"time":elapsed,"difficulty":difficulty.label,"steps":steps().map(func(step): return {"title":step.title,"time":step.time})}
	finished.emit()

## Everything worth pointing at, for the compass, the map and the marks in the
## world. Built once per frame, because all three ask.
func marks() -> Array:
	if _marks_frame == Engine.get_process_frames():
		return _marks
	_marks_frame = Engine.get_process_frames()
	_marks = []
	if phase.is_empty():
		return _marks
	for id in crates:
		_marks.append({"id":id,"position":equipment.get_node(id).position + Vector3.UP*0.65,"label":"Ammunition","kind":"supply"})
	if phase.has("place"):
		var panel: Vector3 = equipment.get_node(phase.place).position if equipment.has_node(phase.place) else target
		_marks.append({"id":"objective","position":Vector3(panel.x,target.y+PLACE_HEIGHT,panel.z),"label":phase.name,"kind":"objective","letter":phase.letter})
	# Mark the last hostiles, so that nobody has to search the whole depot for them.
	if phase.kind == "clear" and started and pending.is_empty() and squad.count_alive() <= REVEAL_LAST:
		for enemy in squad.alive:
			_marks.append({"id":enemy.get_instance_id(),"position":enemy.position+Vector3.UP*2.15,"label":"","kind":"enemy"})
	return _marks

## How strong the score should be, from 0 to 1.
func tension() -> float:
	var alive: int = squad.count_alive()
	return 0.25 if calm > 0 or (alive == 0 and pending.is_empty()) else minf(1.0,phase.music+alive*0.015)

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
	var cap: int = int(data.LIVING_CAP[CAPS[quality]]) + int(difficulty.cap)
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
	prompt = text

func _supplies(dt: float) -> void:
	prompt = ""
	prompt_key = ""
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
	var stocked: bool = arsenal.is_stocked()
	var refill: bool = elapsed >= crates[near] and not stocked
	var offer: Dictionary = data.REQUISITION[near]
	if offer.id in arsenal.slots:
		offer = data.REQUISITION.spare
	var trade: bool = not refill and index >= data.REQUISITION.fromPhase and offer.id not in arsenal.slots
	# A reload can change the offer during a hold. Never spend progress on a different action.
	var action: String = "refill" if refill else (offer.id if trade else "")
	if _offer_id != action:
		use_lock = _using() and _offer_id != ""
		_offer_id = action
		use_fraction = 0
	if refill:
		_offer("Hold to resupply")
	elif trade:
		_offer("Hold to take " + offer.name)
	else:
		if not stocked:
			prompt_key = "–"
			prompt = "Crate refills in %d s" % ceili(crates[near]-elapsed)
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
			noted.emit("Ammunition and grenades resupplied")
		else:
			arsenal.give_weapon(offer.id)
			noted.emit("Picked up " + offer.name)
		cue.emit("ui.pickup")

func _waves(dt: float) -> void:
	if wave < 0 and phase.has("place") and not _inside(player.position,radius*2.5):
		_objective(phase.objective,-1.0,"Move to the market checkpoint")
		return
	var left: int = squad.count_alive() + pending.size()
	if started and left > 0:
		_objective(phase.objective,-1.0,"Hostiles left: %d" % left)
		quiet = quiet + dt if left == last_left and left <= REVEAL_LAST else 0.0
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
		stats.award(data.SCORE.wave,"Wave cleared")
		wait = 10.0
		started = false
	wait -= dt
	_objective(phase.objective,-1.0,"Stay alert" if wave < 0 else "Next attack in %d s" % maxi(1,ceili(wait)))
	if wait <= 0:
		wave += 1
		started = true
		var entry: Dictionary = phase.waves[wave]
		_request(maxi(1,roundi(entry.count*difficulty.numbers)),entry.mix)
		bannered.emit(entry.title,entry.text)
		turned.emit("wave")

func _defend(dt: float) -> void:
	var inside := _inside(player.position,radius)
	if phase.kind == "plant" and not planted:
		var close := _inside(player.position,2.35)
		_objective(phase.objective,-1.0,"Set the charge" if close else "Approach the front of the green cabinet")
		if close:
			_offer("Hold to plant the charge")
			arming = clampf(arming + dt * (1 if _using() else -3),0,phase.plantSeconds)
			use_fraction = arming / phase.plantSeconds
		else:
			arming = 0
		equipment.get_node("comms").visible = arming > 0
		if arming >= phase.plantSeconds:
			planted = true
			offered = false
			prompt = ""
			use_fraction = 0
			_say("armed")
			cue.emit("ui.pickup")
		return
	if phase.kind == "extract" and approach <= 0 and elapsed-signal_smoke > 9:
		# Keep the signal smoke off the firing line and out of the operator's eyes.
		signal_smoke = elapsed
		arsenal.ordnance.signal_smoke(target+Vector3(4.8,0,1),12.0)
	if not started:
		if phase.kind == "hold" and not inside:
			_objective(phase.objective,0.0,"Get to the marked position")
			return
		started = true
		turned.emit("wave")
		_request(maxi(1,roundi(phase.opening*difficulty.numbers)),phase.mix)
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
	var remaining := maxi(0,ceili(phase.seconds-held))
	_report_hold(inside,contested,remaining)
	if phase.kind == "extract":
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
				said.emit("Pilot","Tidewater, we’re alongside. Cover the gate.")
	else:
		var lcd: Label3D = screens[phase.place]
		if planted and not contested and remaining <= 10 and remaining > 0 and remaining != last_tick:
			last_tick = remaining
			cue.emit("ui.notify")
		var state := "JAMMED" if contested else ("LIVE" if planted else ("LINKED" if inside else "PAUSED"))
		lcd.text = "%s\n%02d:%02d" % [state,floori(remaining/60.0),remaining%60]
		lcd.modulate = Color("ff724d") if contested or planted else Color("74ead0")
	if held >= phase.seconds:
		if planted:
			arsenal.explosion(equipment.get_node("comms").global_position)
			squad.cause = "charge"
			for enemy in squad.alive.duplicate():
				if _inside(enemy.position,7.0):
					enemy.hit(160,enemy.position,Vector3.UP)
			squad.cause = ""
		_complete()

## Words under the objective while a place is held, a charge burns or the boat comes in.
func _report_hold(inside: bool, contested: bool, remaining: int) -> void:
	var progress: float = held/phase.seconds
	match phase.kind:
		"hold": _objective(phase.objective,progress,"Contested. Clear the area" if contested else ("%s, %d s left" % [phase.action,remaining] if inside else "Return to the marked position"),contested or not inside)
		"plant": _objective(phase.defend,progress,"Timer paused. Clear the relay" if contested else "Detonation in %d s" % remaining,contested)
		"extract": _objective(phase.hold if inside else phase.objective,progress,"Securing the quay, %d s left" % remaining if inside else ("Return to the landing point" if held > 0 else "Follow the smoke to the fence"),not inside and held > 0)

func _physics_process(dt: float) -> void:
	if briefing > 0:
		briefing -= dt
		if briefing <= 0:
			briefed.emit(PackedStringArray())
		return
	elapsed += dt
	_supplies(dt)
	if calm > 0 and not _inside(player.position,radius * 1.6):
		calm -= dt
		var alive: int = squad.count_alive()
		_objective(phase.objective,-1.0,"Hostiles left: %d" % alive if alive else "Move to the marked position")
		return
	calm = 0
	if phase.kind == "clear":
		_waves(dt)
	else:
		_defend(dt)
	if not get_tree().paused:
		_arrive(dt)
