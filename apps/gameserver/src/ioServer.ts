// Wildloom .io-style gateway — plain JSON over WebSocket (no Colyseus wire
// protocol), so any client (Godot, browser, curl) can join an open world and
// play near its level: shared procedural world, visible players, random
// encounters and simple turn-based battles.
//
// Client -> server:
//   {t:"join", userId, name, level}
//   {t:"move", x, y, facing}
//   {t:"attack", target?}   // target = player id -> PvP challenge
//   {t:"action", act}       // act = strike|guard|setup|switch (arcade battle turn)
// Server -> client:
//   {t:"hello", seed}
//   {t:"welcome", seed, self:{id,x,y,name,level,hp,xp,xpNeeded}, players:[...]}
//   {t:"move", id, x, y, facing}
//   {t:"players", players:[...]}
//   {t:"battleStart", mode, seedHash, p1Name, p2Name, p1Preview, p2Preview}
//   {t:"battleTurn", yourSide, outcome:TurnOutcome}
//   {t:"battleEnd", win, line, xp?, level?, seed?, seedHash?}
//   {t:"notice", line}
//
// Battles run the arcade engine (arcadeBattle.ts): 3v3 teams, simultaneous
// strike/guard/setup/switch turns, deterministic from a seed. Wild battles
// resolve instantly against a deterministic AI; PvP battles use a 15s turn
// window with a per-player time bank (starts 10s, unused time banks back,
// cap 30s) — the uncommitted side defaults to Strike on timeout. The seed and
// its hash are revealed at battle end so matches are replayable (§7).
//
// Progression: each userId's name/level/xp is saved to data/progress.json next
// to the server; saved values win over client claims on join, so trainers keep
// their level across sessions. Anonymous connections (no userId) are not saved.
//
// Set IO_DEMO=1 to auto-trigger an encounter shortly after join (for shots).

import { createServer, type IncomingMessage, type Server as HttpServer } from "node:http";
import { createHash } from "node:crypto";
import type { Duplex } from "node:stream";
import type { Socket } from "node:net";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { createWorld, tileAt } from "@wildloom/worldgen";
import {
  aiChooseAction,
  buildTeam,
  createBattle,
  defaultAction,
  parseAction,
  previewOf,
  resolveTurn,
  subRng,
  type Action,
  type BattleState,
} from "./arcadeBattle.js";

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
  // Arcade battle state (§4/§7). Shared BattleState object for PvP.
  battle: BattleState | null;
  battleMode: "wild" | "pvp" | null;
  battleSide: "p1" | "p2" | null; // which side this client controls in a PvP battle
  pending: Action | null; // this client's committed action for the current PvP turn
  turnDeadline: number; // ms timestamp when this client's turn window closes
  turnTimer: ReturnType<typeof setTimeout> | null; // shared PvP turn timeout
  // Step-driven encounter tracking. steps counts tiles actually traversed; an
  // encounter triggers once steps >= nextEncounterAt while on wild tiles.
  lastTileX: number;
  lastTileY: number;
  steps: number;
  nextEncounterAt: number;
}

const PVP_RANGE_PX = 6 * 16; // challenge range: 6 tiles
const xpThreshold = (level: number): number => level * 20;
const MAX_LEVEL = 100;

// Arcade battle constants (§4.9 time bank, team sizes).
const TURN_BASE_MS = 15000; // base PvP turn window
const BANK_CAP = 30; // max seconds banked per player
const TEAM_SIZE = 3; // creatures per team
const PLAYER_NAME_POOL = ["Pyre", "Rill", "Bram", "Fen", "Gale", "Mote", "Thorn", "Ash", "Ember", "Tide"];
const WILD_NAME_POOL = ["Rust Mite", "Bog Wisp", "Thorn Hound", "Ash Beetle", "Mire Lurker", "Gloom Moth", "Stone Craw"];

