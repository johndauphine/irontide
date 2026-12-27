extends Node

## Opt-in deterministic checks. Leave the desktop cursor and saved preferences alone.
var game
var path: String
var failed := false

func run(root, args: PackedStringArray) -> void:
	game = root
	seed(2307)
	path = OS.get_executable_path().get_base_dir().path_join("../captures") if OS.has_feature("template") else ProjectSettings.globalize_path("res://captures")
	DirAccess.make_dir_recursive_absolute(path)
	AudioServer.set_bus_mute(0,true)
	if "--gamepad" in args:
		var test := preload("res://controller_test.gd").new()
		await test.run(self,"--screens" in args)
	elif "--look" in args:
		var look := preload("res://look.gd").new()
		await look.run(self, args[-1] if not args[-1].begins_with("--") else "")
	elif "--combat" in args:
		await _combat()
	elif "--death" in args:
		await _death()
	elif "--paired" in args:
		await _paired()
	elif "--smoke" in args:
		await _smoke()
	elif "--capture" in args:
		await _capture()
	else:
		await _benchmark()
	game.audio.enabled = false
	game.audio.stop()
	for voice in game.audio.find_children("*","AudioStreamPlayer",true,false):
		voice.stop()
		voice.stream = null
	# The mixer lets go of a stopped sound a moment later.
	for i in 40: await get_tree().process_frame
	await get_tree().create_timer(1.0,true,false,true).timeout
	print("IRONTIDE CHECK ", "FAILED" if failed else "PASSED")
	get_tree().quit(1 if failed else 0)

func check(ok: bool, message: String) -> void:
	print("PASS " if ok else "FAIL ",message)
	failed = failed or not ok

func _frames(count: int) -> void:
	for i in count:
		await get_tree().physics_frame

func _shot(id: String) -> void:
	for i in 5:
		await RenderingServer.frame_post_draw
	var result := get_viewport().get_texture().get_image().save_png(path.path_join(id+".png"))
	check(result == OK,"Frame " + id)

func _capture() -> void:
	game.quality = 2
	game.apply_settings()
	game.hud.elapsed = 1.0
	await _shot("Irontide")
	game.dusk = true
	game.apply_settings()
	await _shot("After-hours")
	game.dusk = false
	game.apply_settings()
	game.deploy()
	game.player.invulnerable = true
	await _frames(113)
	await _shot("Yard")
	game.hud.clear()
	game.squad.spawn("rifleman",Vector3(-5.5,0,12.3))
	game.squad.spawn("rusher",Vector3(-1,0,14.7))
	game.squad.spawn("heavy",Vector3(-3,0,11.0))
	game.mission.started = true
	game.mission.wave = 0
	await _frames(38)
	await _shot("Contact")
	game.squad.clear()
	game.mission._enter(4)
	game.dusk = true
	game.apply_settings()
	game.player.respawn(Vector3(-11,0,-19),-1.42)
	game.hud.clear()
	await _frames(18)
	await _shot("Market")
	game._state("paused")
	await _shot("Pause")


# Exercise the real shot → hit → kill path after a slow first wave. At five
# seconds per kill, the first soldier is gone when the eleventh goes down.
func _combat() -> void:
	game.deploy()
	var player = game.player
	var rifle = game.arsenal
	var squad = game.squad
	player.invulnerable = true
	game.mission.wait = 1000.0
	await _frames(90)
	var place := Vector3(-9.0,0,13.25)
	var rounds := 0
	for n in 24:
		squad.spawn("rifleman",place)
		var victim = squad.alive.back()
		victim.set_physics_process(false)
		victim.global_position = place
		victim.rig.position = place
		victim.rig.update(1.0/60.0)
		victim._hitbox()
		rifle.restock()
		for attempt in 14:
			await _frames(8)
			if victim.health <= 0:
				break
			var line: Vector3 = player.camera.global_position.direction_to(place + Vector3.UP * 1.1)
			player._base_yaw = atan2(-line.x,-line.z) - player.rig.springs.yaw.value
			player._base_pitch = asin(line.y) - player.rig.springs.pitch.value
			rifle.queued_fire = 0.14
			rounds += 1
		victim.set_physics_process(true)
		if victim.health > 0:
			check(false,"Carbine did not reach target " + str(n+1))
			return
		check(game.mission.kills == n+1,"Kill %d after %d shots, %d bodies retained" % [n+1,rounds,squad._fallen.size()])
		await _frames(300)
	await _frames(2700)
	check(squad.get_child_count() == 0 and squad._fallen.is_empty(),"All fallen soldiers retired")

