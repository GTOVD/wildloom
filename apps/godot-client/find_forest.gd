extends SceneTree

# Headless helper: prints tile coords of forest/grassland spots for the given
# seed so screenshot runs can frame interesting scenes. Not part of the game.

func _init() -> void:
	var seed_str := "wildloom"
	var forests: Array = []
	var grass: Array = []
	for gy in range(-100, 100, 2):
		for gx in range(-100, 100, 2):
			var t: String = WorldGen.terrain_at(seed_str, gx, gy)
			if t == "grass" or t == "tall_grass":
				var f: float = WorldGen.vnoise(float(gx) / 26.0, float(gy) / 26.0, 313)
				if f > 0.42:
					forests.append(Vector2i(gx, gy))
				elif f > 0.2:
					grass.append(Vector2i(gx, gy))
	forests.sort_custom(func(a, b): return a.length_squared() < b.length_squared())
	grass.sort_custom(func(a, b): return a.length_squared() < b.length_squared())
	print("FOREST count=", forests.size())
	for i in range(mini(12, forests.size())):
		print("FOREST ", forests[i].x, " ", forests[i].y)
	print("GRASS count=", grass.size())
	for i in range(mini(12, grass.size())):
		print("GRASS ", grass[i].x, " ", grass[i].y)
	quit()