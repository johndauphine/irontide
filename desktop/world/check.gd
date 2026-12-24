extends SceneTree

## Run with --script res://world/check.gd to test geometry, spawn and lighting.
func _initialize() -> void:
	call_deferred("_run")

func _run() -> void:
	var scene := preload("res://world/saltworks.gd").new()
	root.add_child(scene)
	var before := Time.get_ticks_msec()
	scene.build(false, 1)
	print("Loaded Saltworks in ", Time.get_ticks_msec() - before, " ms")
	var camera := Camera3D.new()
	camera.fov = 63.0
	root.add_child(camera)
	camera.position = Vector3(-13.35, 1.6, 13.25)
	camera.rotation.y = -1.536
	await physics_frame
	await physics_frame
	var space := scene.get_world_3d().direct_space_state
	var floor_hit := space.intersect_ray(PhysicsRayQueryParameters3D.create(camera.position, camera.position + Vector3.DOWN * 4.0, 1))
	if floor_hit.is_empty() or absf(floor_hit.position.y) > 0.1:
		push_error("Saltworks spawn has no floor")
		quit(1)
		return
	print("Spawn on ", floor_hit.collider.name, " at y=", floor_hit.position.y)
	if DisplayServer.get_name() == "headless":
		quit()
		return
	DirAccess.make_dir_recursive_absolute(ProjectSettings.globalize_path("res://captures"))
	for view in ["yard", "title", "harbour", "dusk", "market", "hall", "low", "restored"]:
		match view:
			"title":
				camera.position = Vector3(20.4,14.2,11.4)
				camera.look_at(Vector3(-7.5,7.4,34.3))
			"harbour":
				camera.position = Vector3(-14.3,8.7,11.9)
				camera.look_at(Vector3(4,2.9,29))
			"dusk":
				scene.set_dusk(true)
			"market":
				camera.position = Vector3(-11,1.6,-19)
				camera.look_at(Vector3(4,2.2,-21))
			"hall":
				scene.set_dusk(false)
				scene.set_quality(2)
				camera.position = Vector3(3,1.6,8)
				camera.look_at(Vector3(-5,1.8,-10))
			"low":
				scene.set_quality(0)
				camera.position = Vector3(-13.35, 1.6, 13.25)
				camera.rotation = Vector3(0,-1.536,0)
			"restored":
				scene.set_quality(1)
		for i in 8:
			await RenderingServer.frame_post_draw
		print(view, " draws ", Performance.get_monitor(Performance.RENDER_TOTAL_DRAW_CALLS_IN_FRAME), " primitives ", Performance.get_monitor(Performance.RENDER_TOTAL_PRIMITIVES_IN_FRAME), " texture MiB ", snappedf(Performance.get_monitor(Performance.RENDER_TEXTURE_MEM_USED) / 1048576.0, 0.1))
		root.get_texture().get_image().save_png("res://captures/saltworks-" + view + ".png")
	quit()
