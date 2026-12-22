# Wildloom overworld (Godot 4) — baked-chunk renderer ported from the Phaser
# version: each 16x16 chunk is painted once into a single Image (terrain tiles,
# macro luminance drift, direction-aware dithered seams) and shown as one
# Sprite2D, so per-frame cost stays tiny. WASD/arrows to walk.
extends Node2D

const WorldGen = preload("res://scripts/worldgen.gd")

const TILE := 16
const CHUNK := 16
const CHUNK_PX := CHUNK * TILE
const SPEED := 8.0 * TILE  # tiles/sec * px

const TERRAIN_KEYS := ["grass", "tall_grass", "water", "sand", "rock", "snow",
	"volcanic", "crystal", "storm", "void", "path"]

const PALETTES := {
	"grass": ["#4aa454", "#449b4e", "#50ae5b", "#3f9149"],
	"tall_grass": ["#2c7a3c", "#277136", "#338544", "#226a30"],
	"water": ["#2f86d6", "#2a7cc9", "#358fdd", "#2573b8"],
	"sand": ["#e6d29a", "#dfca8f", "#eedaa7", "#d6c186"],
	"rock": ["#8a96a3", "#828e9b", "#929ea9", "#7a8693"],
	"snow": ["#e8f1f7", "#e2ecf4", "#eef5fa", "#d9e7f1"],
	"volcanic": ["#5a3226", "#522d22", "#63382a", "#4a281e"],
	"crystal": ["#7a6ec8", "#7266bf", "#8478d2", "#6a5eb4"],
	"storm": ["#46536a", "#414d63", "#4b5871", "#3c4759"],
	"void": ["#241f33", "#211c2f", "#272237", "#1e1a2b"],
	"path": ["#a08657", "#977d4f", "#ab9060", "#8d7448"],
}

const BASE_COLORS := {
	"grass": Color("#4aa454"),
	"tall_grass": Color("#2c7a3c"),
	"water": Color("#2277cc"),
	"sand": Color("#e6d29a"),
	"rock": Color("#8a96a3"),
	"snow": Color("#e8f1f7"),
	"volcanic": Color("#5a3226"),
	"crystal": Color("#7a6ec8"),
	"storm": Color("#46536a"),
	"void": Color("#241f33"),
	"path": Color("#a08657"),
}

const ART_SEEDS := {
	"grass": 3, "tall_grass": 5, "water": 7, "sand": 11, "rock": 13, "snow": 17,
	"volcanic": 19, "crystal": 23, "storm": 29, "void": 31, "path": 37,
}

var seed_str := "godot-demo"
var tile_imgs := {}
var chunks := {}
var player: Node2D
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
var hud_layer: CanvasLayer

# Own progression (server-authoritative; refreshed from welcome/battleEnd)
var self_level := 5
var self_xp := 0
var self_xp_needed := 100
var status_label: Label

func _ready() -> void:
	_build_tile_images()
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
	cam.position = player.position
	var pc := _chunk_of(player.position)
	_ensure_chunks_around(pc)
	if joined and positioned and ws.get_ready_state() == WebSocketPeer.STATE_OPEN and move_accum > 0.1:
		move_accum = 0.0
		ws.send_text(JSON.stringify({ "t": "move", "x": player.position.x, "y": player.position.y, "facing": 2 }))

func _setup_hud() -> void:
	hud_layer = CanvasLayer.new()
	add_child(hud_layer)
	var box := VBoxContainer.new()
	box.position = Vector2(12, 12)
	hud_layer.add_child(box)
	status_label = Label.new()
	status_label.text = "Lv 5 — XP 0/100"
	status_label.add_theme_font_size_override("font_size", 14)
	status_label.add_theme_color_override("font_color", Color("#ffffff"))
	status_label.add_theme_color_override("font_outline_color", Color("#000000"))
	status_label.add_theme_constant_override("outline_size", 4)
	box.add_child(status_label)
	var btn := Button.new()
	btn.text = "Challenge"
	btn.tooltip_text = "Challenge the nearest trainer (within 6 tiles)"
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

func _build_tile_images() -> void:
	for terrain in TERRAIN_KEYS:
		for v in 3:
			tile_imgs["%s_%d" % [terrain, v]] = _paint_tile(terrain, v)

func _paint_tile(terrain: String, v: int) -> Image:
	var img := Image.create(TILE, TILE, false, Image.FORMAT_RGBA8)
	var pal: Array = PALETTES[terrain]
	var seed: int = int(ART_SEEDS[terrain]) + v * 101
	for y in TILE:
		for x in TILE:
			var r: float = WorldGen.vnoise(float(x / 2.0), float(y / 2.0), seed) * 0.7 \
				+ WorldGen.vnoise(float(x), float(y), seed) * 0.3
			var idx := clampi(int(r * float(pal.size())), 0, pal.size() - 1)
			img.set_pixel(x, y, Color.html(String(pal[idx])))
	_accents(img, terrain, seed)
	return img

