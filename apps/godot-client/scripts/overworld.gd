# Wildloom overworld (Godot 4) — baked-chunk renderer: each 16x16 chunk is
# baked once from generated pixel-art PNG tiles (tools/make-sprites.mjs) into a
# single Image, with terrain props and dithered seams, shown as one Sprite2D.
# Trainers are AnimatedSprite2D built from 16x16 trainer sheets. WASD/arrows.
extends Node2D

const WorldGen = preload("res://scripts/worldgen.gd")

const TILE := 16
const CHUNK := 16
const CHUNK_PX := CHUNK * TILE
const SPEED := 6.0 * TILE  # tiles/sec * px — ALttP-like walk speed, controllable

# Keyboard battle actions (edge-triggered): Space=Strike, Enter=Guard,
# Z=Setup, X=Switch. Mirrors the 2x2 action buttons in the battle UI.
const KEY_ACTION := { KEY_SPACE: "strike", KEY_ENTER: "guard",
	KEY_Z: "setup", KEY_X: "switch" }

# Sprite scales tuned for an A Link to the Past framing on 16px tiles: the
# camera shows 16 tiles across (like ALttP's 256px-wide screen), the player
# reads one tile wide, trees two tiles so forest tiles cluster into dense
# overlapping canopy masses, and shrubs one tile — clearly smaller than trees.
const PLAYER_SCALE := 1.0
const TREE_SCALE := 2.0
const PROP_SCALE := 1.0
# Camera zoom sets the perceived world scale: 400px viewport / (16 tiles *
# 16px per tile) = 1.5625, so the view spans 16 tiles across like ALttP.
const CAM_ZOOM := 1.5625
# Extra tiles baked around each chunk so enlarged canopies that overhang a
# chunk edge are drawn here too (neighbouring chunks draw their own share),
# keeping forest masses seamless across chunk borders.
const PROP_MARGIN := 4
# Local trainer always wears the green "Link" colorway (COLORWAYS index 2 in
# tools/make-sprites.mjs); remote trainers keep their hashed colorway.
const LINK_CW := 2

const TERRAIN_KEYS := ["grass", "tall_grass", "water", "sand", "rock", "snow",
	"volcanic", "crystal", "storm", "void", "path"]

const PROP_NAMES := ["tree", "pine", "rockprop", "bush", "flower", "shell",
	"crystalprop", "larock"]
const CREATURE_SLUGS := ["rust_mite", "bog_wisp", "thorn_hound", "ash_beetle",
	"mire_lurker"]
const TRAINER_DIRS := ["front", "back", "side", "right"]

# Fraction of tiles that get a prop, and which props suit each terrain.
const PROP_DENSITY := {
	"grass": 0.10, "tall_grass": 0.05, "sand": 0.06, "rock": 0.10,
	"snow": 0.05, "volcanic": 0.08, "crystal": 0.09,
}
const PROP_LISTS := {
	"grass": ["bush", "bush", "bush", "flower"],
	"tall_grass": ["bush"],
	"sand": ["shell"],
	"rock": ["rockprop", "larock"],
	"snow": ["rockprop"],
	"volcanic": ["larock"],
	"crystal": ["crystalprop"],
}

# Tiles and props that block the player, ALttP-style: water and the void are
# impassable; trees, pines and boulders are solid. Bushes/flowers/shells are
# small enough to walk over.
const SOLID_TERRAIN := ["water", "void"]
const SOLID_PROPS := ["tree", "pine", "rockprop", "larock", "crystalprop"]

# Base colors kept in sync with the tile palettes in tools/make-sprites.mjs.
const BASE_COLORS := {
	"grass": Color("#4ca259"),
	"tall_grass": Color("#3f8f4a"),
	"water": Color("#3f6fd8"),
	"sand": Color("#e0cf9a"),
	"rock": Color("#9a7a4c"),
	"snow": Color("#e8f0f6"),
	"volcanic": Color("#4a3a34"),
	"crystal": Color("#5e549e"),
	"storm": Color("#4a5a70"),
	"void": Color("#1a1430"),
	"path": Color("#a8865a"),
}

var seed_str := "godot-demo"
var shot_mode := false
var tile_imgs := {}
var prop_imgs := {}
var creature_tex := {}
var battle_bg_tex: ImageTexture
var chunks := {}
var player: Node2D
var player_anim: AnimatedSprite2D
var my_name := "Trainer"
var cam: Camera2D

# .io gateway networking (JSON over WebSocket)
var ws := WebSocketPeer.new()
var joined := false
var self_id := ""
var remote_layer: Node2D
var remote := {}
var battle_ui: CanvasLayer
var battle_label: Label
var in_battle := false
var move_accum := 0.0
# Battle-action debounce: one in-flight action at a time until the server
# answers with battleTurn/battleEnd (arcade protocol).
var battle_lock := false
var battle_lock_ms := 0
# Arcade battle identity: which side we control (p1 challenger / p2 foe) and
# the deterministic battle seed hash revealed at start and end.
var my_side := "p1"
var battle_seed_hash := ""
var key_held := {}
# True only after the server's welcome has placed us, so the first broadcast
# is never the pre-spawn (0,0) position.
var positioned := false

# PvP state
var self_hp := 50
var self_max_hp := 50
var pvp_mode := false
var pvp_foe_name := ""
var you_bar: ProgressBar
var foe_bar: ProgressBar
var you_lbl: Label
var foe_lbl: Label
var hud_layer: CanvasLayer

# Own progression (server-authoritative; refreshed from welcome/battleEnd)
var self_level := 5
var self_xp := 0
var self_xp_needed := 100
var status_label: Label

