extends Node
## Play the existing clip bank with a bounded number of voices.
var groups: Dictionary
var enemy_guns: Dictionary
var streams := {}
var voices := []
var enabled := true
var ambient := 0.0
var gull := 4.0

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
