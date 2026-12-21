import * as Phaser from "phaser";

import { WorldScene, type WorldSceneEvents, type ChunkPayload, type SerializedTile } from "./WorldScene";

export interface WorldHandle {
  destroy(): void;
  setChunk(payload: ChunkPayload): void;
  setPeers(peers: Array<{ id: string; x: number; y: number; name: string }>): void;
  setLocalPosition(x: number, y: number): void;
}

export interface BootOptions {
  /** Optional local world-space tile provider (deterministic from the seed)
   *  so chunks render instantly without waiting on server streams. */
  tileAtG?: (x: number, y: number) => SerializedTile | undefined;
}

export function bootWorldScene(
  parent: HTMLElement,
  events: WorldSceneEvents,
  opts: BootOptions = {},
): WorldHandle {
  const game = new Phaser.Game({
    type: Phaser.AUTO,
    parent,
    width: 800,
    height: 560,
    backgroundColor: "#0e0a14",
    scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH },
    pixelArt: true,
    scene: [WorldScene],
  });
  game.scene.start("WorldScene", { events, tileAtG: opts.tileAtG });

  return {
    destroy() {
      game.destroy(true);
    },
    setChunk(payload) {
      const scene = game.scene.getScene("WorldScene") as WorldScene | null;
      if (scene) scene.setChunk(payload);
    },
    setPeers(peers) {
      const scene = game.scene.getScene("WorldScene") as WorldScene | null;
      if (scene) scene.setPeers(peers);
    },
    setLocalPosition(x, y) {
      const scene = game.scene.getScene("WorldScene") as WorldScene | null;
      if (scene) scene.setLocalPosition(x, y);
    },
  };
}
