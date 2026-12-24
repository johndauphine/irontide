extends RefCounted
## Mirrors CameraRig.js in metres, seconds and radians. Spring rates come from
## the live web rig. The test in tools/check-camera.gd checks complete traces.

class Spring:
	var rate: float
	var value: float
	var velocity := 0.0
	func _init(hz: float, initial: float) -> void:
		rate = hz
		value = initial
	func advance(target: float, dt: float) -> float:
		var offset := value - target
		var drive := (velocity + rate * offset) * dt
		var decay := exp(-rate*dt)
		value = target + (offset + drive)*decay
		velocity = (velocity - rate * drive)*decay
		return value
	func kick(amount: float) -> void:
		velocity += amount * exp(1.0) * rate

var springs := {}
var shakes := []
var time := 0.0
var target := Vector2.ZERO
var idle := 1.0
var bob_size := -1.0
var death := 0.0
var death_side := 1
var eye := Vector3.ZERO
var location := Vector3.ZERO
var angles := Vector3.ZERO
var fov := 80.0
var shake := 0.0
var side_goal := 0.0
var up_goal := 0.0
var lean_age := 0.0
var c: Dictionary
var move: Dictionary

func reset(tuning: Dictionary) -> void:
	c = tuning.CAMERA
	move = tuning.MOVE
	for key in tuning.springs:
		var params: Array = tuning.springs[key]
		springs[key] = Spring.new(params[0],params[1])
	target = Vector2.ZERO
	side_goal = 0
	up_goal = 0
	lean_age = 0
	bob_size = -1
	death = 0
	idle = 1
	shakes.clear()

func recoil(up: float, yaw: float) -> void:
	target.x = minf(target.x+up,0.35)
	target.y = clampf(target.y+yaw,-0.2,0.2)
	idle = 0

func absorb(axis: int, amount: float) -> float:
	if target[axis]*amount >= 0:
		return amount
	var stored := signf(amount) * minf(absf(amount),absf(target[axis]))
	target[axis] += stored
	var spring: Spring = springs.pitch if axis == 0 else springs.yaw
	spring.value += stored
	return amount-stored

func impulse(strength: float, duration: float) -> void:
	if duration <= 0 or strength <= 0:
		return
	var item := Vector3(minf(strength,1),duration,duration)
	if shakes.size() < 8:
		shakes.append(item)
		return
	var weakest := 0
	for i in range(1,8):
		if _level(shakes[i]) < _level(shakes[weakest]):
			weakest = i
	shakes[weakest] = item

func _level(item: Vector3) -> float:
	return item.x*maxf(0,item.y)/item.z

func damage(amount: float, from: Vector3, feet: Vector3, yaw: float) -> void:
	var strength := clampf(amount/40,0.25,1)
	var direction := (from-feet).slide(Vector3.UP)
	var side := 0.0
	var front := 1.0
	if direction.length_squared() > 0.0001:
		direction = direction.normalized().rotated(Vector3.UP,-yaw)
		side = direction.x
		front = -direction.z
	springs.kickPitch.kick(front*strength*0.03)
	springs.kickRoll.kick(side*strength*0.045)
	springs.kickYaw.kick(side*strength*0.012)
	impulse(0.25 + strength*0.25,0.25)

func land(impact: float) -> void:
	var strength := minf(impact/14,1)
	springs.dip.kick(-0.02-strength*0.2)
	springs.dipPitch.kick(-0.004-strength*0.05)

func _noise(t: float, n: int) -> float:
	return 0.6*sin(t*1.7+n*12.9)+0.4*sin(t*2.9+n*78.2)*cos(t*0.83+n*3.7)

