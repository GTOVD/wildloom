import { Server } from "@colyseus/core";
import { WebSocketTransport } from "@colyseus/ws-transport";
import { ROOM_NAMES } from "@wildloom/protocol";
import express from "express";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { Duplex } from "node:stream";

import { startIoServer, type IoGateway } from "./ioServer";
import { createExpedition } from "./expedition";
import { rankedHealth } from "./rankedGate";
import { fairnessLiveFromEnv } from "./fairness";
import { mountReplayRoutes } from "./replayHttp";
import { mountReplayDeleteRoutes } from "./replayDeleteHttp";
import { configuredReplayDirectory } from "./replay";
import { mountAccountRoutes } from "./accountHttp";
import { mountGuestDeleteRoutes } from "./guestDeleteHttp";
import { createFileRatingStore } from "./ratingStore";
import { configuredRatingDirectory, mountRatingInspectRoutes } from "./ratingHttp";
import { mountSeasonVoteRoutes } from "./seasonVoteHttp";
import { placementPreviewRequested } from "./placementPreview";
import { BattleRoom } from "./rooms/BattleRoom";
import { WorldRoom } from "./rooms/WorldRoom";

// Load apps/gameserver/.env if present so DATABASE_URL / REDIS_URL reach Prisma
// and the rest of the server. No-op when the file is missing.
try {
  process.loadEnvFile();
} catch {
  /* no .env — rely on the ambient environment */
}
if (!process.env.AUTH_SECRET && !process.env.EXPEDITION_HANDOFF_SECRET) {
  try { process.loadEnvFile("../../.env"); } catch { /* optional shared AUTH_SECRET */ }
}

const PORT = Number(process.env.COLYSEUS_PORT ?? 2567);
const BIND = process.env.HOST_BIND?.trim() || undefined;
const MESSAGE_BYTES = 1024;
const TRANSPORT_BYTES = 4096;

