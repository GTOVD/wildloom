import { RULESET_ID, type Move } from "@wildloom/protocol";

export const REPLAY_VERSION = 1;
const SAFE_REPLAY_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;
const MOVES: Move[] = ["strike", "guard", "setup", "switch"];
const RECENT_CAP = 12;

export type ReplayCreature = {
  name: string; element: string; level: number; hp: number; maxHp: number; variant: number;
};

export type ReplayTurn = {
  actions: [Move, Move];
  defaults: [boolean, boolean];
  targets?: [number | null, number | null];
};

export type ReplayLog = {
  version: number;
  id: string;
  ruleset: string;
  seed: number;
  kind: "wild" | "duel";
  p1: { name: string; team: ReplayCreature[] };
  p2: { name: string; team: ReplayCreature[] };
  turns: ReplayTurn[];
  hp: { p1: number[]; p2: number[] }[];
  terminal: { reason: string; result: "p1" | "p2" | "draw" | null };
  supported?: boolean;
  currentRuleset?: string;
};

export type ReplayBoardSide = {
  name: string;
  team: { creature: ReplayCreature; hp: number; active: boolean }[];
};

export type ReplayBoard = {
  step: number;
  last: number;
  p1: ReplayBoardSide;
  p2: ReplayBoardSide;
  actions?: [Move, Move];
  defaults?: [boolean, boolean];
};

export function isSafeReplayId(id: string): boolean {
  return SAFE_REPLAY_ID.test(id) && !id.includes("..");
}

export function replayHttpOrigin(expeditionUrl: string): string {
  const url = new URL(expeditionUrl);
  if (url.protocol === "wss:") url.protocol = "https:";
  else if (url.protocol === "ws:") url.protocol = "http:";
  return url.origin;
}

export function replayFetchUrl(expeditionUrl: string, id: string): string {
  if (!isSafeReplayId(id)) throw new Error("Invalid expedition replay id");
  return `${replayHttpOrigin(expeditionUrl)}/replays/${encodeURIComponent(id)}`;
}

function creature(value: unknown): ReplayCreature {
  if (!value || typeof value !== "object") throw new Error("Invalid expedition replay");
  const unit = value as ReplayCreature;
  if (typeof unit.name !== "string" || typeof unit.element !== "string" ||
      !Number.isFinite(unit.level) || !Number.isFinite(unit.hp) || !Number.isFinite(unit.maxHp)) {
    throw new Error("Invalid expedition replay");
  }
  return {
    name: unit.name,
    element: unit.element,
    level: unit.level,
    hp: unit.hp,
    maxHp: unit.maxHp,
    variant: Number.isFinite(unit.variant) ? unit.variant : 0,
  };
}

function side(value: unknown): ReplayLog["p1"] {
  if (!value || typeof value !== "object") throw new Error("Invalid expedition replay");
  const unit = value as ReplayLog["p1"];
  if (typeof unit.name !== "string" || !Array.isArray(unit.team) || !unit.team.length) {
    throw new Error("Invalid expedition replay");
  }
  return { name: unit.name, team: unit.team.map(creature) };
}

function move(value: unknown): Move {
  if (typeof value === "string" && (MOVES as string[]).includes(value)) return value as Move;
  throw new Error("Invalid expedition replay");
}

export function parseReplayLog(raw: unknown): ReplayLog {
  if (!raw || typeof raw !== "object") throw new Error("Invalid expedition replay");
  const value = raw as Record<string, unknown>;
  if (typeof value.version !== "number") throw new Error("Invalid expedition replay");
  if (value.version !== REPLAY_VERSION) {
    throw new Error(value.version > REPLAY_VERSION
      ? "Unsupported expedition replay version"
      : "Invalid expedition replay");
  }
  if (typeof value.id !== "string" || !isSafeReplayId(value.id) ||
      typeof value.ruleset !== "string" || !value.ruleset ||
      !Number.isInteger(value.seed) ||
      (value.kind !== "wild" && value.kind !== "duel") ||
      !Array.isArray(value.turns) || !Array.isArray(value.hp) ||
      !value.terminal || typeof value.terminal !== "object") {
    throw new Error("Invalid expedition replay");
  }
  const p1 = side(value.p1);
  const p2 = side(value.p2);
  const turns = (value.turns as unknown[]).map(item => {
    if (!item || typeof item !== "object") throw new Error("Invalid expedition replay");
    const turn = item as ReplayTurn;
    if (!Array.isArray(turn.actions) || turn.actions.length !== 2 ||
        !Array.isArray(turn.defaults) || turn.defaults.length !== 2 ||
        typeof turn.defaults[0] !== "boolean" || typeof turn.defaults[1] !== "boolean") {
      throw new Error("Invalid expedition replay");
    }
    const parsed: ReplayTurn = {
      actions: [move(turn.actions[0]), move(turn.actions[1])],
      defaults: [turn.defaults[0], turn.defaults[1]],
    };
    if (turn.targets !== undefined) {
      if (!Array.isArray(turn.targets) || turn.targets.length !== 2) throw new Error("Invalid expedition replay");
      parsed.targets = [
        turn.targets[0] === null ? null : Number(turn.targets[0]),
        turn.targets[1] === null ? null : Number(turn.targets[1]),
      ];
    }
    return parsed;
  });
  if ((value.hp as unknown[]).length !== turns.length + 1) throw new Error("Invalid expedition replay");
  const hp = (value.hp as { p1: number[]; p2: number[] }[]).map(frame => {
    if (!frame || !Array.isArray(frame.p1) || !Array.isArray(frame.p2) ||
        frame.p1.length !== p1.team.length || frame.p2.length !== p2.team.length) {
      throw new Error("Invalid expedition replay");
    }
    return { p1: frame.p1.map(Number), p2: frame.p2.map(Number) };
  });
  const terminal = value.terminal as ReplayLog["terminal"];
  if (typeof terminal.reason !== "string" || !terminal.reason) throw new Error("Invalid expedition replay");
  return {
    version: REPLAY_VERSION,
    id: value.id,
    ruleset: value.ruleset,
    seed: value.seed as number,
    kind: value.kind,
    p1, p2, turns, hp,
    terminal: { reason: terminal.reason, result: terminal.result ?? null },
    supported: value.supported === true || value.ruleset === RULESET_ID,
    currentRuleset: typeof value.currentRuleset === "string" ? value.currentRuleset : RULESET_ID,
  };
}