func _ready() -> void:
	# WILDLOOM_SEED pins the world seed for screenshot runs without a server;
	# the live welcome handler still overrides it with the server's seed.
	var env_seed := OS.get_environment("WILDLOOM_SEED")
	if env_seed != "":
		seed_str = env_seed
	shot_mode = (
		OS.get_environment("WILDLOOM_SHOT") == "1"
		or _query_param("shot") == "1"
	)
	_build_assets()
	player = _make_player()
	add_child(player)
	cam = Camera2D.new()
	add_child(cam)
	cam.zoom = Vector2(CAM_ZOOM, CAM_ZOOM)
	cam.position = player.position
	_setup_hud()
	_setup_net()
	var sp := _shot_pos()
	if sp != Vector2.INF:
		player.position = sp
	_prime_chunks(_chunk_of(player.position))
	print("overworld ready; shot flag=", OS.get_environment("WILDLOOM_SHOT"))
	if OS.get_environment("WILDLOOM_SHOT") == "1":
		await get_tree().create_timer(4.5).timeout
		print("saving shot")
		var tex := get_viewport().get_texture()
		if tex != null:
			var img := tex.get_image()
			img.save_png("res://shot.png")
		else:
			push_warning("overworld: null viewport texture, shot not saved")
		get_tree().quit()
	if OS.get_environment("WILDLOOM_MOVETEST") == "1":
		await get_tree().create_timer(0.5).timeout
		var out := []
		for pair in [[KEY_W, "up"], [KEY_S, "down"], [KEY_A, "left"], [KEY_D, "right"]]:
			var key: Key = pair[0]
			var p0 := player.position
			var down := InputEventKey.new()
			down.physical_keycode = key
			down.keycode = key
			down.pressed = true
			Input.parse_input_event(down)
			await get_tree().create_timer(0.5).timeout
			var delta := player.position - p0
			var up := InputEventKey.new()
			up.physical_keycode = key
			up.keycode = key
			up.pressed = false
			Input.parse_input_event(up)
			await get_tree().create_timer(0.15).timeout
			out.append("%s(dx=%d,dy=%d)" % [pair[1], roundi(delta.x), roundi(delta.y)])
		print("MOVETEST ", out)
		get_tree().quit()
	if OS.get_environment("WILDLOOM_COLTEST") == "1":
		await get_tree().create_timer(0.3).timeout
		# Find a water tile with walkable, prop-free terrain to its left.
		var water := Vector2i.ZERO
		var found := false
		for gy in range(-40, 41):
			if found:
				break
			for gx in range(-40, 41):
				if WorldGen.terrain_at(seed_str, gx, gy) != "water":
					continue
				var left := WorldGen.terrain_at(seed_str, gx - 1, gy)
				if left == "water" or left == "void" or SOLID_PROPS.has(_prop_name_at(gx - 1, gy)):
					continue
				water = Vector2i(gx, gy)
				found = true
				break
		var wc := Vector2(water.x * 16.0 + 8.0, water.y * 16.0 + 8.0)
		print("COLTEST water=", water, " found=", found, " water_solid=", _solid_at(wc.x, wc.y))
		if found:
			# Stand at the center of the walkable tile left of the water, walk right into it.
			player.position = Vector2(water.x * 16.0 - 8.0, wc.y)
			var down := InputEventKey.new()
			down.physical_keycode = KEY_D
			down.keycode = KEY_D
			down.pressed = true
			Input.parse_input_event(down)
			await get_tree().create_timer(0.5).timeout
			var up := InputEventKey.new()
			up.physical_keycode = KEY_D
			up.keycode = KEY_D
			up.pressed = false
			Input.parse_input_event(up)
			print("COLTEST player.x=", roundf(player.position.x), " water_cx=", roundf(wc.x), " blocked=", player.position.x < wc.x)
		get_tree().quit()

# True if a key is held by either its physical or logical code, so movement
# stays responsive across keyboard layouts and web-export input paths.
func _key_down(key: Key) -> bool:
	return Input.is_physical_key_pressed(key) or Input.is_key_pressed(key)

func _process(delta: float) -> void:
	var dir := Vector2.ZERO
	if _key_down(KEY_D) or _key_down(KEY_RIGHT):
		dir.x += 1
	if _key_down(KEY_A) or _key_down(KEY_LEFT):
		dir.x -= 1
	if _key_down(KEY_S) or _key_down(KEY_DOWN):
		dir.y += 1
	if _key_down(KEY_W) or _key_down(KEY_UP):
		dir.y -= 1
	# Battle actions from the keyboard, edge-triggered so holding a key
	# doesn't spam the server: Space=Strike, Enter=Guard, Z=Setup, X=Switch.
	for k in KEY_ACTION:
		var down := Input.is_physical_key_pressed(k)
		if down and not bool(key_held.get(k, false)):
			key_held[k] = true
			if in_battle:
				_on_action(String(KEY_ACTION[k]))
		elif not down:
			key_held[k] = false
	# Escape flees a wild battle — also the recovery if a battle ever gets stuck.
	if Input.is_physical_key_pressed(KEY_ESCAPE) and not bool(key_held.get(KEY_ESCAPE, false)):
		key_held[KEY_ESCAPE] = true
		if in_battle and ws.get_ready_state() == WebSocketPeer.STATE_OPEN:
			ws.send_text(JSON.stringify({ "t": "flee" }))
	elif not Input.is_physical_key_pressed(KEY_ESCAPE):
		key_held[KEY_ESCAPE] = false
	# battle_lock self-heals if a turn reply is ever lost (5s).
	if battle_lock and Time.get_ticks_msec() - battle_lock_ms > 5000:
		battle_lock = false
	ws.poll()
	_poll_net()
	move_accum += delta
	if dir != Vector2.ZERO and not in_battle:
		var move := dir.normalized() * SPEED * delta
		var hx := signf(move.x)
		var hy := signf(move.y)
		# Steady float speed, one axis at a time against the leading edge, so the
		# player slides along obstacles ALttP-style instead of sticking or walking
		# through trees, rocks and water. `stuck` lets an embedded player escape.
		var stuck := _solid_at(player.position.x, player.position.y)
		if stuck or hx == 0.0 or not _solid_at(player.position.x + move.x + hx * 7.0, player.position.y):
			player.position.x += move.x
		if stuck or hy == 0.0 or not _solid_at(player.position.x, player.position.y + move.y + hy * 7.0):
			player.position.y += move.y
		_set_facing(dir)
	cam.position = player.position
	var pc := _chunk_of(player.position)
	_ensure_chunks_around(pc)
	if joined and positioned and ws.get_ready_state() == WebSocketPeer.STATE_OPEN and move_accum > 0.1:
		move_accum = 0.0
		ws.send_text(JSON.stringify({ "t": "move", "x": roundf(player.position.x), "y": roundf(player.position.y), "facing": 2 }))

func _setup_hud() -> void:
	hud_layer = CanvasLayer.new()
	add_child(hud_layer)
	var panel := Panel.new()
	panel.position = Vector2(8, 8)
	panel.custom_minimum_size = Vector2(150, 0)
	var sb := StyleBoxFlat.new()
	sb.bg_color = Color(0.09, 0.08, 0.13, 0.85)
	sb.set_border_width_all(2)
	sb.border_color = Color("#e8e4d8")
	sb.set_corner_radius_all(4)
	sb.set_content_margin_all(6)
	panel.add_theme_stylebox_override("panel", sb)
	hud_layer.add_child(panel)
	var box := VBoxContainer.new()
	panel.add_child(box)
	status_label = Label.new()
	status_label.text = "Lv 5 — XP 0/100"
	status_label.add_theme_font_size_override("font_size", 12)
	status_label.add_theme_color_override("font_color", Color("#ffffff"))
	box.add_child(status_label)
	var btn := Button.new()
	btn.text = "Challenge"
	btn.tooltip_text = "Challenge the nearest trainer (within 6 tiles)"
	btn.add_theme_font_size_override("font_size", 12)
	btn.pressed.connect(_on_challenge)
	box.add_child(btn)

