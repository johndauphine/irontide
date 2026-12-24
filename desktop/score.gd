extends RefCounted
## Statistics, scoring and streaks, as src/game/ScoreKeeper.js keeps them.
signal scored(points: int, reason: String)

const CHAIN_SECONDS := 4.0
const CHAINS := {2: ["Double kill", 50], 3: ["Triple kill", 100], 4: ["Four at once", 150]}
const STREAKS := {5: 150, 10: 300, 15: 500, 20: 750, 30: 1000}
const BLASTS := ["grenade", "explosion", "barrel", "charge"]
## Everything a checkpoint returns to. Deaths are kept.
const SAVED := ["score", "kills", "heads", "shots", "hits", "damage", "best"]

var values: Dictionary
var factor := 1.0
var score := 0
var kills := 0
var heads := 0
var shots := 0
var hits := 0
var damage := 0.0
var streak := 0
var best := 0
var deaths := 0
var _chain := 0
var _last_kill := -99.0

func reset(mission_values: Dictionary, difficulty: float) -> void:
	values = mission_values
	factor = difficulty
	for key in SAVED:
		set(key, 0)
	deaths = 0
	_break_streak()

func snapshot() -> Dictionary:
	var saved := {}
	for key in SAVED:
		saved[key] = get(key)
	return saved

func restore(saved: Dictionary) -> void:
	for key in saved:
		set(key, saved[key])
	_break_streak()

func _break_streak() -> void:
	streak = 0
	_chain = 0
	_last_kill = -99.0

func died() -> void:
	deaths += 1
	streak = 0

func fired(landed: bool) -> void:
	shots += 1
	hits += int(landed)

func accuracy() -> float:
	return minf(1.0, float(hits) / shots) if shots else 0.0

func award(points: float, reason: String) -> void:
	var value := roundi(points * factor / 5.0) * 5
	score += value
	scored.emit(value, reason)

func kill(kind: String, headshot: bool, cause: String, distance: float, elapsed: float) -> void:
	kills += 1
	streak += 1
	best = maxi(best, streak)
	_chain = _chain + 1 if elapsed - _last_kill < CHAIN_SECONDS else 1
	_last_kill = elapsed
	award(values.kill + (values[kind] if kind in ["heavy", "marksman"] else 0), "Hostile down")
	if headshot:
		heads += 1
		award(values.headshot, "Headshot")
	match cause:
		"grenade", "explosion": award(values.grenade, "Grenade")
		"barrel": award(values.barrel, "Barrel")
		"melee": award(values.melee, "Melee")
	if cause not in BLASTS and distance > values.longShotMetres:
		award(values.longShot, "Long shot")
	if _chain > 1:
		var chain: Array = CHAINS[mini(4, _chain)]
		award(chain[1], chain[0])
	if STREAKS.has(streak):
		award(STREAKS[streak], "%d without dying" % streak)
