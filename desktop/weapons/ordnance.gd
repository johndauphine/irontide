extends Node3D
## Camera-independent projectiles and pooled texture references for web FX.
const ROOT := "res://data/weapons/"
const SHADER := preload("res://weapons/effects.gdshader")
var arsenal
var props
var blasts # The browser's effects, Forward+ only.
var grenade: Dictionary
var screen: Dictionary
var books: Dictionary
var textures := {}
var flights := []
var effects := []
var gravity: float
var canister := ArrayMesh.new()
var canister_surface := StandardMaterial3D.new()
var frag_scene: PackedScene
var frag_surface := StandardMaterial3D.new()

func setup(owner_node: Node3D, data: Dictionary) -> void:
	top_level = true
	global_transform = Transform3D.IDENTITY
	arsenal = owner_node
	gravity = data.gravity
	grenade = data.grenade
	_build_canister(data.canister)
	screen = data.smoke
	frag_scene = load(ROOT + "frag.glb")
	frag_surface.albedo_texture = load(ROOT + "frag_color.webp")
	books = JSON.parse_string(FileAccess.get_file_as_string(ROOT + "flipbooks.json"))
	for kind in ["puff", "billow", "explosion"]:
		textures[kind] = [load(ROOT + kind + "_main.webp"), load(ROOT + kind + "_alpha.webp")]

func _build_canister(source: Dictionary) -> void:
	var arrays := []
	arrays.resize(Mesh.ARRAY_MAX)
	var points := PackedVector3Array()
	var normals := PackedVector3Array()
	var uv := PackedVector2Array()
	for i in range(0, source.positions.size(), 3):
		points.append(Vector3(source.positions[i],source.positions[i+1],source.positions[i+2]))
		normals.append(Vector3(source.normals[i],source.normals[i+1],source.normals[i+2]))
	for i in range(0, source.uv.size(), 2):
		uv.append(Vector2(source.uv[i],source.uv[i+1]))
	var colors := PackedColorArray()
	for p in points:
		var ring := p.y > 0.018 and p.y < 0.034
		colors.append(Color("c9c8bd") if ring else Color("6d6f69" if p.y > 0.052 else "59605a"))
	arrays[Mesh.ARRAY_VERTEX] = points
	arrays[Mesh.ARRAY_NORMAL] = normals
	arrays[Mesh.ARRAY_TEX_UV] = uv
	var indices := PackedInt32Array(source.indices)
	indices.reverse()
	arrays[Mesh.ARRAY_INDEX] = indices
	arrays[Mesh.ARRAY_COLOR] = colors
	canister.add_surface_from_arrays(Mesh.PRIMITIVE_TRIANGLES, arrays)
	canister_surface.vertex_color_use_as_albedo = true
	canister_surface.roughness = 0.58
	canister_surface.metallic = 0.32

func clear() -> void:
	flights.clear()
	effects.clear()
	if blasts: blasts.clear()
	for child in get_children():
		child.queue_free()

func _ray(from: Vector3, to: Vector3, mask := 1 | 8) -> Dictionary:
	return get_world_3d().direct_space_state.intersect_ray(PhysicsRayQueryParameters3D.create(from, to, mask))

func launch(eye: Transform3D, velocity: Vector3, fuse: float, smoke: bool) -> void:
	var model: Node3D
	if smoke:
		var mesh := MeshInstance3D.new()
		mesh.mesh = canister
		mesh.material_override = canister_surface
		model = mesh
	else:
		model = frag_scene.instantiate()
		for mesh in model.find_children("*", "MeshInstance3D", true, false):
			mesh.material_override = frag_surface
	add_child(model)
	var tip := eye * Vector3(-0.12, 0, -0.35)
	var wall := _ray(eye.origin, eye * Vector3(0,0,-0.6))
	if not wall.is_empty():
		tip = eye.origin - eye.basis.z * maxf(0.0, eye.origin.distance_to(wall.position) - 0.12)
	model.global_position = tip
	var speed := -eye.basis.z * float(grenade.speed) + Vector3.UP * float(grenade.lift) + velocity * 0.45
	var spin := Vector3(randf_range(9,15), randf_range(-4,4), randf_range(-3,3))
	flights.append({"model": model, "velocity": speed, "fuse": fuse, "smoke": smoke, "spin": spin,
		"resting": false, "burning": false})