func _chunk_of(p: Vector2) -> Vector2i:
	return Vector2i(floori(p.x / float(CHUNK_PX)), floori(p.y / float(CHUNK_PX)))

func _prime_chunks(center: Vector2i) -> void:
	for dy in range(-2, 3):
		for dx in range(-2, 3):
			var c := center + Vector2i(dx, dy)
			_bake_chunk(c.x, c.y)

var last_center := Vector2i(99999, 99999)

func _ensure_chunks_around(center: Vector2i) -> void:
	if center == last_center:
		return
	last_center = center
	_prime_chunks(center)

# ---------------------------------------------------------------------------
# Tile textures
# ---------------------------------------------------------------------------

func _load_image(path: String) -> Image:
	var f := FileAccess.open(path, FileAccess.READ)
	if f != null:
		var data := f.get_buffer(f.get_length())
		f.close()
		var img := Image.new()
		if img.load_png_from_buffer(data) == OK:
			return img
		push_error("overworld: bad PNG %s" % path)
		return Image.create(TILE, TILE, false, Image.FORMAT_RGBA8)
	# Direct open failed (Godot web-export pck gap). Fall back to the imported
	# texture via ResourceLoader, which reads the .ctex instead of the raw PNG.
	var res := ResourceLoader.load(path)
	if res is Texture2D:
		return (res as Texture2D).get_image()
	push_error("overworld: cannot load %s" % path)
	return Image.create(TILE, TILE, false, Image.FORMAT_RGBA8)

func _build_assets() -> void:
	for terrain in TERRAIN_KEYS:
		for v in 6:
			tile_imgs["%s_%d" % [terrain, v]] = _load_image(
				"res://assets/tile_%s_%d.png" % [terrain, v])
	for pname in PROP_NAMES:
		prop_imgs[pname] = _load_image("res://assets/prop_%s.png" % pname)
	for slug in CREATURE_SLUGS:
		creature_tex[slug] = ImageTexture.create_from_image(
			_load_image("res://assets/%s.png" % slug))
	battle_bg_tex = ImageTexture.create_from_image(
		_load_image("res://assets/battle_bg.png"))

func _blit_prop_scaled(img: Image, prop: Image, ox: int, oy: int, scale: float) -> void:
	# Blit a prop centred on the tile at an enlarged scale (nearest-neighbour),
	# so tree canopies and props read chunkier than a single tile like the
	# reference maps. Pixels falling outside the chunk image are clipped.
	var pw := prop.get_width()
	var ph := prop.get_height()
	var dw := int(pw * scale)
	var dh := int(ph * scale)
	var cx := ox + TILE / 2 - dw / 2
	var cy := oy + TILE / 2 - dh / 2
	for y in dh:
		for x in dw:
			var c := prop.get_pixel(int(x / scale), int(y / scale))
			if c.a < 0.01:
				continue
			var px := cx + x
			var py := cy + y
			if px >= 0 and py >= 0 and px < img.get_width() and py < img.get_height():
				img.set_pixel(px, py, c)

func _forest_floor(img: Image, ox: int, oy: int, gx: int, gy: int) -> void:
	# Solid forest floor so contiguous tree tiles merge into a dense mass like
	# the reference maps' forest regions. Drawn in the ground pass so the
	# enlarged canopies placed in the prop pass are never clipped by a later
	# tile's floor fill.
	if _is_forest(gx, gy):
		# Two-tone floor so the mass isn't one flat slab of green; subtle
		# per-tile variation reads like ALttP forest undergrowth.
		var shade := Color("#2a6439") if WorldGen.hash2(gx, gy, 881) < 0.35 else Color("#2f7040")
		for yy in TILE:
			for xx in TILE:
				img.set_pixel(ox + xx, oy + yy, shade)

func _place_prop(img: Image, ox: int, oy: int, gx: int, gy: int, terrain: String) -> void:
	# Prop pass, run after all ground is laid so enlarged props overlap
	# neighbours naturally instead of being overwritten.
	if _is_forest(gx, gy):
		# Vary the crowns (tree / pine / bare floor) so the mass reads
		# organically rather than as a uniform grid.
		var pick: float = WorldGen.hash2(gx, gy, 880)
		if pick < 0.62:
			_blit_prop_scaled(img, prop_imgs["tree"], ox, oy, TREE_SCALE)
		elif pick < 0.85:
			_blit_prop_scaled(img, prop_imgs["pine"], ox, oy, TREE_SCALE)
		return
	if terrain == "grass":
		# Sparse landmark trees on open grass so open fields read like
		# the reference: isolated large canopies instead of a uniform shrub grid.
		if WorldGen.hash2(gx, gy, 776) < 0.02:
			var tn := "pine" if WorldGen.hash2(gx, gy, 775) < 0.35 else "tree"
			_blit_prop_scaled(img, prop_imgs[tn], ox, oy, TREE_SCALE)
			return
	var density: float = float(PROP_DENSITY.get(terrain, 0.0))
	if density <= 0.0 or WorldGen.hash2(gx, gy, 777) >= density:
		return
	var list: Array = PROP_LISTS.get(terrain, [])
	if list.is_empty():
		return
	var which := clampi(int(WorldGen.hash2(gx * 5 + 3, gy * 5 + 1, 778) * float(list.size())), 0, list.size() - 1)
	_blit_prop_scaled(img, prop_imgs[String(list[which])], ox, oy, PROP_SCALE)

func _is_forest(gx: int, gy: int) -> bool:
	# Mirrors the forest test in _place_prop / _forest_floor exactly, so the
	# rim pass below outlines the same tiles that received a forest floor.
	var t: String = WorldGen.terrain_at(seed_str, gx, gy)
	if t != "grass" and t != "tall_grass":
		return false
	var f: float = WorldGen.vnoise(float(gx) / 26.0, float(gy) / 26.0, 313)
	return f > 0.42 and WorldGen.hash2(gx, gy, 779) < 0.95

# The prop _place_prop would draw on tile (gx, gy), or "" — collision uses this
# so the player is blocked by exactly the props that get rendered.
func _prop_name_at(gx: int, gy: int) -> String:
	var terrain := WorldGen.terrain_at(seed_str, gx, gy)
	if _is_forest(gx, gy):
		var pick := WorldGen.hash2(gx, gy, 880)
		if pick < 0.62:
			return "tree"
		if pick < 0.85:
			return "pine"
		return ""
	if terrain == "grass" and WorldGen.hash2(gx, gy, 776) < 0.02:
		return "pine" if WorldGen.hash2(gx, gy, 775) < 0.35 else "tree"
	var density := float(PROP_DENSITY.get(terrain, 0.0))
	if density <= 0.0 or WorldGen.hash2(gx, gy, 777) >= density:
		return ""
	var list: Array = PROP_LISTS.get(terrain, [])
	if list.is_empty():
		return ""
	var which := clampi(int(WorldGen.hash2(gx * 5 + 3, gy * 5 + 1, 778) * float(list.size())), 0, list.size() - 1)
	return String(list[which])