// Deterministic, non-repeating name picks for a team (§7: same seed -> same team).
const pickNames = (seed: number, tag: string, count: number, pool: string[]): string[] => {
  const rng = subRng(seed, tag);
  const out: string[] = [];
  const used = new Set<number>();
  while (out.length < count) {
    const i = Math.floor(rng() * pool.length);
    if (used.has(i)) continue;
    used.add(i);
    out.push(pool[i] ?? "Unit");
  }
  return out;
};

const makeBattleSeed = (): number => Math.floor(Math.random() * 1_000_000_000);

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

export interface IoGateway {
  /** Completes a raw HTTP upgrade into this gateway (WebSocket handshake +
   * client registration). Lets the same gateway instance be mounted onto
   * another HTTP server — e.g. under /io on the Colyseus server. */
  handleUpgrade: (req: IncomingMessage, socket: Duplex, head: Buffer) => void;
}

export function startIoServer(port: number): IoGateway {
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

  // Biomes the client renders as walkable grassland. Spawn nudges to the
  // nearest one so nobody lands stranded in open ocean.
  const GRASS_BIOMES = new Set(["neutral_arena", "ancient_rainforest"]);
  const nearestLandTile = (tx: number, ty: number): { x: number; y: number } => {
    if (GRASS_BIOMES.has(tileAt(world, tx, ty).primary)) return { x: tx, y: ty };
    // Spiral outward by Chebyshev rings; prefer grass, else any non-ocean land.
    for (let r = 1; r <= 90; r++) {
      let anyLand: { x: number; y: number } | null = null;
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
          const nx = tx + dx, ny = ty + dy;
          const p = tileAt(world, nx, ny).primary;
          if (GRASS_BIOMES.has(p)) return { x: nx, y: ny };
          if (!anyLand && p !== "deep_ocean_trench" && p !== "near_vacuum_expanse") {
            anyLand = { x: nx, y: ny };
          }
        }
      }
      if (anyLand) return anyLand;
    }
    return { x: tx, y: ty };
  };

  // .io-style clustering: players land near their level band around origin,
  // with a small per-user jitter so two trainers never stack exactly. The ring
  // point is then nudged to the nearest grassland tile so spawns are never open
  // ocean. Returns tile-center pixels (client positions are pixels, TILE=16).
  const spawnFor = (level: number, userId: string): { x: number; y: number } => {
    let h = 0;
    for (let i = 0; i < userId.length; i++) h = (h * 31 + userId.charCodeAt(i)) & 0x7fffffff;
    const angle = ((level * 137.5 + (h % 50)) * Math.PI) / 180;
    const radiusTiles = 24 + level * 6 + (h % 5);
    const land = nearestLandTile(
      Math.round(Math.cos(angle) * radiusTiles),
      Math.round(Math.sin(angle) * radiusTiles)
    );
    return { x: land.x * 16 + 8, y: land.y * 16 + 8 };
  };

  const maxHpFor = (level: number): number => 30 + level * 4;

  // Clear any battle state so a client can join a new one.
  const clearBattle = (c: IoClient): void => {
    if (c.turnTimer) clearTimeout(c.turnTimer);
    c.turnTimer = null;
    c.battle = null;
    c.battleMode = null;
    c.battleSide = null;
    c.pending = null;
    c.turnDeadline = 0;
    c.encounter = null;
    c.pvp = null;
  };

  // Wild battle: player team vs a wild team, resolved instantly against the
  // deterministic AI (§4.4). Teams come from the battle seed so a replay
  // reproduces them exactly (§7).
  const startEncounter = (c: IoClient): void => {
    if (c.battle || c.pvp) return;
    const lvl = Math.max(1, c.level + (Math.random() < 0.5 ? -1 : 1));
    const seed = makeBattleSeed();
    const p1Team = buildTeam(seed, `p1:${c.id}`, lvl, pickNames(seed, "p1names", TEAM_SIZE, PLAYER_NAME_POOL), TEAM_SIZE);
    const p2Team = buildTeam(seed, "p2:wild", lvl, pickNames(seed, "p2names", TEAM_SIZE, WILD_NAME_POOL), TEAM_SIZE);
    const battle = createBattle(seed, c.name, p1Team, "Wild Pack", p2Team);
    c.battle = battle;
    c.battleMode = "wild";
    c.battleSide = "p1";
    c.encounter = { name: "Wild Pack", level: lvl, hp: p2Team[0]?.hp ?? 0, maxHp: p2Team[0]?.maxHp ?? 0, x: c.x, y: c.y };
    dbg(`io encounter ${c.id} lvl=${lvl} seedHash=${battle.seedHash}`);
    send(c, {
      t: "battleStart",
      mode: "wild",
      seedHash: battle.seedHash,
      p1Name: battle.p1.name,
      p2Name: battle.p2.name,
      p1Preview: previewOf(battle.p1),
      p2Preview: previewOf(battle.p2),
    });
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
    // Seed the step-driven encounter tracker from the spawn tile.
    c.lastTileX = Math.floor(c.x / 16);
    c.lastTileY = Math.floor(c.y / 16);
    c.steps = 0;
    c.nextEncounterAt = 6 + Math.floor(Math.random() * 10);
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
    // Encounters are driven by actual steps taken, not raw move messages. The
    // client pings its position every ~0.1s even while standing still, so a
    // per-message roll fires encounters while idle. Count only real tile
    // changes and trigger after a randomised step budget on wild tiles.
    const tileX = Math.floor(c.x / 16);
    const tileY = Math.floor(c.y / 16);
    if (tileX !== c.lastTileX || tileY !== c.lastTileY) {
      c.steps += Math.abs(tileX - c.lastTileX) + Math.abs(tileY - c.lastTileY);
      c.lastTileX = tileX;
      c.lastTileY = tileY;
    }
    if (c.encounter || c.pvp) return;
    const terrain = tileAt(world, tileX, tileY).primary;
    const wild = terrain === "neutral_arena" || terrain === "ancient_rainforest";
    if (!wild) {
      c.steps = 0;
      return;
    }
    if (c.steps >= c.nextEncounterAt) {
      startEncounter(c);
      c.steps = 0;
      c.nextEncounterAt = 6 + Math.floor(Math.random() * 10);
    }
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

  // --- Arcade battle wiring --------------------------------------------------
  // Wild battles resolve instantly vs the AI; PvP battles commit both actions
  // within a 15s (+ time bank) window, then resolve simultaneously (§4.4/§4.9).

  const endWildBattle = (c: IoClient, battle: BattleState): void => {
    const win = battle.result === "p1";
    const enemyLevel = battle.p2.team[0]?.level ?? c.level;
    if (win) {
      const leveled = grantXp(c, 5 + enemyLevel * 2);
      send(c, {
        t: "battleEnd",
        win: true,
        line: `Wild pack routed!${leveled ? ` Level up! Now level ${c.level}.` : ""}`,
        xp: c.xp,
        level: c.level,
        seed: battle.seed,
        seedHash: battle.seedHash,
      });
    } else {
      send(c, {
        t: "battleEnd",
        win: false,
        line: "Your team was routed.",
        xp: c.xp,
        level: c.level,
        seed: battle.seed,
        seedHash: battle.seedHash,
      });
      c.hp = c.maxHp;
    }
    clearBattle(c);
  };

  const endPvp = (winner: IoClient, loser: IoClient, line: string, seed?: number, seedHash?: string): void => {
    const gain = 10 + loser.level * 5;
    const leveled = grantXp(winner, gain);
    send(winner, {
      t: "battleEnd",
      win: true,
      line: `${line} +${gain} XP${leveled ? ` — level up! Now level ${winner.level}.` : ""}`,
      xp: winner.xp,
      level: winner.level,
      seed,
      seedHash,
    });
    send(loser, { t: "battleEnd", win: false, line: `${line} You lost.`, xp: loser.xp, level: loser.level, seed, seedHash });
    loser.hp = loser.maxHp;
    winner.hp = Math.max(winner.hp, Math.ceil(winner.maxHp / 2));
  };

  const endPvpArcade = (c1: IoClient, c2: IoClient, battle: BattleState): void => {
    if (battle.result === "draw") {
      send(c1, { t: "battleEnd", win: true, line: "Draw!", xp: c1.xp, level: c1.level, seed: battle.seed, seedHash: battle.seedHash });
      send(c2, { t: "battleEnd", win: true, line: "Draw!", xp: c2.xp, level: c2.level, seed: battle.seed, seedHash: battle.seedHash });
    } else {
      const winner = battle.result === "p1" ? c1 : c2;
      const loser = battle.result === "p1" ? c2 : c1;
      const fainted = loser.battleSide === "p1" ? battle.p1 : battle.p2;
      endPvp(winner, loser, `${fainted.team[fainted.activeIndex]?.name ?? fainted.name} fainted!`, battle.seed, battle.seedHash);
    }
    clearBattle(c1);
    clearBattle(c2);
  };

  // Open the next PvP turn: reset pending actions, set each side's deadline from
  // its time bank, and arm one shared timeout that defaults uncommitted sides to
  // Strike (§4.9).
  const startPvpTurn = (c1: IoClient, c2: IoClient): void => {
    const battle = c1.battle;
    if (!battle || battle.over) return;
    c1.pending = null;
    c2.pending = null;
    const w1 = TURN_BASE_MS + battle.p1.timeBank * 1000;
    const w2 = TURN_BASE_MS + battle.p2.timeBank * 1000;
    const now = Date.now();
    c1.turnDeadline = now + w1;
    c2.turnDeadline = now + w2;
    if (c1.turnTimer) clearTimeout(c1.turnTimer);
    c1.turnTimer = setTimeout(() => {
      if (!c1.pending) c1.pending = defaultAction();
      if (!c2.pending) c2.pending = defaultAction();
      resolvePvpTurn(c1, c2);
    }, Math.max(w1, w2));
  };

  const tryResolvePvp = (c1: IoClient, c2: IoClient): void => {
    if (c1.pending && c2.pending && c1.battle && c2.battle && c1.battle === c2.battle && !c1.battle.over) {
      resolvePvpTurn(c1, c2);
    }
  };

  const resolvePvpTurn = (c1: IoClient, c2: IoClient): void => {
    const battle = c1.battle;
    if (!battle || battle.over) return;
    if (c1.turnTimer) { clearTimeout(c1.turnTimer); c1.turnTimer = null; }
    if (c2.turnTimer) { clearTimeout(c2.turnTimer); c2.turnTimer = null; }
    const a1 = c1.pending ?? defaultAction();
    const a2 = c2.pending ?? defaultAction();
    const outcome = resolveTurn(battle, a1, a2);
    send(c1, { t: "battleTurn", yourSide: "p1", outcome, acts: [a1, a2] });
    send(c2, { t: "battleTurn", yourSide: "p2", outcome, acts: [a1, a2] });
    c1.pending = null;
    c2.pending = null;
    if (battle.over) endPvpArcade(c1, c2, battle);
    else startPvpTurn(c1, c2);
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
    if (challenger.battle || challenger.pvp || foe.battle || foe.pvp) {
      send(challenger, { t: "notice", line: "Someone is busy with a battle." });
      return;
    }
    const seed = makeBattleSeed();
    const p1Team = buildTeam(seed, `p1:${challenger.id}`, challenger.level, pickNames(seed, "p1names", TEAM_SIZE, PLAYER_NAME_POOL), TEAM_SIZE);
    const p2Team = buildTeam(seed, `p2:${foe.id}`, foe.level, pickNames(seed, "p2names", TEAM_SIZE, PLAYER_NAME_POOL), TEAM_SIZE);
    const battle = createBattle(seed, challenger.name, p1Team, foe.name, p2Team);
    challenger.battle = battle;
    challenger.battleMode = "pvp";
    challenger.battleSide = "p1";
    foe.battle = battle;
    foe.battleMode = "pvp";
    foe.battleSide = "p2";
    challenger.pvp = { foeId: foe.id };
    foe.pvp = { foeId: challenger.id };
    const preview = {
      t: "battleStart",
      mode: "pvp",
      seedHash: battle.seedHash,
      p1Name: battle.p1.name,
      p2Name: battle.p2.name,
      p1Preview: previewOf(battle.p1),
      p2Preview: previewOf(battle.p2),
    };
    send(challenger, preview);
    send(foe, preview);
    startPvpTurn(challenger, foe);
  };

  // Commit this trainer's action for the current turn.
  // Wild: resolve instantly against the AI. PvP: lock the pending action, credit
  // unused time back to the bank (§4.9), and resolve once both sides are in.
  const handleAction = (c: IoClient, msg: Record<string, unknown>): void => {
    const act = parseAction(msg.act);
    if (!act) {
      send(c, { t: "notice", line: "Unknown action." });
      return;
    }
    const battle = c.battle;
    dbg(`io action ${c.id} act=${act} inBattle=${battle && !battle.over ? `turn${battle.turn} mode=${c.battleMode}` : "none"}`);
    if (!battle || battle.over) return;
    if (c.battleMode === "wild") {
      const aiAct = aiChooseAction(battle, "p2");
      const outcome = resolveTurn(battle, act, aiAct);
      send(c, { t: "battleTurn", yourSide: "p1", outcome, acts: [act, aiAct] });
      if (battle.over) endWildBattle(c, battle);
      return;
    }
    const foe = c.pvp ? clients.get(c.pvp.foeId) : undefined;
    if (!foe || !foe.battle || foe.battle !== battle) return;
    if (c.pending) return; // already committed this turn
    c.pending = act;
    const sideState = c.battleSide === "p1" ? battle.p1 : battle.p2;
    const unusedSec = Math.max(0, (c.turnDeadline - Date.now()) / 1000);
    sideState.timeBank = Math.min(BANK_CAP, sideState.timeBank + unusedSec);
    tryResolvePvp(c, foe);
  };

  const handleAttack = (c: IoClient, msg: Record<string, unknown>): void => {
    const target = msg.target == null ? "" : String(msg.target);
    if (target) {
      startPvp(c, target);
      return;
    }
    // Legacy no-target attack: mid-battle it means Strike.
    if (c.battle) handleAction(c, { t: "action", act: "strike" });
  };

  // Escape / stuck-recovery: flee a wild battle so the player is never trapped.
  // PvP battles are committed — fleeing is ignored there.
  const handleFlee = (c: IoClient): void => {
    const battle = c.battle;
    if (!battle || battle.over || c.battleMode !== "wild") return;
    send(c, {
      t: "battleEnd",
      win: false,
      line: "You fled from the wild pack.",
      xp: c.xp,
      level: c.level,
      seed: battle.seed,
      seedHash: battle.seedHash,
    });
    c.hp = c.maxHp;
    clearBattle(c);
  };

  const handleMessage = (c: IoClient, msg: Record<string, unknown>): void => {
    if (msg.t === "join") handleJoin(c, msg);
    else if (msg.t === "move") handleMove(c, msg);
    else if (msg.t === "attack") handleAttack(c, msg);
    else if (msg.t === "action") handleAction(c, msg);
    else if (msg.t === "flee") handleFlee(c);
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
      battle: null,
      battleMode: null,
      battleSide: null,
      pending: null,
      turnDeadline: 0,
      turnTimer: null,
      lastTileX: 0,
      lastTileY: 0,
      steps: 0,
      nextEncounterAt: 8,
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
          if (foe.battle && foe.battleMode === "pvp") {
            // Forfeit: the foe wins by default, seed revealed (§7).
            if (foe.turnTimer) clearTimeout(foe.turnTimer);
            foe.turnTimer = null;
            send(foe, {
              t: "battleEnd",
              win: true,
              line: `${c.name} left the battle.`,
              xp: foe.xp,
              level: foe.level,
              seed: foe.battle.seed,
              seedHash: foe.battle.seedHash,
            });
            clearBattle(foe);
          } else {
            foe.pvp = null;
            send(foe, { t: "notice", line: `${c.name} left the battle.` });
          }
        }
      }
      clearBattle(c);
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

  const handleUpgrade = (req: IncomingMessage, socket: Duplex, head: Buffer): void => {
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
  };

  server.on("upgrade", handleUpgrade);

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

  return { handleUpgrade };
}