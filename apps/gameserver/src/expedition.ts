import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  COLLECTION_SIZE, PARTY_SIZE, PRESENCE_TIMEOUT_MS, REACH, RESUME_GRACE_MS, WATER, species,
  type Companion, type Duel, type ExpeditionEvent, type Explorer, type Intent,
  type Journal, type Move, type Point,
} from "@wildloom/protocol";
import {
  aiChooseAction, createBattle, parseAction, previewOf, previewResponses, resolveTurn,
  sanitizeSide, type BattleState,
} from "./arcadeBattle.js";
import { matchup, pulseResponse } from "./arcadePhysics.js";
import {
  distance, ecology, freshSeed, inspect, materialize, starters, type Identity, type Wild,
} from "./ecology.js";
import { load, serialize, type Save } from "./save.js";

type Match = {
  id: string; state: BattleState; first: Guest; second?: Guest; wild?: Wild;
  deadline: number; lines: string[];
};
type Guest = Point & {
  id: string; file: string; save: Save; choices: Identity[]; send: (event: ExpeditionEvent) => void;
  direction: Point; walkUntil: number; swimming: boolean; shore: boolean; cell: string;
  wilds: Wild[]; rested: Map<string, number>; dirty: boolean; lastHeard: number; drop: () => void;
  match?: Match; pending?: Move; invite?: { from: string; until: number };
  link?: object; goneUntil: number;
};
type Peer = {
  send: (text: string) => void;
  close: (code: number, reason: string) => void;
  on: {
    (event: "message", handler: (data: Buffer) => void): void;
    (event: "close" | "error", handler: () => void): void;
  };
  readyState: number; bufferedAmount: number;
};
const needed = (level: number) => 20 * level;
const turnMs = (wild: boolean) => wild ? 120_000 : 25_000;
const notice = (g: Guest, line: string) => g.send({ t: "notice", line });
const journal = (g: Guest): Journal => {
  const { name, level, xp, visited, seen, team } = g.save;
  return { name, level, xp, visited, seen, needed: needed(level), roster: team.map(i => inspect(i, level)) };
};
const persist = (g: Guest) => {
  try {
    writeFileSync(`${g.file}.tmp`, serialize(g.save));
    renameSync(`${g.file}.tmp`, g.file);
  } catch {
    notice(g, "Host could not save. Keep this tab open and check the save directory.");
  }
  g.send({ t: "journal", journal: journal(g) });
};

function describe(g: Guest, match: Match, result?: string, previewMove: Move = "strike") {
  const { state, second, first, lines, id, deadline, wild } = match;
  const left = g === first;
  const me = left ? state.p1 : state.p2, them = left ? state.p2 : state.p1;
  const duel: Duel = {
    id, turn: state.turn, rival: left ? second?.save.name ?? wild!.name : first.save.name,
    wild: !!wild, waiting: !!g.pending, lines, result,
    mine: previewOf(me) as Companion[], theirs: previewOf(them) as Companion[],
    seconds: Math.max(0, Math.ceil((deadline - Date.now()) / 1000)),
    last: me.lastAction && them.lastAction ? [me.lastAction, them.lastAction] : [],
  };
  // Forecast from public combat snapshots only. Guest.pending is never copied.
  if (!result && !state.over) {
    duel.previewMove = previewMove;
    duel.preview = previewResponses(sanitizeSide(me), sanitizeSide(them), previewMove, {
      statuses: state.rules.statuses !== false,
      turn: state.turn,
    });
  }
  g.send({ t: "duel", duel });
}

function begin(first: Guest, opponent: Guest | Wild, seed: number) {
  const second = "save" in opponent ? opponent : undefined;
  const wild = "element" in opponent ? opponent : undefined;
  const team = (g: Guest) => g.save.team.slice(0, PARTY_SIZE)
    .map(i => materialize(i, second ? 5 : g.save.level));
  // Equal team sizes and levels in friendly duels, regardless of progression.
  const n = second ? Math.min(first.save.team.length, second.save.team.length) : PARTY_SIZE;
  const state = createBattle(seed, first.save.name, team(first).slice(0, n),
    second?.save.name ?? "Wild", second ? team(second).slice(0, n) : [materialize(wild!, wild!.level)]);
  const match: Match = { id: randomUUID(), first, second, wild, state, lines: [], deadline: Date.now() + turnMs(!!wild) };
  for (const player of [first, second]) {
    if (!player) continue;
    player.walkUntil = 0;
    player.invite = undefined;
    player.match = match;
    describe(player, match);
  }
}