# True if world pixel (px, py) is inside a blocking tile or prop.
func _solid_at(px: float, py: float) -> bool:
	var tx := int(floorf(px / float(TILE)))
	var ty := int(floorf(py / float(TILE)))
	if SOLID_TERRAIN.has(WorldGen.terrain_at(seed_str, tx, ty)):
		return true
	return SOLID_PROPS.has(_prop_name_at(tx, ty))

# ---------------------------------------------------------------------------
# Chunk baking
# ---------------------------------------------------------------------------

func _bake_chunk(cx: int, cy: int) -> void:
	var key := Vector2i(cx, cy)
	if chunks.has(key):
		return
	var img := Image.create(CHUNK_PX, CHUNK_PX, false, Image.FORMAT_RGBA8)
	# Ground pass: terrain tiles, macro shading, and forest floors for every
	# tile first, so the enlarged prop pass below is never clipped.
	for ty in CHUNK:
		for tx in CHUNK:
			var gx := cx * CHUNK + tx
			var gy := cy * CHUNK + ty
			var terrain: String = WorldGen.terrain_at(seed_str, gx, gy)
			var variant := clampi(int(WorldGen.hash2(gx, gy, 4242) * 6.0), 0, 5)
			var src: Image = tile_imgs["%s_%d" % [terrain, variant]]
			img.blit_rect(src, Rect2i(0, 0, TILE, TILE), Vector2i(tx * TILE, ty * TILE))
			_apply_macro(img, tx * TILE, ty * TILE, gx, gy)
			_forest_floor(img, tx * TILE, ty * TILE, gx, gy)
	# Prop pass on top of all ground. Iterate a margin beyond the chunk so
	# enlarged canopies whose sprites overhang the chunk edge are baked into
	# this chunk as well; the neighbouring chunk bakes its own share, so dense
	# forest masses stay seamless across chunk borders instead of showing
	# clipped canopy halves.
	for ty in range(-PROP_MARGIN, CHUNK + PROP_MARGIN):
		for tx in range(-PROP_MARGIN, CHUNK + PROP_MARGIN):
			var gx := cx * CHUNK + tx
			var gy := cy * CHUNK + ty
			var terrain: String = WorldGen.terrain_at(seed_str, gx, gy)
			_place_prop(img, tx * TILE, ty * TILE, gx, gy, terrain)
	# Bold dark rims along every differing terrain boundary.
	for ty in CHUNK:
		for tx in CHUNK:
			var gx := cx * CHUNK + tx
			var gy := cy * CHUNK + ty
			var own: String = WorldGen.terrain_at(seed_str, gx, gy)
			var right: String = WorldGen.terrain_at(seed_str, gx + 1, gy)
			var left: String = WorldGen.terrain_at(seed_str, gx - 1, gy)
			var down: String = WorldGen.terrain_at(seed_str, gx, gy + 1)
			var up: String = WorldGen.terrain_at(seed_str, gx, gy - 1)
			if right != own:
				_draw_rim(img, tx * TILE, ty * TILE, 1, own)
			if left != own:
				_draw_rim(img, tx * TILE, ty * TILE, 0, own)
			if down != own:
				_draw_rim(img, tx * TILE, ty * TILE, 3, own)
			if up != own:
				_draw_rim(img, tx * TILE, ty * TILE, 2, own)
	# Forest-mass outlines: forest is a prop overlay on grass, so the terrain
	# rims above never fire at a forest edge. Outline each forest tile against a
	# neighbouring non-forest grassland tile in a dark green, matching the bold
	# outlined forest masses of the reference maps.
	var forest_dark := Color("#2f7040")
	var n_offsets := [Vector2i(-1, 0), Vector2i(1, 0), Vector2i(0, -1), Vector2i(0, 1)]
	for ty in CHUNK:
		for tx in CHUNK:
			var gx := cx * CHUNK + tx
			var gy := cy * CHUNK + ty
			if not _is_forest(gx, gy):
				continue
			for d in 4:
				var nb: Vector2i = n_offsets[d]
				var nt: String = WorldGen.terrain_at(seed_str, gx + nb.x, gy + nb.y)
				if nt != "grass" and nt != "tall_grass":
					continue
				if _is_forest(gx + nb.x, gy + nb.y):
					continue
				_draw_rim(img, tx * TILE, ty * TILE, d, "grass", forest_dark)
	var tex := ImageTexture.create_from_image(img)
	var s := Sprite2D.new()
	s.texture = tex
	s.centered = false
	s.position = Vector2(cx * CHUNK_PX, cy * CHUNK_PX)
	add_child(s)
	chunks[key] = s

func _apply_macro(img: Image, x: int, y: int, gx: int, gy: int) -> void:
	# Smooth per-pixel macro shading: gentle light/shade variation across
	# large regions instead of a flat per-tile tint.
	var overlay_dark := Color(12.0 / 255.0, 10.0 / 255.0, 20.0 / 255.0)
	var overlay_light := Color(1.0, 252.0 / 255.0, 240.0 / 255.0)
	for yy in range(TILE):
		for xx in range(TILE):
			var m1: float = WorldGen.vnoise(
				float(gx * TILE + xx) / 384.0, float(gy * TILE + yy) / 384.0, 55) - 0.5
			var m2: float = WorldGen.vnoise(
				float(gx * TILE + xx) / 96.0, float(gy * TILE + yy) / 96.0, 71) - 0.5
			var macro: float = m1 * 0.5 + m2 * 0.5
			var b := int(251.0 + macro * 56.0)
			var alpha := 0.0
			var oc := overlay_dark
			if b < 255:
				alpha = float(255 - b) / 255.0 * 0.85
			else:
				oc = overlay_light
				alpha = float(b - 255) / 255.0 * 0.85
			if alpha <= 0.0:
				continue
			var c := img.get_pixel(x + xx, y + yy)
			img.set_pixel(x + xx, y + yy, Color(
				lerpf(c.r, oc.r, alpha),
				lerpf(c.g, oc.g, alpha),
				lerpf(c.b, oc.b, alpha), 1.0))

