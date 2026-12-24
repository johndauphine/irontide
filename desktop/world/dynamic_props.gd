extends Node3D
## Sleeping physics proxies for the movable slots in the original Saltworks batches.
signal detonated(at: Vector3, blast: Dictionary)
signal impact(cue: String, db: float, at: Vector3)

# DynamicProps.js: only level mode 2 is explosive, even among red barrels.
const BLAST := {"radius": 6.5, "damage": 150.0, "playerDamage": 95.0, "impulse": 15.0}
const FUSE := 0.12
var entries: Array[Prop] = []
var burning: Array[Prop] = []

class Prop extends RigidBody3D:
	var home: Transform3D
	var half: Vector3
	var middle: Vector3
	var factor: float
	var slots: Array = []
	var stamps: MultiMesh
	var stamp: int
	var curved: bool
	var surface: String
	var bounce: String
	var explosive: bool
	var health := 2
	var delay := 0.0
	var gone := false
	var _before: Transform3D
	var _after: Transform3D
	var _speed := Vector3.ZERO
	var _quiet := 0.0
	var _touching := false

	func setup(data: Dictionary, groups: Array, contacts: MultiMesh) -> void:
		name = data.name
		explosive = data.explosive
		surface = data.surface
		bounce = data.bounce
		stamp = int(data.contact)
		stamps = contacts
		curved = name.begins_with("barrel") or name.begins_with("trashcan") or name == "tyre"
		for pair in data.parts:
			slots.append([groups[int(pair[0])].multimesh, int(pair[1])])
		var p: Array = data.position
		var q: Array = data.rotation
		home = Transform3D(Basis(Quaternion(q[0],q[1],q[2],q[3])), Vector3(p[0],p[1],p[2]))
		var low := Vector3(data.min[0], data.min[1], data.min[2])
		var high := Vector3(data.max[0], data.max[1], data.max[2])
		factor = data.scale
		half = (high - low) * (0.5 * factor)
		middle = (high + low) * (0.5 * factor)
		var proxy := CollisionShape3D.new()
		proxy.position = middle
		if data.shape == "cylinder":
			var cylinder := CylinderShape3D.new()
			cylinder.radius = maxf(half.x, half.z)
			cylinder.height = half.y * 2
			proxy.shape = cylinder
		else:
			var box := BoxShape3D.new()
			box.size = half * 2
			proxy.shape = box
		add_child(proxy)
		mass = data.mass
		gravity_scale = data.gravity / ProjectSettings.get_setting("physics/3d/default_gravity", 9.8)
		linear_damp_mode = DAMP_MODE_REPLACE
		angular_damp_mode = DAMP_MODE_REPLACE
		linear_damp = 0.05
		angular_damp = 0.25 if data.shape == "box" else 0.7
		continuous_cd = mass < 3.0
		physics_material_override = PhysicsMaterial.new()
		physics_material_override.friction = data.friction
		physics_material_override.bounce = data.restitution
		max_contacts_reported = 3

	func restore() -> void:
		gone = false
		health = 2
		_quiet = 0.0
		_touching = false
		_speed = Vector3.ZERO
		_before = home
		_after = home
		freeze = true
		transform = home
		linear_velocity = Vector3.ZERO
		angular_velocity = Vector3.ZERO
		collision_layer = 8
		collision_mask = 1 | 2 | 4 | 8
		sleeping = true
		set_process(false)
		_place(home)

	func remove() -> void:
		gone = true
		sleeping = true
		set_process(false)
		collision_layer = 0
		collision_mask = 0
		# Keep the slot's location in the cluster's culling bounds.
		for pair in slots:
			pair[0].set_instance_transform(pair[1], Transform3D(Basis.from_scale(Vector3.ZERO), home.origin))
		if stamp >= 0:
			stamps.set_instance_custom_data(stamp, Color(0,0,0,0))

	func strike_prop(point: Vector3, impulse: Vector3, bullet: bool, sound: bool = false) -> void:
		if gone: return
		push(point, impulse, 5.0)
		if sound: get_parent().impact.emit("impact." + surface, -12.0, point)
		if bullet and explosive:
			health -= 1
			if health <= 0: get_parent().ignite(self, 0.0)

	func push(point: Vector3, impulse: Vector3, speed_limit: float) -> void:
		if freeze:
			freeze = false
			sleeping = false
		apply_impulse(impulse.limit_length(mass * speed_limit), point - global_position)

	# RigidBody3D only integrates awake bodies. Interpolate their visible slots
	# between physics ticks without touching the other 1,968 static instances.
	func _integrate_forces(state: PhysicsDirectBodyState3D) -> void:
		if gone: return
		if state.angular_velocity.length_squared() > 400:
			state.angular_velocity = state.angular_velocity.limit_length(20)
		_before = _after
		_after = state.transform
		if _before != _after:
			set_process(true)
		_quiet -= state.step
		var touching := state.get_contact_count() > 0
		if touching and not _touching and _quiet <= 0:
			var delta := state.linear_velocity - _speed
			var speed := delta.length()
			if speed > 0.9:
				_quiet = 0.09
				var db := linear_to_db(minf(1.1, speed / 7.0))
				get_parent().impact.emit(bounce, db, _after.origin - delta * (0.15 / speed))
		_touching = touching
		_speed = state.linear_velocity

	func _process(_dt: float) -> void:
		if gone: return
		if sleeping:
			_place(transform)
			set_process(false)
		elif transform.origin.y < -40:
			remove()
		else:
			_place(_before.interpolate_with(_after, Engine.get_physics_interpolation_fraction()))

	func _place(pose: Transform3D) -> void:
		var model := Transform3D(pose.basis.scaled(Vector3.ONE * factor), pose.origin)
		for pair in slots:
			pair[0].set_instance_transform(pair[1], model)
		if stamp < 0: return
		# Project the oriented box as in ContactShadows.place(). A lifted
		# barrel loses contact and a tipped barrel leaves a wider footprint.
		var b := pose.basis
		var side := b.x if absf(b.x.y) < 0.85 else b.z
		side.y = 0
		side = side.normalized()
		var forward := side.cross(Vector3.UP)
		var center := pose * middle
		var extent := b.transposed()
		var lift := center.y - (extent * Vector3.UP).abs().dot(half) - home.origin.y
		var opacity := 1.0 - smoothstep(0.01, 0.31, lift)
		var x := (extent * side).abs().dot(half)
		var z := (extent * forward).abs().dot(half)
		var curve := 0.98 if curved else 0.2
		var spread := 0.09 + 0.32 * minf(x,z) * curve + 0.18 * maxf(x,z)
		center.y = home.origin.y + 0.008
		var bounds := Basis(side * (x+spread), Vector3.UP, forward * (z+spread))
		stamps.set_instance_transform(stamp, Transform3D(bounds,center))
		stamps.set_instance_custom_data(stamp, Color(x,z,curve,0.54*opacity))