func _fly(g: Dictionary, dt: float) -> void:
	var node: Node3D = g.model
	var speed: Vector3 = g.velocity + Vector3.UP * gravity * 0.72 * dt
	var target := node.global_position + speed * dt
	var hit := _ray(node.global_position, target + speed.normalized()*float(grenade.size))
	if not hit.is_empty():
		var normal: Vector3 = hit.normal
		if normal.dot(speed) > 0: normal = -normal
		if hit.collider.has_method("strike_prop"):
			hit.collider.strike_prop(hit.position, speed.normalized() * (0.4 * absf(speed.dot(normal))), false)
		target = hit.position + normal * grenade.size
		speed = speed.slide(normal) * grenade.friction - normal * speed.dot(normal) * grenade.bounce
		g.spin *= 0.55
		if speed.length_squared() < 0.10 and normal.y > 0.6:
			g.resting = true
			speed = Vector3.ZERO
	node.global_position = target
	g.velocity = speed
	var spin: Vector3 = g.spin
	if spin.length() > 0.05: node.rotate(spin.normalized(), spin.length()*dt)

func _physics_process(dt: float) -> void:
	for i in range(flights.size() - 1, -1, -1):
		var g: Dictionary = flights[i]
		var node: Node3D = g.model
		g.fuse -= dt
		if g.smoke and not g.burning and g.fuse <= 0 and (g.resting or g.fuse <= -screen.fuse):
			_smoke(node.global_position)
			g.burning = true
			g.fuse = screen.seconds
		elif g.fuse <= 0 and (not g.smoke or g.burning):
			if not g.smoke: blast(node.global_position)
			node.queue_free()
			flights.remove_at(i)
			continue
		if not g.resting: _fly(g, dt)
	for i in range(effects.size() - 1, -1, -1):
		var e: Dictionary = effects[i]
		e.time += dt
		if e.time >= e.life:
			e.node.queue_free()
			effects.remove_at(i)
			continue
		var ratio: float = e.time / e.life
		if e.kind == "billow":
			var opacity := minf(1.0, (e.life - e.time) / screen.linger)
			var radius: float = screen.radius * smoothstep(0, screen.fill, e.time)
			e.node.set_meta("radius", radius * opacity)
			e.mesh.size = Vector2.ONE * maxf(0.01, radius * 3)
			e.material.set_shader_parameter("fade", opacity)
			ratio = 0.25 + ratio * 0.58
		e.material.set_shader_parameter("frame", floorf(ratio * e.frames))

func _effect(kind: String, at: Vector3, size: float, life: float) -> MeshInstance3D:
	var instance := MeshInstance3D.new()
	var quad := QuadMesh.new()
	quad.size = Vector2.ONE * size
	instance.mesh = quad
	instance.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	var mat := ShaderMaterial.new()
	mat.shader = SHADER
	var count: int = books.books[kind].count
	var columns: int = books.columns
	mat.set_shader_parameter("grid", Vector2(columns, ceilf(float(count)/columns)))
	mat.set_shader_parameter("lighting", textures[kind][0])
	mat.set_shader_parameter("opacity", textures[kind][1])
	mat.set_shader_parameter("fiery", kind == "explosion")
	instance.material_override = mat
	add_child(instance)
	instance.global_position = at
	effects.append({"kind": kind, "time": 0.0, "life": life, "frames": count,
		"node": instance, "mesh": quad, "material": mat})
	return instance

func _smoke(at: Vector3) -> void:
	var center := at + Vector3.UP * float(screen.radius * screen.lift)
	for offset in [Vector3.ZERO, Vector3(1.3, -0.28, 0.8), Vector3(-1.3, -0.15, -0.8)]:
		var cloud := _effect("billow", center + offset, 0.01, screen.seconds + screen.linger)
		if offset == Vector3.ZERO:
			cloud.set_meta("radius", 0.0)
			cloud.add_to_group("smoke_cloud")
		if blasts: cloud.hide() # Still hides the player from soldiers.
	if blasts: blasts.smoke(at, screen.seconds, screen.radius, screen.fill)