func _draw_rim(img: Image, x: int, y: int, dir: int, own: String, tint: Color = Color(0, 0, 0, 0)) -> void:
	# Bold dark rim on the tile's own edge facing a differing neighbour: each
	# region is outlined in a darkened version of its own colour, matching the
	# outlined-region look of the reference maps. Row 0 solid, row 1 dithered.
	# A non-transparent tint overrides the base colour (used for forest rims).
	var own_c: Color = BASE_COLORS.get(own, Color("#8a96a3"))
	if tint.a > 0.5:
		own_c = tint
	for d in 2:
		var col := Color(own_c.r, own_c.g, own_c.b)
		col = col.darkened(0.62 if d == 0 else 0.45)
		var keep := 1.0 if d == 0 else 0.9
		for i in TILE:
			var h := float((i * 7 + d * 3) % 10) / 10.0
			if h >= keep:
				continue
			var px := 0
			var py := 0
			if dir == 0:
				px = x + d; py = y + i
			elif dir == 1:
				px = x + TILE - 1 - d; py = y + i
			elif dir == 2:
				px = x + i; py = y + d
			else:
				px = x + i; py = y + TILE - 1 - d
			if px >= 0 and px < CHUNK_PX and py >= 0 and py < CHUNK_PX:
				img.set_pixel(px, py, col)

# ---------------------------------------------------------------------------
# Player
# ---------------------------------------------------------------------------

func _make_shadow() -> Sprite2D:
	# Soft dark ellipse drawn under trainers so they sit on the ground.
	var img := Image.create(12, 5, false, Image.FORMAT_RGBA8)
	for yy in range(5):
		for xx in range(12):
			var dx := float(xx) - 5.5
			var dy := float(yy) - 2.0
			var d2 := dx * dx / 30.0 + dy * dy / 5.0
			if d2 <= 1.0:
				var a := 0.42 * (1.0 - d2 * 0.6)
				img.set_pixel(xx, yy, Color(0.06, 0.05, 0.1, a))
	var s := Sprite2D.new()
	s.texture = ImageTexture.create_from_image(img)
	s.texture_filter = CanvasItem.TEXTURE_FILTER_NEAREST
	s.scale = Vector2(PLAYER_SCALE, PLAYER_SCALE)
	s.position = Vector2(0, 6.0 * PLAYER_SCALE)
	s.z_index = 4
	return s

func _make_player() -> Node2D:
	var n := Node2D.new()
	n.add_child(_make_shadow())
	var anim := AnimatedSprite2D.new()
	anim.sprite_frames = _make_trainer_frames(LINK_CW)
	anim.play("front")
	anim.texture_filter = CanvasItem.TEXTURE_FILTER_NEAREST
	anim.scale = Vector2(PLAYER_SCALE, PLAYER_SCALE)
	anim.z_index = 5
	n.add_child(anim)
	player_anim = anim
	var tag := _make_tag_label()
	n.add_child(tag)
	n.set_meta("tag", tag)
	return n

func _set_facing(dir: Vector2) -> void:
	if player_anim == null:
		return
	var anim := "front"
	if dir.x != 0:
		anim = "side" if dir.x < 0 else "right"
	elif dir.y < 0:
		anim = "back"
	if player_anim.animation != anim:
		player_anim.play(anim)

# ---------------------------------------------------------------------------
# .io gateway networking
# ---------------------------------------------------------------------------

# Screenshot framing: WILDLOOM_SHOT_X/Y (tile coords) pin the camera to a chosen
# scene instead of wherever the live server spawns us.
func _shot_pos() -> Vector2:
	if OS.get_environment("WILDLOOM_SHOT_X") == "":
		return Vector2.INF
	return Vector2(
		float(OS.get_environment("WILDLOOM_SHOT_X")),
		float(OS.get_environment("WILDLOOM_SHOT_Y"))) * float(TILE)

# Nudge a tile to the nearest walkable land tile on this client's own worldgen
# (the server's TS simplex worldgen disagrees with this GD value-noise port, so
# its "land" spawn can render as open ocean here). Prefers grass/tall grass,
# falls back to any non-ocean, non-void tile, else keeps the original tile.
func _nearest_land_tile(tx: int, ty: int) -> Vector2i:
	var t := WorldGen.terrain_at(seed_str, tx, ty)
	if t == "grass" or t == "tall_grass":
		return Vector2i(tx, ty)
	# Pass 1: nearest grass / tall-grass tile — the preferred inland spawn.
	for r in range(1, 90):
		for dy in range(-r, r + 1):
			for dx in range(-r, r + 1):
				if maxi(absi(dx), absi(dy)) != r:
					continue
				var nx := tx + dx
				var ny := ty + dy
				var tt := WorldGen.terrain_at(seed_str, nx, ny)
				if tt == "grass" or tt == "tall_grass":
					return Vector2i(nx, ny)
	# Pass 2: nearest any non-ocean, non-void tile (beach, snow, etc.).
	for r in range(1, 90):
		for dy in range(-r, r + 1):
			for dx in range(-r, r + 1):
				if maxi(absi(dx), absi(dy)) != r:
					continue
				var nx := tx + dx
				var ny := ty + dy
				var tt := WorldGen.terrain_at(seed_str, nx, ny)
				if tt != "water" and tt != "void":
					return Vector2i(nx, ny)
	return Vector2i(tx, ty)

# Read a URL query parameter. Only works in Web exports (desktop builds have
# no JavaScriptBridge); returns "" when the parameter is absent or the bridge
# is unavailable. URLSearchParams percent-decodes the value for us.
func _query_param(name: String) -> String:
	if not ClassDB.class_has_method("JavaScriptBridge", "eval"):
		return ""
	var js := "new URLSearchParams(window.location.search).get('%s')" % name
	var val: Variant = JavaScriptBridge.eval(js)
	if typeof(val) != TYPE_STRING:
		return ""
	return String(val)

func _setup_net() -> void:
	remote_layer = Node2D.new()
	add_child(remote_layer)
	var url := OS.get_environment("WILDLOOM_WS")
	if url == "":
		url = _query_param("ws")
	if url == "":
		url = "ws://localhost:2568"
	ws.connect_to_url(url)

func _poll_net() -> void:
	ws.poll()
	if ws.get_ready_state() == WebSocketPeer.STATE_OPEN and not joined:
		joined = true
		ws.send_text(JSON.stringify({
			"t": "join",
			"userId": _trainer_account(),
			"name": "Trainer%d" % (randi() % 100),
			"level": 5,
		}))
	# If the connection dropped mid-battle, clear battle state so the player is
	# never stuck "in battle" with no way out.
	if joined and ws.get_ready_state() == WebSocketPeer.STATE_CLOSED and in_battle:
		in_battle = false
		battle_lock = false
		pvp_mode = false
		if battle_ui != null:
			battle_ui.queue_free()
			battle_ui = null
		battle_label = null
		you_bar = null
		foe_bar = null
		you_lbl = null
		foe_lbl = null
	if ws.get_available_packet_count() > 0:
		var pkt := ws.get_packet()
		var msg: Variant = JSON.parse_string(pkt.get_string_from_utf8())
		_handle_msg(msg)

