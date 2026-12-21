import { Server } from "@colyseus/core";
import { WebSocketTransport } from "@colyseus/ws-transport";
import { ROOM_NAMES } from "@wildloom/protocol";
import express from "express";
import { createServer } from "node:http";

import { startIoServer } from "./ioServer";
import { BattleRoom } from "./rooms/BattleRoom";
import { WorldRoom } from "./rooms/WorldRoom";

// Load apps/gameserver/.env if present so DATABASE_URL / REDIS_URL reach Prisma
// and the rest of the server. No-op when the file is missing.
try {
  process.loadEnvFile();
} catch {
  /* no .env — rely on the ambient environment */
}

const PORT = Number(process.env.COLYSEUS_PORT ?? 2567);

const app = express();

app.get("/health", (_req, res) => {
  res.json({ ok: true, ts: Date.now() });
});

const httpServer = createServer(app);

const gameServer = new Server({
  transport: new WebSocketTransport({ server: httpServer }),
});

gameServer.define(ROOM_NAMES.WORLD, WorldRoom);
gameServer.define(ROOM_NAMES.BATTLE, BattleRoom);

// .io-style JSON gateway (Godot client talks this; no Colyseus wire protocol).
startIoServer(Number(process.env.IO_PORT ?? 2568));

const listenColyseus = (attempt: number): void => {
  gameServer
    .listen(PORT)
    .then(() => {
      // eslint-disable-next-line no-console
      console.log(`[wildloom] gameserver listening on :${PORT}`);
    })
    .catch((err) => {
      if ((err as NodeJS.ErrnoException)?.code === "EADDRINUSE" && attempt < 20) {
        setTimeout(() => listenColyseus(attempt + 1), 1000);
        return;
      }
      console.error("[wildloom] failed to start gameserver:", err);
      process.exit(1);
    });
};
listenColyseus(0);