function positiveInt(raw: string | undefined, fallback: number): number {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

function classicEnabled(): boolean {
  const raw = process.env.HOST_CLASSIC?.trim().toLowerCase();
  if (!raw) return true;
  return !["0", "false", "off", "no"].includes(raw);
}

function allowedOrigins(): string[] | undefined {
  const raw = process.env.ALLOWED_ORIGINS?.trim();
  if (!raw) return undefined;
  const list = raw.split(",").map((origin) => origin.trim()).filter(Boolean);
  return list.length ? list : undefined;
}

const CLASSIC = classicEnabled();
const ORIGINS = allowedOrigins();
const CAPACITY = positiveInt(process.env.EXPEDITION_CAPACITY, 32);
const CONNECTIONS = Math.max(CAPACITY, positiveInt(process.env.EXPEDITION_CONNECTIONS, 48));
// F10: ranked stays off unless EXPEDITION_RANKED is on and every gate item passes.
const RANKED = rankedHealth();

function originAllowed(req: IncomingMessage): boolean {
  if (!ORIGINS) return true;
  const origin = req.headers.origin;
  // Non-browser clients (tests, health probes) may omit Origin. Browsers always send it.
  if (origin === undefined || origin === "") return true;
  return ORIGINS.includes(origin);
}

function reject(socket: Duplex, status: number, reason: string): void {
  if (socket.destroyed) return;
  socket.write(
    `HTTP/1.1 ${status} ${reason}\r\nConnection: close\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: ${Buffer.byteLength(reason)}\r\n\r\n${reason}`,
  );
  socket.destroy();
}

const app = express();

let expeditionSockets = 0;

app.get("/health", (req, res) => {
  const origin = typeof req.headers.origin === "string" ? req.headers.origin : undefined;
  res.setHeader("Access-Control-Allow-Origin", origin || "*");
  res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
  res.setHeader("Vary", "Origin");
  res.json({
    ok: true,
    ts: Date.now(),
    classic: CLASSIC,
    capacity: CAPACITY,
    connections: expeditionSockets,
    connectionLimit: CONNECTIONS,
    ranked: RANKED.ranked,
    rankedRequested: RANKED.rankedRequested,
    rankedGate: RANKED.rankedGate,
    commitReveal: fairnessLiveFromEnv(),
    ratingStore: "file",
    placementPreview: placementPreviewRequested(),
  });
});

const expeditionSavesEarly = process.env.EXPEDITION_SAVES || "data/expedition";
const expeditionReplays = configuredReplayDirectory(expeditionSavesEarly);
// F02: read-only replay fetch by match id. Does not list saves or accept keys.
mountReplayRoutes(app, expeditionReplays);
// Participant replay deletion. Guest keys stay in the POST body.
mountReplayDeleteRoutes(app, expeditionReplays);

const httpServer = createServer(app);

// Colyseus runs in "noServer" mode: this process owns the HTTP server and
// dispatches upgrades itself (see the "upgrade" handler below). That lets the
// plain-JSON io gateway ride on the same port under /io, so browser play can
// reach it through the existing tunnel without a second one. pingInterval: 0
// because the transport heartbeat would wire timers onto a server it doesn't
// own at construction time. maxPayload stays finite even if a client skips
// the expedition 1024-byte application check.
const transport = new WebSocketTransport({
  noServer: true,
  pingInterval: 0,
  maxPayload: TRANSPORT_BYTES,
});

// Hand the real server to the transport: Server.attach() then wires the
// matchmake HTTP routes and discovery itself, and Server.listen() / shutdown()
// operate on httpServer. EADDRINUSE during listen surfaces as an "error"
// event, which Colyseus relays into the retry loop below.
transport.server = httpServer;

const gameServer = CLASSIC ? new Server({ transport }) : undefined;

if (gameServer) {
  gameServer.define(ROOM_NAMES.WORLD, WorldRoom);
  gameServer.define(ROOM_NAMES.BATTLE, BattleRoom);
}

// .io-style JSON gateway (Godot client talks this; no Colyseus wire protocol).
// Still listens standalone on :2568 for desktop clients, and is also mounted
// under /io on the colyseus port so browser play reuses the existing tunnel.
// HOST_CLASSIC=0 keeps this process guest-only: no /io listener and no rooms.
const ioGateway: IoGateway | undefined = CLASSIC
  ? startIoServer(Number(process.env.IO_PORT ?? 2568))
  : undefined;
// F08: guest-file rating store. Settlement stays behind rankedLive().
const ratingDirectory = configuredRatingDirectory();
const ratingStore = createFileRatingStore(ratingDirectory);
const expedition = createExpedition({ capacity: CAPACITY, ratingStore });
const expeditionSaves = process.env.EXPEDITION_SAVES || "data/expedition";
// F06: signed handoff attach. Guest keys stay in the POST body.
mountAccountRoutes(app, {
  directory: expeditionSaves,
  beforeAttach: digest => expedition.assertAccountIdle(digest),
  afterAttach: digest => expedition.adoptAccount(digest),
  beforeDelete: digest => expedition.assertAccountIdle(digest),
  afterDelete: digest => expedition.adoptAccount(digest),
});
// Guest-key save deletion. Guest keys stay in the POST body.
mountGuestDeleteRoutes(app, {
  directory: expeditionSaves,
  replayDirectory: expeditionReplays,
  forgetGuest: digest => expedition.forgetGuest(digest),
});
// F08: read-only rating inspect. Does not settle, list the store, or accept keys.
mountRatingInspectRoutes(app, expedition);
// F11: read-only closed vote record. Does not open ballots or ranked.
mountSeasonVoteRoutes(app);

// Colyseus's ws server is a protected field — reach it structurally.
const wss = (transport as unknown as {
  wss: {
    handleUpgrade(
      req: IncomingMessage,
      socket: Duplex,
      head: Buffer,
      cb: (ws: { on(event: "close", handler: () => void): void }) => void,
    ): void;
    emit(event: string, ...args: unknown[]): boolean;
  };
}).wss;

if (!CLASSIC || ORIGINS) {
  const listeners = httpServer.listeners("request").slice(0);
  httpServer.removeAllListeners("request");
  httpServer.on("request", (req: IncomingMessage, res: ServerResponse) => {
    const url = req.url ?? "/";
    if (!CLASSIC && url.includes("/matchmake")) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Classic matchmaking is disabled on this host.");
      return;
    }
    if (ORIGINS && req.headers.origin && !ORIGINS.includes(req.headers.origin)) {
      res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Origin not allowed.");
      return;
    }
    for (const listener of listeners) {
      listener.call(httpServer, req, res);
    }
  });
}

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
  if (!originAllowed(req)) {
    reject(socket, 403, "Origin not allowed.");
    return;
  }
  if (pathname === "/expedition") {
    if (expeditionSockets >= CONNECTIONS) {
      reject(socket, 503, "This host is at its connection limit.");
      return;
    }
    // Reuse the transport's RFC 6455 implementation, but don't dispatch
    // these JSON sockets to the Colyseus room protocol.
    wss.handleUpgrade(req, socket, head, (ws) => {
      expeditionSockets++;
      ws.on("close", () => {
        expeditionSockets = Math.max(0, expeditionSockets - 1);
      });
      expedition.connect(ws as unknown as Parameters<typeof expedition.connect>[0]);
    });
  } else if (!CLASSIC) {
    reject(socket, 404, "Classic endpoints are disabled on this host.");
  } else if (pathname === "/io" || pathname === "/io/") {
    ioGateway!.handleUpgrade(req, socket, head);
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

function announce(): void {
  const address = httpServer.address();
  const port = address && typeof address !== "string" ? address.port : PORT;
  const surface = CLASSIC ? "colyseus + /io + /expedition + /replays + /ratings + /season-vote + /expedition/delete + /replays/:id/delete + /expedition/account/delete" : "/health + /expedition + /replays + /ratings + /season-vote + /expedition/delete + /replays/:id/delete + /expedition/account/delete";
  const origins = ORIGINS ? ORIGINS.join(",") : "any";
  // eslint-disable-next-line no-console
  console.log(
    `[wildloom] gameserver listening on :${port} (${surface}; capacity ${CAPACITY}; connections ${CONNECTIONS}; origins ${origins}; message ${MESSAGE_BYTES}B; ranked ${RANKED.ranked ? "on" : "off"})`,
  );
}

const listenGuest = (attempt: number): void => {
  if (BIND) httpServer.listen(PORT, BIND, () => announce());
  else httpServer.listen(PORT, () => announce());
  httpServer.once("error", (err: NodeJS.ErrnoException) => {
    if (err.code === "EADDRINUSE" && attempt < 20) {
      setTimeout(() => listenGuest(attempt + 1), 1000);
      return;
    }
    console.error("[wildloom] failed to start gameserver:", err);
    process.exit(1);
  });
};

const listenColyseus = (attempt: number): void => {
  const started = BIND ? gameServer!.listen(PORT, BIND) : gameServer!.listen(PORT);
  started
    .then(() => announce())
    .catch((err) => {
      if ((err as NodeJS.ErrnoException)?.code === "EADDRINUSE" && attempt < 20) {
        setTimeout(() => listenColyseus(attempt + 1), 1000);
        return;
      }
      console.error("[wildloom] failed to start gameserver:", err);
      process.exit(1);
    });
};

if (CLASSIC) listenColyseus(0);
else listenGuest(0);