func _handle_msg(msg: Variant) -> void:
	if typeof(msg) != TYPE_DICTIONARY:
		return
	var t := String(msg.get("t", ""))
	match t:
		"welcome":
			seed_str = String(msg.get("seed", seed_str))
			var selfd: Dictionary = msg.get("self", {})
			self_id = String(selfd.get("id", ""))
			self_hp = int(selfd.get("hp", 50))
			self_max_hp = self_hp
			self_level = int(selfd.get("level", 5))
			self_xp = int(selfd.get("xp", 0))
			self_xp_needed = maxi(int(selfd.get("xpNeeded", self_level * 20)), 1)
			_refresh_status()
			_set_tag(player, "%s (Lv%d)" % [String(selfd.get("name", "Trainer")), self_level])
			my_name = String(selfd.get("name", "Trainer"))
			player_anim.sprite_frames = _make_trainer_frames(LINK_CW)
			player_anim.play("front")
			var sp := _shot_pos()
			if sp != Vector2.INF:
				player.position = sp
			else:
				# Nudge to land on this client's own worldgen: the server's TS
				# simplex worldgen disagrees with this GD value-noise port, so its
				# "land" spawn can render as open ocean here.
				var stx := int(roundf(float(selfd.get("x", 0)) / float(TILE)))
				var sty := int(roundf(float(selfd.get("y", 0)) / float(TILE)))
				var land := _nearest_land_tile(stx, sty)
				player.position = Vector2(land.x * TILE + 8, land.y * TILE + 8)
			positioned = true
			for k in chunks.keys():
				chunks[k].queue_free()
			chunks.clear()
			last_center = Vector2i(99999, 99999)
			_prime_chunks(_chunk_of(player.position))
			_apply_players(Array(msg.get("players", [])))
		"players":
			_apply_players(Array(msg.get("players", [])))
		"move":
			var id := String(msg.get("id", ""))
			if remote.has(id):
				remote[id].position = Vector2(roundf(float(msg.get("x", 0))), roundf(float(msg.get("y", 0))))
		"encounter":
			_open_battle(msg.get("enemy", {}), false)
		"pvpStart":
			var foe: Dictionary = msg.get("foe", {})
			pvp_foe_name = String(foe.get("name", "?"))
			_open_battle(foe, true)
		"battleStart":
			_on_battle_start(msg)
		"battleTurn":
			_on_battle_turn(msg)
		"notice":
			if battle_label != null:
				battle_label.text = String(msg.get("line", ""))
			else:
				print("[net] ", msg.get("line", ""))
		"battle":
			if battle_label != null:
				battle_label.text = String(msg.get("line", ""))
			self_hp = int(msg.get("youHp", self_hp))
			if you_bar != null:
				you_bar.value = float(self_hp)
				you_bar.max_value = float(maxi(self_max_hp, 1))
			if you_lbl != null:
				you_lbl.text = "YOU  Lv%d  %d/%d" % [self_level, self_hp, self_max_hp]
			if pvp_mode and foe_bar != null:
				foe_bar.value = float(msg.get("enemyHp", 0))
		"battleEnd":
			if battle_label != null and is_instance_valid(battle_label):
				var line := String(msg.get("line", ""))
				var sh := String(msg.get("seedHash", ""))
				battle_label.text = line + ("  [seed %s]" % sh if sh != "" else "")
			in_battle = false
			pvp_mode = false
			battle_lock = false
			self_xp = int(msg.get("xp", self_xp))
			self_level = int(msg.get("level", self_level))
			self_xp_needed = maxi(self_level * 20, 1)
			_refresh_status()
			await get_tree().create_timer(1.6).timeout
			if battle_ui != null:
				battle_ui.queue_free()
				battle_ui = null
			battle_label = null
			you_bar = null
			foe_bar = null
			you_lbl = null
			foe_lbl = null

func _apply_players(players: Array) -> void:
	for p in players:
		var id := String(p.get("id", ""))
		if id == "" or id == self_id:
			continue
		var lvl := int(p.get("level", 5))
		var pname := String(p.get("name", "Trainer"))
		if not remote.has(id):
			var n := _make_trainer(lvl)
			var anim: AnimatedSprite2D = n.get_meta("anim")
			anim.sprite_frames = _make_trainer_frames(_colorway_for(pname))
			anim.play("front")
			remote_layer.add_child(n)
			remote[id] = n
		_set_tag(remote[id], "%s (Lv%d)" % [pname, lvl])
		remote[id].position = Vector2(roundf(float(p.get("x", 0))), roundf(float(p.get("y", 0))))

