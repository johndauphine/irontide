extends Node3D

const ROOT := "res://data/weapons/"
const SHADER := preload("res://weapons/view.gdshader")
# Tile frequency follows src/weapons/GunModel.js, in tiles per weapon UV.
const GRAIN := {"carbine": 34, "red_dot": 10, "scope": 18, "polymag": 22, "rail": 8,
	"pistol": 18, "smg_main": 28, "smg_mag": 14, "shotgun_main": 32,
	"marksman_main": 38, "marksman_mag": 14}
var grain: ImageTexture
var materials := {}
var models := {}
var model: Node3D
const Motion := preload("res://weapons/motion.gd")
const Arm := preload("res://weapons/arm.gd")
var motion: Motion
var right: Arm
var left: Arm
var data: Dictionary
var parts := {}
var clip: Dictionary
var show_index := 0
var frag: MeshInstance3D
var shell: MeshInstance3D
var canister: MeshInstance3D
var smoke := false
var dropped: Node3D
var drop_velocity := Vector3.ZERO
var drop_time := 0.0
var muzzle := preload("res://weapons/muzzle.gd").new()
var focus: MeshInstance3D
var focus_material: ShaderMaterial
var glass: MeshInstance3D
var third_person := false
var grip: Node3D
var overlay := Node2D.new()
var weapon: Dictionary
var lens := 1.96
var scoped := false
var aiming := false


func _ready() -> void:
	var image := Image.create_from_data(256, 256, false, Image.FORMAT_RGBA8,
		FileAccess.get_file_as_bytes(ROOT + "grain.bin"))
	image.generate_mipmaps()
	grain = ImageTexture.create_from_image(image)
	add_child(overlay)
	overlay.z_index = 2
	overlay.draw.connect(_draw_overlay)
	overlay.add_child(muzzle)
	if DisplayServer.get_name() != "headless" and RenderingServer.get_current_rendering_method() == "forward_plus":
		focus = MeshInstance3D.new()
		var quad := QuadMesh.new()
		quad.size = Vector2(2,2)
		focus.mesh = quad
		focus_material = ShaderMaterial.new()
		focus_material.shader = load("res://weapons/focus.gdshader")
		focus_material.render_priority = -100
		focus.material_override = focus_material
		focus.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
		focus.position.z = -0.5
		focus.hide()
		add_child(focus)

func setup(shared: Dictionary, smoke_mesh: ArrayMesh, _smoke_material: StandardMaterial3D) -> void:
	data = shared
	motion = Motion.new(data.springs)
	canister = MeshInstance3D.new()
	canister.mesh = smoke_mesh
	var paint := ShaderMaterial.new()
	paint.shader = SHADER
	paint.set_shader_parameter("canister", true)
	canister.material_override = paint
	materials["canister"] = paint
	canister.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	add_child(canister)
	canister.hide()

func equip(definition: Dictionary) -> void:
	weapon = definition
	if model:
		model.visible = false
	var id: String = definition.id
	if not models.has(id):
		var scene: PackedScene = load(ROOT + id + ".glb")
		var instance := scene.instantiate()
		add_child(instance)
		for mesh in instance.find_children("*", "MeshInstance3D", true, false):
			mesh.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
			mesh.extra_cull_margin = 1.8
			var stem: String = mesh.mesh.surface_get_material(0).resource_name
			if not materials.has(stem):
				var material := ShaderMaterial.new()
				material.shader = SHADER
				var path := ROOT + stem
				material.set_shader_parameter("paint", load(path + "_color.webp"))
				material.set_shader_parameter("detail", load(path + "_normal.webp"))
				material.set_shader_parameter("orm", load(path + "_orm.webp"))
				material.set_shader_parameter("cloth", stem == "glove")
				material.set_shader_parameter("grain", grain)
				material.set_shader_parameter("grain_repeat", float(GRAIN.get(stem, 0)))
				materials[stem] = material
			mesh.material_override = materials[stem]
		models[id] = instance
	model = models[id]
	grip = model.find_child("Grip", true, false)
	motion.equip(definition, data.rigs[id])
	grip.get_parent().transform = Transform3D.IDENTITY
	parts.clear()
	for part in grip.get_child(0).get_children():
		parts[String(part.name)] = part
	_install_glass()
	right = Arm.new(model, motion, false, data)
	left = Arm.new(model, motion, true, data)
	frag = model.find_child("Model_frag", true, false)
	shell = model.find_child("Model_shell", true, false)
	if dropped:
		dropped.queue_free()
		dropped = null
	muzzle.clear()
	model.visible = true
	play("")

func _install_glass() -> void:
	glass = null
	if not parts.has("optic"): return
	glass = model.get_node("viewmodel").get_node_or_null("SightGlass")
	if not glass:
		var scope: bool = weapon.get("scoped", false)
		glass = MeshInstance3D.new()
		glass.name = "SightGlass"
		var quad := QuadMesh.new()
		quad.size = Vector2(0.0384,0.0384) if scope else Vector2(0.0372,0.0300)
		glass.mesh = quad
		glass.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
		var material := ShaderMaterial.new()
		material.shader = preload("res://weapons/glass.gdshader")
		material.set_shader_parameter("scope", scope)
		material.set_shader_parameter("lens", lens)
		materials["lens_" + weapon.id] = material
		glass.material_override = material
		grip.get_parent().add_child(glass)

func clear_effects() -> void:
	if dropped:
		dropped.queue_free()
		dropped = null
	muzzle.clear()

