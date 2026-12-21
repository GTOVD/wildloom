// Phaser WorldScene — top-down overworld. Terrain and scenery are pre-rendered
// to canvas textures once (fast to blit, unlike per-frame Graphics re-emission)
// and drawn as images with depth sorting. The React host pumps chunk_data
// messages from Colyseus into setChunk(); the scene reports movement and
// encounter probes back through the events callbacks.

import * as Phaser from "phaser";

import { generateAssets } from "./sprites";

const TILE_PX = 16;
const RENDER_TILE = 32;
const MOVE_TILES_PER_SECOND = 8;
const DAY_LENGTH_MS = 150000;

// Maps a biome id to the terrain rendered for its tiles.
const BIOME_TERRAIN: Record<string, string> = {
  ancient_rainforest: "tall_grass",
  deep_ocean_trench: "water",
  tundra_shelf: "snow",
  prismatic_salt_flat: "sand",
  neutral_arena: "grass",
  volcanic_rift: "volcanic",
  magma_chamber: "volcanic",
  crystalline_cavern: "crystal",
  thunderhead_storm: "storm",
  near_vacuum_expanse: "void",
};

// Base fill colors per terrain.
const TERRAIN_BASE: Record<string, number> = {
  grass: 0x4aa454,
  tall_grass: 0x2c7a3c,
  water: 0x2277cc,
  sand: 0xe6d29a,
  rock: 0x8a96a3,
  snow: 0xe8f1f7,
  volcanic: 0x5a3226,
  crystal: 0x7a6ec8,
  storm: 0x46536a,
  void: 0x241f33,
};

export interface WorldSceneEvents {
  onMove: (x: number, y: number, facing: 0 | 1 | 2 | 3) => void;
  onEnterTile: (x: number, y: number) => void;
}

export interface SerializedTile {
  primary: string;
  secondary?: string;
  blend: number;
}

export interface ChunkPayload {
  cx: number;
  cy: number;
  size: number;
  tiles: SerializedTile[][];
  /// Optional (size+2)x(size+2) tile grid starting one tile before the chunk
  /// origin, so seams can blend correctly across chunk borders.
  halo?: SerializedTile[][];
  colors: Record<string, string>;
}

interface PeerEntry {
  rect: Phaser.GameObjects.Rectangle;
  text: Phaser.GameObjects.Text;
}

export class WorldScene extends Phaser.Scene {
  private events_!: WorldSceneEvents;
  private tileAtG?: (x: number, y: number) => SerializedTile | undefined;
  private chunkObjects = new Map<string, Phaser.GameObjects.GameObject[]>();
  private colorMap: Record<string, string> = {};

  private playerSprite!: Phaser.GameObjects.Sprite;
  private playerShadow!: Phaser.GameObjects.Ellipse;
  private vignette!: Phaser.GameObjects.Image;
  private ambient!: Phaser.GameObjects.Rectangle;
  private cam!: Phaser.Cameras.Scene2D.Camera;

  private px = 0;
  private py = 0;
  private facing: 0 | 1 | 2 | 3 = 2;
  private lastTileX = 0;
  private lastTileY = 0;
  private accumMs = 0;
  private dayTime = 0.35;
  private sunOffset = { x: 0, y: 0 };
  private tilesReady = false;
  private pendingChunks: ChunkPayload[] = [];
  private cursors!: Phaser.Types.Input.Keyboard.CursorKeys;
  private wasdKeys!: { [k: string]: Phaser.Input.Keyboard.Key };
  private peers = new Map<string, PeerEntry>();

  constructor() {
    super("WorldScene");
  }

  init(data: { events: WorldSceneEvents; tileAtG?: (x: number, y: number) => SerializedTile | undefined }): void {
    this.events_ = data.events;
    this.tileAtG = data.tileAtG;
  }

  preload(): void {
    this.load.svg("player", "/art/player.svg", { width: TILE_PX, height: TILE_PX });
  }