function finish(match: Match, cancellation?: string) {
  const { first, second, state, wild } = match;
  if (first.match !== match && second?.match !== match) return;
  for (const g of [first, second]) {
    if (!g) continue;
    g.match = undefined;
    g.dirty = true;
    g.pending = undefined;
    const won = state.result === (g === first ? "p1" : "p2");
    let result = cancellation ?? (won ? "Victory" : state.result === "draw" ? "Draw" : "Defeat");
    if (won && wild && !cancellation) {
      const s = g.save;
      const gain = s.level < 100 ? 5 + wild.level * 2 : 0;
      s.xp += gain;
      result += gain ? ` · +${gain} XP` : " · Max level";
      if (s.xp >= needed(s.level)) {
        s.xp -= needed(s.level);
        s.level++;
        if (s.level === 100) s.xp = 0;
        result += ` · Level ${s.level}!`;
      }
      if (!s.team.some(i => i.seed === wild.seed && i.element === wild.element)) {
        if (s.team.length < COLLECTION_SIZE) {
          s.team.push({ seed: wild.seed, element: wild.element });
          result += ` · ${wild.name} joined you!`;
        } else result += " · Collection full";
      }
      g.rested.set(wild.id, Date.now() + 60_000);
      g.cell = "";
      persist(g);
    }
    describe(g, match, result);
  }
}

function resolve(match: Match) {
  const { first, second, state, wild } = match;
  if (wild && !first.pending) return finish(match, "The wild creature wandered off.");
  // Player order never depends on whose packet arrived last.
  const a = first.pending ?? "strike";
  const b = second ? second.pending ?? "strike" : aiChooseAction(state, "p2");
  first.pending = undefined;
  if (second) second.pending = undefined;
  match.lines = resolveTurn(state, a, b).lines;
  if (state.over) return finish(match);
  match.deadline = Date.now() + turnMs(!!wild);
  describe(first, match);
  if (second) describe(second, match);
}

