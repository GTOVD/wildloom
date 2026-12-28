import { Server } from "@colyseus/core";
import { WebSocketTransport } from "@colyseus/ws-transport";
import { ROOM_NAMES } from "@wildloom/protocol";
import express from "express";
import { createServer, type IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";

import { startIoServer, type IoGateway } from "./ioServer";
import { createExpedition } from "./expedition";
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

// Colyseus runs in "noServer" mode: this process owns the HTTP server and
// dispatches upgrades itself (see the "upgrade" handler below). That lets the
// plain-JSON io gateway ride on the same port under /io, so browser play can
// reach it through the existing tunnel without a second one. pingInterval: 0
// because the transport heartbeat would wire timers onto a server it doesn't
// own at construction time.
const transport = new WebSocketTransport({ noServer: true, pingInterval: 0 });

// Hand the real server to the transport: Server.attach() then wires the
// matchmake HTTP routes and discovery itself, and Server.listen() / shutdown()
// operate on httpServer. EADDRINUSE during listen surfaces as an "error"
// event, which Colyseus relays into the retry loop below.
transport.server = httpServer;

const gameServer = new Server({ transport });

gameServer.define(ROOM_NAMES.WORLD, WorldRoom);
gameServer.define(ROOM_NAMES.BATTLE, BattleRoom);

// .io-style JSON gateway (Godot client talks this; no Colyseus wire protocol).
// Still listens standalone on :2568 for desktop clients, and is also mounted
// under /io on the colyseus port so browser play reuses the existing tunnel.
const ioGateway: IoGateway = startIoServer(Number(process.env.IO_PORT ?? 2568));
const expedition = createExpedition();

// Colyseus's ws server is a protected field — reach it structurally.
const wss = (transport as unknown as {
  wss: {
    handleUpgrade(
      req: IncomingMessage,
      socket: Duplex,
      head: Buffer,
      cb: (ws: any) => void,
    ): void;
    emit(event: string, ...args: any[]): boolean;
  };
}).wss;

// One upgrade dispatcher for the whole port: /io* goes to the plain-JSON
// gateway, everything else to Colyseus. Colyseus room paths always have two
// segments (/<processId>/<roomId>), so they can never equal "/io" or "/io/".
// Manual dispatch mirrors ws's own auto-upgrade path exactly.
httpServer.on("upgrade", (req, socket, head) => {
  let pathname = "";
  try {
    pathname = new URL(req.url ?? "/", "http://localhost").pathname;
  } catch {
    /* unparseable URL — fall through to Colyseus */
  }
  if (pathname === "/expedition") {
    // Reuse the transport's RFC 6455 implementation, but don't dispatch
    // these JSON sockets to the Colyseus room protocol.
    wss.handleUpgrade(req, socket, head, expedition.connect);
  } else if (pathname === "/io" || pathname === "/io/") {
    ioGateway.handleUpgrade(req, socket, head);
  } else {
    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit("connection", ws, req);
    });
  }
});

// Permanent guard so stray server errors after a successful listen don't throw
// uncaught. EADDRINUSE retries are handled by Colyseus's listen() rejection.
httpServer.on("error", (err) => {
  console.error("[wildloom] http server error:", err);
});

const listenColyseus = (attempt: number): void => {
  gameServer
    .listen(PORT)
    .then(() => {
      const address = httpServer.address();
      const port = address && typeof address !== "string" ? address.port : PORT;
      // eslint-disable-next-line no-console
      console.log(`[wildloom] gameserver listening on :${port} (colyseus + /io + /expedition)`);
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
