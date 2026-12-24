extends Node3D
## Ragdoll.js provides the part geometry, mass ratios and joint limits. Build
## the joints in the actor's actual pose only after Soldier.js's hit reaction.

const Response := preload("res://enemies/responses.gd")
const Rig := preload("res://enemies/rig.gd")
const HIT := {"torso": 2, "head": 5, "armL": 7, "armR": 12, "legL": 16, "legR": 20}
const FOLLOW := [0, 0, 2, 2, 2, 5, 2, 7, 8, 8, 8, 2, 12, 13, 13, 13, 16, 17, 18, 18, 20, 21, 22, 22]

var response: Response
var settled := false
var age := 0.0
var _rig: Rig
var _specs: Array
var _bodies: Dictionary = {}
var _offsets: Array[Quaternion] = []
var _velocity := Vector3.ZERO
var _impulse := Vector3.ZERO
var _wound := Vector3.ZERO
var _part := 2
var _size := 1.0
var _still := 0.0
var _grip := 0.0
var _held := Transform3D.IDENTITY
var _loose: RigidBody3D
var _gun: Node3D
var _push := true

func start(rig: Rig, parts: Array, velocity: Vector3, direction: Vector3, damage: float, point: Vector3, zone: String, kind := "") -> void:
	top_level = true
	global_transform = Transform3D.IDENTITY
	_rig = rig
	_specs = parts
	_size = rig.body.global_basis.x.length()
	_velocity = velocity
	_impulse = direction.normalized() * clampf(damage * 0.9, 28, 150)
	_part = HIT.get(zone, 2)
	_wound = point
	if not kind.is_empty():
		var sample := Response.new()
		if sample.choose(rig, kind, velocity, direction.normalized(), damage, zone):
			response = sample
	rig.aim_point = null
	rig.reload = -1
	rig.velocity = velocity * 0.5
	rig.wish_aim = 0
	rig.wish_crouch = 0.35
	_gun = rig.gun_mesh

func _body(weight: float, velocity: Vector3) -> RigidBody3D:
	var body := RigidBody3D.new()
	body.mass = weight
	body.collision_layer = 0
	body.collision_mask = 1
	body.continuous_cd = true
	body.linear_damp = 0.15
	body.angular_damp = 1.6
	body.gravity_scale = 19.0 / float(ProjectSettings.get_setting("physics/3d/default_gravity"))
	body.linear_velocity = velocity
	body.physics_material_override = PhysicsMaterial.new()
	body.physics_material_override.friction = 0.9
	return body

func _collapse() -> void:
	for i in 54:
		var link: int = FOLLOW[i] if i < 24 else (8 if i < 39 else 13)
		_offsets.append(_rig.r[link].inverse() * _rig.r[i])
	_grip = randf_range(0.12, 0.37)
	_held = Transform3D(Basis(_rig.r[15]), _rig.p[15]).inverse() * Transform3D(Basis(_rig.gun_rotation), _rig.gun_position)
	if response:
		response.begin(_rig)
		_grip = (response.entry.released - Response.FIRST) / Response.RATE
		return
	for spec in _specs:
		var id := int(spec.id)
		var body := _body(spec.mass, _velocity * 0.90)
		_bodies[id] = body
		var basis := _rig.body.global_basis.orthonormalized() * Basis(_rig.r[id])
		body.transform = Transform3D(basis, _rig.body.to_global(_rig.p[id]))
		var start_point := Rig._vec(spec.from) * _size
		var end_point := Rig._vec(spec.to) * _size
		var shape := CapsuleShape3D.new()
		shape.radius = spec.radius * _size
		shape.height = start_point.distance_to(end_point) + 2 * shape.radius
		var collision := CollisionShape3D.new()
		collision.shape = shape
		collision.position = (start_point + end_point) * 0.5
		collision.quaternion = Quaternion(Vector3.UP, start_point.direction_to(end_point))
		body.add_child(collision)
		add_child(body)
		if spec.parent >= 0:
			_join(_bodies[int(spec.parent)], body, basis * start_point.direction_to(end_point), spec)

func _join(parent: RigidBody3D, body: RigidBody3D, direction: Vector3, spec: Dictionary) -> void:
	var joint: Joint3D
	if spec.has("hinge"):
		var segment := parent.global_position.direction_to(body.global_position)
		var axis := segment.cross(direction)
		if axis.length() <= 0.2:
			axis = _rig.body.global_basis.x.normalized().slide(segment)
			if spec.id >= 16:
				axis = -axis
		var hinge := HingeJoint3D.new()
		var bend := segment.angle_to(direction)
		hinge.quaternion = Quaternion(Vector3.BACK, axis.normalized())
		hinge.set_flag(HingeJoint3D.FLAG_USE_LIMIT, true)
		hinge.set_param(HingeJoint3D.PARAM_LIMIT_LOWER, -bend)
		hinge.set_param(HingeJoint3D.PARAM_LIMIT_UPPER, maxf(0, spec.hinge - bend))
		joint = hinge
	else:
		var ball := ConeTwistJoint3D.new()
		ball.quaternion = Quaternion(Vector3.RIGHT, direction.normalized())
		ball.set_param(ConeTwistJoint3D.PARAM_SWING_SPAN, spec.swing)
		ball.set_param(ConeTwistJoint3D.PARAM_TWIST_SPAN, spec.twist)
		joint = ball
	joint.position = body.global_position
	add_child(joint)
	joint.node_a = joint.get_path_to(parent)
	joint.node_b = joint.get_path_to(body)

