"use client";

// Dev-only sprite preview: boots a hidden Phaser game, runs generateAssets(),
// then shows every generated canvas texture in a labeled grid so the pixel
// art can be inspected without wiring it into the world scene.

import { useEffect, useRef, useState } from "react";

const KEYS = [
  // terrain tiles (3 variants each)
  ...["grass", "tall_grass", "water", "sand", "rock", "snow", "volcanic", "crystal", "storm", "void"].flatMap((t) =>
    [0, 1, 2].map((v) => `ptile_${t}_${v}`),
  ),
  "water_0",
  "water_1",
  "water_2",
  "water_3",
  "edge_grass_top",
  "edge_sand_right",
  "edge_rock_bottom",
  "cliff_top",
  "cliff_face",
  "tree_oak",
  "tree_pine",
  "bush",
  "house",
  "trainer_down_0",
  "trainer_down_1",
  "trainer_up_0",
  "trainer_left_0",
  "trainer_right_0",
  "stump",
  "mushroom",
  "reed",
  "log",
  "crop",
  "flower_red",
  "flower_yellow",
  "fence",
  "sign",
  "crate",
  "ptile_path_0",
  "ptile_path_1",
  "bridge_h",
  "bridge_v",
  "dock",
  "crop_0",
  "crop_1",
  "rock_prop",
  "npc_0_down_0",
  "npc_1_down_0",
  "npc_2_down_0",
  "npc_1_left_0",
  "creature_prev_0",
  "creature_prev_1",
  "creature_prev_2",
  "creature_prev_3",
  "creature_prev_4",
];

export default function ArtPreviewPage() {
  const holder = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (!holder.current) return;
    let cancelled = false;
    let done = false;

    let game: { destroy: (x: boolean) => void } | null = null;

    void (async () => {
      const phaserMod = await import("phaser");
      const Phaser = (phaserMod as unknown as { default?: typeof import("phaser") }).default ?? phaserMod;
      const { generateAssets } = await import("@/game/world/sprites");
      const { generateCreature } = await import("@/game/world/creatures");
      if (cancelled || !holder.current) return;

      class PreviewScene extends Phaser.Scene {
        constructor() {
          super("preview");
        }
        create(): void {
          try {
            generateAssets(this);
            for (let i = 0; i < 5; i++) generateCreature(this, `creature_prev_${i}`, i * 97 + 13);
          } catch (err) {
            const pre = document.createElement("pre");
            pre.textContent = `asset error: ${String(err)}`;
            pre.style.cssText = "color:#f88;font-family:monospace;";
            holder.current?.appendChild(pre);
            setReady(true);
          }
          if (!done && holder.current) {
            done = true;
            const host = holder.current;
            host.innerHTML = "";
            for (const key of KEYS) {
              if (!this.textures.exists(key)) continue;
              const tex = this.textures.get(key);
              const src = tex.getSourceImage() as HTMLCanvasElement;
              const cell = document.createElement("div");
              cell.style.cssText =
                "display:flex;flex-direction:column;align-items:center;gap:4px;background:#1a1626;padding:8px;border-radius:6px;";
              const label = document.createElement("span");
              label.textContent = key;
              label.style.cssText = "font-size:10px;color:#9aa;font-family:monospace;";
              const img = document.createElement("canvas");
              img.width = src.width;
              img.height = src.height;
              const ctx = img.getContext("2d")!;
              ctx.drawImage(src, 0, 0);
              img.style.cssText = "image-rendering:pixelated;";
              // show small tiles at 4x, big sprites at 2x
              const scale = src.width > 20 ? 2 : 4;
              img.style.width = `${src.width * scale}px`;
              img.style.height = `${src.height * scale}px`;
              cell.appendChild(img);
              cell.appendChild(label);
              host.appendChild(cell);
            }
            setReady(true);
          }
          this.scene.pause();
        }
      }

      game = new Phaser.Game({
        type: Phaser.CANVAS,
        width: 64,
        height: 64,
        scene: PreviewScene,
        audio: { noAudio: true },
      });
    })();

    return () => {
      cancelled = true;
      game?.destroy(true);
    };
  }, []);

  return (
    <main style={{ padding: 24, background: "#0e0a14", minHeight: "100vh" }}>
      <h1 style={{ color: "#cfd8dc", fontFamily: "monospace" }}>Wildloom asset preview</h1>
      {!ready && <p style={{ color: "#9aa" }}>Generating assets…</p>}
      <div
        ref={holder}
        style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(120px, 1fr))", gap: 10 }}
      />
    </main>
  );
}