// Wildloom .io-style gateway — plain JSON over WebSocket (no Colyseus wire
// protocol), so any client (Godot, browser, curl) can join an open world and
// play near its level: shared procedural world, visible players, random
// encounters and simple turn-based battles.
//
// Client -> server:
//   {t:"join", userId, name, level}
//   {t:"move", x, y, facing}
//   {t:"attack", target?}   // target = player id -> PvP challenge
// Server -> client:
//   {t:"hello", seed}
//   {t:"welcome", seed, self:{id,x,y,name,level,hp,xp,xpNeeded}, players:[...]}
//   {t:"move", id, x, y, facing}
//   {t:"players", players:[...]}
//   {t:"encounter", enemy:{name,level,x,y,hp,maxHp}}
//   {t:"pvpStart", foe:{id,name,level,hp,maxHp}}
//   {t:"battle", youHp, enemyHp, line}
//   {t:"battleEnd", win, line, xp?, level?}
//   {t:"notice", line}
//
// Progression: each userId's name/level/xp is saved to data/progress.json next
// to the server; saved values win over client claims on join, so trainers keep
// their level across sessions. Anonymous connections (no userId) are not saved.
//
// Set IO_DEMO=1 to auto-trigger an encounter shortly after join (for shots).

import { createServer, type Server as HttpServer } from "node:http";
import { createHash } from "node:crypto";
import type { Socket } from "node:net";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { createWorld, tileAt } from "@wildloom/worldgen";

interface Enemy {
  name: string;
  level: number;
  hp: number;
  maxHp: number;
  x: number;
  y: number;
}

interface Pvp {
  foeId: string;
}

interface IoClient {
  socket: Socket;
  buffer: Buffer;
  id: string;
  account: string; // userId this connection belongs to ("" = anonymous)
  name: string;
  level: number;
  xp: number;
  x: number;
  y: number;
  hp: number;
  maxHp: number;
  encounter: Enemy | null;
  pvp: Pvp | null;
}

const PVP_RANGE_PX = 6 * 16; // challenge range: 6 tiles
const xpThreshold = (level: number): number => level * 20;
const MAX_LEVEL = 100;

// --- XP/level persistence ---------------------------------------------------
// Progression is keyed by the client-supplied userId. Saved values win over
// client claims on join; every XP grant and name change is persisted.

interface Progress {
  name: string;
  level: number;
  xp: number;
}

const DATA_FILE = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "data",
  "progress.json",
);

