extends SceneTree

func _initialize() -> void:
	var output := "build-next" if "build-next" in OS.get_cmdline_user_args() else "build"
	var file := FileAccess.open("res://"+output+"/credits/Godot.txt", FileAccess.WRITE)
	if not file:
		quit(1)
		return
	file.store_line("Godot Engine " + Engine.get_version_info().string)
	file.store_line(Engine.get_license_text())
	for credit in Engine.get_copyright_info():
		file.store_line("\n" + credit.name)
		for part in credit.parts:
			file.store_line("\n".join(part.copyright))
			file.store_line(part.license)
	for key in Engine.get_license_info():
		file.store_line("\n" + key)
		file.store_line(Engine.get_license_info()[key])
	file.close()
	quit()
