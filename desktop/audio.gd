extends Node
## Play the existing clip bank with a bounded number of voices.
const MUSIC := preload("res://music.gd")
## Below this share of health a heartbeat is heard, as in the browser game.
const LOW_HEALTH := 0.38
## Music intensity outside a fight.
const STATE_MUSIC := {"menu":0.15,"dead":0.05,"won":0.3}
var groups: Dictionary
var enemy_guns: Dictionary
var streams := {}
var voices := []
var enabled := true
var ambient := 0.0
var gull := 4.0
var music
var _heart := 0.0
var _hurt := 0.0
var _volumes := Vector3(0.8,1.0,0.5)

func setup(data: Dictionary) -> void:
	# The headless driver has no real-time mixer. Never queue clips against a
	# stationary playback clock during accelerated mission checks.
	enabled = DisplayServer.get_name() != "headless"
	set_process(enabled)
	groups = data.sounds
	enemy_guns = data.ENEMY_GUNS
	for clips in groups.values():
		var file: String = clips[0][0]
		if not streams.has(file):
			streams[file] = load("res://data/audio/" + file)
	if not enabled:
		return
	for id in ["Effects","Music"]:
		if AudioServer.get_bus_index(id) < 0:
			AudioServer.add_bus()
			AudioServer.set_bus_name(AudioServer.bus_count-1,id)
	set_volumes(_volumes.x,_volumes.y,_volumes.z)
	music = MUSIC.new()
	add_child(music)
	music.setup(&"Music")

## Volumes from the settings page, each from 0 to 1.
func set_volumes(master: float, effects: float, music_volume: float) -> void:
	_volumes = Vector3(master,effects,music_volume)
	# Sliders follow the ear: half way sounds half as loud. Music is unity at its default of one half.
	_level("Master",master*master)
	_level("Effects",effects*effects)
	_level("Music",music_volume*music_volume*4.0*0.5)

func _level(bus: String, gain: float) -> void:
	var index := AudioServer.get_bus_index(bus)
	if index >= 0:
		AudioServer.set_bus_volume_db(index,linear_to_db(maxf(0.0001,gain)))

## A moment of the mission: "wave", "objective" or "complete".
func turn(moment: String) -> void:
	if music:
		music.sting(moment)

func state_changed(state: String) -> void:
	if not music:
		return
	if STATE_MUSIC.has(state):
		music.intensity = STATE_MUSIC[state]
	if state in ["dead","won"]:
		music.sting(state)

## Music follows the fight, and a badly hurt player hears the heart.
func follow(tension: float, health: float, dt: float) -> void:
	if not music:
		return
	music.intensity = tension
	_hurt = maxf(0.0,_hurt-dt)
	var low := clampf((LOW_HEALTH-health)/(LOW_HEALTH-0.08),0.0,1.0)
	_heart = 0.0 if low < 0.03 else _heart-dt
	if low >= 0.03 and _heart <= 0:
		_heart = 0.95-0.4*low
		play("heart",linear_to_db(0.55*(0.45+0.55*low)))

func hurt(amount: float, _from := Vector3.ZERO) -> void:
	play("hurtflesh",linear_to_db(0.6*minf(1.2,0.5+amount/40.0)))
	if _hurt <= 0:
		_hurt = 0.55
		play("hurt",linear_to_db(0.42*minf(1.2,0.6+amount/50.0)))

## A soldier's voice as they fall. A shot to the head leaves no time for one.
func fell(_kind: String, at: Vector3, headshot: bool) -> void:
	if not headshot and randf() < 0.8:
		play("death",-5,at+Vector3.UP*1.5)

func play(key: String, db := -8.0, at := Vector3.INF) -> void:
	if not enabled or not groups.has(key) or voices.size() >= 32:
		return
	var clip: Array = groups[key].pick_random()
	var node
	if at == Vector3.INF:
		node = AudioStreamPlayer.new()
		add_child(node)
	else:
		node = AudioStreamPlayer3D.new()
		add_child(node)
		node.global_position = at
		node.unit_size = 7.0
		node.max_distance = 90
	node.bus = &"Effects"
	node.stream = streams[clip[0]]
	node.volume_db = db
	node.play(clip[1])
	voices.append([node, float(clip[1])+float(clip[2])-0.012])

func stop() -> void:
	for voice in voices:
		voice[0].stop()
		voice[0].queue_free()
	voices.clear()
	ambient = 0.0
	gull = 4.0

func _process(dt: float) -> void:
	for i in range(voices.size()-1,-1,-1):
		var node = voices[i][0]
		if not node.playing or node.get_playback_position() >= voices[i][1]:
			node.stop()
			node.queue_free()
			voices.remove_at(i)
	ambient -= dt
	if ambient <= 0:
		play("bed.wind",-20)
		play("bed.sea",-21)
		ambient = 19.8
	gull -= dt
	if gull <= 0:
		play("gull",-23)
		gull = randf_range(19,35)

func step(surface: String) -> void:
	var key := "step." + surface
	play(key if groups.has(key) else "step.concrete",-15)

func hostile(kind: String, at: Vector3) -> void:
	play("near." + enemy_guns[kind],-7,at)

func effect(key: String, at: Vector3) -> void:
	match key:
		"blast": play("blast.near",-3,at)
		"reload": play("magout.long",-7)
		"grenade": play("pin",-6)
		"melee": play("melee")
		"impact": play("impact.concrete",-12,at)
		_:
			if groups.has(key):
				play(key,-7)
				return
			play("shot." + key,-5)
			play("tail." + key,-15)