  create(): void {
    this.cam = this.cameras.main;
    this.cam.setBackgroundColor("#0e0a14");
    this.cam.setSize(this.scale.width, this.scale.height);

    this.makeTileTextures();
    generateAssets(this);

    this.playerShadow = this.add.ellipse(0, 0, 12, 5, 0x000000, 0.3).setDepth(9);
    this.playerSprite = this.add.sprite(0, 0, "trainer_down_0").setDepth(10);
    this.playerSprite.play("walk_down");

    this.setupLighting();

    // Tiles + textures now exist; flush any chunks that streamed in early.
    this.tilesReady = true;
    const pending = this.pendingChunks.splice(0);
    pending.forEach((p) => this.setChunk(p));

    // Prime the local neighbourhood instantly from the deterministic provider
    // so the screen fills without waiting on server chunk streams.
    if (this.tileAtG) {
      for (let cy = -2; cy <= 2; cy++) {
        for (let cx = -2; cx <= 2; cx++) {
          const tiles: SerializedTile[][] = [];
          for (let ty = 0; ty < 16; ty++) {
            const row: SerializedTile[] = [];
            for (let tx = 0; tx < 16; tx++) {
              row.push(this.tileAtG(cx * 16 + tx, cy * 16 + ty) as SerializedTile);
            }
            tiles.push(row);
          }
          this.setChunk({ cx, cy, size: 16, tiles, colors: {} });
        }
      }
    }

    if (this.input.keyboard) {
      this.cursors = this.input.keyboard.createCursorKeys();
      this.wasdKeys = this.input.keyboard.addKeys({
        W: Phaser.Input.Keyboard.KeyCodes.W,
        A: Phaser.Input.Keyboard.KeyCodes.A,
        S: Phaser.Input.Keyboard.KeyCodes.S,
        D: Phaser.Input.Keyboard.KeyCodes.D,
      }) as Record<string, Phaser.Input.Keyboard.Key>;
    }

    this.updateCamera();
  }

  // Pre-render every terrain tile (3 shade variants) and the scenery sprites
  // to canvas textures once. Blitting these images is far cheaper than redrawing
  // thousands of Graphics commands every frame.
  private makeTileTextures(): void {
    if (this.textures.exists("tile_grass_1")) return;
    const terrains = Object.keys(TERRAIN_BASE);
    for (const terrain of terrains) {
      for (let v = 0; v < 3; v++) {
        const tex = this.textures.createCanvas(`tile_${terrain}_${v}`, RENDER_TILE, RENDER_TILE);
        if (!tex) continue;
        paintTerrain(tex.getContext(), terrain, v - 1);
        tex.refresh();
      }
    }
    // Scenery sprites — trees and bushes are deliberately larger than one tile.
    addSprite(this, "tree", 56, 64, paintTree);
    addSprite(this, "bush", 40, 36, paintBush);
    addSprite(this, "rock", 40, 34, paintRock);
    addSprite(this, "flower", 16, 16, paintFlower);
  }

