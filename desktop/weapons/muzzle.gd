extends Node2D
## First-person gas is launched in camera space, so recoil leaves it behind.
## Pool the existing flipbook sprites to keep automatic fire allocation-free.
const ROOT := "res://data/weapons/"
var pool: Array[Sprite2D] = []
var cursor := 0
var gas := []
var sparks := []
var flash: Array[Sprite2D] = []
var age := 1.0
var heat := 0.0
var strength := 1.0
var muzzle: Vector3
var direction: Vector3
var lens: float

func _ready() -> void:
	var material_gas := ShaderMaterial.new()
	material_gas.shader = preload("res://weapons/gas.gdshader")
	material_gas.set_shader_parameter("smoke_alpha", load(ROOT + "puff_alpha.webp"))
	for i in 26:
		var sprite := Sprite2D.new()
		sprite.texture = load(ROOT + "puff_main.webp")
		sprite.material = material_gas
		sprite.hframes = 8
		sprite.vframes = 4
		sprite.hide()
		add_child(sprite)
		pool.append(sprite)
	var additive := CanvasItemMaterial.new()
	additive.blend_mode = CanvasItemMaterial.BLEND_MODE_ADD
	for i in 3:
		var jet := Sprite2D.new()
		jet.texture = load(ROOT + "flash_main.webp")
		jet.hframes = 8
		jet.vframes = 2
		jet.material = additive
		add_child(jet)
		jet.hide()
		flash.append(jet)

func clear() -> void:
	heat = 0
	age = 1.0
	gas.clear()
	sparks.clear()
	for sprite in pool: sprite.hide()
	for jet in flash: jet.hide()
	queue_redraw()

func fire(tip: Vector3, aim: Vector3, power: float) -> void:
	muzzle = tip
	direction = aim
	age = 0.0
	sparks.clear()
	heat = minf(14, heat + 1.0)
	strength = power * randf_range(0.61,0.89)
	for i in flash.size():
		var jet := flash[i]
		jet.rotation = randf_range(0, TAU) if i == 0 else atan2(aim.x,aim.y) + PI
		jet.frame = randi_range(0,7) + (8 if i == 1 else 0)
		jet.modulate = Color(2.1,1.85,1.5,0.7 if i == 2 else 1.0)
	for i in 2:
		_emit(tip + aim * (0.05 + i * 0.12), aim * randf_range(0.8,2.2) + Vector3.UP * 0.25, power)
	for i in randi_range(2,5):
		var v := (direction + Vector3(randf_range(-0.35,0.35),randf_range(-0.35,0.35),0)).normalized()
		sparks.append([v * randf_range(5,15), randf_range(0.04,0.14)])

func _emit(origin: Vector3, speed: Vector3, power: float, thin := false) -> void:
	var sprite := pool[cursor]
	cursor = (cursor + 1) % pool.size()
	sprite.rotation = randf_range(0,TAU)
	sprite.flip_h = randf() > 0.5
	gas.append({"sprite":sprite, "origin":origin, "speed":speed, "time":0.0,
		"life":2.1 if thin else randf_range(0.35,0.65), "power":power,
		"opacity":0.18 if thin else randf_range(0.22,0.36), "spin":randf_range(-1,1),
		"growth":randf_range(0.16,0.30), "thin":thin})

func _screen(at: Vector3) -> Vector2:
	var c := get_viewport_rect().size * 0.5
	return c + Vector2(at.x,-at.y) * (c.y * lens / maxf(0.2,-at.z))

func tick(dt: float, projection: float) -> void:
	age += dt
	lens = projection
	if age > 0.22 and heat >= 4:
		_emit(muzzle,Vector3.UP*0.1,0.8,true)
		heat = 0
	heat = maxf(0,heat-dt*2.5)
	var unit := get_viewport_rect().size.y * 0.5 * lens / 128.0
	for i in flash.size():
		var jet := flash[i]
		jet.visible = age < 0.042
		if not jet.visible: continue
		var p := muzzle + direction * (0.048 * strength if i == 0 else 0.01)
		jet.position = _screen(p)
		jet.scale = Vector2.ONE * unit * (0.15 + age/0.042 * 0.05) * strength / maxf(0.2,-p.z)
	for i in range(gas.size()-1,-1,-1):
		var g: Dictionary = gas[i]
		var sprite: Sprite2D = g.sprite
		g.time += dt
		var u: float = g.time / g.life
		if u >= 1:
			sprite.hide()
			gas.remove_at(i)
			continue
		var travel: float = g.time if g.thin else (1-exp(-5*g.time))/5
		var p: Vector3 = g.origin + g.speed * travel
		var size: float = (0.05 + g.growth*pow(u,0.45))*g.power*unit/maxf(0.2,-p.z)
		sprite.visible = true
		sprite.position = _screen(p)
		sprite.frame = floori(31 * pow(u,0.8))
		sprite.rotation += g.spin * dt
		sprite.scale = Vector2(0.32,1.4)*size if g.thin else Vector2.ONE*size
		sprite.modulate.a = g.opacity * smoothstep(0.0,0.06,u) * (1-smoothstep(0.1,1.0,u))
	if not sparks.is_empty():
		queue_redraw()
		if age >= 0.14: sparks.clear()

func _draw() -> void:
	for spark in sparks:
		if age >= spark[1]: continue
		var v: Vector3 = spark[0]
		var head: Vector3 = muzzle + v * ((1-exp(-4*age))/4)
		draw_line(_screen(head),_screen(head-v*0.012),Color(1,0.68,0.23,1-age/spark[1]),1.2,true)