func _accents(img: Image, terrain: String, seed: int) -> void:
	match terrain:
		"grass":
			for i in 5:
				var x := 1 + int(WorldGen.hash2(i, 7, seed) * 13.0)
				var y := 2 + int(WorldGen.hash2(i, 13, seed) * 12.0)
				img.set_pixel(x, y, Color("#2f7a42"))
				img.set_pixel(x, y - 1, Color("#2f7a42"))
				img.set_pixel(x, y - 2, Color("#66c173"))
		"tall_grass":
			for x in range(1, TILE, 3):
				var h := 6 + int(WorldGen.hash2(x, 5, seed) * 6.0)
				for dy in range(TILE - h, TILE):
					img.set_pixel(x, dy, Color("#1d5c2a" if dy < TILE - h + 2 else "#277136"))
		"water":
			for y in [3, 7]:
				for x in range(1, TILE, 5):
					img.set_pixel(x, y + (1 if WorldGen.hash2(x, y, seed) > 0.5 else 0), Color("#6fb3ec"))
		"sand":
			for i in 8:
				var x := int(WorldGen.hash2(i, 1, seed) * 15.0)
				var y := int(WorldGen.hash2(i, 2, seed) * 15.0)
				img.set_pixel(x, y, Color("#c9b276" if i % 2 == 1 else "#f4e6bd"))
		"snow":
			for i in 5:
				var x := int(WorldGen.hash2(i, 4, seed) * 15.0)
				var y := int(WorldGen.hash2(i, 5, seed) * 15.0)
				img.set_pixel(x, y, Color("#ffffff"))
			var dx := 1 + int(WorldGen.hash2(3, 9, seed) * 4.0)
			var dy := 4 + int(WorldGen.hash2(4, 10, seed) * 6.0)
			for i in 10:
				img.set_pixel(dx, dy, Color("#f8fbfe"))
				img.set_pixel(dx, dy + 1, Color("#c2d9e8"))
				dx += 1
				dy = clampi(dy + (1 if WorldGen.hash2(i, 11, seed) > 0.6 else (-1 if WorldGen.hash2(i, 12, seed) > 0.6 else 0)), 2, 13)
				if dx >= 14:
					break
		"void":
			for i in 10:
				var x := int(WorldGen.hash2(i, 7, seed) * 16.0)
				var y := int(WorldGen.hash2(i, 8, seed) * 16.0)
				img.set_pixel(clampi(x, 0, 15), clampi(y, 0, 15), Color("#cfd8dc" if i % 3 == 0 else "#8f86c8"))
		"volcanic":
			var lx := 1
			var ly := 4 + int(WorldGen.hash2(1, 1, seed) * 6.0)
			for i in 12:
				img.set_pixel(lx, clampi(ly, 1, 14), Color("#f2a03c" if WorldGen.hash2(i, 2, seed) > 0.7 else "#e8541e"))
				lx += 1
				ly = clampi(ly + (1 if WorldGen.hash2(i, 3, seed) > 0.5 else (-1 if WorldGen.hash2(i, 4, seed) > 0.6 else 0)), 1, 14)
				if lx >= 15:
					break
		_:
			pass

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
			var variant := clampi(int(WorldGen.vnoise(float(gx / 7.0), float(gy / 7.0), 99) * 4.0), 0, 2)
			var src: Image = tile_imgs["%s_%d" % [terrain, variant]]
			img.blit_rect(src, Rect2i(0, 0, TILE, TILE), Vector2i(tx * TILE, ty * TILE))
			_apply_macro(img, tx * TILE, ty * TILE, gx, gy)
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
				_draw_fringe(img, tx * TILE + TILE, ty * TILE, 1, own, right, seed)
			if left != own:
				_draw_fringe(img, tx * TILE, ty * TILE, 0, own, left, seed + 7)
			if down != own:
				_draw_fringe(img, tx * TILE, ty * TILE + TILE, 3, own, down, seed + 13)
			if up != own:
				_draw_fringe(img, tx * TILE, ty * TILE, 2, own, up, seed + 23)
	var tex := ImageTexture.create_from_image(img)
	var s := Sprite2D.new()
	s.texture = tex
	s.centered = false
	s.position = Vector2(cx * CHUNK_PX, cy * CHUNK_PX)
	add_child(s)
	chunks[key] = s

func _apply_macro(img: Image, x: int, y: int, gx: int, gy: int) -> void:
	var macro: float = WorldGen.vnoise(float(gx / 24.0), float(gy / 24.0), 55) - 0.5
	var b := int(252.0 + macro * 22.0)
	if b >= 255 and b <= 255:
		return
	var overlay := Color(12.0 / 255.0, 10.0 / 255.0, 20.0 / 255.0)
	var alpha := 0.0
	if b < 255:
		alpha = float(255 - b) / 255.0 * 0.8
	else:
		overlay = Color(1.0, 252.0 / 255.0, 240.0 / 255.0)
		alpha = float(b - 255) / 255.0 * 0.8
	for yy in range(TILE):
		for xx in range(TILE):
			var c := img.get_pixel(x + xx, y + yy)
			img.set_pixel(x + xx, y + yy, Color(
				lerpf(c.r, overlay.r, alpha),
				lerpf(c.g, overlay.g, alpha),
				lerpf(c.b, overlay.b, alpha), 1.0))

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

