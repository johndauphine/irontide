extends SceneTree

func _initialize() -> void:
	var data: Dictionary = JSON.parse_string(FileAccess.get_file_as_string("res://data/game.json"))
	var trace: Array = JSON.parse_string(FileAccess.get_file_as_string("res://.tools/camera-trace.json"))
	var failed := false
	for sequence in trace:
		var rig = preload("res://camera_motion.gd").new()
		rig.reset(data)
		var worst := Vector3.ZERO
		for sample in sequence.frames:
			var v: Dictionary = sample.inputs
			v.feet = Vector3(-13.35,0,13.25)
			v.velocity = Vector3(v.speed*0.6,0,-v.speed*0.8)
			for event in sample.events:
				match event:
					"land": rig.land(6.25)
					"shot":
						rig.recoil(0.032,-0.008)
						rig.impulse(0.05,0.10)
					"absorb": rig.absorb(0,-0.019)
					"damage": rig.damage(23,Vector3(-6,1,4),v.feet,-1.536)
					"die":
						rig.death = 0.0001
						rig.death_side = -1
			v.yaw = -1.536+rig.springs.yaw.value
			v.pitch = rig.springs.pitch.value
			rig.advance(1.0/sequence.rate,v)
			var a: Array = sample.expected
			worst.x = maxf(worst.x,rig.location.distance_to(Vector3(a[0],a[1],a[2])))
			worst.y = maxf(worst.y,rig.angles.distance_to(Vector3(a[3],a[4],a[5])))
			worst.z = maxf(worst.z,absf(rig.fov-a[6]))
		print("CameraRig %d Hz, %d frames: largest errors %.8f m, %.8f rad, %.8f degrees FOV" % [sequence.rate,sequence.frames.size(),worst.x,worst.y,worst.z])
		failed = failed or worst.x > 0.00002 or worst.y > 0.00002 or worst.z > 0.00002
	quit(1 if failed else 0)