func _drop() -> void:
	_loose = _body(3.5, _velocity * 0.6 + _impulse * 0.008 + Vector3.DOWN * 0.4)
	_loose.linear_damp = 0.05
	_loose.angular_damp = 0.25
	_loose.angular_velocity = Vector3(randf_range(-2, 2), randf_range(-2, 2), randf_range(-2, 2))
	_loose.transform = _gun.global_transform.orthonormalized()
	var bounds: AABB = _gun.get_aabb() if _gun is MeshInstance3D else AABB(Vector3(-0.035, -0.10, -0.50), Vector3(0.07, 0.20, 0.76))
	var shape := BoxShape3D.new()
	shape.size = bounds.size * _size
	var collider := CollisionShape3D.new()
	collider.position = bounds.get_center() * _size
	collider.shape = shape
	_loose.add_child(collider)
	add_child(_loose)
	var box := _gun.global_transform * bounds
	var at := box.get_center()
	at.y = box.position.y + 0.55
	var floor_hit := get_world_3d().direct_space_state.intersect_ray(
		PhysicsRayQueryParameters3D.create(at, at + Vector3.DOWN * 0.57, 1))
	if not floor_hit.is_empty():
		_loose.position.y += maxf(0, floor_hit.position.y + 0.006 - box.position.y)

func _pose(pelvis: Vector3, dt: float) -> void:
	_rig.position = pelvis - Vector3.UP * _size * 0.5
	_rig.hip_yaw = 0
	_rig.p[0] = Vector3.UP * 0.5
	for i in 54:
		var link: int = FOLLOW[i] if i < 24 else (8 if i < 39 else 13)
		if i != link:
			_rig.r[i] = _rig.r[link] * _offsets[i]
	_rig.r[1] = _rig.r[0].slerp(_rig.r[2], 0.5)
	_rig._forward(1, 54)
	if _grip > 0:
		var carried := Transform3D(Basis(_rig.r[15]), _rig.p[15]) * _held
		_rig.gun_position = carried.origin
		_rig.gun_rotation = carried.basis.get_rotation_quaternion()
		_rig.magazine_in_hand = false
		_grip -= dt
	_rig.present()

func _replay(dt: float) -> void:
	var frame := roundi(age * Response.RATE)
	_pose(response.apply(_rig, frame), dt)
	_grip = maxf(0.0, response.entry.released - frame) / Response.RATE
	if _grip <= 0 and _gun:
		_gun.global_transform = response.gun(frame).scaled_local(Vector3.ONE * _size)
		if _rig.mag_mesh:
			_rig.mag_mesh.hide()
	settled = frame >= response.entry.settled
	if frame >= Response.FIRST + response.entry.frames - 1:
		set_physics_process(false)

func _physics_process(dt: float) -> void:
	age += dt
	if response and not _offsets.is_empty():
		_replay(dt)
		return
	if _bodies.is_empty():
		_rig.update(dt)
		if age >= 0.09:
			_collapse()
		return
	# Wait one physics step for Godot to derive the new capsules' inertia.
	# Applying an off-centre impulse earlier can launch a body through the map.
	if _push:
		_push = false
		var struck: RigidBody3D = _bodies[_part]
		struck.apply_impulse(_impulse.limit_length(struck.mass * 14), _wound - struck.global_position)
		if _part != 5:
			_bodies[0].apply_central_impulse(_impulse * 0.35)
	var fastest := 0.0
	var calm := clampf((age - 1.2) / 3.0, 0, 1)
	for body: RigidBody3D in _bodies.values():
		var speed := body.linear_velocity.length_squared()
		var spin := body.angular_velocity.length_squared()
		fastest = maxf(fastest, maxf(speed, spin * 0.02))
		if speed > 196:
			body.linear_velocity = body.linear_velocity.limit_length(14)
		if spin > 256:
			body.angular_velocity = body.angular_velocity.limit_length(16)
		if speed < 1 and calm > 0 and not body.sleeping:
			body.angular_damp = 1.6 + calm * 10
			body.linear_damp = 0.15 + calm * 4
	for key in _bodies:
		_rig.r[key] = _bodies[key].quaternion
	_pose(_bodies[0].global_position, dt)
	if _grip <= 0 and _gun:
		if not _loose:
			_drop()
		_gun.global_transform = _loose.global_transform.scaled_local(Vector3.ONE * _size)
		if _rig.mag_mesh:
			_rig.mag_mesh.hide()
	# A tiny persistent flutter at a constrained wrist must not keep all 13
	# bodies awake. Once the torso and head have settled, allow them to sleep.
	var quiet := fastest < (0.23 if age > 7 else 0.0144)
	if age > 2.0:
		quiet = true
		for key in [0, 2, 5]:
			if _bodies[key].linear_velocity.length_squared() > 0.03 or _bodies[key].angular_velocity.length_squared() > 0.8:
				quiet = false
	_still = _still + dt if quiet else 0.0
	if _still > 0.4 or age >= 12 or _rig.position.y < -12:
		settled = true
		set_physics_process(false)
		for node in get_children():
			node.queue_free()
		_bodies.clear()