func _smoke() -> void:
	game.deploy()
	var mission = game.mission
	var player = game.player
	var rifle = game.arsenal
	await _frames(60)
	check(player.is_on_floor() and absf(player.position.y) < 0.1,"Spawn on collision floor")
	var spawn: Vector3 = player.position
	player.test_keys = [KEY_W]
	await _frames(28)
	check(player.position.x - spawn.x > 1.8,"Forward walk through Saltworks")
	player.test_keys = [KEY_W,KEY_SHIFT]
	await _frames(12)
	check(player.velocity.length() > 6,"Sprint")
	player.test_keys = []
	player.respawn(spawn,0)
	await _frames(10)
	player.jump_queue = 0.14
	await _frames(18)
	check(player.position.y > 0.8,"Jump")
	await _frames(40)
	player.test_keys = [KEY_C]
	await _frames(4)
	check(player.capsule.height < 1.4,"Crouch")
	player.test_keys = []
	await _frames(4)
	var curb := StaticBody3D.new()
	var hit_shape := CollisionShape3D.new()
	var box := BoxShape3D.new()
	box.size = Vector3(1,1.2,1)
	hit_shape.shape = box
	curb.add_child(hit_shape)
	game.add_child(curb)
	curb.position = player.position + Vector3(0,0.6,-1.05)
	await _frames(2)
	player.test_keys = [KEY_W]
	player.jump_queue = 0.14
	await _frames(3)
	player.test_keys = []
	await _frames(30)
	check(player.position.y > 1.1 and player.position.z < spawn.z - 0.8,"Mantle over a 1.2 m ledge")
	curb.queue_free()
	player.hurt(101,Vector3.ZERO)
	check(game.state == "falling","Death starts the camera fall")
	await _frames(165)
	check(game.state == "dead" and get_tree().paused and player.camera.position.y < 0.31,"Death fall and pause")
	game.deploy(true)
	check(player.health == 100 and mission.deaths == 1,"Checkpoint restores health")
	player.invulnerable = true
	await _frames(100)
	rifle.queued_fire = 0.14
	await _frames(4)
	check(rifle.ammo == rifle.capacity - 1,"Weapon fired")
	# Live rounds into a stationary target. Exercise spread, ray queries,
	# weapon damage, squad removal and the actual fall from the hit pose.
	game.squad.spawn("rifleman",Vector3(-9.0,0,13.25))
	var victim = game.squad.alive.back()
	victim.set_physics_process(false)
	victim.global_position = Vector3(-9.0,0,13.25)
	victim.rig.position = victim.global_position
	victim.rig.update(1.0/60.0)
	victim._hitbox()
	for i in 10:
		await _frames(8)
		if victim.health <= 0:
			break
		var line: Vector3 = player.camera.global_position.direction_to(victim.global_position+Vector3.UP*1.1)
		player._base_yaw = atan2(-line.x,-line.z) - player.rig.springs.yaw.value
		player._base_pitch = asin(line.y) - player.rig.springs.pitch.value
		rifle.queued_fire = 0.14
	victim.set_physics_process(true)
	check(victim.health<=0 and victim.fall!=null and victim not in game.squad.alive,"Live carbine fire triggers enemy death")
	await _frames(90)
	check(victim.rig.body.to_global(victim.rig.p[0]).y < 0.45,"Rifleman reaches ground")
	player.respawn(spawn,game.level.spawn.yaw)
	player.position = mission.vec(mission.sites.ammo_yard.position)
	mission.use_test = true
	await _frames(50)
	check(rifle.is_stocked(),"Supply hold")
	mission.use_test = false
	# Skip waits between waves, eliminate each arriving wave, and teleport to the
	# level's real objectives. Defense clocks advance at their actual tick rate.
	var seen := []
	var offered := false
	var contested := false
	var attack_count := 0
	var ticks := 0
	while game.state == "playing" and ticks < 27000:
		ticks += 1
		if not mission.index in seen:
			seen.append(mission.index)
			print("Phase ",mission.phase.id," at ",mission.target)
			if mission.index == 1:
				player.respawn(mission.vec(mission.sites.ammo_yard.position),0.0)
				mission.use_test = true
				await _frames(48)
				offered = rifle.slots.size() == 3
				mission.use_test = false
			player.respawn(mission.target,0.0)
			await _frames(4)
		if mission.phase.kind == "plant":
			mission.use_test = true
		mission.wait = minf(mission.wait,0.01)
		mission.arrival = 0
		for agent in game.squad.alive.duplicate():
			if not contested and mission.phase.kind == "hold" and mission.started:
				agent.position = mission.target + Vector3.RIGHT
				var before: float = mission.held
				await _frames(3)
				contested = is_equal_approx(mission.held,before)
			if mission.phase.kind == "clear":
				attack_count += 1
			agent.hit(5000,agent.position+Vector3.UP*1.6,Vector3.FORWARD)
		await get_tree().physics_frame
	check(offered,"Third weapon requisition")
	check(contested,"Enemy contest stops the hold clock")
	check(attack_count >= 60,"Yard and market waves")
	check(seen.size() == 6 and game.state == "won","Six stages including charge and timed extraction")
	print("Run: ",mission.kills," kills, ",mission.score," points, ",ticks," simulation ticks")
	game.deploy()
	check(game.state == "playing" and mission.index == 0 and mission.kills == 0 and rifle.slots.size() == 2,"Replay resets run")