func advance(dt: float, v: Dictionary, probe := Callable()) -> void:
	var ads: float = v.ads
	var comfort: float = v.comfort
	var yaw: float = v.yaw
	var right := Vector3(cos(yaw),0,-sin(yaw))
	var s := springs
	time += dt
	idle += dt
	target *= exp(-dt*(7.5 if idle > 0.09 else 1.2))
	s.pitch.advance(target.x,dt)
	s.yaw.advance(target.y,dt)
	s.height.advance(move.eye.crouch if v.mantling else move.eye[v.stance],dt)
	s.dip.advance(0,dt)
	s.dipPitch.advance(0,dt)
	eye = v.feet + Vector3.UP * (s.height.value+v.step_offset)
	lean_age += dt
	if v.alive:
		if ads < 0.5 or not v.grounded or v.speed > 2.2 or v.stance == "slide":
			side_goal = 0
			up_goal = 0
		elif lean_age >= 0.08 and probe.is_valid():
			lean_age = 0
			var lean: Vector2 = probe.call(eye,right)
			side_goal = lean.x
			up_goal = lean.y
	s.leanSide.advance(side_goal*ads,dt)
	s.leanUp.advance(up_goal*ads,dt)
	eye += right*s.leanSide.value*c.lean.side + Vector3.UP*s.leanUp.value*c.lean.up
	var moving := minf(v.speed/move.speed.walk,1) if v.grounded and v.stance != "slide" and not v.mantling else 0.0
	s.bobWeight.advance(moving,dt)
	var size: float = c.bob.sprint if v.sprinting else (c.bob.crouch if v.stance == "crouch" else c.bob.walk)
	bob_size = size if bob_size < 0 else lerpf(bob_size,size,1-exp(-8*dt))
	var bob: float = s.bobWeight.value*bob_size*comfort*(1-ads*0.85)
	var lift := -cos(v.phase*TAU)*bob
	var sway := sin(v.phase*PI)*bob*0.7
	var tilt: float = -clampf(v.velocity.dot(right)/move.speed.walk,-1,1)*c.strafeRoll*(1-ads*0.7)
	if v.stance == "slide":
		tilt += c.slideRoll
	if v.mantling:
		tilt -= 0.035*sin(PI*v.climb)
	s.roll.advance(tilt*comfort-s.leanSide.value*c.lean.roll,dt)
	for spring in [s.kickPitch,s.kickRoll,s.kickYaw]:
		spring.advance(0,dt)
	var power := 0.0
	for i in range(shakes.size()-1,-1,-1):
		var item: Vector3 = shakes[i]
		power += pow(_level(item),2)
		item.y -= dt
		if item.y <= 0:
			shakes.remove_at(i)
		else:
			shakes[i] = item
	power = minf(1,power)
	shake = sqrt(power)
	var t := time*17
	var pitch: float = v.pitch+s.dipPitch.value*comfort+s.kickPitch.value+power*c.shake.pitch*_noise(t,1)+lift*0.09
	var turn: float = yaw+s.kickYaw.value+power*c.shake.yaw*_noise(t,2)
	var roll: float = s.roll.value+s.kickRoll.value+power*c.shake.roll*_noise(t,3)-sway*(0.35 if v.sprinting else 0.2)
	location = eye + Vector3.UP*(s.dip.value*comfort+lift+power*c.shake.move*_noise(t,4))
	location += right*(sway+power*c.shake.move*_noise(t,5))
	if not v.alive and not v.third:
		death = minf(death+dt/0.85,1)
		var fall := pow(death,2.2)*(1+0.12*sin(death*PI))
		location.y = lerpf(location.y,v.feet.y+0.24,fall)
		location -= right*death_side*0.2*fall
		roll += death_side*1.05*fall
		pitch = lerpf(pitch,0.12,fall)
	angles = Vector3(clampf(pitch,-1.56,1.56),turn,roll)
	var wide: float = c.slideFov if v.stance == "slide" else (c.tacticalFov if v.tactical else (c.sprintFov if v.sprinting else 1.0))
	s.zoom.advance(1+(wide-1)*(1-ads),dt)
	var vertical: float = tan(deg_to_rad(v.fov)*0.5)*(9.0/16.0)*s.zoom.value/lerpf(1,v.zoom,ads)
	var next_fov := rad_to_deg(atan(vertical))*2
	if absf(next_fov-fov) >= 0.005:
		fov = next_fov