func setup(data: Array, groups: Array, contacts: MultiMesh) -> void:
	set_physics_process(false)
	for spec in data:
		var prop := Prop.new()
		prop.setup(spec, groups, contacts)
		add_child(prop)
		entries.append(prop)
	reset()

func reset() -> void:
	set_physics_process(false)
	burning.clear()
	for prop in entries:
		prop.restore()

func ignite(prop: Prop, seconds: float) -> void:
	if prop in burning or prop.gone: return
	prop.delay = seconds
	burning.append(prop)
	set_physics_process(true)

func _physics_process(dt: float) -> void:
	# A burst can add a new fuse. Start counting that one next tick.
	for i in range(burning.size()-1,-1,-1):
		var prop := burning[i]
		prop.delay -= dt
		if prop.delay > 0: continue
		burning.remove_at(i)
		if prop.gone: continue
		var center := prop.global_transform * prop.middle
		prop.remove()
		detonated.emit(center, BLAST)
	if burning.is_empty(): set_physics_process(false)

func exposure(at: Vector3, target: Vector3) -> float:
	var space := get_world_3d().direct_space_state
	for height in [0.25, 0.85]:
		var ray := PhysicsRayQueryParameters3D.create(at + Vector3.UP * height, target, 1)
		if space.intersect_ray(ray).is_empty():
			return 1.0 if height == 0.25 else 0.6
	return 0.08

func explode(at: Vector3, radius: float, impulse: float) -> void:
	# PhysicsSystem.explode uses a 30 kg reference mass and caps launch speed.
	for prop in entries:
		if prop.gone: continue
		if prop.explosive and prop.global_position.distance_to(at) < radius * 0.7:
			ignite(prop, FUSE)
		var center := prop.global_transform * prop.middle
		var distance := center.distance_to(at)
		if distance >= radius: continue
		var power := minf(impulse,30) * 30 * exposure(at,center) * pow(1 - distance/radius, 1.4)
		var direction := (center - at + Vector3.UP * (radius * 0.175)).normalized()
		prop.push(center - direction * 0.12 - Vector3.UP * 0.06, direction * power, 13.0)