func _benchmark() -> void:
	DisplayServer.window_set_vsync_mode(DisplayServer.VSYNC_DISABLED)
	game.dusk = "--dusk" in OS.get_cmdline_user_args()
	game.deploy()
	await _frames(90)
	# Repeat an identical stationary combat view. Freeze AI after settling the poses.
	game.player.invulnerable = true
	game.mission.process_mode = Node.PROCESS_MODE_DISABLED
	game.mission.detail = "Wave 1 / 3"
	game.hud.clear()
	for pos in [Vector3(-5,0,12),Vector3(0,0,12),Vector3(5,0,14),Vector3(10,0,13),Vector3(14,0,13)]:
		game.squad.spawn("rifleman",pos)
	await _frames(60)
	game.squad.process_mode = Node.PROCESS_MODE_DISABLED
	var enhanced: bool = game.enhanced
	var presets := [1,0,2,3,1,2,3,3] if enhanced else [1,0,2,1,2]
	var live := 4 if enhanced else 3
	var heavy := 7
	if enhanced and "--ultra" in OS.get_cmdline_user_args(): # Still, live and heavy, Ultra only.
		presets = [3,3,3]
		live = 1
		heavy = 2
	for pass_index in presets.size():
		var q: int = presets[pass_index]
		if pass_index == live:
			game.squad.process_mode = Node.PROCESS_MODE_INHERIT
			print("Live AI and incoming fire, same five enemies")
		game.quality = q
		game.apply_settings()
		check(game.squad.can_process() == (pass_index >= live), "Benchmark AI state")
		var env: Environment = game.harbour._env
		print("Effects / SSAO ",env.ssao_enabled," SSIL ",env.ssil_enabled," SSR ",env.ssr_enabled," glow ",env.glow_enabled,
			" AA ",get_viewport().msaa_3d," AI ", game.squad.is_physics_processing() and game.squad.can_process())
		if "--double" in OS.get_cmdline_user_args(): # As many pixels as a screen of twice the size.
			get_viewport().scaling_3d_scale *= 2.0
			if q > 1: get_viewport().msaa_3d = Viewport.MSAA_2X
		var fight := pass_index == heavy
		if fight: print("Heavy fight: an explosion each second and ten bullet hits a second")
		for i in 80:
			await RenderingServer.frame_post_draw
		var samples := []
		var begin := Time.get_ticks_usec()
		var prev := begin
		var due := begin
		var hits := 0
		for i in 360:
			if fight and prev >= due:
				due += 100000
				_storm(hits)
				hits += 1
			await RenderingServer.frame_post_draw
			var now := Time.get_ticks_usec()
			samples.append((now-prev)/1000.0)
			prev = now
		samples.sort()
		if "--adapt" in OS.get_cmdline_user_args():
			print("3D resolution %d%%, slowest frame %.1f ms" % [roundi(game.pace.scale*100),samples[-1]])
		print("BENCH ",game.PRESETS[q]," ",get_window().size," 360 frames: %.1f FPS, median %.2f ms, p95 %.2f ms, %d draws, %d primitives, %.1f MiB textures" % [
			360000000.0/(prev-begin),samples[180],samples[341],
			RenderingServer.get_rendering_info(RenderingServer.RENDERING_INFO_TOTAL_DRAW_CALLS_IN_FRAME),
			RenderingServer.get_rendering_info(RenderingServer.RENDERING_INFO_TOTAL_PRIMITIVES_IN_FRAME),
			RenderingServer.get_rendering_info(RenderingServer.RENDERING_INFO_TEXTURE_MEM_USED)/1048576.0])

