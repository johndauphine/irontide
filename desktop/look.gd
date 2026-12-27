extends RefCounted
## Photograph the same places and pages as the browser game. The simulation
## runs with drawing switched off, so a software renderer can finish quickly.
const PLACES := ["yard","street","spawn","factory","alley","overview","containers","court","backalley"]
var suite
var game

func run(runner, only: String) -> void:
	suite = runner
	game = runner.game
	DirAccess.make_dir_recursive_absolute(suite.path.path_join("look"))
	RenderingServer.render_loop_enabled = false
	game.quality = 3 if "--ultra" in OS.get_cmdline_user_args() else 2
	game.dusk = only == "dusk"
	for argument in OS.get_cmdline_user_args():
		if argument.begins_with("--screen="):
			game.hud.screen_scale = argument.trim_prefix("--screen=").to_float()
	game.apply_settings()
	if only in ["", "places", "dusk"]:
		await places("dusk-" if game.dusk else "raw-")
	if only == "close":
		await close()
	if only == "effects":
		await effects()
	if only == "soldiers":
		await soldiers()
	if only in ["", "pages"]:
		await pages()
	if only in ["", "play"]:
		await play()
	game.get_viewport().disable_3d = false
	RenderingServer.render_loop_enabled = true

func shot(id: String) -> void:
	await suite.get_tree().process_frame
	# The 3D picture is only drawn for the photograph, never while time passes.
	game.get_viewport().disable_3d = false
	if RenderingServer.get_current_rendering_method() == "forward_plus":
		game.harbour.follow(1.0)
	# Volumetric light in Forward+ settles over several frames.
	for i in 16 if RenderingServer.get_current_rendering_method() == "forward_plus" else 2:
		RenderingServer.force_draw(true, 1.0 / 60.0)
	var result: Error = game.get_viewport().get_texture().get_image().save_png(suite.path.path_join("look/desktop-" + id + ".png"))
	game.get_viewport().disable_3d = true
	suite.check(result == OK, "Look " + id)

func places(prefix: String) -> void:
	game.hud.hide()
	await shot(prefix + "title")
	for id in PLACES:
		var view: Dictionary = game.level.views[id]
		game.lookout.fov = view.get("fov", 60.0)
		game.lookout.look_at_from_position(game.player.vec(view.position), game.player.vec(view.target))
		game.hud.set_process(false)
		await shot(prefix + id)
	game.hud.set_process(true)
	game.hud.show()

# Five bullet holes on a nearby wall and a grenade in the yard, at set ages.
func effects() -> void:
	var blasts = game.harbour.blasts
	if not blasts: return
	game.hud.hide()
	game.hud.set_process(false)
	var level: Dictionary = game.level.views
	await suite.get_tree().physics_frame
	for id in ["yard", "alley", "factory", "containers"]:
		var eye: Vector3 = game.player.vec(level[id].position)
		var ahead := eye.direction_to(game.player.vec(level[id].target))
		ahead = Vector3(ahead.x, 0, ahead.z).normalized()
		var side := ahead.cross(Vector3.UP)
		var hit: Dictionary = blasts._ray(eye, side, 40.0)
		if hit.is_empty(): continue
		eye = hit.position - side * minf(2.6, eye.distance_to(hit.position))
		game.lookout.fov = 60.0
		game.lookout.look_at_from_position(eye, hit.position)
		blasts.clear()
		for i in 5:
			var way: Vector3 = (side * 2.6 + ahead * (i - 2) * 0.55 + Vector3.UP * (0.35 if i % 2 else -0.25)).normalized()
			var spot: Dictionary = blasts._ray(eye, way, 40.0)
			if not spot.is_empty(): blasts.impact(spot.position, spot.normal, way, spot.collider)
		await aged(blasts, "fx-" + id, [0.07, 0.3, 4.0])
	var from: Vector3 = game.player.vec(level.yard.position)
	var to := from.direction_to(game.player.vec(level.yard.target))
	game.lookout.fov = 68.0
	game.lookout.look_at_from_position(from, from + to)
	blasts.clear()
	var under: Dictionary = blasts._ray(from + to * 12.0, Vector3.DOWN, 10.0)
	blasts.explosion(under.position + Vector3.UP * 0.1, 7.0)
	await aged(blasts, "fx-blast", [0.04, 0.3, 1.0, 3.0])
	game.hud.set_process(true)
	game.hud.show()

func aged(blasts, id: String, ages: Array) -> void:
	var age := 0.0
	for goal in ages:
		while age < goal - 0.001:
			blasts._process(1.0 / 60.0)
			age += 1.0 / 60.0
		await shot("%s-%d" % [id, roundi(goal * 100)])

