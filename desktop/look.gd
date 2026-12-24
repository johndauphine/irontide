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
	RenderingServer.render_loop_enabled = true

func shot(id: String) -> void:
	await suite.get_tree().process_frame
	for i in 2:
		RenderingServer.force_draw(false, 1.0 / 60.0)
	var result: Error = game.get_viewport().get_texture().get_image().save_png(suite.path.path_join("look/desktop-" + id + ".png"))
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
