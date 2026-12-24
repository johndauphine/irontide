extends Node
## The layered music of src/audio/Music.js. Every layer starts on the same sample
## and has the same length, so the intensity of a fight only moves their volumes.
const LAYERS := ["drone","tension","pulse","drums","drive"]
const STINGS := ["wave","objective","complete","dead","won"]
## Seconds that a sting keeps the next one of its kind away.
const REST := {"wave":5.0,"objective":6.0,"complete":4.0}
## Quieter than this, a layer counts as silent.
const SILENCE := 0.0013
const STING_GAIN := 0.8

var player := AudioStreamPlayer.new()
var stinger := AudioStreamPlayer.new()
var layers := AudioStreamSynchronized.new()
var stings := {}
var levels: Array[float] = []
var intensity := 0.0
var _rest := {}

func setup(bus: StringName) -> void:
	# The pause page and the menus keep their music.
	process_mode = Node.PROCESS_MODE_ALWAYS
	layers.stream_count = LAYERS.size()
	for i in LAYERS.size():
		var clip: AudioStreamWAV = load("res://data/audio/music.%s.wav" % LAYERS[i])
		clip.loop_mode = AudioStreamWAV.LOOP_FORWARD
		clip.loop_begin = 0
		clip.loop_end = roundi(clip.get_length()*clip.mix_rate)
		layers.set_sync_stream(i,clip)
		layers.set_sync_stream_volume(i,linear_to_db(SILENCE))
		levels.append(0.0)
	for key in STINGS:
		stings[key] = load("res://data/audio/sting.%s.wav" % key)
	player.stream = layers
	for node in [player,stinger]:
		node.bus = bus
		add_child(node)
	stinger.volume_db = linear_to_db(STING_GAIN)
	player.play()

## Volume of a layer at an intensity from 0 (silence) to 1 (a full fight).
static func curve(layer: String, at: float) -> float:
	match layer:
		"drone": return 0.62*smoothstep(0.0,0.12,at)*(1.0-0.3*smoothstep(0.6,1.0,at))
		"tension": return 0.55*smoothstep(0.22,0.6,at)
		"pulse": return 0.6*smoothstep(0.3,0.5,at)
		"drums": return 0.85*smoothstep(0.42,0.66,at)
		_: return 0.7*smoothstep(0.6,0.88,at)

func sting(key: String) -> void:
	if not stings.has(key) or _rest.get(key,0.0) > 0:
		return
	_rest[key] = REST.get(key,0.0)
	if key == "wave":
		# A new wave also names a new objective. One sting covers both.
		_rest["objective"] = REST["objective"]
	stinger.stream = stings[key]
	stinger.play()

func _process(dt: float) -> void:
	for key in _rest:
		_rest[key] -= dt
	for i in LAYERS.size():
		var goal := curve(LAYERS[i],intensity)
		# A fight arrives quickly and leaves slowly.
		var seconds := 0.9 if goal > levels[i] else 2.6
		levels[i] += (goal-levels[i])*(1.0-exp(-dt/seconds))
		layers.set_sync_stream_volume(i,linear_to_db(maxf(SILENCE,levels[i])))