func play(action: String) -> void:
	clip = data.clips[weapon.id].get(action, {})
	show_index = 0
	if parts.has("magazine"): parts.magazine.show()
	frag.hide()
	shell.hide()
	canister.hide()

func jump() -> void:
	motion.jump()

func land(impact: float) -> void:
	motion.land(impact)

func shoot(scale: float, side: float, ads: float) -> void:
	motion.kick(scale, side)
	if not third_person:
		var gun := transform * grip.transform
		muzzle.fire(gun * Motion.vec(weapon.muzzle), -gun.basis.z, weapon.flash * lerpf(1.0,0.45,ads))

func _show_items(t: float) -> void:
	while show_index < clip.get("show", []).size() and clip.show[show_index][0] <= t:
		var item: Array = clip.show[show_index]
		match item[1]:
			"mag": parts.magazine.visible = item[2]
			"frag":
				canister.visible = item[2] and smoke
				frag.visible = item[2] and not smoke
			"shell": shell.visible = item[2]
			"dropped":
				if not motion.frozen: _drop_magazine()
		show_index += 1

func _drop_magazine() -> void:
	if not parts.has("magazine"): return
	if dropped: dropped.queue_free()
	dropped = parts.magazine.duplicate()
	add_child(dropped)
	dropped.transform = grip.transform
	drop_velocity = grip.basis * Motion.vec(weapon.get("magDrop", [0,-1,0])).normalized() * 0.9
	drop_time = 0.0

func _carry(dt: float) -> void:
	if dropped:
		drop_time += dt
		drop_velocity.y -= 9.8*dt
		dropped.position += drop_velocity*dt
		if drop_time > 0.09: dropped.rotate_object_local(Vector3.RIGHT, -1.4*dt)
		if drop_time > 0.7:
			dropped.queue_free()
			dropped = null
	if not shell.visible and not frag.visible and not canister.visible: return
	var hand := Transform3D(Basis.FLIP_X, Vector3.ZERO)*left.wrist
	var item := shell if shell.visible else (canister if canister.visible else frag)
	if shell.visible:
		item.position = hand * Vector3(0.004,-0.040,-0.118)
		item.basis = Basis.looking_at(-hand.basis.z, hand.basis.y)
	else:
		item.position = hand * Vector3(0.004,-0.048,-0.088)
		item.basis = Basis.looking_at(-hand.basis.y, -hand.basis.z)

func pose(dt: float, time: float, state: Dictionary) -> void:
	var t := clampf(time/float(clip.get("seconds",1)), 0, 1)
	var ads: float = state.ads
	_show_items(t)
	motion.update(dt, state, clip, t)
	transform = motion.rig
	grip.transform = motion.grip
	if materials.has("glove"):
		materials.glove.set_shader_parameter("view_to_grip", (transform * grip.transform).affine_inverse())
		materials.glove.set_shader_parameter("barrel", Motion.vec(weapon.muzzle))
	if glass:
		var offset := Vector3(0,0.036,0.0955) if weapon.get("scoped",false) else Vector3(0,0.044,-0.007)
		glass.transform = motion.grip * parts.optic.transform * Transform3D(Basis.IDENTITY,offset)
	if parts.has("magazine"): parts.magazine.transform = motion.magazine
	if parts.has("pump"): parts.pump.transform = motion.pump
	if parts.has("bolt"): parts.bolt.transform = motion.bolt
	if parts.has("trigger"): parts.trigger.transform = motion.trigger
	if parts.has("handle"): parts.handle.transform = motion.handle
	right.solve(clip.get("right", []), t)
	left.solve(clip.get("left", []), t)
	_carry(dt)
	scoped = weapon.get("scoped", false) and ads > 0.90
	aiming = ads > 0.72
	model.visible = not scoped
	if focus:
		focus.visible = ads > 0.06 and not scoped and not third_person
		if focus.visible: focus_material.set_shader_parameter("aim", ads)
	var new_lens := 1.0 / tan(deg_to_rad(27.0 * lerpf(1, weapon.viewFov, Motion.smooth(ads))))
	if not is_equal_approx(lens, new_lens):
		lens = new_lens
		for material in materials.values():
			material.set_shader_parameter("lens", lens)
	muzzle.visible = not scoped and not third_person
	muzzle.tick(dt,lens)
	overlay.queue_redraw()

func _draw_overlay() -> void:
	if third_person: return
	var size := get_viewport().get_visible_rect().size
	var c := size * 0.5
	if scoped:
		var edge := size.y * 0.45
		var cover := size.length()
		var ink := Color(0.012, 0.013, 0.015)
		overlay.draw_arc(c, edge + cover * 0.5, 0, TAU, 160, ink, cover, true)
		overlay.draw_arc(c, edge * 0.99, 0, TAU, 160, Color(0.04, 0.05, 0.05, 0.4), 9, true)
		for axis in [Vector2.RIGHT, Vector2.DOWN]:
			overlay.draw_line(c - axis * edge, c + axis * edge, ink, 1.5, true)
			for side in [-1, 1]:
				overlay.draw_line(c + axis * edge * 0.52 * side, c + axis * edge * side, ink, 6, true)
				for i in range(1, 7):
					var tick: Vector2 = c + axis * (i * side * 0.07 * edge)
					var delta: Vector2 = axis.orthogonal() * (5 if i % 2 else 3)
					overlay.draw_line(tick - delta, tick + delta, ink, 1.5, true)
	if scoped:
		overlay.draw_circle(c, 3.5, Color(0.5, 0, 0, 0.45), true, -1, true)
		overlay.draw_circle(c, 1.9, Color(1, 0.23, 0.1), true, -1, true)
