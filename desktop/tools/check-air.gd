extends SceneTree

## Run with --script res://tools/check-air.gd to check the atmosphere in isolation.
func _initialize() -> void:
	call_deferred("_run")

func _run() -> void:
	var world := preload("res://world/saltworks.gd").new()
	root.add_child(world)
	world.build(false, 2)
	for label in ["Loading bays and freight hardware", "Transfer hall machinery", "Hall signs",
			"NightFittings/Mezzanine lamps", "Market counters", "Vehicle details", "Berth and vessel markings"]:
		var model := world.get_node_or_null(label) as MeshInstance3D
		if not model or not model.mesh or model.mesh.get_surface_count() == 0:
			push_error("Missing Saltworks mesh: " + label)
			quit(1)
			return
	var air := world._air
	if air._batches.size() != 4 or air._lights.size() != 3:
		push_error("Missing atmospheric batches or burning barrels")
		quit(1)
		return
	var camera := Camera3D.new()
	camera.fov = 57
	root.add_child(camera)
	for view in ["fire", "flicker", "steam", "funnel", "dusk", "low", "restored"]:
		match view:
			"fire":
				camera.position = Vector3(-8.5, 1.62, -16.7)
				camera.look_at(Vector3(-6.6, 1.13, -19.3))
			"flicker":
				air._elapsed += 0.35
			"steam":
				camera.position = Vector3(-22.5, 1.62, -15.0)
				camera.look_at(Vector3(-20, 1.1, -20))
			"funnel":
				camera.position = Vector3(-15.0, 18.0, 23)
				camera.look_at(Vector3(-30.15, 30.45, 72))
			"dusk":
				camera.position = Vector3(-8.5, 1.62, -16.7)
				camera.look_at(Vector3(-6.6, 1.13, -19.3))
				world.set_dusk(true)
			"low":
				world.set_quality(0)
				air._elapsed = air._period - 0.05
			"restored":
				world.set_quality(1)
		var smoke := air._batches[0]
		var fraction := 0.4 if view == "low" else (0.7 if view == "restored" else 1.0)
		if smoke.visible_instance_count != roundi(smoke.instance_count * fraction) or air._lights[0].visible != (view != "low"):
			push_error("Atmosphere preset switch failed for " + view)
			quit(1)
			return
		if DisplayServer.get_name() == "headless":
			await process_frame
		else:
			for i in 12:
				await RenderingServer.frame_post_draw
			root.get_texture().get_image().save_png("res://captures/air-" + view + ".png")
		print(view, " particles ", air._batches[0].visible_instance_count, " + fire, sparks, dust. Total draws ",
			Performance.get_monitor(Performance.RENDER_TOTAL_DRAW_CALLS_IN_FRAME))
	quit()