  // Atmospheric lighting: a soft vignette darkens the screen edges and a cool
  // ambient grade tint keeps the scene from reading as a flat tile grid.
  private setupLighting(): void {
    if (!this.textures.exists("vignette")) {
      const size = 512;
      const canvas = document.createElement("canvas");
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext("2d")!;
      const grad = ctx.createRadialGradient(
        size / 2, size / 2, size * 0.22,
        size / 2, size / 2, size * 0.72,
      );
      grad.addColorStop(0, "rgba(8,6,16,0)");
      grad.addColorStop(0.65, "rgba(8,6,16,0.12)");
      grad.addColorStop(1, "rgba(8,6,16,0.55)");
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, size, size);
      this.textures.addCanvas("vignette", canvas);
    }
    this.vignette = this.add
      .image(0, 0, "vignette")
      .setOrigin(0)
      .setScrollFactor(0)
      .setDepth(200)
      .setDisplaySize(this.cam.width, this.cam.height);
    this.ambient = this.add
      .rectangle(0, 0, this.cam.width, this.cam.height, 0x3a4a6b, 0.1)
      .setOrigin(0)
      .setScrollFactor(0)
      .setDepth(199);
  }

  override update(_time: number, delta: number): void {
    let dx = 0;
    let dy = 0;
    const left = this.cursors?.left.isDown || this.wasdKeys?.A?.isDown;
    const right = this.cursors?.right.isDown || this.wasdKeys?.D?.isDown;
    const up = this.cursors?.up.isDown || this.wasdKeys?.W?.isDown;
    const down = this.cursors?.down.isDown || this.wasdKeys?.S?.isDown;
    if (left) dx -= 1;
    if (right) dx += 1;
    if (up) dy -= 1;
    if (down) dy += 1;
    if (dx !== 0 || dy !== 0) {
      const len = Math.hypot(dx, dy);
      const step = (MOVE_TILES_PER_SECOND * delta) / 1000;
      this.px += (dx / len) * step;
      this.py += (dy / len) * step;
      if (Math.abs(dy) > Math.abs(dx)) this.facing = dy < 0 ? 0 : 2;
      else this.facing = dx > 0 ? 1 : 3;

      const dirName = this.facing === 0 ? "up" : this.facing === 1 ? "right" : this.facing === 2 ? "down" : "left";
      if (this.playerSprite.anims.currentAnim?.key !== `walk_${dirName}`) {
        this.playerSprite.play(`walk_${dirName}`);
      }

      this.updateCamera();
      this.events_.onMove(this.px, this.py, this.facing);

      const tileX = Math.floor(this.px);
      const tileY = Math.floor(this.py);
      if (tileX !== this.lastTileX || tileY !== this.lastTileY) {
        this.lastTileX = tileX;
        this.lastTileY = tileY;
        this.events_.onEnterTile(tileX, tileY);
      }
    }
    this.accumMs += delta;
    this.dayTime = (this.dayTime + delta / DAY_LENGTH_MS) % 1;
    this.applyDayNight();
  }

  // Drives the day/night cycle: shifts the ambient grade, tightens the vignette
  // at night, and moves the shadow cast by the sun direction.
  private applyDayNight(): void {
    const elevation = Math.sin((this.dayTime - 0.25) * Math.PI * 2);
    const daylight = Phaser.Math.Clamp((elevation + 0.4) / 1.4, 0, 1);

    const tint = lerpColor(0x1a2340, 0x8a9ac0, daylight);
    this.ambient.setFillStyle(tint, 0.22 - daylight * 0.12);
    this.vignette.setAlpha(0.7 + (1 - daylight) * 0.3);

    const sunAngle = (this.dayTime - 0.25) * Math.PI * 2;
    this.sunOffset.x = Math.cos(sunAngle) * 5 * daylight;
    this.sunOffset.y = 3 + Math.abs(Math.sin(sunAngle)) * 3;
    this.playerShadow.setPosition(
      this.px * TILE_PX + TILE_PX / 2 + this.sunOffset.x,
      this.py * TILE_PX + TILE_PX / 2 + 12,
    );
  }

  // -------------------------------------------------------------------------

  setChunk(payload: ChunkPayload): void {
    if (!this.tilesReady) {
      this.pendingChunks.push(payload);
      return;
    }
    Object.assign(this.colorMap, payload.colors);
    const key = `${payload.cx},${payload.cy}`;
    const texKey = `chunk_${payload.cx}_${payload.cy}`;
    const existing = this.chunkObjects.get(key);
    if (existing) existing.forEach((o) => o.destroy());
    if (this.textures.exists(texKey)) this.textures.remove(texKey);

    const objs: Phaser.GameObjects.GameObject[] = [];
    const size = payload.size;
    const ox = payload.cx * size;
    const oy = payload.cy * size;

    // World-space tile accessor: prefer the local provider (instant), fall
    // back to the streamed payload and its halo ring so seams still blend
    // across chunk borders when the server stream arrives.
    const halo = payload.halo;
    const tileAtP = (gx: number, gy: number): SerializedTile | undefined => {
      const tx = gx - ox;
      const ty = gy - oy;
      if (tx >= 0 && tx < size && ty >= 0 && ty < size) return payload.tiles[ty]?.[tx];
      if (halo && halo.length === size + 2 && halo[0]?.length === size + 2) {
        return halo[ty + 1]?.[tx + 1];
      }
      return undefined;
    };
    const terrainAt = (gx: number, gy: number): string => {
      const t = this.tileAtG?.(gx, gy) ?? tileAtP(gx, gy);
      return t ? (BIOME_TERRAIN[t.primary] ?? "rock") : "rock";
    };

    // Bake the chunk's ground + seams into ONE canvas texture. Phaser re-emits
    // a Graphics command buffer every frame, so thousands of per-tile rects
    // were the lag source; a single baked image per chunk is far cheaper.
    const cnv = document.createElement("canvas");
    cnv.width = size * TILE_PX;
    cnv.height = size * TILE_PX;
    const ctx = cnv.getContext("2d") as CanvasRenderingContext2D;
    ctx.imageSmoothingEnabled = false;

    for (let ty = 0; ty < size; ty++) {
      for (let tx = 0; tx < size; tx++) {
        const gx = ox + tx;
        const gy = oy + ty;
        const terrain = terrainAt(gx, gy);
        if (terrain === "water") {
          // Water keeps animated sprites on top of the baked ground.
          const w = this.add.sprite(gx * TILE_PX + TILE_PX / 2, gy * TILE_PX + TILE_PX / 2, "water_0");
          w.play("water");
          w.setDepth(0);
          objs.push(w);
          continue;
        }
        const variant = Math.min(2, Math.max(0, Math.round((smoothNoise(gx, gy, 7) - 0.5) * 4) + 1));
        const src = this.textures.get(`ptile_${terrain}_${variant}`)?.getSourceImage() as
          | HTMLCanvasElement
          | undefined;
        if (!src) continue;
        // Random flips break the texture repetition grid.
        const f = hash2(gx, gy);
        const flipX = f < 0.5;
        const flipY = f > 0.5 && f < 0.75;
        ctx.save();
        ctx.translate(tx * TILE_PX + (flipX ? TILE_PX : 0), ty * TILE_PX + (flipY ? TILE_PX : 0));
        ctx.scale(flipX ? -1 : 1, flipY ? -1 : 1);
        ctx.drawImage(src, 0, 0);
        ctx.restore();
        // Smooth low-frequency luminance drift as a per-tile overlay.
        const macro = smoothNoise(gx, gy, 24) - 0.5;
        const b = Math.round(252 + macro * 22);
        if (b < 255) {
          ctx.fillStyle = `rgba(12,10,20,${(((255 - b) / 255) * 0.8).toFixed(3)})`;
          ctx.fillRect(tx * TILE_PX, ty * TILE_PX, TILE_PX, TILE_PX);
        } else if (b > 255) {
          ctx.fillStyle = `rgba(255,252,240,${(((b - 255) / 255) * 0.8).toFixed(3)})`;
          ctx.fillRect(tx * TILE_PX, ty * TILE_PX, TILE_PX, TILE_PX);
        }
      }
    }

    // Direction-aware dithered seams baked into the same canvas.
    for (let ty = 0; ty < size; ty++) {
      for (let tx = 0; tx < size; tx++) {
        const gx = ox + tx;
        const gy = oy + ty;
        const wx = tx * TILE_PX;
        const wy = ty * TILE_PX;
        const own = terrainAt(gx, gy);
        const seed = gx * 31 + gy * 17;
        const right = terrainAt(gx + 1, gy);
        const left = terrainAt(gx - 1, gy);
        const down = terrainAt(gx, gy + 1);
        const up = terrainAt(gx, gy - 1);
        if (right !== own) drawEdgeFringe(ctx, wx + TILE_PX, wy, 1, own, right, seed);
        if (left !== own) drawEdgeFringe(ctx, wx, wy, 0, own, left, seed + 7);
        if (down !== own) drawEdgeFringe(ctx, wx, wy + TILE_PX, 3, own, down, seed + 13);
        if (up !== own) drawEdgeFringe(ctx, wx, wy, 2, own, up, seed + 23);
      }
    }

    this.textures.addCanvas(texKey, cnv);
    const ground = this.add.image(ox * TILE_PX, oy * TILE_PX, texKey).setOrigin(0, 0).setDepth(0);
    objs.push(ground);

    // Scenery — bigger trees/bushes, depth-sorted by base.
    for (let ty = 0; ty < size; ty++) {
      for (let tx = 0; tx < size; tx++) {
        const tile = payload.tiles[ty]?.[tx];
        if (!tile) continue;
        const gx = ox + tx;
        const gy = oy + ty;
        const wx = gx * TILE_PX;
        const wy = gy * TILE_PX;
        const terrain = BIOME_TERRAIN[tile.primary] ?? "rock";
        this.addScenery(objs, terrain, wx, wy, gx, gy);
      }
    }

    this.chunkObjects.set(key, objs);
  }

  // Scatter larger scenery using coherent noise so trees form groves.
  private addScenery(
    objs: Phaser.GameObjects.GameObject[],
    terrain: string,
    wx: number,
    wy: number,
    gx: number,
    gy: number,
  ): void {
    const grove = smoothNoise(gx, gy, 8);
    const r = hash2(gx, gy);
    const baseY = wy + TILE_PX; // depth anchor at the object's feet
    if (terrain === "grass" && r > 0.96 && grove < 0.45) {
      objs.push(this.add.image(wx + TILE_PX / 2, baseY, "house").setOrigin(0.5, 1).setDepth(baseY));
    } else if ((terrain === "grass" || terrain === "tall_grass") && grove > 0.62 && r < 0.5) {
      const treeKey = r < 0.25 ? "tree_pine" : "tree_oak";
      objs.push(this.add.image(wx + TILE_PX / 2, baseY, treeKey).setOrigin(0.5, 1).setDepth(baseY));
    } else if ((terrain === "grass" || terrain === "tall_grass") && r > 0.6 && r < 0.72) {
      objs.push(this.add.image(wx + TILE_PX / 2, baseY, "bush").setOrigin(0.5, 1).setDepth(baseY));
    } else if (terrain === "rock" && r < 0.16) {
      objs.push(this.add.image(wx + TILE_PX / 2, baseY, "rock_prop").setOrigin(0.5, 1).setDepth(baseY));
    } else if (terrain === "grass" && r > 0.9) {
      const flowerKey = r > 0.95 ? "flower_yellow" : "flower_red";
      objs.push(this.add.image(wx + TILE_PX / 2, baseY - 6, flowerKey).setOrigin(0.5, 1).setDepth(baseY - 6));
    } else if (terrain === "water" && r < 0.18) {
      objs.push(this.add.image(wx + TILE_PX / 2, baseY, "reed").setOrigin(0.5, 1).setDepth(baseY));
    } else if (terrain === "grass" && r > 0.76 && r < 0.8) {
      objs.push(this.add.image(wx + TILE_PX / 2, baseY, "log").setOrigin(0.5, 1).setDepth(baseY));
    } else if (terrain === "grass" && r > 0.82 && r < 0.86) {
      objs.push(this.add.image(wx + TILE_PX / 2, baseY, "crop").setOrigin(0.5, 1).setDepth(baseY));
    } else if ((terrain === "grass" || terrain === "tall_grass") && r > 0.74 && r < 0.78) {
      objs.push(this.add.image(wx + TILE_PX / 2, baseY, "mushroom").setOrigin(0.5, 1).setDepth(baseY));
    }
  }

  setPeers(peers: Array<{ id: string; x: number; y: number; name: string }>): void {
    const seen = new Set<string>();
    for (const p of peers) {
      seen.add(p.id);
      const wx = p.x * TILE_PX + TILE_PX / 2;
      const wy = p.y * TILE_PX + TILE_PX / 2;
      let entry = this.peers.get(p.id);
      if (!entry) {
        const rect = this.add.rectangle(wx, wy, TILE_PX - 6, TILE_PX - 6, 0x9ad6e8)
          .setStrokeStyle(1, 0x1a1224)
          .setDepth(8);
        const text = this.add.text(wx, wy - 16, p.name, {
          fontFamily: "monospace",
          fontSize: "10px",
          color: "#cfd8dc",
        }).setOrigin(0.5).setDepth(9);
        entry = { rect, text };
        this.peers.set(p.id, entry);
      } else {
        entry.rect.setPosition(wx, wy);
        entry.text.setPosition(wx, wy - 16);
        entry.text.setText(p.name);
      }
    }
    for (const [id, e] of this.peers.entries()) {
      if (!seen.has(id)) {
        e.rect.destroy();
        e.text.destroy();
        this.peers.delete(id);
      }
    }
  }

  setLocalPosition(x: number, y: number): void {
    this.px = x;
    this.py = y;
    this.updateCamera();
  }

  // -------------------------------------------------------------------------

  private updateCamera(): void {
    const wx = this.px * TILE_PX;
    const wy = this.py * TILE_PX;
    this.playerSprite.setPosition(wx + TILE_PX / 2, wy + TILE_PX / 2);
    this.playerShadow.setPosition(wx + TILE_PX / 2, wy + TILE_PX / 2 + 12);
    this.playerSprite.setDepth(wy + TILE_PX);
    this.cam.centerOn(wx, wy);
  }
}