# ---------------------------------------------------------------------------
# Player
# ---------------------------------------------------------------------------

func _make_player() -> Node2D:
	var n := Node2D.new()
	var img := Image.create(TILE, TILE, false, Image.FORMAT_RGBA8)
	# tiny pixel trainer: cap, face, shirt, pants
	for y in range(2, 5):
		for x in range(5, 11):
			img.set_pixel(x, y, Color("#d23b3b"))
	for y in range(5, 7):
		for x in range(6, 10):
			img.set_pixel(x, y, Color("#e8b48a"))
	for y in range(7, 12):
		for x in range(5, 11):
			img.set_pixel(x, y, Color("#c23a3a"))
	for y in range(12, 16):
		for x in range(6, 10):
			img.set_pixel(x, y, Color("#2b3550"))
	var tex := ImageTexture.create_from_image(img)
	var s := Sprite2D.new()
	s.texture = tex
	s.z_index = 5
	n.add_child(s)
	var tag := _make_tag_label()
	n.add_child(tag)
	n.set_meta("tag", tag)
	return n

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
			player.position = Vector2(float(selfd.get("x", 0)), float(selfd.get("y", 0)))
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
				remote[id].position = Vector2(float(msg.get("x", 0)), float(msg.get("y", 0)))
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

func _apply_players(players: Array) -> void:
	for p in players:
		var id := String(p.get("id", ""))
		if id == "" or id == self_id:
			continue
		var lvl := int(p.get("level", 5))
		if not remote.has(id):
			var n := _make_trainer(lvl)
			remote_layer.add_child(n)
			remote[id] = n
		_set_tag(remote[id], "%s (Lv%d)" % [String(p.get("name", "Trainer")), lvl])
		remote[id].position = Vector2(float(p.get("x", 0)), float(p.get("y", 0)))

func _open_battle(enemy: Dictionary, is_pvp: bool) -> void:
	in_battle = true
	pvp_mode = is_pvp
	battle_ui = CanvasLayer.new()
	add_child(battle_ui)
	var panel := PanelContainer.new()
	panel.position = Vector2(250, 380)
	battle_ui.add_child(panel)
	var box := VBoxContainer.new()
	box.custom_minimum_size = Vector2(320, 0)
	panel.add_child(box)
	var head := String(enemy.get("name", "?"))
	if is_pvp:
		battle_label = Label.new()
		battle_label.text = "Trainer battle: %s (Lv%d) — HP %d/%d" % [head, int(enemy.get("level", 5)), int(enemy.get("hp", 0)), int(enemy.get("maxHp", 1))]
	else:
		battle_label = Label.new()
		battle_label.text = "A wild %s (Lv%d) appears!" % [head, int(enemy.get("level", 5))]
	box.add_child(battle_label)
	# HP bars: you + foe
	var bars := HBoxContainer.new()
	bars.custom_minimum_size = Vector2(320, 0)
	box.add_child(bars)
	var left := VBoxContainer.new()
	left.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	bars.add_child(left)
	var your_lbl := Label.new()
	your_lbl.text = "You  %d/%d" % [self_hp, self_max_hp]
	left.add_child(your_lbl)
	you_bar = ProgressBar.new()
	you_bar.min_value = 0
	you_bar.max_value = float(maxi(self_max_hp, 1))
	you_bar.value = float(self_hp)
	you_bar.show_percentage = false
	you_bar.custom_minimum_size = Vector2(0, 14)
	left.add_child(you_bar)
	var right := VBoxContainer.new()
	right.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	bars.add_child(right)
	var foe_lbl := Label.new()
	foe_lbl.text = "%s  %d/%d" % [head, int(enemy.get("hp", 0)), int(enemy.get("maxHp", 1))]
	right.add_child(foe_lbl)
	foe_bar = ProgressBar.new()
	foe_bar.min_value = 0
	foe_bar.max_value = float(maxi(int(enemy.get("maxHp", 1)), 1))
	foe_bar.value = float(enemy.get("hp", 0))
	foe_bar.show_percentage = false
	foe_bar.custom_minimum_size = Vector2(0, 14)
	right.add_child(foe_bar)
	var attack_btn := Button.new()
	attack_btn.text = "Attack"
	attack_btn.pressed.connect(_on_attack)
	box.add_child(attack_btn)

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
	var img := Image.create(TILE, TILE, false, Image.FORMAT_RGBA8)
	var shirt := Color.from_hsv(float((level * 7) % 360) / 360.0, 0.55, 0.75)
	for y in range(2, 5):
		for x in range(5, 11):
			img.set_pixel(x, y, Color("#3a3a3a"))
	for y in range(5, 7):
		for x in range(6, 10):
			img.set_pixel(x, y, Color("#e8b48a"))
	for y in range(7, 12):
		for x in range(5, 11):
			img.set_pixel(x, y, shirt)
	for y in range(12, 16):
		for x in range(6, 10):
			img.set_pixel(x, y, Color("#26262e"))
	var s := Sprite2D.new()
	s.texture = ImageTexture.create_from_image(img)
	s.z_index = 5
	n.add_child(s)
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