export function unsupportedReplayMessage(replay: Pick<ReplayLog, "ruleset" | "version" | "supported" | "currentRuleset">): string | undefined {
  if (replay.version !== REPLAY_VERSION) {
    return `This replay uses format version ${replay.version}. This viewer only supports version ${REPLAY_VERSION}.`;
  }
  const current = replay.currentRuleset || RULESET_ID;
  if (replay.supported === false || replay.ruleset !== current) {
    return `This replay uses ruleset ${replay.ruleset}. This viewer only supports ${current}.`;
  }
  return undefined;
}

const living = (hp: readonly number[], from: number, skip = from) => {
  for (let i = 1; i <= hp.length; i++) {
    const idx = (from + i) % hp.length;
    if (idx !== skip && (hp[idx] ?? 0) > 0) return idx;
  }
  return from;
};

function applySwitch(hp: readonly number[], active: number, action: Move, target: number | null | undefined): number {
  if (action !== "switch") return active;
  if (target !== undefined && target !== null) {
    if (target !== active && (hp[target] ?? 0) > 0) return target;
    return active;
  }
  return living(hp, active);
}

function afterFaint(hp: readonly number[], active: number): number {
  if ((hp[active] ?? 0) > 0) return active;
  return living(hp, active);
}

export function replayBoard(replay: ReplayLog, step: number): ReplayBoard {
  const last = replay.turns.length;
  const at = Math.max(0, Math.min(last, Math.trunc(step)));
  let p1Active = 0;
  let p2Active = 0;
  for (let n = 0; n < at; n++) {
    const turn = replay.turns[n]!;
    const before = replay.hp[n]!;
    p1Active = applySwitch(before.p1, p1Active, turn.actions[0], turn.targets?.[0]);
    p2Active = applySwitch(before.p2, p2Active, turn.actions[1], turn.targets?.[1]);
    const after = replay.hp[n + 1]!;
    p1Active = afterFaint(after.p1, p1Active);
    p2Active = afterFaint(after.p2, p2Active);
  }
  const frame = replay.hp[at]!;
  const pack = (side: ReplayLog["p1"], hp: number[], active: number): ReplayBoardSide => ({
    name: side.name,
    team: side.team.map((creature, index) => ({
      creature, hp: hp[index] ?? 0, active: index === active,
    })),
  });
  const turn = at > 0 ? replay.turns[at - 1] : undefined;
  return {
    step: at,
    last,
    p1: pack(replay.p1, frame.p1, p1Active),
    p2: pack(replay.p2, frame.p2, p2Active),
    actions: turn?.actions,
    defaults: turn?.defaults,
  };
}

const actionLabel = (move: Move, fallback: boolean, target?: number | null) => {
  const named = move === "switch" && target !== undefined && target !== null ? `switch to slot ${target + 1}` : move;
  return fallback ? `${named} (timeout default)` : named;
};

export function replayTranscript(replay: ReplayLog): string[] {
  const lines = [
    `${replay.p1.name} vs ${replay.p2.name} · ${replay.kind} · ruleset ${replay.ruleset} · seed ${replay.seed}`,
    `Opening HP · ${replay.p1.name}: ${replay.hp[0]!.p1.join("/")} · ${replay.p2.name}: ${replay.hp[0]!.p2.join("/")}`,
  ];
  replay.turns.forEach((turn, index) => {
    const hp = replay.hp[index + 1]!;
    lines.push(
      `Turn ${index + 1}: ${replay.p1.name} ${actionLabel(turn.actions[0], turn.defaults[0], turn.targets?.[0])} · ${replay.p2.name} ${actionLabel(turn.actions[1], turn.defaults[1], turn.targets?.[1])} · HP ${hp.p1.join("/")} vs ${hp.p2.join("/")}`,
    );
  });
  const result = replay.terminal.result === "p1" ? `${replay.p1.name} wins`
    : replay.terminal.result === "p2" ? `${replay.p2.name} wins`
    : replay.terminal.result === "draw" ? "Draw"
    : "No winner";
  lines.push(`End: ${replay.terminal.reason} · ${result}`);
  return lines;
}

const recentSlot = (host: string) => `wildloom.replays.${host}`;

export function readRecentReplays(host: string): string[] {
  try {
    const raw = localStorage.getItem(recentSlot(host));
    const parsed = raw ? JSON.parse(raw) as unknown : [];
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string" && isSafeReplayId(id)).slice(0, RECENT_CAP) : [];
  } catch {
    return [];
  }
}

export function rememberReplay(host: string, id: string): string[] {
  if (!isSafeReplayId(id)) return readRecentReplays(host);
  const next = [id, ...readRecentReplays(host).filter(item => item !== id)].slice(0, RECENT_CAP);
  try { localStorage.setItem(recentSlot(host), JSON.stringify(next)); } catch { /* private mode */ }
  return next;
}