# What the player sees of a fight, without its damage.
func _storm(count: int) -> void:
	var blasts = game.harbour.blasts
	var view: Transform3D = get_viewport().get_camera_3d().global_transform
	var way := (-view.basis.z + view.basis.x * randf_range(-0.5,0.5) + view.basis.y * randf_range(-0.25,0.1)).normalized()
	var hit: Dictionary = blasts._ray(view.origin,way,60.0)
	if hit.is_empty(): return
	blasts.impact(hit.position,hit.normal,way,hit.collider)
	blasts.tracer(view.origin + view.basis.x,hit.position)
	if count % 10 == 0: blasts.explosion(hit.position + hit.normal * 0.3,7.0)

func _paired() -> void:
	var dir := path.path_join("paired")
	var plan_file := dir.path_join("plan.json")
	if not FileAccess.file_exists(plan_file):
		check(false,"Run tools/compare-web.mjs to generate the paired capture plan first")
		return
	var plan: Dictionary = JSON.parse_string(FileAccess.get_file_as_string(plan_file))
	check(get_window().size == Vector2i(plan.width,plan.height),"Same resolution as the browser")
	game.quality = 2
	game.dusk = false
	game.third = false
	game.apply_settings()
	game.deploy()
	var gun = game.arsenal
	game.hud.hide()
	game.mission.process_mode = Node.PROCESS_MODE_DISABLED
	game.mission.equipment.hide()
	game.player.invulnerable = true
	for i in 120:
		await RenderingServer.frame_post_draw
	var samples := []
	for row in plan.rows:
		game.shoulder.set_active(row[0] == "third")
		gun.debug_pose(row[2],row[1])
		for i in 60:
			await RenderingServer.frame_post_draw
		_save_pair(dir,row[0],samples)
	game.shoulder.set_active(false)
	game.player.respawn(game.mission.vec(game.level.spawn.position),game.level.spawn.yaw)
	gun.reset()
	for i in 120:
		await RenderingServer.frame_post_draw
	gun.ammo = 12
	gun.reload()
	var frame := 0
	for at in plan.steps:
		while frame < int(at):
			await RenderingServer.frame_post_draw
			frame += 1
		_save_pair(dir,"reload-%d" % frame,samples)
	check(gun.ammo > 12,"Real-time carbine reload completes")
	for i in 60:
		await RenderingServer.frame_post_draw
	for action in ["fire","swap"]:
		if action == "fire":
			gun._fire()
		else:
			gun.select(1)
		var tick := 0
		for value in plan.get(action,[]):
			while tick < int(value):
				await RenderingServer.frame_post_draw
				tick += 1
			_save_pair(dir,"%s-%d" % [action,tick],samples)
		for i in 60:
			await RenderingServer.frame_post_draw
	var file := FileAccess.open(dir.path_join("desktop.json"),FileAccess.WRITE)
	file.store_string(JSON.stringify(samples,"  "))
	file.close()