## Smoke that marks a place. Nobody's sight stops at it.
func signal_smoke(at: Vector3, seconds: float) -> void:
	if blasts:
		blasts.smoke(at, seconds, 1.7, 2.0)
		return
	for offset in [Vector3(0, 1.0, 0), Vector3(0.9, 0.7, 0.6), Vector3(-0.9, 0.8, -0.6)]:
		_effect("billow", at + offset, 0.01, seconds + screen.linger)

func impact(at: Vector3, normal: Vector3, direction := Vector3.DOWN, body: Object = null) -> void:
	if blasts:
		blasts.impact(at, normal, direction, body)
		return
	if effects.size() < 18:
		_effect("puff", at + normal * 0.12, 0.75, 0.32)

func explosion(at: Vector3, radius := 6.0) -> void:
	arsenal.sound.emit("blast", at)
	var eye: Vector3 = arsenal.player.eye if "eye" in arsenal.player else arsenal.global_position
	var near := 1.0 - eye.distance_to(at) / (radius * 4.5)
	if near > 0.0: arsenal.feedback.emit("blast", near)
	if blasts:
		blasts.explosion(at, radius)
		return
	_effect("explosion", at + Vector3.UP * 2.5, 5.8, 1.4)
	var light := OmniLight3D.new()
	add_child(light)
	light.global_position = at + Vector3.UP
	light.light_color = Color(1, 0.46, 0.12)
	light.light_energy = 23
	light.omni_range = 9
	var tween := light.create_tween()
	tween.tween_property(light, "light_energy", 0, 0.24)
	tween.tween_callback(light.queue_free)

func blast(at: Vector3, barrel: Dictionary = {}) -> void:
	var spec := grenade if barrel.is_empty() else barrel
	explosion(at, spec.radius)
	if props: props.explode(at, spec.radius, spec.impulse)
	var actors := get_tree().get_nodes_in_group("hostile")
	actors.append(arsenal.player)
	if arsenal.squad: arsenal.squad.set("cause", "grenade" if barrel.is_empty() else "barrel")
	arsenal.player.set("threat", {"kind": "player" if barrel.is_empty() else "barrel", "at": at})
	for actor in actors:
		if not is_instance_valid(actor) or actor.is_queued_for_deletion():
			continue
		var center: Vector3 = actor.global_position + Vector3.UP
		if not barrel.is_empty():
			if actor == arsenal.player and "eye" in actor: center = actor.eye
			if actor != arsenal.player: center.y += 0.1
			var ratio: float = at.distance_to(center) / barrel.radius
			if ratio >= 1: continue
			var exposure: float = props.exposure(at, center)
			if actor == arsenal.player:
				var share := (1.0 - ratio) * exposure
				if share > 0.02: actor.hurt(barrel.playerDamage * share, at)
			else:
				var amount: float = barrel.damage * (1.0 - pow(ratio, 1.5)) * exposure
				if amount < 3: continue
				var direction := (at.direction_to(center) + Vector3.UP * 0.45).normalized()
				actor.hit(amount, center, direction)
				arsenal.hit_confirmed.emit()
			continue
		if actor == arsenal.player and "eye" in actor: center = actor.eye - Vector3.UP*0.4
		var origin := at + Vector3.UP*0.12
		var distance := origin.distance_to(center)
		if distance >= grenade.radius or (distance > 0.5 and not _ray(origin, center.move_toward(origin, 0.3), 1).is_empty()):
			continue
		var power: float = 1 - distance / grenade.radius
		if actor == arsenal.player:
			actor.hurt(grenade.playerDamage * pow(minf(1, power * 1.55), 1.35), at)
		else:
			actor.hit(grenade.damage * power, center, at.direction_to(center))
			arsenal.hit_confirmed.emit()
	if arsenal.squad: arsenal.squad.set("cause", "")
