extends "res://operator/camera.gd"

## Drive the same mocap, grip solver and stance blending as hostile soldiers,
## with the operator wishes from src/player/PlayerBody.js.
const WEAPONS := "res://data/weapons/"
const SHOULDERED := 2.4
var rig
var gun: Node3D
var _body: Node3D
var _magazine: Node3D
var _holds: Dictionary
var _armory := {}
var _materials := {}
var _moving := []
var _pump: Node3D
var _held := ""
var _frag: Node3D
var _smoke: MeshInstance3D
var _spark := Sprite3D.new()
var _flash := 0.0
var _air := 0.0
var _feet := Vector3.ZERO
var _since_shot := 99.0
var _ragdoll: Node3D
var _appeared := false

func setup(body: CharacterBody3D, weapons: Node3D) -> void:
	super.setup(body, weapons)
	name = "Operator"
	process_priority = 2 # Read moving parts after arsenal.view.pose has updated them.
	hide()
	_holds = JSON.parse_string(FileAccess.get_file_as_string("res://data/operator/holds.json")).holds
	_body = load("res://data/enemies/rifleman.gltf").instantiate()
	add_child(_body)
	_body.find_child("gun", true, false).hide()
	_body.find_child("magazine", true, false).hide()
	var solver = preload("res://enemies/rig.gd")
	var data: Dictionary = solver.data()
	rig = solver.new(_body, data.rifleman, data.motion)
	_equip()
	_frag = arsenal.ordnance.frag_scene.instantiate()
	add_child(_frag)
	_frag.hide()
	for mesh in _frag.find_children("*","MeshInstance3D",true,false):
		mesh.material_override = arsenal.ordnance.frag_surface
	_smoke = MeshInstance3D.new()
	add_child(_smoke)
	_smoke.hide()
	_spark.texture = load(WEAPONS + "flash_main.webp")
	# The muzzle sheet stores RGB radiance on black, with no alpha mask.
	var flash := StandardMaterial3D.new()
	flash.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	flash.blend_mode = BaseMaterial3D.BLEND_MODE_ADD
	flash.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
	flash.billboard_mode = BaseMaterial3D.BILLBOARD_ENABLED
	flash.albedo_texture = _spark.texture
	_spark.material_override = flash
	_spark.hframes = 8
	_spark.vframes = 2
	_spark.billboard = BaseMaterial3D.BILLBOARD_ENABLED
	_spark.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	_spark.hide()
	add_child(_spark)
	player.impact.connect(_hit)
	player.landed.connect(_landed)

func reset() -> void:
	super.reset()
	_appeared = false
	_since_shot = 99.0
	_air = 0.0
	_flash = 0.0
	if _ragdoll:
		_ragdoll.process_mode = Node.PROCESS_MODE_DISABLED
		_ragdoll.queue_free()
		_ragdoll = null
		_equip()
	if not active:
		hide()

func _landed(speed: float) -> void:
	if visible and rig:
		rig.land(speed)

func _hit(amount: float, source: Vector3) -> void:
	if not shown or not _appeared or _ragdoll:
		return
	var direction := (player.global_position - source).slide(Vector3.UP).normalized()
	if direction.is_zero_approx():
		direction = player.global_basis.z
	if player.health > 0:
		rig.hit(direction, "torso", clampf(amount / 30.0, 0.2, 0.9))
		return
	var parts = preload("res://enemies/rig.gd").data().rifleman.parts
	_ragdoll = preload("res://enemies/ragdoll.gd").new()
	add_child(_ragdoll)
	_ragdoll.start(rig, parts, player.velocity, direction, maxf(amount, 45.0), rig.position + Vector3.UP * 1.3, "torso")
	_frag.hide()
	_smoke.hide()
	_spark.hide()

# The first-person material projects into a special depth range. Keep its
# source geometry and PBR maps, with ordinary world-space projection here.
func _dress(part: Node3D) -> void:
	for mesh in part.find_children("*","MeshInstance3D",true,false):
		var stem: String = mesh.mesh.surface_get_material(0).resource_name
		if not _materials.has(stem):
			var path := WEAPONS + stem
			var mat := StandardMaterial3D.new()
			mat.albedo_texture = load(path + "_color.webp")
			mat.normal_enabled = true
			mat.normal_texture = load(path + "_normal.webp")
			mat.ao_enabled = true
			mat.ao_texture = load(path + "_orm.webp")
			mat.roughness_texture = mat.ao_texture
			mat.roughness_texture_channel = BaseMaterial3D.TEXTURE_CHANNEL_GREEN
			mat.metallic = 1.0
			mat.metallic_texture = mat.ao_texture
			mat.metallic_texture_channel = BaseMaterial3D.TEXTURE_CHANNEL_BLUE
			mat.texture_filter = BaseMaterial3D.TEXTURE_FILTER_LINEAR_WITH_MIPMAPS_ANISOTROPIC
			_materials[stem] = mat
		mesh.material_override = _materials[stem]
		mesh.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_ON
		mesh.extra_cull_margin = 0

func _equip() -> void:
	if gun:
		gun.hide()
	if _magazine:
		_magazine.hide()
	_held = arsenal.weapon_id
	if not _armory.has(_held):
		var model := Node3D.new()
		_body.add_child(model)
		var mag: Node3D
		var moving := []
		var pump: Node3D
		var source: Node3D = arsenal.view.grip.get_child(0)
		for part in source.get_children():
			if not part is Node3D:
				continue
			var copy := part.duplicate() as Node3D
			_dress(copy)
			if part.name == "magazine":
				mag = copy
				_body.add_child(mag)
				mag.transform = Transform3D.IDENTITY
			else:
				model.add_child(copy)
				moving.append([part, copy])
				if part.name == "pump":
					pump = copy
		_armory[_held] = [model, mag, moving, pump]
	var kit: Array = _armory[_held]
	gun = kit[0]
	_magazine = kit[1]
	_moving = kit[2]
	_pump = kit[3]
	gun.show()
	rig.equip(_holds[_held], gun, _magazine)

