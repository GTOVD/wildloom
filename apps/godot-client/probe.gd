extends SceneTree
func _init() -> void:
	for p in [Vector2i(16,-20), Vector2i(22,-32), Vector2i(18,-22), Vector2i(20,-30)]:
		print(p.x, " ", p.y, " => ", WorldGen.terrain_at("wildloom", p.x, p.y))
	quit()
