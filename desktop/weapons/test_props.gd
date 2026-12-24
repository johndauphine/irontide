extends SceneTree
## godot --headless --path desktop --script res://weapons/test_props.gd
## Exercise the actual scene metadata, proxy hits, chain fuse and new deployment.

class Dummy extends CharacterBody3D:
	var damage := 0.0
	func hurt(amount: float, _source: Vector3) -> void:
		damage += amount

func _initialize() -> void:
	call_deferred("run")

func run() -> void:
	var harbour = load("res://world/saltworks.gd").new()
	root.add_child(harbour)
	harbour.build(false, 0)
	var props = harbour.props
	var player := Dummy.new()
	player.collision_layer = 4
	root.add_child(player)
	var camera := Camera3D.new()
	player.add_child(camera)
	var gun = load("res://weapons/arsenal.gd").new()
	camera.add_child(gun)
	gun.setup(player)
	gun.set_physics_process(false)
	gun.ordnance.props = props
	var events := []
	var sounds := []
	props.impact.connect(func(key: String, _db: float, _at: Vector3): sounds.append(key))
	props.detonated.connect(gun.ordnance.blast)
	props.detonated.connect(func(at: Vector3, _spec: Dictionary): events.append(at))
	var barrels: Array = props.entries.filter(func(p): return p.explosive)
	assert(props.entries.size() == 54 and barrels.size() == 7)
	var barrel = barrels[0]
	var other = barrels[1]
	var center: Vector3 = barrel.transform * barrel.middle
	player.position = center + Vector3.BACK * 1.5
	await physics_frame
	await physics_frame
	for p in props.entries:
		assert(p.sleeping and not p.is_processing())
	assert(not props.is_physics_processing())
	# The web map has no adjacent explosive pairs. Bring a second one
	# just inside the first barrel's chain radius for this check.
	other.position = barrel.position + Vector3.RIGHT * 2.4
	gun._trace(Vector3.FORWARD, true)
	assert(barrel.health == 2)
	gun._trace(Vector3.FORWARD, false)
	assert(barrel.health == 1 and sounds.has("impact.metal"))
	gun._trace(Vector3.FORWARD, false)
	assert(props.burning.size() == 1)
	for i in 3: await physics_frame
	assert(events.size() == 1 and player.damage > 0)
	assert(barrel.gone and barrel.collision_layer == 0)
	assert(not other.gone and props.burning.size() == 1)
	assert(other.linear_velocity.length() > 0.1)
	for i in 10: await physics_frame
	assert(events.size() == 2 and other.gone)
	props.reset()
	await physics_frame
	for p in props.entries:
		assert(p.transform.is_equal_approx(p.home) and p.health == 2 and p.collision_layer == 8)
	gun.ordnance.blast(center)
	assert(not barrel.gone and props.burning.has(barrel))
	for i in 10: await physics_frame
	assert(events.size() == 3 and barrel.gone)
	props.reset()
	var box = props.entries.filter(func(p): return p.mass < 2)[0]
	box.strike_prop(box.position + box.middle, Vector3.RIGHT * 100.0, true)
	for i in 4: await physics_frame
	assert(not box.sleeping and box.is_processing() and box.position.distance_to(box.home.origin) > 0.01)
	assert(box.linear_velocity.length() < 6.0)
	props.reset()
	print("Props OK: 54 sleeping instances, 7 explosive, melee, bullet, chain, frag, impulse and reset")
	quit()