// ---------------------------------------------------------------------------
// Canvas tile + scenery painters
// ---------------------------------------------------------------------------

function addSprite(
  scene: Phaser.Scene,
  key: string,
  w: number,
  h: number,
  paint: (ctx: CanvasRenderingContext2D, w: number, h: number) => void,
): void {
  if (scene.textures.exists(key)) return;
  const tex = scene.textures.createCanvas(key, w, h);
  if (!tex) return;
  paint(tex.getContext(), w, h);
  tex.refresh();
}

function rgb(hex: number): [number, number, number] {
  return [(hex >> 16) & 0xff, (hex >> 8) & 0xff, hex & 0xff];
}

function shade(hex: number, amt: number): string {
  const [r, g, b] = rgb(hex);
  const cl = (v: number) => Math.min(255, Math.max(0, Math.round(v)));
  return `rgb(${cl(r + amt * 255)},${cl(g + amt * 255)},${cl(b + amt * 255)})`;
}

function paintTerrain(ctx: CanvasRenderingContext2D, terrain: string, variant: number): void {
  const s = RENDER_TILE;
  const base = TERRAIN_BASE[terrain] ?? 0x8a96a3;
  const amt = variant * 0.05;
  const grad = ctx.createLinearGradient(0, 0, 0, s);
  grad.addColorStop(0, shade(base, amt + 0.07));
  grad.addColorStop(1, shade(base, amt - 0.07));
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, s, s);

  ctx.lineCap = "round";
  switch (terrain) {
    case "grass": {
      ctx.strokeStyle = shade(base, -0.12);
      ctx.lineWidth = 1.5;
      for (let i = 0; i < 4; i++) {
        const x = 4 + i * 7 + (i % 2) * 3;
        ctx.beginPath();
        ctx.moveTo(x, s - 6);
        ctx.lineTo(x + 2, s - 13);
        ctx.stroke();
      }
      ctx.strokeStyle = shade(base, 0.16);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(9, s - 5);
      ctx.lineTo(11, s - 11);
      ctx.moveTo(23, s - 6);
      ctx.lineTo(25, s - 12);
      ctx.stroke();
      break;
    }
    case "tall_grass": {
      ctx.strokeStyle = shade(base, -0.16);
      ctx.lineWidth = 2;
      for (let i = 0; i < 5; i++) {
        const x = 3 + i * 6;
        ctx.beginPath();
        ctx.moveTo(x, s);
        ctx.lineTo(x + 3, 10);
        ctx.stroke();
      }
      ctx.strokeStyle = shade(base, 0.14);
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(7, s - 2);
      ctx.lineTo(9, 13);
      ctx.moveTo(19, s - 2);
      ctx.lineTo(21, 13);
      ctx.stroke();
      break;
    }
    case "water": {
      ctx.strokeStyle = shade(base, 0.16);
      ctx.lineWidth = 2;
      for (let row = 0; row < 3; row++) {
        const y = 8 + row * 9;
        ctx.beginPath();
        ctx.moveTo(3, y);
        ctx.quadraticCurveTo(11, y - 3, 19, y);
        ctx.quadraticCurveTo(25, y + 2, 29, y);
        ctx.stroke();
      }
      ctx.fillStyle = "rgba(205,233,255,0.85)";
      ctx.beginPath();
      ctx.arc(9, 15, 1.1, 0, Math.PI * 2);
      ctx.arc(23, 25, 1.1, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case "sand": {
      ctx.fillStyle = shade(base, -0.1);
      for (let i = 0; i < 7; i++) {
        ctx.beginPath();
        ctx.arc(4 + (i * 9) % 26, 6 + ((i * 13) % 22), 1.1, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = shade(base, 0.12);
      ctx.beginPath();
      ctx.arc(12, 14, 1, 0, Math.PI * 2);
      ctx.arc(24, 11, 1, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case "rock": {
      ctx.strokeStyle = shade(base, -0.14);
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(5, 11);
      ctx.lineTo(12, 9);
      ctx.moveTo(18, 9);
      ctx.lineTo(26, 12);
      ctx.moveTo(8, 22);
      ctx.lineTo(17, 24);
      ctx.stroke();
      ctx.fillStyle = shade(base, -0.08);
      ctx.beginPath();
      ctx.arc(14, 17, 1.5, 0, Math.PI * 2);
      ctx.arc(25, 18, 1.4, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case "snow": {
      ctx.fillStyle = "#ffffff";
      for (let i = 0; i < 6; i++) {
        ctx.beginPath();
        ctx.arc(5 + (i * 11) % 24, 6 + ((i * 7) % 22), 1.4, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.strokeStyle = "rgba(198,220,234,0.8)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(4, 15);
      ctx.quadraticCurveTo(10, 17, 16, 15);
      ctx.stroke();
      break;
    }
    case "volcanic": {
      ctx.strokeStyle = "#e8541e";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(4, 10);
      ctx.lineTo(12, 14);
      ctx.moveTo(14, 6);
      ctx.lineTo(22, 12);
      ctx.stroke();
      ctx.strokeStyle = "#f2a03c";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(8, 24);
      ctx.lineTo(18, 26);
      ctx.stroke();
      ctx.fillStyle = "#3a2018";
      for (let i = 0; i < 4; i++) {
        ctx.beginPath();
        ctx.arc(6 + i * 7, 8 + (i % 2) * 14, 1.4, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = "#ff7a3c";
      ctx.beginPath();
      ctx.arc(18, 18, 1.5, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case "crystal": {
      ctx.fillStyle = "#b9aef0";
      ctx.beginPath();
      ctx.moveTo(16, 6);
      ctx.lineTo(11, 20);
      ctx.lineTo(21, 20);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = "#8f7ad8";
      ctx.beginPath();
      ctx.moveTo(16, 6);
      ctx.lineTo(21, 20);
      ctx.lineTo(26, 16);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = "#e6defc";
      ctx.beginPath();
      ctx.moveTo(15, 9);
      ctx.lineTo(13, 18);
      ctx.lineTo(16, 18);
      ctx.closePath();
      ctx.fill();
      break;
    }
    case "storm": {
      ctx.fillStyle = "rgba(44,54,72,0.55)";
      ctx.beginPath();
      ctx.ellipse(16, 8, 13, 5, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "rgba(159,178,216,0.5)";
      ctx.lineWidth = 1;
      for (let i = 0; i < 4; i++) {
        const x = 4 + i * 7;
        ctx.beginPath();
        ctx.moveTo(x, 14 + (i % 2) * 6);
        ctx.lineTo(x - 3, 21 + (i % 2) * 6);
        ctx.stroke();
      }
      break;
    }
    case "void": {
      ctx.fillStyle = "rgba(143,134,200,0.8)";
      const pts: Array<[number, number]> = [
        [7, 8], [22, 6], [15, 18], [27, 20], [8, 26], [20, 27],
      ];
      for (const [x, y] of pts) {
        ctx.beginPath();
        ctx.arc(x, y, 0.8, 0, Math.PI * 2);
        ctx.fill();
      }
      break;
    }
  }
}

function paintTree(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const cx = w / 2;
  // ground shadow
  ctx.fillStyle = "rgba(0,0,0,0.28)";
  ctx.beginPath();
  ctx.ellipse(cx + 3, h - 5, 20, 8, 0, 0, Math.PI * 2);
  ctx.fill();
  // trunk
  ctx.fillStyle = "#6b4a2f";
  ctx.fillRect(cx - 4, h - 22, 8, 18);
  ctx.fillStyle = "#5a3d26";
  ctx.fillRect(cx - 4, h - 22, 3, 18);
  // layered canopy
  ctx.fillStyle = "#2f7a3c";
  ctx.beginPath();
  ctx.arc(cx, h - 34, 18, 0, Math.PI * 2);
  ctx.arc(cx - 12, h - 26, 13, 0, Math.PI * 2);
  ctx.arc(cx + 12, h - 26, 13, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#3f9a50";
  ctx.beginPath();
  ctx.arc(cx - 5, h - 38, 11, 0, Math.PI * 2);
  ctx.arc(cx + 6, h - 34, 10, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#57b768";
  ctx.beginPath();
  ctx.arc(cx - 6, h - 42, 6, 0, Math.PI * 2);
  ctx.fill();
}

function paintBush(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const cx = w / 2;
  ctx.fillStyle = "rgba(0,0,0,0.25)";
  ctx.beginPath();
  ctx.ellipse(cx + 2, h - 4, 15, 6, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#2f7a3c";
  ctx.beginPath();
  ctx.arc(cx - 8, h - 12, 9, 0, Math.PI * 2);
  ctx.arc(cx + 8, h - 12, 9, 0, Math.PI * 2);
  ctx.arc(cx, h - 16, 11, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#4da065";
  ctx.beginPath();
  ctx.arc(cx - 4, h - 18, 6, 0, Math.PI * 2);
  ctx.fill();
}

function paintRock(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const cx = w / 2;
  const cy = h / 2 + 4;
  ctx.fillStyle = "rgba(0,0,0,0.25)";
  ctx.beginPath();
  ctx.ellipse(cx + 2, h - 5, 15, 6, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#77828e";
  ctx.beginPath();
  ctx.moveTo(cx - 14, cy + 8);
  ctx.lineTo(cx - 8, cy - 8);
  ctx.lineTo(cx + 4, cy - 12);
  ctx.lineTo(cx + 14, cy - 2);
  ctx.lineTo(cx + 12, cy + 8);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = "#8a96a3";
  ctx.beginPath();
  ctx.moveTo(cx - 8, cy - 8);
  ctx.lineTo(cx + 4, cy - 12);
  ctx.lineTo(cx + 2, cy - 2);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = "#9ba6b2";
  ctx.beginPath();
  ctx.arc(cx - 4, cy - 6, 3, 0, Math.PI * 2);
  ctx.fill();
}

function paintFlower(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const cx = w / 2;
  const cy = h / 2;
  ctx.strokeStyle = "#3a8a47";
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(cx, h - 2);
  ctx.lineTo(cx, cy + 2);
  ctx.stroke();
  ctx.fillStyle = "#e86a6a";
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    ctx.beginPath();
    ctx.arc(cx + Math.cos(a) * 3, cy + Math.sin(a) * 3, 2.4, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = "#fff3b0";
  ctx.beginPath();
  ctx.arc(cx, cy, 2, 0, Math.PI * 2);
  ctx.fill();
}

// Soft gradient seam along a terrain boundary for a smooth transition.
function drawSoftSeam(
  g: Phaser.GameObjects.Graphics,
  x: number,
  y: number,
  vertical: boolean,
  from: number,
  to: number,
): void {
  // Blend the boundary toward the neighboring biome's color for a soft edge.
  g.fillStyle(lerpColor(from, to, 0.5), 0.35);
  if (vertical) g.fillRect(x - 3, y, 6, TILE_PX);
  else g.fillRect(x, y - 3, TILE_PX, 6);
  g.lineStyle(1, 0x000000, 0.12);
  if (vertical) g.lineBetween(x, y, x, y + TILE_PX);
  else g.lineBetween(x, y, x + TILE_PX, y);
}

// ---------------------------------------------------------------------------
// Deterministic noise + color helpers
// ---------------------------------------------------------------------------

function hash2(x: number, y: number): number {
  let h = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263);
  h = (h ^ (h >>> 13)) | 0;
  h = Math.imul(h, 1274126177);
  h = (h ^ (h >>> 16)) >>> 0;
  return h / 4294967296;
}

function smoothNoise(x: number, y: number, scale: number): number {
  const gx = x / scale;
  const gy = y / scale;
  const x0 = Math.floor(gx);
  const y0 = Math.floor(gy);
  const fx = gx - x0;
  const fy = gy - y0;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const n00 = hash2(x0, y0);
  const n10 = hash2(x0 + 1, y0);
  const n01 = hash2(x0, y0 + 1);
  const n11 = hash2(x0 + 1, y0 + 1);
  const a = n00 + (n10 - n00) * sx;
  const b = n01 + (n11 - n01) * sx;
  return a + (b - a) * sy;
}

function lerpColor(a: number, b: number, t: number): number {
  const ar = (a >> 16) & 0xff;
  const ag = (a >> 8) & 0xff;
  const ab = a & 0xff;
  const br = (b >> 16) & 0xff;
  const bg = (b >> 8) & 0xff;
  const bb = b & 0xff;
  const r = Math.round(ar + (br - ar) * t);
  const g = Math.round(ag + (bg - ag) * t);
  const bl = Math.round(ab + (bb - ab) * t);
  return (r << 16) | (g << 8) | bl;
}

// Direction-aware dithered fringe: sprinkles the neighbor's color into a few
// pixels inside the given edge of the tile (dir 0 left, 1 right, 2 up,
// 3 down), density falling off from the boundary. The pattern is seeded by
// world coords so adjacent tiles interlock into a soft organic seam instead of
// repeating identical strips.
function cssHex(c: number): string {
  return `#${c.toString(16).padStart(6, "0")}`;
}

function drawEdgeFringe(
  c: CanvasRenderingContext2D,
  x: number,
  y: number,
  dir: 0 | 1 | 2 | 3,
  own: string,
  other: string,
  seed: number,
): void {
  const ownC = TERRAIN_BASE[own] ?? 0x8a96a3;
  const otherC = TERRAIN_BASE[other] ?? 0x8a96a3;
  const otherCss = cssHex(otherC);
  const mixCss = cssHex(lerpColor(ownC, otherC, 0.5));
  const depth = 5;
  for (let d = 0; d < depth; d++) {
    const keep = d === 0 ? 0.55 : d === 1 ? 0.4 : d === 2 ? 0.28 : d === 3 ? 0.18 : 0.1;
    c.fillStyle = otherCss;
    for (let i = 0; i < TILE_PX; i++) {
      const h = ((i * 7 + d * 3 + seed) % 10) / 10;
      if (h >= keep) continue;
      if (dir === 0) c.fillRect(x + d, y + i, 1, 1);
      else if (dir === 1) c.fillRect(x + TILE_PX - 1 - d, y + i, 1, 1);
      else if (dir === 2) c.fillRect(x + i, y + d, 1, 1);
      else c.fillRect(x + i, y + TILE_PX - 1 - d, 1, 1);
    }
    // mixed-color sprinkle on the outermost row for extra texture
    if (d === 0) {
      c.fillStyle = mixCss;
      for (let i = 0; i < TILE_PX; i++) {
        const h = ((i * 5 + seed) % 10) / 10;
        if (h >= 0.35) continue;
        if (dir === 0) c.fillRect(x, y + i, 1, 1);
        else if (dir === 1) c.fillRect(x + TILE_PX - 1, y + i, 1, 1);
        else if (dir === 2) c.fillRect(x + i, y, 1, 1);
        else c.fillRect(x + i, y + TILE_PX - 1, 1, 1);
      }
    }
  }
}

export const WORLD_SCENE_TILE_PX = TILE_PX;