export function createExpedition({
  seed = process.env.WORLD_SEED || "willow-reach",
  host = process.env.WORLD_NAME || "Willow Reach",
  directory = process.env.EXPEDITION_SAVES || "data/expedition",
  battleSeed = freshSeed,
} = {}) {
  const map = ecology(seed);
  const guests = new Map<string, Guest>();

  function receive(g: Guest, msg: Intent) {
    const s = g.save;
    if (!s.team.length) {
      if (msg.t === "roll") {
        g.choices = starters();
        g.send({ t: "ready", seed, host, id: g.id, journal: journal(g), options: g.choices.map(i => inspect(i, s.level)) });
      } else if (msg.t === "choose" && Number.isInteger(msg.index) && g.choices[msg.index]) {
        s.name = typeof msg.name === "string" ? msg.name.trim().slice(0, 18) || "Scout" : "Scout";
        const starter = g.choices[msg.index]!;
        s.team.push(starter);
        s.seen.push(starter.element);
        g.choices = [];
        persist(g);
      }
      return;
    }
    const m = g.match;
    if (m) {
      if (msg.t === "heartbeat") return;
      if (msg.t === "flee" && m.wild && msg.id === m.id) return finish(m, "You slipped away.");
      if (msg.t === "preview" && msg.id === m.id && msg.turn === m.state.turn && !m.state.over) {
        if (Date.now() >= m.deadline) return resolve(m);
        describe(g, m, undefined, parseAction(msg.move) ?? "strike");
        return;
      }
      if (msg.t !== "act" || msg.id !== m.id || msg.turn !== m.state.turn || g.pending) return;
      if (Date.now() >= m.deadline) return resolve(m);
      const move = parseAction(msg.move);
      if (!move) return;
      g.pending = move;
      if (!m.second || (m.first.pending && m.second.pending)) resolve(m);
      else describe(g, m);
      return;
    }
    switch (msg.t) {
      case "study": {
        const { attacker, defender } = msg;
        if (typeof attacker !== "string" || typeof defender !== "string" ||
            !Object.hasOwn(species, attacker) || !Object.hasOwn(species, defender)) return;
        return g.send({ t: "study", example: {
          attacker, defender, ...matchup(attacker, defender),
          physical: pulseResponse(defender, true, 1).damping,
          elemental: pulseResponse(defender, false, 1).damping,
        } });
      }
      case "heartbeat":
        return;
      case "walk": {
        if (typeof msg.x !== "number" || typeof msg.y !== "number") return;
        const length = Math.hypot(msg.x, msg.y);
        if (!Number.isFinite(length)) return;
        g.direction = { x: msg.x / (length || 1), y: msg.y / (length || 1) };
        g.walkUntil = length ? Date.now() + 350 : 0;
        return;
      }
      case "swim":
        if (map.biomeAt(g) !== WATER) {
          g.swimming = !g.swimming;
          g.shore = false;
          g.dirty = true;
        }
        return;
      case "meet": {
        const wild = g.wilds.find(w => w.id === msg.id);
        if (!wild || distance(g, wild) > REACH || g.rested.has(wild.id)) return notice(g, "Move closer to that creature.");
        if ((wild.element === "Tide") !== (map.biomeAt(g) === WATER)) return notice(g, "Meet it in its own habitat.");
        if (!s.seen.includes(wild.element)) {
          s.seen.push(wild.element);
          persist(g);
        }
        return begin(g, wild, battleSeed());
      }
      case "lead":
      case "release": {
        if (!Number.isInteger(msg.index) || !s.team[msg.index] || !msg.index) return;
        const unit = s.team.splice(msg.index, 1)[0]!;
        if (msg.t === "lead") s.team.unshift(unit);
        return persist(g);
      }
      case "challenge":
      case "accept": {
        const other = guests.get(msg.id);
        if (!other || !other.link || !other.save.team.length || other === g || other.match || distance(g, other) > 96)
          return notice(g, "Trainer is busy or too far away.");
        if (msg.t === "challenge") {
          other.invite = { from: g.id, until: Date.now() + 15_000 };
          other.send({ t: "invite", from: g.id, name: s.name });
          return notice(g, "Duel request sent.");
        }
        if (g.invite?.from !== other.id || g.invite.until < Date.now()) return notice(g, "Request expired.");
        return begin(other, g, battleSeed());
      }
    }
  }

  function advance(g: Guest, now: number) {
    if (g.match?.first === g && g.match.deadline <= now) resolve(g.match);
    if (g.walkUntil >= now) {
      const wet = map.biomeAt(g) === WATER;
      const step = wet ? 2 : 4;
      const dest = { x: g.x + g.direction.x * step, y: g.y + g.direction.y * step };
      g.shore = map.biomeAt(dest) === WATER && !g.swimming;
      if (!g.shore) {
        Object.assign(g, dest);
        if (wet && map.biomeAt(g) !== WATER) g.swimming = false;
      }
      g.dirty = true;
    }
    for (const [key, until] of g.rested) {
      if (until <= now) { g.rested.delete(key); g.cell = ""; }
    }
    const cell = `${Math.floor(g.x / 80)}:${Math.floor(g.y / 80)}`;
    if (cell !== g.cell) {
      g.cell = cell;
      g.wilds = map.survey(g, g.save.level).filter(w => !g.rested.has(w.id));
      g.dirty = true;
      return true;
    }
    return false;
  }

  let changed = false;
  const clock = setInterval(() => {
    const now = Date.now();
    for (const g of [...guests.values()]) {
      if (!g.link) {
        if (g.goneUntil && now >= g.goneUntil) expire(g);
        continue;
      }
      if (now - g.lastHeard >= PRESENCE_TIMEOUT_MS) g.drop();
    }
    const seated = [...guests.values()].filter(g => g.save.team.length);
    const surveyed = new Set(seated.filter(g => advance(g, now)));
    const active = seated.filter(g => g.link);
    if (!changed && !active.some(g => g.dirty)) return;
    changed = false;
    const players: Explorer[] = active.map(g => ({
      id: g.id, x: g.x, y: g.y, name: g.save.name, level: g.save.level, busy: !!g.match,
    }));
    for (const g of active) {
      const biome = map.biomeAt(g);
      if (!g.save.visited.includes(biome)) {
        g.save.visited.push(biome);
        persist(g);
      }
      g.send({ t: "frame", players, biome, swimming: g.swimming, shore: g.shore,
        wilds: surveyed.has(g) ? g.wilds.map(({ seed: _, ...w }) => w) : undefined });
      g.dirty = false;
    }
  }, 50);
  clock.unref();

  function park(g: Guest) {
    g.link = undefined;
    g.goneUntil = Date.now() + RESUME_GRACE_MS;
    g.walkUntil = 0;
    g.direction = { x: 0, y: 0 };
    g.send = () => {};
    g.drop = () => {};
    changed = true;
  }

  function expire(g: Guest) {
    if (!guests.has(g.id)) return;
    if (g.match) finish(g.match, "Trainer disconnected. No points awarded.");
    if (g.save.team.length && g.dirty) persist(g);
    guests.delete(g.id);
    changed = true;
  }

  function attach(g: Guest, socket: Peer, send: Guest["send"], drop: () => void) {
    g.link = socket;
    g.goneUntil = 0;
    g.send = send;
    g.drop = drop;
    g.lastHeard = Date.now();
    g.walkUntil = 0;
    g.dirty = true;
    send({ t: "ready", seed, host, id: g.id, journal: journal(g), options: g.choices.map(i => inspect(i, g.save.level)) });
    if (g.match) describe(g, g.match);
  }

  function connect(socket: Peer) {
    let guest: Guest | undefined;
    const send = (event: ExpeditionEvent) => {
      if (socket.readyState !== 1) return;
      if (socket.bufferedAmount > 512_000) return socket.close(1013, "Slow connection");
      socket.send(JSON.stringify(event));
    };
    const leave = () => {
      if (!guest || guest.link !== socket) return;
      park(guest);
      guest = undefined;
    };
    const drop = () => {
      if (socket.readyState === 1) socket.close(4003, "Connection timed out.");
      leave();
    };
    socket.on("error", leave);
    socket.on("close", leave);
    let budget = 40, last = Date.now();
    socket.on("message", (data) => {
      const now = Date.now();
      budget = Math.min(40, budget + (now - last) / 50);
      last = now;
      if (data.length > 1024 || budget < 1) return socket.close(1008, "Message limit");
      budget--;
      let msg: Intent;
      try { msg = JSON.parse(data.toString()); } catch { return; }
      if (!msg || typeof msg !== "object") return;
      if (guest) {
        if (guest.link !== socket) return;
        guest.lastHeard = now;
        receive(guest, msg);
        if (msg.t !== "walk" && msg.t !== "study" && msg.t !== "heartbeat" && msg.t !== "preview") changed = true;
        return;
      }
      if (msg.t !== "enter" || typeof msg.key !== "string" || !/^[0-9a-f]{64}$/.test(msg.key)) return;
      const file = join(directory, createHash("sha256").update(msg.key).digest("hex") + ".json");
      const existing = [...guests.values()].find(g => g.file === file);
      if (existing?.link) return socket.close(4001, "This guest is already playing in another tab.");
      if (existing) {
        if (existing.goneUntil && Date.now() >= existing.goneUntil) expire(existing);
        else {
          guest = existing;
          attach(existing, socket, send, drop);
          return;
        }
      }
      try {
        mkdirSync(directory, { recursive: true });
        const save = load(file);
        const id = randomUUID();
        const camp = map.camp(save.level);
        let spawn = camp;
        for (const dx of [0, -20, 20, -40, 40]) {
          const trial = { x: camp.x + dx, y: camp.y };
          if (map.biomeAt(trial) !== WATER && ![...guests.values()].some(g => distance(g, trial) < 16)) {
            spawn = trial;
            break;
          }
        }
        guest = { id, file, save, send, ...spawn, direction: { x: 0, y: 0 },
          choices: save.team.length ? [] : starters(), walkUntil: 0, swimming: false, shore: false,
          cell: "", wilds: [], rested: new Map(), dirty: true, lastHeard: Date.now(), drop,
          link: socket, goneUntil: 0 };
        guests.set(id, guest);
        send({ t: "ready", seed, host, id, journal: journal(guest), options: guest.choices.map(i => inspect(i, save.level)) });
      } catch {
        socket.close(1011, "Host could not load this expedition.");
      }
    });
  }
  return { connect, stop: () => clearInterval(clock) };
}
