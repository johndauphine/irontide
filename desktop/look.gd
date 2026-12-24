extends RefCounted
## Photograph the same places and pages as tools/look-web.mjs. The simulation
## runs with drawing switched off, so a software renderer can finish quickly.
const PLACES := ["yard","street","spawn","factory","alley","overview","containers","court","backalley"]
var suite
var game

func run(runner, only: String) -> void:
	suite = runner
	game = runner.game
	DirAccess.make_dir_recursive_absolute(suite.path.path_join("look"))
	RenderingServer.render_loop_enabled = false
	game.quality = 2
	game.apply_settings()
	if only in ["", "places"]:
		await places()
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
	for i in 2:
		RenderingServer.force_draw(true, 1.0 / 60.0)
	var result: Error = game.get_viewport().get_texture().get_image().save_png(suite.path.path_join("look/desktop-" + id + ".png"))
	game.get_viewport().disable_3d = true
	suite.check(result == OK, "Look " + id)

func places() -> void:
	game.hud.hide()
	await shot("raw-title")
	for id in PLACES:
		var view: Dictionary = game.level.views[id]
		game.lookout.fov = view.get("fov", 60.0)
		game.lookout.look_at_from_position(game.player.vec(view.position), game.player.vec(view.target))
		game.hud.set_process(false)
		await shot("raw-" + id)
	game.hud.set_process(true)
	game.hud.show()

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