func _open_battle(enemy: Dictionary, is_pvp: bool, my_prev: Array = []) -> void:
	# Overworld screenshots must show the world, not a battle; set
	# WILDLOOM_ALLOW_BATTLE=1 when the shot is meant to capture a battle.
	if shot_mode and OS.get_environment("WILDLOOM_ALLOW_BATTLE") != "1":
		return
	in_battle = true
	pvp_mode = is_pvp
	battle_lock = false
	battle_ui = CanvasLayer.new()
	battle_ui.layer = 1
	add_child(battle_ui)
	var head := String(enemy.get("name", "?"))
	# full-screen Gen-1 style battle scene
	var bg := TextureRect.new()
	bg.texture = battle_bg_tex
	bg.stretch_mode = TextureRect.STRETCH_SCALE
	bg.position = Vector2.ZERO
	bg.size = Vector2(400, 280)
	battle_ui.add_child(bg)
	# enemy stands on the far platform; your trainer back on the near platform
	var foe_node := _make_battle_enemy(head, is_pvp)
	foe_node.position = Vector2(288, 105)
	battle_ui.add_child(foe_node)
	var my_anim := AnimatedSprite2D.new()
	my_anim.sprite_frames = _make_trainer_frames(LINK_CW)
	my_anim.animation = "back"
	my_anim.play("back")
	my_anim.scale = Vector2(3, 3)
	my_anim.texture_filter = CanvasItem.TEXTURE_FILTER_NEAREST
	my_anim.position = Vector2(96, 194)
	battle_ui.add_child(my_anim)
	# enemy info box (top-left)
	var ebox := _make_info_box()
	ebox.position = Vector2(12, 24)
	ebox.size = Vector2(152, 44)
	battle_ui.add_child(ebox)
	var e_name: Label = ebox.get_child(0)
	var e_bar: ProgressBar = ebox.get_child(1)
	e_name.text = "%s  Lv%d" % [head, int(enemy.get("level", 5))]
	e_bar.max_value = float(maxi(int(enemy.get("maxHp", 1)), 1))
	e_bar.value = float(int(enemy.get("hp", 0)))
	if is_pvp:
		foe_lbl = e_name
		foe_bar = e_bar
	# your info box (bottom-right, with numbers like Gen 1)
	var pbox := _make_info_box()
	pbox.position = Vector2(236, 148)
	pbox.size = Vector2(152, 44)
	battle_ui.add_child(pbox)
	you_lbl = pbox.get_child(0)
	you_bar = pbox.get_child(1)
	# Arcade battles preview our team: show the active creature in the player
	# box; fall back to the legacy trainer line for old-style flows.
	var my_head: Dictionary = {}
	for c in my_prev:
		var cc: Dictionary = c
		if bool(cc.get("active", false)):
			my_head = cc
			break
	if my_head.is_empty() and not my_prev.is_empty():
		my_head = my_prev[0]
	if not my_head.is_empty():
		you_lbl.text = "%s  %d/%d" % [String(my_head.get("name", "YOU")),
			int(my_head.get("hp", self_hp)), int(my_head.get("maxHp", self_max_hp))]
		you_bar.max_value = float(maxi(int(my_head.get("maxHp", self_max_hp)), 1))
		you_bar.value = float(int(my_head.get("hp", self_hp)))
	else:
		you_lbl.text = "YOU  Lv%d  %d/%d" % [self_level, self_hp, self_max_hp]
		you_bar.max_value = float(maxi(self_max_hp, 1))
		you_bar.value = float(self_hp)
	# message box across the bottom
	var msg := Panel.new()
	msg.position = Vector2(8, 212)
	msg.size = Vector2(384, 60)
	var style := StyleBoxFlat.new()
	style.bg_color = Color(0.09, 0.08, 0.13, 0.92)
	style.border_color = Color("#e8e4d8")
	style.set_border_width_all(2)
	style.set_corner_radius_all(4)
	msg.add_theme_stylebox_override("panel", style)
	battle_ui.add_child(msg)
	battle_label = Label.new()
	battle_label.position = Vector2(10, 6)
	battle_label.size = Vector2(246, 50)
	battle_label.add_theme_font_size_override("font_size", 11)
	battle_label.add_theme_color_override("font_color", Color("#ffffff"))
	battle_label.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	if is_pvp:
		battle_label.text = "%s (Lv%d) wants to battle!" % [head, int(enemy.get("level", 5))]
	else:
		battle_label.text = "A wild %s (Lv%d) appears!" % [head, int(enemy.get("level", 5))]
	msg.add_child(battle_label)
	# 2x2 action grid: Strike / Guard / Setup / Switch (arcade mechanics).
	var act_defs := [
		["Strike", "strike", Vector2(262, 4), "Beats Setup · loses to Guard"],
		["Guard", "guard", Vector2(322, 4), "Beats Strike · loses to Setup"],
		["Setup", "setup", Vector2(262, 30), "Beats Guard & Switch · loses to Strike"],
		["Switch", "switch", Vector2(322, 30), "Beats Strike · loses to Setup"],
	]
	for def in act_defs:
		var d: Array = def
		var btn := Button.new()
		btn.text = String(d[0])
		btn.tooltip_text = String(d[3])
		btn.position = d[2]
		btn.size = Vector2(58, 24)
		btn.add_theme_font_size_override("font_size", 10)
		btn.pressed.connect(_on_action.bind(String(d[1])))
		msg.add_child(btn)

func _make_battle_enemy(head: String, is_pvp: bool) -> Node2D:
	var n := Node2D.new()
	if is_pvp:
		var anim := AnimatedSprite2D.new()
		anim.sprite_frames = _make_trainer_frames(_colorway_for(head))
		anim.animation = "back"
		anim.play("back")
		anim.scale = Vector2(3, 3)
		anim.texture_filter = CanvasItem.TEXTURE_FILTER_NEAREST
		n.add_child(anim)
	else:
		var s := Sprite2D.new()
		var slug := head.to_lower().replace(" ", "_")
		if not creature_tex.has(slug):
			slug = String(CREATURE_SLUGS[0])
		s.texture = creature_tex[slug]
		s.texture_filter = CanvasItem.TEXTURE_FILTER_NEAREST
		s.scale = Vector2(2, 2)
		n.add_child(s)
	return n

func _make_info_box() -> Panel:
	var panel := Panel.new()
	var style := StyleBoxFlat.new()
	style.bg_color = Color("#f8f4e8")
	style.border_color = Color("#3a3654")
	style.set_border_width_all(2)
	style.set_corner_radius_all(4)
	panel.add_theme_stylebox_override("panel", style)
	var name_lbl := Label.new()
	name_lbl.position = Vector2(6, 5)
	name_lbl.size = Vector2(140, 16)
	name_lbl.add_theme_font_size_override("font_size", 11)
	name_lbl.add_theme_color_override("font_color", Color("#26213a"))
	panel.add_child(name_lbl)
	var bar := ProgressBar.new()
	bar.min_value = 0
	bar.max_value = 1
	bar.value = 1
	bar.show_percentage = false
	var track := StyleBoxFlat.new()
	track.bg_color = Color("#5a5570")
	bar.add_theme_stylebox_override("background", track)
	var fill := StyleBoxFlat.new()
	fill.bg_color = Color("#54c05a")
	bar.add_theme_stylebox_override("fill", fill)
	bar.position = Vector2(6, 27)
	bar.size = Vector2(140, 8)
	panel.add_child(bar)
	return panel

func _make_trainer_frames(cw: int) -> SpriteFrames:
	var frames := SpriteFrames.new()
	for dir in TRAINER_DIRS:
		frames.add_animation(dir)
		frames.set_animation_speed(dir, 3.0)
		frames.set_animation_loop(dir, true)
		var tex := ImageTexture.create_from_image(
			_load_image("res://assets/trainer_%s_%d.png" % [dir, cw]))
		for f in 2:
			var at := AtlasTexture.new()
			at.atlas = tex
			at.region = Rect2(f * TILE, 0, TILE, TILE)
			frames.add_frame(dir, at)
	return frames

func _colorway_for(nm: String) -> int:
	var h := 5381
	for i in nm.length():
		h = (h * 33 + int(nm[i].unicode_at(0))) & 0x7FFFFFFF
	return h % 8

func _on_attack() -> void:
	if ws.get_ready_state() == WebSocketPeer.STATE_OPEN:
		ws.send_text(JSON.stringify({ "t": "attack" }))