func place(dt: float) -> void:
	if _ragdoll:
		resting = rig.position
	super.place(dt)
	if not get_tree().paused:
		arsenal.view.visible = not shown and player.health > 0
	if dt == 0:
		_process(0)

func _process(dt: float) -> void:
	if not player:
		return
	if _ragdoll:
		visible = shown
		return
	if not shown:
		hide()
		_appeared = false
		return
	visible = gap > tuning.hideBody and arsenal.visible
	if _held != arsenal.weapon_id:
		_equip()
	if not _appeared or _feet.distance_squared_to(player.global_position) > 9.0:
		_appeared = true
		rig.reset(player.global_position, player.yaw)
		_since_shot = 99.0
		_air = 0.0
	_since_shot += dt
	_follow(dt)
	rig.update(dt)
	_present(dt)

func _follow(dt: float) -> void:
	_feet = player.rendered_feet
	rig.position = _feet
	rig.velocity = Vector3.ZERO if player.climbing else player.velocity.slide(Vector3.UP)
	rig.yaw = player.yaw
	rig.pitch = player.pitch
	rig.aim_point = aim_point
	var action: String = arsenal.action
	var trigger: bool = arsenal.queued_fire > 0 or _since_shot < 0.18 or (
		not player.testing and Input.is_mouse_button_pressed(MOUSE_BUTTON_LEFT))
	var busy := action in ["draw", "firstDraw", "holster", "grenade"]
	var slide: bool = player.stance == "slide"
	var aiming: bool = not player.climbing and not busy and (
		arsenal.ads > 0 or trigger or _since_shot < SHOULDERED or slide or action == "melee" or arsenal.reloading)
	var running: bool = player.sprinting and not slide and not (aiming and (trigger or arsenal.ads > 0))
	rig.wish_sprint = float(running)
	rig.wish_aim = float(aiming and not running)
	rig.wish_crouch = float(player.stance == "crouch")
	rig.wish_slide = float(slide)
	rig.wish_lean = clampf(player.lean,-1,1)

	# Raise each foot independently over a ladder rung or during a jump.
	_air = lerpf(_air, 0.0 if player.on_ground or player.climbing else 1.0,
		1.0 - exp(-(16.0 if player.on_ground else 9.0) * dt))
	rig.ground.L = 0.15 * _air
	rig.ground.R = 0.27 * _air
	if player.climbing and not player.mantling:
		var swing := sin(player.global_position.y / 0.32 * PI)
		rig.ground.L += 0.16 * maxf(0, swing)
		rig.ground.R += 0.16 * maxf(0,-swing)

	# Clip time, including a cooked grenade's hold frame, belongs to the gun.
	var t := 0.0
	if not action.is_empty():
		var clip: Dictionary = arsenal.data.clips[_held].get(action, {})
		if not clip.is_empty():
			t = clampf(arsenal.visual_time / clip.seconds, 0.0, 1.0)
	rig.toss = t if action == "grenade" else -1.0
	rig.thrust = sin(PI * minf(1, t / 0.7)) if action == "melee" else 0.0
	rig.reload = t if arsenal.reloading else -1.0
	if action.begins_with("shell"):
		if action == "shellStart":
			rig.reload = 0.17 * t
		elif action == "shell":
			rig.reload = 0.18 + 0.48 * t
		else:
			rig.reload = 0.82 + 0.18 * t
	for pair in _moving:
		pair[1].transform = pair[0].transform
	if _pump:
		rig.grips.left.wrist.z = _holds[_held].guard + _pump.position.z

func _present(dt: float) -> void:
	_frag.visible = rig.toss >= 0.0 and arsenal.view.frag.visible
	_smoke.visible = rig.toss >= 0.0 and arsenal.view.canister.visible
	if _frag.visible or _smoke.visible:
		if arsenal.smoke and not _smoke.mesh:
			_smoke.mesh = arsenal.ordnance.canister
			_smoke.material_override = arsenal.ordnance.canister_surface
		var carried: Node3D = _smoke if arsenal.smoke else _frag
		carried.global_position = rig.palm("L")
		carried.global_basis = _body.global_basis * Basis(rig.r[10]) # L_HAND in skeleton.js
	_flash = maxf(0, _flash - dt)
	_spark.visible = _flash > 0
	if _spark.visible:
		_spark.global_position = muzzle()

func fire() -> void:
	if not shown:
		return
	if _held != arsenal.weapon_id:
		_equip()
	_since_shot = 0.0
	if rig.aim < 0.97:
		aim_transform()
		rig.aim_point = aim_point
		rig.aim = 1.0
		rig.wish_aim = 1.0
		rig.sprint = 0.0
		rig.wish_sprint = 0.0
		rig.update(0.0)
	rig.fire(0.7 + arsenal.definition.flash * 0.5)
	if arsenal.ordnance.blasts: arsenal.ordnance.blasts.muzzle(muzzle(), -gun.global_basis.z, arsenal.definition.flash)
	_spark.frame = randi_range(0, 7)
	_spark.pixel_size = 0.29 * arsenal.definition.flash * 8.0 / _spark.texture.get_width()
	_spark.global_position = muzzle()
	_spark.show()
	_flash = 0.055

func muzzle() -> Vector3:
	var tip: Array = arsenal.definition.muzzle
	return gun.to_global(Vector3(tip[0],tip[1],tip[2]))

func barrel() -> Vector3:
	return -gun.global_basis.z
