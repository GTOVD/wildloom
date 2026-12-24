extends SceneTree

func _init() -> void:
	var seed := "io-arena"
	var best := []
	var hist := {}
	for gy in range(-80, 80):
		for gx in range(-80, 80):
			var t: String = WorldGen.terrain_at(seed, gx, gy)
			if t != "grass" and t != "tall_grass":
				continue
			var f: float = WorldGen.vnoise(float(gx) / 26.0, float(gy) / 26.0, 313)
			best.append([f, gx, gy, t])
			var b := int(f * 10.0)
			hist[b] = hist.get(b, 0) + 1
	best.sort_custom(func(a, b): return a[0] > b[0])
	print("Top forest-on-land candidates:")
	for i in range(mini(10, best.size())):
		var e = best[i]
		print("  f=%.3f  (%d,%d)  %s" % [e[0], int(e[1]), int(e[2]), String(e[3])])
	var ks := hist.keys()
	ks.sort()
	print("Forest-noise histogram on land (value = bin/10):")
	for k in ks:
		print("  %.1f : %d" % [float(k) / 10.0, int(hist[k])])
	quit()