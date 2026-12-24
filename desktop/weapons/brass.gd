extends MultiMeshInstance3D
## One draw for ejected cases. The first 110 ms follow the weapon lens, then
## the case inherits the actor's motion, bounces on the map and comes to rest.
const CAPACITY := 96
var cases := []
var gravity: float
var camera: Camera3D
var actor: CharacterBody3D
var lens: float

func setup(data: Dictionary, wearer: CharacterBody3D, eye: Camera3D) -> void:
	top_level = true
	global_transform = Transform3D.IDENTITY
	actor = wearer
	camera = eye
	gravity = data.gravity
	var arrays := []
	arrays.resize(Mesh.ARRAY_MAX)
	var points := PackedVector3Array()
	var normals := PackedVector3Array()
	var mesh := ArrayMesh.new()
	var source: Dictionary = data.brass
	for i in range(0, source.positions.size(), 3):
		points.append(Vector3(source.positions[i],source.positions[i+1],source.positions[i+2]))
		normals.append(Vector3(source.normals[i],source.normals[i+1],source.normals[i+2]))
	var indices := PackedInt32Array(source.indices)
	indices.reverse()
	arrays[Mesh.ARRAY_VERTEX] = points
	arrays[Mesh.ARRAY_NORMAL] = normals
	arrays[Mesh.ARRAY_INDEX] = indices
	mesh.add_surface_from_arrays(Mesh.PRIMITIVE_TRIANGLES, arrays)
	multimesh = MultiMesh.new()
	multimesh.transform_format = MultiMesh.TRANSFORM_3D
	multimesh.mesh = mesh
	multimesh.instance_count = CAPACITY
	multimesh.visible_instance_count = 0
	var brass := StandardMaterial3D.new()
	brass.albedo_color = Color("b8904f")
	brass.metallic = 0.88
	brass.roughness = 0.34
	brass.emission_enabled = true
	brass.emission = Color("8d5418")
	brass.emission_energy_multiplier = 0.32
	brass.cull_mode = BaseMaterial3D.CULL_DISABLED
	material_override = brass
	cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF

func clear() -> void:
	cases.clear()
	multimesh.visible_instance_count = 0

func eject(gun: Transform3D, weapon: Dictionary, outside: bool) -> void:
	var p: Array = weapon.ejection
	var v: Array = weapon.ejectVelocity
	var speed := gun.basis * Vector3(v[0],v[1],v[2])
	speed *= Vector3(randf_range(0.85,1.15),randf_range(0.85,1.15),randf_range(0.85,1.15))
	var spin := Vector3(randf_range(-4.2,9.8),randf_range(18,34),randf_range(-6,6))
	if cases.size() >= CAPACITY: cases.pop_front()
	cases.append({"p":gun*Vector3(p[0],p[1],p[2]),"basis":gun.basis if outside else Basis.IDENTITY,
		"v":speed,"spin":spin,"near":not outside,"age":0.0,"bounces":0,"rest":false,
		"size":{"rifle":0.036,"pistol":0.016,"shell":0.050}[weapon.casing]})

func tick(dt: float, projection: float) -> void:
	if cases.is_empty(): return
	lens = projection
	var index := 0
	for i in range(cases.size()-1,-1,-1):
		var c: Dictionary = cases[i]
		c.age += dt
		if c.age > 9.0 or c.p.y < -30:
			cases.remove_at(i)
			continue
		if c.near:
			c.v.y += gravity*0.5*dt
			c.p += c.v*dt
			if c.age > 0.11:
				var pose := _world(c)
				c.near = false
				c.age = 0.0
				c.p = pose.origin
				c.basis = pose.basis
				c.v = camera.global_basis*c.v + actor.velocity
				c.spin = camera.global_basis*c.spin
		elif not c.rest:
			_move(c,dt)
		var spin: Vector3 = c.spin
		if not c.rest and spin.length() > 0.01:
			c.basis = Basis(spin.normalized(),spin.length()*dt)*c.basis
		var xform := _world(c) if c.near else Transform3D(c.basis,c.p)
		xform.basis = xform.basis.scaled(Vector3.ONE * c.size * minf(1,(9-c.age)*4))
		multimesh.set_instance_transform(index,xform)
		index += 1
	multimesh.visible_instance_count = index

func _world(c: Dictionary) -> Transform3D:
	var p: Vector3 = c.p
	p.z /= lens * tan(deg_to_rad(camera.fov*0.5))
	return camera.global_transform * Transform3D(c.basis,p)

func _move(c: Dictionary, dt: float) -> void:
	c.v.y += gravity * 0.75 * dt
	var radius: float = c.size * 0.11
	var to: Vector3 = c.p + c.v * dt
	var ray := PhysicsRayQueryParameters3D.create(c.p,to+c.v.normalized()*radius,1)
	var hit := get_world_3d().direct_space_state.intersect_ray(ray)
	if hit.is_empty():
		c.p = to
		return
	var n: Vector3 = hit.normal
	c.p = hit.position + n * radius
	var into := n.dot(c.v)
	c.v = (c.v - n * into * 1.42) * 0.62
	c.spin = Vector3(randf()-0.5,randf()-0.5,randf()-0.5) * minf(-into*16,40)
	c.bounces += 1
	if n.y > 0.7 and (-into < 0.7 or c.bounces > 5):
		c.rest = true
		c.basis = Basis(Vector3.UP, atan2(c.basis.z.x,c.basis.z.z))