# Walls from a metre away and at a slant, High beside Ultra.
func close() -> void:
	game.hud.hide()
	game.hud.set_process(false)
	await suite.get_tree().physics_frame
	for level in [2, 3]:
		game.quality = level
		game.apply_settings()
		for id in ["alley", "street", "court", "factory", "yard"]:
			var view: Dictionary = game.level.views[id]
			var eye: Vector3 = game.player.vec(view.position)
			var ahead := eye.direction_to(game.player.vec(view.target))
			ahead = Vector3(ahead.x, 0, ahead.z).normalized()
			var side := ahead.cross(Vector3.UP)
			var hit: Dictionary = game.harbour.blasts._ray(eye, side, 40.0)
			if hit.is_empty(): continue
			game.lookout.fov = 60.0
			game.lookout.look_at_from_position(hit.position + hit.normal * 0.9 - ahead * 0.8, hit.position)
			await shot("close%d-%s" % [level, id])
	game.hud.set_process(true)
	game.hud.show()

# Each kind of soldier in the sun of the yard, whole and from the chest up, then the player's hands.
func soldiers() -> void:
	game.deploy(false, true)
	game.mission.process_mode = Node.PROCESS_MODE_DISABLED
	game.player.invulnerable = true
	await suite._frames(100)
	game.hud.hide()
	await shot("hands")
	game.arsenal.hide()
	var view: Dictionary = game.level.views.yard
	var eye: Vector3 = game.player.vec(view.position)
	var ahead := eye.direction_to(game.player.vec(view.target))
	ahead = Vector3(ahead.x, 0, ahead.z).normalized()
	var space: PhysicsDirectSpaceState3D = game.get_world_3d().direct_space_state
	var sun: Vector3 = game.player.vec(JSON.parse_string(FileAccess.get_file_as_string("res://data/world/world.json")).sun)
	var at := eye + ahead * 4.0
	for i in 400: # The nearest open spot in the sun.
		var spot := eye + ahead * (3.0 + (i / 20) * 0.8) + ahead.cross(Vector3.UP) * ((i % 20) * 0.6 - 6.0)
		if space.intersect_ray(PhysicsRayQueryParameters3D.create(spot, spot + sun.normalized() * 80.0, 1)).is_empty():
			at = spot
			break
	game.lookout.make_current()
	for kind in game.squad._types:
		game.squad.clear()
		seed(7)
		game.squad.spawn(kind, at)
		var actor = game.squad.alive.back()
		actor.set_physics_process(false)
		var feet: Vector3 = actor.global_position
		var toward := (sun.slide(Vector3.UP).normalized() - ahead * 0.6).normalized()
		actor.rig.reset(feet, atan2(-toward.x, -toward.z))
		actor.rig.neutral()
		for i in 60:
			actor.rig.update(1.0 / 60.0)
		for frame in [["", 2.6, 1.0, 48.0], ["-bust", 1.15, 1.45, 40.0]]:
			game.lookout.fov = frame[3]
			game.lookout.look_at_from_position(feet + toward.rotated(Vector3.UP, 0.45) * frame[1] + Vector3.UP * (frame[2] + 0.15), feet + Vector3.UP * frame[2])
			await shot("soldier-" + kind + frame[0])

## One page as it looks once every transition has ended.
func page(id: String) -> void:
	game.hud.elapsed = 1.0
	# Long enough for the display of the fight to fade away.
	for i in 40:
		await suite.get_tree().process_frame
	game.hud.screens.finish_transitions(game.hud.current())
	await shot(id)

func pages() -> void:
	var ui = game.hud
	await page("title")
	ui._open("settings")
	for i in 5:
		ui.open_tab(i)
		await page("settings%d" % i)
	for id in ["controls", "credits"]:
		ui.page = id
		await page(id)
	ui.page = ""

## The start of the mission, then a fight with every part of the display in use.
func play() -> void:
	var ui = game.hud
	game.deploy(false, true)
	await suite._frames(113)
	await shot("brief")
	game.mission.briefing = 0.01
	await suite._frames(100)
	await shot("yard")
	game._state("paused")
	await page("pause")
	game._state("playing")
	await suite._frames(40)
	fight(ui)
	await suite._frames(9)
	await shot("fight")
	ui.clear()
	game.player.health = 17.0
	game.arsenal.ammo = 5
	ui.notify("Ammunition and grenades resupplied")
	ui.display.damaged(30, game.player.position + Vector3(-12, 0, 6))
	await suite._frames(9)
	await shot("hurt")
	game.player.threat = {"kind": "rusher", "at": game.player.position + Vector3(9, 0, 0)}
	game.player.hurt(500, Vector3.ZERO)
	await suite._frames(165)
	await page("death")
	game.mission._enter(5)
	game.mission._complete()
	await page("report")

func fight(ui) -> void:
	ui.points(100, "Hostile down")
	ui.points(50, "Headshot")
	ui.points(75, "Double kill")
	for foe in [["rifleman", "player", false], ["rusher", "player", true], ["marksman", "player", false], ["rifleman", "grenade", false]]:
		ui.killed(foe[0], foe[1], foe[2])
	game.squad.fired.emit("rifleman", game.player.position + Vector3(5, 0, -9))
	ui.incoming(22, game.player.position + Vector3(20, 0, 2))
	ui.banner("Second patrol", "Raiders are closing in between the containers")