# Send one battle action (Strike/Guard/Setup/Switch) via the arcade
# protocol. Debounced until the server answers with battleTurn/battleEnd.
func _on_action(act: String) -> void:
	if not in_battle or battle_lock:
		return
	if ws.get_ready_state() != WebSocketPeer.STATE_OPEN:
		return
	battle_lock = true
	battle_lock_ms = Time.get_ticks_msec()
	ws.send_text(JSON.stringify({ "t": "action", "act": act }))


# Arcade battle start: build the overlay from the server's battleStart
# payload (mode, seedHash, p1/p2 names + team preview). In PvP the
# challenger is p1; match our own name to find our side.
func _on_battle_start(msg: Dictionary) -> void:
	battle_lock = false
	var is_pvp := String(msg.get("mode", "wild")) == "pvp"
	var p1n := String(msg.get("p1Name", "?"))
	var p2n := String(msg.get("p2Name", "?"))
	my_side = "p2" if is_pvp and p1n != my_name and p2n == my_name else "p1"
	battle_seed_hash = String(msg.get("seedHash", ""))
	var p1prev: Array = msg.get("p1Preview", [])
	var p2prev: Array = msg.get("p2Preview", [])
	var my_prev: Array = p1prev if my_side == "p1" else p2prev
	var foe_prev: Array = p2prev if my_side == "p1" else p1prev
	var foe_head: Dictionary = {}
	if not foe_prev.is_empty():
		foe_head = foe_prev[0]
	var enemy := {
		"name": p2n if my_side == "p1" else p1n,
		"level": int(foe_head.get("level", self_level)),
		"hp": int(foe_head.get("hp", 0)),
		"maxHp": int(foe_head.get("maxHp", 1)),
	}
	if is_pvp:
		pvp_foe_name = String(enemy["name"])
	_open_battle(enemy, is_pvp, my_prev)
	if battle_label != null and is_instance_valid(battle_label):
		# Reveal the deterministic battle seed and the enemy team lineup.
		var names := PackedStringArray()
		for c in foe_prev:
			names.append(String(c.get("name", "?")))
		battle_label.text = "%s  [%s] seed %s" % [battle_label.text,
			", ".join(names), battle_seed_hash]


# One resolved turn: update the log and both HP boxes from the outcome.
# Names/HP here refer to each side's ACTIVE creature.
func _on_battle_turn(msg: Dictionary) -> void:
	battle_lock = false
	var outcome: Dictionary = msg.get("outcome", {})
	var lines: Array = outcome.get("lines", [])
	var acts: Array = msg.get("acts", [])
	var foe_act := ""
	if acts.size() == 2:
		var foe_idx := 1 if my_side == "p1" else 0
		foe_act = String(acts[foe_idx]).capitalize()
	if battle_label != null and is_instance_valid(battle_label):
		battle_label.text = ("Foe played %s. " % foe_act if foe_act != "" else "") + " ".join(PackedStringArray(lines))
	var foe_side := "p2" if my_side == "p1" else "p1"
	var you_hp := int(outcome.get(my_side + "Hp", self_hp))
	var you_max := maxi(int(outcome.get(my_side + "MaxHp", self_max_hp)), 1)
	var you_name := String(outcome.get(my_side + "Name", "YOU"))
	if you_bar != null and is_instance_valid(you_bar):
		you_bar.max_value = float(you_max)
		you_bar.value = float(you_hp)
	if you_lbl != null and is_instance_valid(you_lbl):
		you_lbl.text = "%s  %d/%d" % [you_name, you_hp, you_max]
	self_hp = you_hp
	self_max_hp = you_max
	if foe_bar != null and is_instance_valid(foe_bar):
		foe_bar.max_value = float(maxi(int(outcome.get(foe_side + "MaxHp", 1)), 1))
		foe_bar.value = float(int(outcome.get(foe_side + "Hp", 0)))
	if foe_lbl != null and is_instance_valid(foe_lbl):
		foe_lbl.text = "%s  %d/%d" % [String(outcome.get(foe_side + "Name", "?")),
			int(outcome.get(foe_side + "Hp", 0)), int(outcome.get(foe_side + "MaxHp", 0))]


func _on_challenge() -> void:
	if in_battle or ws.get_ready_state() != WebSocketPeer.STATE_OPEN:
		return
	var best_id := ""
	var best_d := 999999.0
	for id in remote.keys():
		var n: Node2D = remote[id]
		var d := player.position.distance_to(n.position)
		if d < best_d:
			best_d = d
			best_id = String(id)
	if best_id == "" or best_d > 6.0 * float(TILE):
		if battle_label == null:
			print("[net] No trainer close enough to challenge.")
		return
	ws.send_text(JSON.stringify({ "t": "attack", "target": best_id }))

func _make_trainer(level: int) -> Node2D:
	var n := Node2D.new()
	n.add_child(_make_shadow())
	var anim := AnimatedSprite2D.new()
	anim.sprite_frames = _make_trainer_frames(0)
	anim.play("front")
	anim.texture_filter = CanvasItem.TEXTURE_FILTER_NEAREST
	anim.scale = Vector2(PLAYER_SCALE, PLAYER_SCALE)
	anim.z_index = 5
	n.add_child(anim)
	n.set_meta("anim", anim)
	var tag := _make_tag_label()
	n.add_child(tag)
	n.set_meta("tag", tag)
	return n

func _make_tag_label() -> Label:
	var lbl := Label.new()
	lbl.size = Vector2(180, 14)
	lbl.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	lbl.position = Vector2(-90, -22)
	lbl.z_index = 6
	lbl.add_theme_font_size_override("font_size", 10)
	lbl.add_theme_color_override("font_color", Color("#ffffff"))
	lbl.add_theme_color_override("font_outline_color", Color("#000000"))
	lbl.add_theme_constant_override("outline_size", 4)
	return lbl

func _set_tag(n: Node2D, text: String) -> void:
	if n == null or not n.has_meta("tag"):
		return
	var lbl: Label = n.get_meta("tag")
	if lbl.text != text:
		lbl.text = text

func _refresh_status() -> void:
	if status_label != null:
		status_label.text = "Lv %d — XP %d/%d" % [self_level, self_xp, self_xp_needed]

func _trainer_account() -> String:
	var env_id := OS.get_environment("WILDLOOM_USER")
	if env_id != "":
		return env_id
	var web_id := _query_param("user")
	if web_id != "":
		return web_id
	var f := FileAccess.open("user://wildloom-id.txt", FileAccess.READ)
	if f != null:
		var id := f.get_as_text().strip_edges()
		f.close()
		if id != "":
			return id
	var fresh := "godot-%d" % randi()
	var w := FileAccess.open("user://wildloom-id.txt", FileAccess.WRITE)
	if w != null:
		w.store_string(fresh)
		w.close()
	return fresh