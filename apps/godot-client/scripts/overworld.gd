# Wildloom overworld (Godot 4) — baked-chunk renderer: each 16x16 chunk is
# baked once from generated pixel-art PNG tiles (tools/make-sprites.mjs) into a
# single Image, with terrain props and dithered seams, shown as one Sprite2D.
# Trainers are AnimatedSprite2D built from 16x16 trainer sheets. WASD/arrows.
extends Node2D

const WorldGen = preload("res://scripts/worldgen.gd")

const TILE := 16
const CHUNK := 16
const CHUNK_PX := CHUNK * TILE
const SPEED := 8.0 * TILE  # tiles/sec * px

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
	"grass": ["bush", "flower", "flower"],
	"tall_grass": ["bush"],
	"sand": ["shell"],
	"rock": ["rockprop", "larock"],
	"snow": ["rockprop"],
	"volcanic": ["larock"],
	"crystal": ["crystalprop"],
}

# Base colors kept in sync with the tile palettes in tools/make-sprites.mjs.
const BASE_COLORS := {
	"grass": Color("#4ca259"),
	"tall_grass": Color("#3f8f4a"),
	"water": Color("#3f6fd8"),
	"sand": Color("#e0cf9a"),
	"rock": Color("#8d99a6"),
	"snow": Color("#e8f0f6"),
	"volcanic": Color("#4a3a34"),
	"crystal": Color("#5e549e"),
	"storm": Color("#4a5a70"),
	"void": Color("#1a1430"),
	"path": Color("#b0a084"),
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
	shot_mode = OS.get_environment("WILDLOOM_SHOT") == "1"
	_build_assets()
	player = _make_player()
	add_child(player)
	cam = Camera2D.new()
	add_child(cam)
	cam.position = player.position
	_setup_hud()
	_setup_net()
	_prime_chunks(Vector2i(0, 0))
	print("overworld ready; shot flag=", OS.get_environment("WILDLOOM_SHOT"))
	if OS.get_environment("WILDLOOM_SHOT") == "1":
		await get_tree().create_timer(4.5).timeout
		print("saving shot")
		var img := get_viewport().get_texture().get_image()
		img.save_png("res://shot.png")
		get_tree().quit()

func _process(delta: float) -> void:
	var dir := Vector2.ZERO
	if Input.is_physical_key_pressed(KEY_D) or Input.is_physical_key_pressed(KEY_RIGHT):
		dir.x += 1
	if Input.is_physical_key_pressed(KEY_A) or Input.is_physical_key_pressed(KEY_LEFT):
		dir.x -= 1
	if Input.is_physical_key_pressed(KEY_S) or Input.is_physical_key_pressed(KEY_DOWN):
		dir.y += 1
	if Input.is_physical_key_pressed(KEY_W) or Input.is_physical_key_pressed(KEY_UP):
		dir.y -= 1
	ws.poll()
	_poll_net()
	move_accum += delta
	if dir != Vector2.ZERO and not in_battle:
		player.position += dir.normalized() * SPEED * delta
		player.position = Vector2(roundf(player.position.x), roundf(player.position.y))
		_set_facing(dir)
	cam.position = player.position
	var pc := _chunk_of(player.position)
	_ensure_chunks_around(pc)
	if joined and positioned and ws.get_ready_state() == WebSocketPeer.STATE_OPEN and move_accum > 0.1:
		move_accum = 0.0
		ws.send_text(JSON.stringify({ "t": "move", "x": player.position.x, "y": player.position.y, "facing": 2 }))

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
	if f == null:
		push_error("overworld: cannot open %s" % path)
		return Image.create(TILE, TILE, false, Image.FORMAT_RGBA8)
	var data := f.get_buffer(f.get_length())
	f.close()
	var img := Image.new()
	if img.load_png_from_buffer(data) != OK:
		push_error("overworld: bad PNG %s" % path)
		return Image.create(TILE, TILE, false, Image.FORMAT_RGBA8)
	return img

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

func _blit_prop(img: Image, prop: Image, ox: int, oy: int) -> void:
	for y in TILE:
		for x in TILE:
			var c := prop.get_pixel(x, y)
			if c.a < 0.01:
				continue
			img.set_pixel(ox + x, oy + y, c)

func _maybe_prop(img: Image, ox: int, oy: int, gx: int, gy: int, terrain: String) -> void:
	var density: float = float(PROP_DENSITY.get(terrain, 0.0))
	if density <= 0.0 or WorldGen.hash2(gx, gy, 777) >= density:
		return
	var list: Array = PROP_LISTS.get(terrain, [])
	if list.is_empty():
		return
	var which := clampi(int(WorldGen.hash2(gx * 5 + 3, gy * 5 + 1, 778) * float(list.size())), 0, list.size() - 1)
	_blit_prop(img, prop_imgs[String(list[which])], ox, oy)

# ---------------------------------------------------------------------------
# Chunk baking
# ---------------------------------------------------------------------------

func _bake_chunk(cx: int, cy: int) -> void:
	var key := Vector2i(cx, cy)
	if chunks.has(key):
		return
	var img := Image.create(CHUNK_PX, CHUNK_PX, false, Image.FORMAT_RGBA8)
	for ty in CHUNK:
		for tx in CHUNK:
			var gx := cx * CHUNK + tx
			var gy := cy * CHUNK + ty
			var terrain: String = WorldGen.terrain_at(seed_str, gx, gy)
			var variant := clampi(int(WorldGen.hash2(gx, gy, 4242) * 6.0), 0, 5)
			var src: Image = tile_imgs["%s_%d" % [terrain, variant]]
			img.blit_rect(src, Rect2i(0, 0, TILE, TILE), Vector2i(tx * TILE, ty * TILE))
			_apply_macro(img, tx * TILE, ty * TILE, gx, gy)
			_maybe_prop(img, tx * TILE, ty * TILE, gx, gy, terrain)
	# Direction-aware dithered seams, baked into the same image.
	for ty in CHUNK:
		for tx in CHUNK:
			var gx := cx * CHUNK + tx
			var gy := cy * CHUNK + ty
			var own: String = WorldGen.terrain_at(seed_str, gx, gy)
			var seed: int = gx * 31 + gy * 17
			var right: String = WorldGen.terrain_at(seed_str, gx + 1, gy)
			var left: String = WorldGen.terrain_at(seed_str, gx - 1, gy)
			var down: String = WorldGen.terrain_at(seed_str, gx, gy + 1)
			var up: String = WorldGen.terrain_at(seed_str, gx, gy - 1)
			if right != own:
				if (own == "water") != (right == "water"):
					_draw_shore(img, tx * TILE, ty * TILE, 1, seed, own, own == "water")
				else:
					_draw_fringe(img, tx * TILE + TILE, ty * TILE, 1, own, right, seed)
			if left != own:
				if (own == "water") != (left == "water"):
					_draw_shore(img, tx * TILE, ty * TILE, 0, seed + 7, own, own == "water")
				else:
					_draw_fringe(img, tx * TILE, ty * TILE, 0, own, left, seed + 7)
			if down != own:
				if (own == "water") != (down == "water"):
					_draw_shore(img, tx * TILE, ty * TILE, 3, seed + 13, own, own == "water")
				else:
					_draw_fringe(img, tx * TILE, ty * TILE + TILE, 3, own, down, seed + 13)
			if up != own:
				if (own == "water") != (up == "water"):
					_draw_shore(img, tx * TILE, ty * TILE, 2, seed + 23, own, own == "water")
				else:
					_draw_fringe(img, tx * TILE, ty * TILE, 2, own, up, seed + 23)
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
			var b := int(248.0 + macro * 96.0)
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

func _draw_fringe(img: Image, x: int, y: int, dir: int, own: String, other: String, seed: int) -> void:
	var own_c: Color = BASE_COLORS.get(own, Color("#8a96a3"))
	var other_c: Color = BASE_COLORS.get(other, Color("#8a96a3"))
	var mix_c := Color(lerpf(own_c.r, other_c.r, 0.5), lerp(own_c.g, other_c.g, 0.5), lerp(own_c.b, other_c.b, 0.5))
	for d in 5:
		var keep := 0.55 if d == 0 else (0.4 if d == 1 else (0.28 if d == 2 else (0.18 if d == 3 else 0.1)))
		for i in TILE:
			var h := float((i * 7 + d * 3 + seed) % 10) / 10.0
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
				img.set_pixel(px, py, other_c)
		if d == 0:
			for i in TILE:
				var h := float((i * 5 + seed) % 10) / 10.0
				if h >= 0.35:
					continue
				var px := 0
				var py := 0
				if dir == 0:
					px = x; py = y + i
				elif dir == 1:
					px = x + TILE - 1; py = y + i
				elif dir == 2:
					px = x + i; py = y
				else:
					px = x + i; py = y + TILE - 1
				if px >= 0 and px < CHUNK_PX and py >= 0 and py < CHUNK_PX:
					img.set_pixel(px, py, mix_c)

func _draw_shore(img: Image, x: int, y: int, dir: int, seed: int, own: String, own_water: bool) -> void:
	# Shoreline pass on the tile's own edge facing the neighbour: foam
	# pixels hug the water side, a wet-sand rim darkens the land side.
	var own_c: Color = BASE_COLORS.get(own, Color("#8a96a3"))
	for d in 3:
		var keep := 0.0
		var col := Color(0.0, 0.0, 0.0)
		if own_water:
			if d == 0:
				keep = 0.55
				col = Color(242.0 / 255.0, 249.0 / 255.0, 253.0 / 255.0)
			elif d == 1:
				keep = 0.3
				col = Color(207.0 / 255.0, 230.0 / 255.0, 248.0 / 255.0)
			else:
				continue
		else:
			if d == 0:
				keep = 0.7
				col = Color(own_c.r * 0.55, own_c.g * 0.55, own_c.b * 0.55)
			else:
				keep = 0.35
				col = Color(own_c.r * 0.68, own_c.g * 0.68, own_c.b * 0.68)
		for i in range(TILE):
			var h := float((i * 7 + d * 3 + seed) % 10) / 10.0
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
	s.position = Vector2(0, 6)
	s.z_index = 4
	return s

func _make_player() -> Node2D:
	var n := Node2D.new()
	n.add_child(_make_shadow())
	var anim := AnimatedSprite2D.new()
	anim.sprite_frames = _make_trainer_frames(0)
	anim.play("front")
	anim.texture_filter = CanvasItem.TEXTURE_FILTER_NEAREST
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

func _setup_net() -> void:
	remote_layer = Node2D.new()
	add_child(remote_layer)
	var url := OS.get_environment("WILDLOOM_WS")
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
			player_anim.sprite_frames = _make_trainer_frames(_colorway_for(my_name))
			player_anim.play("front")
			player.position = Vector2(roundf(float(selfd.get("x", 0))), roundf(float(selfd.get("y", 0))))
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
			if battle_label != null:
				battle_label.text = String(msg.get("line", ""))
			in_battle = false
			pvp_mode = false
			self_xp = int(msg.get("xp", self_xp))
			self_level = int(msg.get("level", self_level))
			self_xp_needed = maxi(self_level * 20, 1)
			_refresh_status()
			await get_tree().create_timer(1.6).timeout
			if battle_ui != null:
				battle_ui.queue_free()
				battle_ui = null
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

func _open_battle(enemy: Dictionary, is_pvp: bool) -> void:
	# Overworld screenshots must show the world, not a battle; set
	# WILDLOOM_ALLOW_BATTLE=1 when the shot is meant to capture a battle.
	if shot_mode and OS.get_environment("WILDLOOM_ALLOW_BATTLE") != "1":
		return
	in_battle = true
	pvp_mode = is_pvp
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
	my_anim.sprite_frames = _make_trainer_frames(_colorway_for(my_name))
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
	battle_label.position = Vector2(10, 8)
	battle_label.size = Vector2(250, 44)
	battle_label.add_theme_font_size_override("font_size", 11)
	battle_label.add_theme_color_override("font_color", Color("#ffffff"))
	battle_label.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	if is_pvp:
		battle_label.text = "%s (Lv%d) wants to battle!" % [head, int(enemy.get("level", 5))]
	else:
		battle_label.text = "A wild %s (Lv%d) appears!" % [head, int(enemy.get("level", 5))]
	msg.add_child(battle_label)
	var attack_btn := Button.new()
	attack_btn.text = "Attack"
	attack_btn.position = Vector2(296, 14)
	attack_btn.size = Vector2(78, 32)
	attack_btn.add_theme_font_size_override("font_size", 11)
	attack_btn.pressed.connect(_on_attack)
	msg.add_child(attack_btn)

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
	lbl.position = Vector2(-90, -24)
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