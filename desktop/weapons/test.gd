extends SceneTree
## godot --headless --path desktop --script res://weapons/test.gd
## Append -- --screens to a graphical run to capture each pose in captures/.

class Dummy extends CharacterBody3D:
	var damage := 0.0
	func hurt(amount: float, _source: Vector3) -> void:
		damage += amount

class Target extends StaticBody3D:
	var damage := 0.0
	func hit(amount: float, _at: Vector3, _direction: Vector3, _weapon := {}) -> void:
		damage += amount

func _initialize() -> void:
	call_deferred("run")

func run() -> void:
	var player := Dummy.new()
	player.collision_layer = 4
	root.add_child(player)
	var camera := Camera3D.new()
	camera.near = 0.02
	player.add_child(camera)
	var light := DirectionalLight3D.new()
	light.rotation_degrees = Vector3(-42, -18, 0)
	root.add_child(light)
	var target := Target.new()
	target.collision_layer = 2
	target.position.z = -2
	var shape := CollisionShape3D.new()
	shape.shape = BoxShape3D.new()
	target.add_child(shape)
	root.add_child(target)
	target.add_to_group("hostile")
	var gun = load("res://weapons/arsenal.gd").new()
	camera.add_child(gun)
	gun.setup(player)
	gun.set_physics_process(false)
	var capture := OS.get_cmdline_user_args().has("--screens")
	var cues := []
	gun.sound.connect(func(cue: String, _at: Vector3): cues.append(cue))
	await physics_frame
	assert(gun.is_stocked() and gun.slots.size() == 2)
	for id in gun.data.weapons:
		gun.give_weapon(id)
		assert(gun.action == "firstDraw")
		gun._advance(2)
		print(id, " ", gun.data.clips[id].keys())
		for clip in gun.data.clips[id]:
			gun.debug_pose(clip + ":0.45")
			assert(gun.view.grip.transform.is_finite())
		gun.debug_pose("")

		target.damage = 0
		gun._fire()
		assert(gun.ammo == gun.capacity - 1 and not gun.is_stocked())
		assert(target.damage > 0)
		if gun.action != "": gun._advance(1.2)
		gun.reload()
		assert(gun.reloading)
		for i in 5:
			if gun.action != "": gun._advance(5)
		assert(gun.ammo >= gun.capacity and not gun.reloading)
		gun.restock()
		assert(gun.is_stocked())
	# Exercise the real controller and render ticks. This also checks interrupted
	# reloads, magazine visibility and disposal that pose-only comparisons miss.
	gun.reset()
	var dt := 1.0/60
	for i in 80:
		gun._physics_process(dt)
		gun._process(dt)
	assert(gun.action == "firstDraw")
	for i in 3:
		gun._physics_process(dt)
		gun._process(dt)
	assert(gun.action == "")
	gun.ammo = 0
	gun.reload()
	cues.clear()
	for i in 24:
		gun._physics_process(dt)
		gun._process(dt)
	assert(not gun.view.parts.magazine.visible and gun.view.dropped != null)
	assert(cues == ["magout.long"])
	for i in 74:
		gun._physics_process(dt)
		gun._process(dt)
	assert(gun.view.parts.magazine.visible and gun.view.dropped == null)
	assert(gun.ammo == gun.capacity and cues == ["magout.long", "magin.long"])
	gun.select(1)
	gun._advance(0.4)
	assert(gun.weapon_id == "pistol" and gun.action == "firstDraw")
	gun.select(0)
	gun._advance(0.3)
	assert(gun.action == "draw" and gun.ammo == gun.capacity)
	gun._advance(1)
	gun.smoke = true
	gun.view.smoke = true
	gun._play("grenade")
	gun._advance(0.52)
	gun.view.pose(0.01,gun.elapsed,gun._state(0))
	assert(gun.view.canister.visible and not gun.view.frag.visible)
	gun._advance(0.4)
	assert(gun.smokes == 1 and gun.ordnance.flights.size() == 1)
	gun.reset()
	gun.ordnance.launch(Transform3D.IDENTITY, Vector3.ZERO, 0.01, true)
	gun.ordnance._physics_process(1.5)
	assert(get_nodes_in_group("smoke_cloud").size() == 1)
	target.damage = 0
	gun.ordnance.blast(Vector3(0, 1, -4))
	assert(target.damage > 0 and player.damage > 0)
	await process_frame
	if capture:
		light.queue_free()
		target.queue_free()
		gun.reset()
		await process_frame
		await screenshots(camera, gun)
	print("Weapons OK")
	quit()

func screenshots(camera: Camera3D, gun: Node3D) -> void:
	var harbour = load("res://world/saltworks.gd").new()
	root.add_child(harbour)
	harbour.build(false, 2)
	if OS.get_cmdline_user_args().has("--yard"):
		var renderer := RenderingServer.get_current_rendering_method()
		var prefix := "res://captures/test_" + ("" if renderer == "gl_compatibility" else renderer + "_")
		camera.global_position = Vector3(-13.35, 1.695, 13.25)
		camera.rotation = Vector3(0,-1.536,0)
		camera.fov = 50.534
		camera.far = 550
		var picture := ColorRect.new()
		var finish := ShaderMaterial.new()
		finish.shader = preload("res://world/finish.gdshader")
		picture.material = finish
		picture.z_index = -1
		root.add_child(picture)
		picture.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
		gun.debug_pose("hip","carbine")
		for tick in 12: await RenderingServer.frame_post_draw
		root.get_texture().get_image().save_png(prefix + "yard.png")
		for row in [["ads","carbine"],["reloadEmpty:0.5","shotgun"],["inspect:0.42","smg"]]:
			gun.debug_pose(row[0],row[1])
			camera.fov = rad_to_deg(2 * atan(tan(deg_to_rad(50.534) * 0.5) / gun.zoom))
			for tick in 4: await RenderingServer.frame_post_draw
			root.get_texture().get_image().save_png(prefix + row[1]+".png")
		gun.debug_pose("hip","carbine")
		camera.fov = 50.534
		await RenderingServer.frame_post_draw
		gun.debug_pose("")
		gun._fire()
		for tick in 24:
			await RenderingServer.frame_post_draw
			if tick in [0,2,5,8,12,23]:
				root.get_texture().get_image().save_png(prefix + "shot_%02d.png" % (tick+1))
		return
	camera.global_position = Vector3(-13.35, 1.6, 13.25)
	camera.rotation = Vector3(-0.04, -1.536, 0)
	root.msaa_3d = Viewport.MSAA_4X
	DirAccess.make_dir_recursive_absolute(ProjectSettings.globalize_path("res://captures"))
	for id in gun.data.weapons:
		gun.give_weapon(id)
		gun._advance(2.0)
		for pose in ["hip", "ads", "inspect:0.3", "reload:0.3", "grenade:0.5", "sprint","tactical"]:
			gun.debug_pose("shell:0.3" if pose == "reload:0.3" and id == "shotgun" else pose)
			camera.fov = rad_to_deg(2 * atan(tan(deg_to_rad(69.0) * 0.5) / gun.zoom))
			await RenderingServer.frame_post_draw
			root.get_texture().get_image().save_png("res://captures/test_%s_%s.png" % [id, pose.split(":")[0]])