func _save_pair(dir: String, id: String, samples: Array) -> void:
	var camera: Camera3D = game.player.camera
	var gun = game.arsenal
	var image := get_viewport().get_texture().get_image()
	check(image.save_png(dir.path_join("desktop-"+id+".png")) == OK,"Paired "+id)
	var pos := camera.global_position
	var angles := camera.global_rotation
	samples.append({"id":id,"renderer":RenderingServer.get_current_rendering_method(),"position":[pos.x,pos.y,pos.z],"angles":[angles.x,angles.y,angles.z],
		"fov":camera.fov,"ads":gun.ads,"clip":gun.elapsed,"ammo":gun.ammo})

func _death() -> void:
	var dir := path.path_join("death")
	var file := dir.path_join("plan.json")
	if not FileAccess.file_exists(file):
		check(false,"Generate the death comparison plan with compare-web.mjs --death")
		return
	var p: Dictionary = JSON.parse_string(FileAccess.get_file_as_string(file))
	game.quality = 2
	game.dusk = false
	game.apply_settings()
	game.deploy()
	game.hud.hide()
	game.mission.process_mode = Node.PROCESS_MODE_DISABLED
	game.mission.equipment.hide()
	game.arsenal.hide()
	game.arsenal.view.overlay.hide()
	game.player.invulnerable = true
	for i in 120:
		await RenderingServer.frame_post_draw
	var camera := Camera3D.new()
	add_child(camera)
	camera.fov = p.fov
	camera.near = 0.02
	camera.far = 550
	camera.look_at_from_position(game.player.vec(p.eye),game.player.vec(p.target))
	camera.make_current()
	var at: Vector3 = game.player.vec(p.at)
	game.squad.clear()
	game.squad.spawn(p.type,at)
	var actor = game.squad.alive.back()
	actor.set_physics_process(false)
	actor._size = 1.0
	actor._body.scale = Vector3.ONE
	actor.global_position = at
	var rig = actor.rig
	rig.reset(at,p.yaw)
	rig.neutral()
	rig.aim = 1
	rig.wish_aim = 1
	for i in 90:
		rig.update(1.0/60.0)
	actor._hitbox()
	for i in 5:
		await RenderingServer.frame_post_draw
	var samples := []
	var frame := 0
	for t in p.steps:
		while frame < int(t):
			await RenderingServer.frame_post_draw
			frame += 1
			if frame == 6:
				print("Death motion source ",actor.fall.response.entry.pose if actor.fall.response else "native collisions")
		var image := get_viewport().get_texture().get_image()
		check(image.save_png(dir.path_join("desktop-%d.png" % frame)) == OK,"Rifleman frame %d" % frame)
		var sample := {"t":frame,"held":frame<6 or actor.fall._grip>0,"settled":frame>0 and actor.fall.settled}
		var landmarks := {"head":5,"pelvis":0,"hand":15,"gun":-1}
		for point in landmarks:
			var i: int = landmarks[point]
			var v: Vector3 = rig.body.to_global(rig.p[i]) if i >= 0 else rig.gun_mesh.global_position
			sample[point] = [v.x,v.y,v.z]
		samples.append(sample)
		if frame == 0:
			actor.hit(p.damage,at+Vector3.UP*p.heightAtHit,game.player.vec(p.direction))
			check(actor.health<=0 and game.squad.count_alive()==0 and actor.fall!=null,"Fatal torso hit uses normal squad death path")
			rig.flinch.velocity.y = 0
			actor.set_physics_process(true)
	check(actor.fall.settled and actor._body.is_visible_in_tree(),"Rifleman settles and remains visible")
	var log_file := FileAccess.open(dir.path_join("desktop.json"),FileAccess.WRITE)
	log_file.store_string(JSON.stringify(samples,"  "))
	log_file.close()
	camera.queue_free()