const loadProgress = (): Record<string, Progress> => {
  try {
    const parsed = JSON.parse(readFileSync(DATA_FILE, "utf8")) as Record<string, Progress>;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
};

const saveProgress = (map: Record<string, Progress>): void => {
  try {
    mkdirSync(path.dirname(DATA_FILE), { recursive: true });
    writeFileSync(DATA_FILE, JSON.stringify(map, null, 2));
  } catch {
    /* never crash the game server over a save file */
  }
};

const clampLevel = (n: number): number => {
  const v = Number.isFinite(n) ? Math.round(n) : 5;
  return Math.max(1, Math.min(MAX_LEVEL, v));
};

const WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

// Set IO_DEBUG=1 to log connection lifecycle and every move to stdout.
const dbg = (line: string): void => {
  if (process.env.IO_DEBUG === "1") console.log(line);
};

function uint16(v: number): Buffer {
  const b = Buffer.alloc(2);
  b.writeUInt16BE(v);
  return b;
}

function uint32(v: number): Buffer {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(v);
  return b;
}

export function startIoServer(port: number): void {
  const world = createWorld("io-arena");
  const clients = new Map<string, IoClient>();
  let nextId = 1;
  const progress = loadProgress();

  // Persist one account's progression; anonymous connections are skipped.
  const persist = (c: IoClient): void => {
    if (!c.account) return;
    progress[c.account] = { name: c.name, level: c.level, xp: c.xp };
    saveProgress(progress);
  };

  const send = (c: IoClient, msg: Record<string, unknown>): void => {
    const payload = Buffer.from(JSON.stringify(msg), "utf8");
    let header: Buffer;
    if (payload.length < 126) header = Buffer.from([0x81, payload.length]);
    else if (payload.length < 65536) header = Buffer.concat([Buffer.from([0x81, 126]), uint16(payload.length)]);
    else header = Buffer.concat([Buffer.from([0x81, 127]), uint32(payload.length)]);
    c.socket.write(Buffer.concat([header, payload]));
  };

  const broadcast = (msg: Record<string, unknown>): void => {
    for (const c of clients.values()) send(c, msg);
  };

  const playersList = (): Array<Record<string, unknown>> =>
    [...clients.values()].map((c) => ({ id: c.id, name: c.name, level: c.level, x: c.x, y: c.y }));

  // .io-style clustering: players land near their level band around origin,
  // with a small per-user jitter so two trainers never stack exactly.
  const spawnFor = (level: number, userId: string): { x: number; y: number } => {
    let h = 0;
    for (let i = 0; i < userId.length; i++) h = (h * 31 + userId.charCodeAt(i)) & 0x7fffffff;
    const angle = ((level * 137.5 + (h % 50)) * Math.PI) / 180;
    const radiusTiles = 24 + level * 6 + (h % 5);
    return {
      x: Math.round(Math.cos(angle) * radiusTiles * 16),
      y: Math.round(Math.sin(angle) * radiusTiles * 16),
    };
  };

  const maxHpFor = (level: number): number => 30 + level * 4;

  const startEncounter = (c: IoClient): void => {
    const lvl = Math.max(1, c.level + (Math.random() < 0.5 ? -1 : 1));
    const names = ["Rust Mite", "Bog Wisp", "Thorn Hound", "Ash Beetle", "Mire Lurker"];
    c.encounter = {
      name: names[Math.floor(Math.random() * names.length)] ?? "Wild Beast",
      level: lvl,
      hp: maxHpFor(lvl),
      maxHp: maxHpFor(lvl),
      x: c.x,
      y: c.y,
    };
    send(c, { t: "encounter", enemy: { ...c.encounter } });
  };

  const handleJoin = (c: IoClient, msg: Record<string, unknown>): void => {
    const account = msg.userId == null ? "" : String(msg.userId);
    const newId = account || c.id;
    if (newId !== c.id) {
      clients.delete(c.id);
      const prev = clients.get(newId);
      if (prev && prev !== c) {
        // A previous connection for this account is still mapped: end its
        // socket and drop it, so its late "close" cannot clobber this client
        // (the close handler is guarded on clients.get(c.id) === c).
        dbg(`io join ${newId}: replacing stale prev (temp id ${prev.id})`);
        prev.socket.end();
        clients.delete(newId);
      }
      c.id = newId;
      clients.set(c.id, c);
    }
    dbg(`io join account=${account || "(anon)"} id=${c.id} players=${playersList().length}`);
    const saved = account ? progress[account] : undefined;
    c.account = account;
    const claimedName = msg.name == null ? "" : String(msg.name);
    c.name = saved?.name || claimedName || c.name;
    // Server-authoritative progression: saved level/xp wins over client claims.
    c.level = clampLevel(saved ? saved.level : Number(msg.level ?? 5));
    c.xp = saved ? Math.max(0, Math.floor(saved.xp)) : 0;
    c.maxHp = maxHpFor(c.level);
    c.hp = c.maxHp;
    const pos = spawnFor(c.level, c.id);
    c.x = pos.x;
    c.y = pos.y;
    if (account) persist(c);
    send(c, {
      t: "welcome",
      seed: "io-arena",
      self: {
        id: c.id,
        x: c.x,
        y: c.y,
        name: c.name,
        level: c.level,
        hp: c.hp,
        xp: c.xp,
        xpNeeded: xpThreshold(c.level),
      },
      players: playersList(),
    });
    broadcast({ t: "players", players: playersList() });
    if (process.env.IO_DEMO === "1") {
      setTimeout(() => {
        if (!c.encounter) startEncounter(c);
      }, 1500);
    }
  };

  const handleMove = (c: IoClient, msg: Record<string, unknown>): void => {
    c.x = Number(msg.x ?? c.x);
    c.y = Number(msg.y ?? c.y);
    dbg(`io move ${c.id} -> ${Math.round(c.x)},${Math.round(c.y)} (in map: ${clients.get(c.id) === c})`);
    broadcast({ t: "move", id: c.id, x: c.x, y: c.y, facing: msg.facing ?? 2 });
    if (c.encounter || c.pvp) return;
    const terrain = tileAt(world, Math.floor(c.x / 16), Math.floor(c.y / 16)).primary;
    const wild = terrain === "neutral_arena" || terrain === "ancient_rainforest";
    if (wild && Math.random() < 0.18) startEncounter(c);
  };

  const grantXp = (c: IoClient, amount: number): boolean => {
    c.xp += amount;
    let leveled = false;
    while (c.xp >= xpThreshold(c.level)) {
      c.xp -= xpThreshold(c.level);
      c.level = clampLevel(c.level + 1);
      c.maxHp = maxHpFor(c.level);
      c.hp = c.maxHp;
      leveled = true;
    }
    persist(c);
    if (leveled) {
      broadcast({ t: "players", players: playersList() });
    }
    return leveled;
  };

  const endPvp = (winner: IoClient, loser: IoClient, line: string): void => {
    const gain = 10 + loser.level * 5;
    const leveled = grantXp(winner, gain);
    send(winner, {
      t: "battleEnd",
      win: true,
      line: `${line} +${gain} XP${leveled ? ` — level up! Now level ${winner.level}.` : ""}`,
      xp: winner.xp,
      level: winner.level,
    });
    send(loser, { t: "battleEnd", win: false, line: `${line} You lost.`, xp: loser.xp, level: loser.level });
    loser.hp = loser.maxHp;
    winner.hp = Math.max(winner.hp, Math.ceil(winner.maxHp / 2));
    winner.pvp = null;
    loser.pvp = null;
  };

  const pvpStrike = (attacker: IoClient, defender: IoClient): void => {
    const dmg = 4 + Math.floor(Math.random() * 6) + Math.floor(attacker.level / 2);
    defender.hp = Math.max(0, defender.hp - dmg);
    const line = `${attacker.name} hits ${defender.name} for ${dmg}.`;
    const toAtt = { t: "battle", youHp: attacker.hp, enemyHp: defender.hp, line };
    const toDef = { t: "battle", youHp: defender.hp, enemyHp: attacker.hp, line };
    send(attacker, toAtt);
    send(defender, toDef);
    if (defender.hp <= 0) {
      endPvp(attacker, defender, `${defender.name} fainted!`);
      return;
    }
    // counterattack
    const cdmg = 3 + Math.floor(Math.random() * 5) + Math.floor(defender.level / 2);
    attacker.hp = Math.max(0, attacker.hp - cdmg);
    const cline = `${defender.name} strikes back for ${cdmg}.`;
    send(attacker, { t: "battle", youHp: attacker.hp, enemyHp: defender.hp, line: cline });
    send(defender, { t: "battle", youHp: defender.hp, enemyHp: attacker.hp, line: cline });
    if (attacker.hp <= 0) {
      endPvp(defender, attacker, `${attacker.name} fainted!`);
    }
  };

  const startPvp = (challenger: IoClient, foeId: string): void => {
    const foe = clients.get(foeId);
    if (!foe || foe === challenger) {
      send(challenger, { t: "notice", line: "No such trainer to challenge." });
      return;
    }
    const dist = Math.hypot(foe.x - challenger.x, foe.y - challenger.y);
    if (dist > PVP_RANGE_PX) {
      send(challenger, { t: "notice", line: `${foe.name} is too far away to challenge.` });
      return;
    }
    if (challenger.encounter || challenger.pvp || foe.encounter || foe.pvp) {
      send(challenger, { t: "notice", line: "Someone is busy with a battle." });
      return;
    }
    challenger.pvp = { foeId: foe.id };
    foe.pvp = { foeId: challenger.id };
    send(challenger, {
      t: "pvpStart",
      foe: { id: foe.id, name: foe.name, level: foe.level, hp: foe.hp, maxHp: foe.maxHp },
    });
    send(foe, {
      t: "pvpStart",
      foe: { id: challenger.id, name: challenger.name, level: challenger.level, hp: challenger.hp, maxHp: challenger.maxHp },
    });
  };

  const handleAttack = (c: IoClient, msg: Record<string, unknown>): void => {
    const target = msg.target == null ? "" : String(msg.target);
    if (c.pvp) {
      // Mid-PvP: any attack message is this trainer's turn.
      const foe = clients.get(c.pvp.foeId);
      if (foe && foe.pvp && foe.pvp.foeId === c.id) pvpStrike(c, foe);
      else c.pvp = null;
      return;
    }
    if (target) {
      startPvp(c, target);
      return;
    }
    const e = c.encounter;
    if (!e) return;
    const youHit = 5 + Math.floor(Math.random() * 6);
    e.hp = Math.max(0, e.hp - youHit);
    let line = `${c.name} hits ${e.name} for ${youHit}.`;
    if (e.hp <= 0) {
      send(c, { t: "battle", youHp: c.hp, enemyHp: e.hp, line });
      const leveled = grantXp(c, 5 + e.level * 2);
      send(c, {
        t: "battleEnd",
        win: true,
        line: `${e.name} fainted! You win.${leveled ? ` Level up! Now level ${c.level}.` : ""}`,
        xp: c.xp,
        level: c.level,
      });
      c.encounter = null;
      return;
    }
    const hit = 4 + Math.floor(Math.random() * 5);
    c.hp = Math.max(0, c.hp - hit);
    line += ` ${e.name} hits you for ${hit}.`;
    send(c, { t: "battle", youHp: c.hp, enemyHp: e.hp, line });
    if (c.hp <= 0) {
      send(c, { t: "battleEnd", win: false, line: `${c.name} fainted...`, xp: c.xp, level: c.level });
      c.encounter = null;
      c.hp = c.maxHp;
    }
  };

  const handleMessage = (c: IoClient, msg: Record<string, unknown>): void => {
    if (msg.t === "join") handleJoin(c, msg);
    else if (msg.t === "move") handleMove(c, msg);
    else if (msg.t === "attack") handleAttack(c, msg);
  };

  const drain = (c: IoClient): void => {
    for (;;) {
      const buf = c.buffer;
      if (buf.length < 2) return;
      const opcode = buf.readUInt8(0) & 0x0f;
      const masked = (buf.readUInt8(1) & 0x80) !== 0;
      let len = buf.readUInt8(1) & 0x7f;
      let offset = 2;
      if (len === 126) {
        if (buf.length < 4) return;
        len = buf.readUInt16BE(2);
        offset = 4;
      } else if (len === 127) {
        if (buf.length < 10) return;
        len = Number(buf.readBigUInt64BE(2));
        offset = 10;
      }
      const mask = masked ? buf.subarray(offset, offset + 4) : null;
      offset += masked ? 4 : 0;
      if (buf.length < offset + len) return;
      const payload = Buffer.from(buf.subarray(offset, offset + len));
      if (mask) for (let i = 0; i < payload.length; i++) payload[i] = (payload[i] ?? 0) ^ (mask[i & 3] ?? 0);
      c.buffer = buf.subarray(offset + len);
      if (opcode === 0x8) {
        clients.delete(c.id);
        c.socket.end();
        return;
      }
      if (opcode === 0x9) {
        const pong = Buffer.concat([Buffer.from([0x8a, payload.length]), payload]);
        c.socket.write(pong);
        continue;
      }
      if (opcode === 0x1) {
        try {
          handleMessage(c, JSON.parse(payload.toString("utf8")) as Record<string, unknown>);
        } catch {
          /* ignore malformed frames */
        }
      }
    }
  };

  const onSocket = (socket: Socket): void => {
    const id = `p${nextId++}`;
    const c: IoClient = {
      socket,
      buffer: Buffer.alloc(0),
      id,
      account: "",
      name: "Trainer",
      level: 5,
      x: 0,
      y: 0,
      hp: 50,
      maxHp: 50,
      xp: 0,
      encounter: null,
      pvp: null,
    };
    clients.set(id, c);
    dbg(`io connect ${id} (map size ${clients.size})`);
    send(c, { t: "hello", seed: "io-arena" });
    socket.on("data", (chunk: Buffer) => {
      c.buffer = Buffer.concat([c.buffer, chunk]);
      drain(c);
    });
    socket.on("close", () => {
      dbg(`io close ${c.id} (was current: ${clients.get(c.id) === c})`);
      // Guard: if this client was re-keyed or replaced, a stale close must not
      // delete the newer client that now owns the same id.
      if (clients.get(c.id) === c) clients.delete(c.id);
      if (c.pvp) {
        const foe = clients.get(c.pvp.foeId);
        if (foe && foe.pvp && foe.pvp.foeId === c.id) {
          foe.pvp = null;
          send(foe, { t: "notice", line: `${c.name} left the battle.` });
        }
        c.pvp = null;
      }
      broadcast({ t: "players", players: playersList() });
    });
    socket.on("error", () => {
      if (clients.get(c.id) === c) clients.delete(c.id);
    });
  };

  const server: HttpServer = createServer((req, res) => {
    if (req.url === "/health") {
      res.end("ok");
      return;
    }
    res.statusCode = 426;
    res.end("websocket required");
  });

  server.on("upgrade", (req, socket, head) => {
    const key = req.headers["sec-websocket-key"];
    if (!key) {
      socket.end();
      return;
    }
    const accept = createHash("sha1").update(key + WS_GUID).digest("base64");
    socket.write(
      "HTTP/1.1 101 Switching Protocols\r\n" +
        "Upgrade: websocket\r\n" +
        "Connection: Upgrade\r\n" +
        `Sec-WebSocket-Accept: ${accept}\r\n\r\n`,
    );
    if (head.length) socket.unshift(head);
    onSocket(socket as Socket);
  });

  const tryListen = (attempt: number): void => {
    server.listen(port, () => {
      // eslint-disable-next-line no-console
      console.log(`[wildloom] io gateway listening on :${port}`);
    });
    server.once("error", (err: NodeJS.ErrnoException) => {
      if (err.code === "EADDRINUSE" && attempt < 20) {
        setTimeout(() => tryListen(attempt + 1), 1000);
      } else {
        // eslint-disable-next-line no-console
        console.error(`[wildloom] io gateway failed:`, err.message);
      }
    });
  };
  tryListen(0);
}