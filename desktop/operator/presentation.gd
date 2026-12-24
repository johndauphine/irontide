extends SceneTree
## Real player, viewmodel and Saltworks, independent of the menu or AI.
## Run at --fixed-fps 60. With a display, capture the body and its transitions.
const DT := 1.0 / 60.0
var body := preload("res://player.gd").new()
var weapons := preload("res://weapons/arsenal.gd").new()
var shoulder := preload("res://operator/shoulder.gd").new()
var failures := 0
var render := false

func _initialize() -> void:
	run.call_deferred()

func expect(ok: bool, message: String) -> void:
	if not ok:
		failures += 1
		push_error(message)

func pose(frames: int) -> void:
	for i in frames:
		body._process(DT)
		if body.health > 0:
			weapons._process(DT)
		shoulder._process(DT)

func capture(label: String) -> void:
	if not render:
		return
	for i in 3:
		await RenderingServer.frame_post_draw
	var image := root.get_texture().get_image()
	expect(image.save_png("res://captures/operator-" + label + ".png") == OK, "Failed to capture " + label)

func run() -> void:
	seed(44)
	render = DisplayServer.get_name() != "headless"
	if render:
		DirAccess.make_dir_recursive_absolute(ProjectSettings.globalize_path("res://captures"))
		root.msaa_3d = Viewport.MSAA_2X
	var game: Dictionary = JSON.parse_string(FileAccess.get_file_as_string("res://data/game.json"))
	var level: Dictionary = JSON.parse_string(FileAccess.get_file_as_string("res://data/world/level.json"))
	var yard := preload("res://world/saltworks.gd").new()
	root.add_child(yard)
	yard.build(false,1)
	root.add_child(body)
	body.testing = true
	body.setup(game, level)
	body.process_mode = Node.PROCESS_MODE_DISABLED
	body.arsenal = weapons
	body.camera.add_child(weapons)
	weapons.setup(body)
	root.add_child(shoulder)
	shoulder.setup(body,weapons)
	shoulder.set_process(false)
	body.shoulder = shoulder
	body.camera.current = true
	shoulder.set_active(true)
	shoulder.reset()
	await physics_frame
	await physics_frame
	weapons._play("")
	pose(60)
	expect(shoulder.visible and not weapons.view.visible, "The visible model is incorrect at spawn")
	await capture("carry")
	weapons.ads = 1
	pose(45)
	expect(shoulder.barrel().dot(-body.camera.global_basis.z) > 0.95, "Raised barrel points away from view")
	await capture("aim")
	weapons._fire()
	pose(1)
	expect(shoulder._spark.visible and shoulder.rig.recoil.value.length() > 0, "No third-person recoil or flash")
	await capture("shot")
	weapons.ads = 0
	weapons._play("reload")
	weapons.elapsed = weapons.view.clip.seconds * 0.24
	pose(20)
	expect(shoulder.rig.magazine_in_hand, "The magazine did not move into the hand")
	await capture("reload")
	for smoke in [false, true]:
		weapons.smoke = smoke
		weapons.view.smoke = smoke
		weapons._play("grenade")
		weapons.elapsed = weapons.view.clip.seconds * 0.48
		pose(30)
		expect(shoulder._smoke.visible == smoke and shoulder._frag.visible != smoke, "Wrong throwable in palm")
		await capture("smoke" if smoke else "frag")
	for id in ["pistol", "smg", "shotgun", "marksman", "carbine"]:
		weapons.reset([id])
		weapons._play("")
		weapons.ads = 0.25
		pose(48)
		expect(shoulder.gun.visible and shoulder._held == id, "Incorrect active gun " + id)
		expect(shoulder._moving.size() > 0, "Missing gun parts for " + id)
		await capture(id)
		if id == "marksman":
			weapons.ads = 1.0
			pose(60)
			expect(not shoulder.visible and weapons.view.visible, "Scope did not restore first-person view")
	weapons.ads = 0.0
	body.hurt(120.0, body.global_position - body.global_basis.z * 5.0)
	for i in 52:
		await physics_frame
		pose(1)
	expect(shoulder._ragdoll != null and not weapons.view.visible, "Third-person fall did not start")
	await capture("fall")
	body.respawn(body.vec(level.spawn.position),level.spawn.yaw)
	pose(30)
	expect(shoulder._ragdoll == null and shoulder.gun.visible, "Operator did not recover after respawn")
	shoulder.set_active(false)
	pose(60)
	expect(not shoulder.visible and weapons.view.visible, "Switch back to first person failed")
	print("Operator presentation assertions complete, failures ", failures)
	quit(1 if failures else 0)
