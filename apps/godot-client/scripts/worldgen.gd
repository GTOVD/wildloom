# Wildloom worldgen port (GDScript) — mirrors packages/worldgen/src/index.ts:
# elevation/moisture/temperature fields + ridged rivers + coastal beach pass,
# with the same ordered rule cascade. Deterministic from a string seed.
class_name WorldGen
extends RefCounted

const BIOME_TERRAIN := {
	"ancient_rainforest": "tall_grass",
	"deep_ocean_trench": "water",
	"tundra_shelf": "snow",
	"prismatic_salt_flat": "sand",
	"neutral_arena": "grass",
	"volcanic_rift": "volcanic",
	"magma_chamber": "volcanic",
	"crystalline_cavern": "crystal",
	"thunderhead_storm": "storm",
	"near_vacuum_expanse": "void",
}

static func fnv(s: String) -> int:
	var h: int = 2166136261
	for i in s.length():
		h = (h ^ s.unicode_at(i)) * 16777619
		h = h & 0xFFFFFFFF
	return h

static func hash2(x: int, y: int, seed: int) -> float:
	var h: int = (x * 374761393) + (y * 668265263) + (seed * 2246822519)
	h = int((h ^ (h >> 13)) * 1274126177)
	h = h ^ (h >> 16)
	return float(h & 0xFFFFFF) / float(0xFFFFFF)

static func vnoise(x: float, y: float, seed: int) -> float:
	var xi := floori(x)
	var yi := floori(y)
	var xf := x - float(xi)
	var yf := y - float(yi)
	var sx := xf * xf * (3.0 - 2.0 * xf)
	var sy := yf * yf * (3.0 - 2.0 * yf)
	var n00 := hash2(xi, yi, seed)
	var n10 := hash2(xi + 1, yi, seed)
	var n01 := hash2(xi, yi + 1, seed)
	var n11 := hash2(xi + 1, yi + 1, seed)
	var a := n00 + (n10 - n00) * sx
	var b := n01 + (n11 - n01) * sx
	# Center to [-1, 1] like the TS simplex fields — the rule cascade's negative
	# thresholds (ocean basins, cold tundra, dry desert) never fire on [0, 1].
	return (a + (b - a) * sy) * 2.0 - 1.0

static func fbm(x: float, y: float, seed: int, scale: float, oct: int, pers: float) -> float:
	var total := 0.0
	var freq := scale
	var amp := 1.0
	var maxv := 0.0
	for i in oct:
		total += vnoise(x * freq, y * freq, seed) * amp
		maxv += amp
		amp *= pers
		freq *= 2.0
	return total / maxv

static func sample(seed_str: String, x: int, y: int) -> Dictionary:
	var seed := fnv(seed_str)
	# Domain warp so biome borders curve and interlock.
	var wx := float(x) + 40.0 * fbm(float(x), float(y), seed + 11, 1.0 / 220.0, 2, 0.5)
	var wy := float(y) + 40.0 * fbm(float(x), float(y), seed + 12, 1.0 / 220.0, 2, 0.5)
	var e := clampf(fbm(wx, wy, seed + 1, 1.0 / 170.0, 3, 0.5), -1.0, 1.0)
	var m := clampf(fbm(wx, wy, seed + 2, 1.0 / 140.0, 2, 0.5), -1.0, 1.0)
	var t := clampf(fbm(wx, wy, seed + 3, 1.0 / 260.0, 2, 0.5), -1.0, 1.0)
	var rn := fbm(wx, wy, seed + 4, 1.0 / 130.0, 2, 0.5)
	var r := clampf(1.0 - abs(rn) * 4.0, 0.0, 1.0)
	return {"e": e, "m": m, "t": t, "r": r}

# Ordered rule cascade — rivers/oceans win; mountains sort by temperature and
# moisture; lowlands sort into desert, tundra, rainforest or grassland.
static func assign(s: Dictionary) -> String:
	var e: float = s["e"]
	var m: float = s["m"]
	var t: float = s["t"]
	if s["r"] > 0.55:
		return "deep_ocean_trench"
	if e < -0.38:
		return "deep_ocean_trench"
	if e < -0.24:
		return "prismatic_salt_flat"
	if e > 0.74:
		return "near_vacuum_expanse"
	if e > 0.5:
		if t < -0.2:
			return "tundra_shelf"
		if m > 0.45:
			return "crystalline_cavern"
		if t > 0.3 and m < -0.1:
			return "magma_chamber"
		if t > 0.15 and m < 0.0:
			return "volcanic_rift"
		return "thunderhead_storm"
	if e > 0.25:
		if t > 0.25 and m < -0.25:
			return "volcanic_rift"
		return "neutral_arena"
	if t < -0.45:
		return "tundra_shelf"
	if m < -0.4 and t > 0.05:
		return "prismatic_salt_flat"
	if m > 0.35:
		return "ancient_rainforest"
	return "neutral_arena"

static func terrain_at(seed_str: String, x: int, y: int) -> String:
	var primary := assign(sample(seed_str, x, y))
	# Coastal pass: land hugging water becomes beach sand.
	if primary != "deep_ocean_trench":
		var beach := false
		for dy in range(-2, 3):
			for dx in range(-2, 3):
				if dx == 0 and dy == 0:
					continue
				if abs(dx) + abs(dy) > 2:
					continue
				if assign(sample(seed_str, x + dx, y + dy)) == "deep_ocean_trench":
					beach = true
					break
			if beach:
				break
		if beach:
			primary = "prismatic_salt_flat"
	return String(BIOME_TERRAIN.get(primary, "rock"))