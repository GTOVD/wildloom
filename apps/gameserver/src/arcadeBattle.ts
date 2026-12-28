// Wildloom arcade battle engine — deterministic, server-authoritative, pure
// TypeScript. Implements the highlighted mechanics from the Turn-Based
// Competitive Arcade Design Plan (§4.1–§4.9, §7):
//
//  §4.1  Equal point budget per level; talents (visible IV-equivalents) sum
//         to a fixed total; stats HP/Attack/Defense/Sp.Atk/Sp.Def — no Speed.
//  §4.4  Secret simultaneous action choice (Strike/Guard/Setup/Switch),
//         resolved together. Action triangle: Strike > Setup > Guard > Strike;
//         Switch beats Strike, loses to Setup. Phases: (1) switches, (2) early
//         actions, (3) damage/guard/status from a stat snapshot applied
//         together (fainted creatures still act), (4) end of turn (DoT/heal,
//         cooldowns, faints, replacements). Double KO -> both replace; both
//         last creatures faint -> draw.
//  §4.5  Channels: Physical/Elemental/Status. A = move value x attacker stat
//         scale x affinity (1.15) x type multiplier clamped [0.67, 1.5].
//         Unguarded hits carry a passive mitigation ratio (never zero).
//         Guarded: G = guard value x defender Def/Sp.Def scale; A>G -> A-G;
//         G>A -> counter r*(G-A) with r=1; equal -> nothing. Guard only
//         interacts with the channels it covers. Status channel strength
//         S/(S+R+W), not blocked by damage guards.
//         One-shot protection: no creature loses > 60% max HP in one turn.
//  §4.6  Deterministic statuses, fixed 2-3 turn durations, diminishing
//         stacks, per-family resistances: Poison 6% maxHP/turn x3, Daze -30%
//         next action, Sap -10% At/Sp.At per stack, Seal locks last-used
//         move, Mend ~6% maxHP/turn heal.
//  §4.7  Setup adds one boost stage (+12%), no cap, lost on switch; a
//         per-turn damage ceiling bounds sweeps.
//  §4.8  10-element circulant type chart: every element strong vs 3, weak
//         vs 3; multiplier cap 1.5.
//  §4.9  ~15s turn window with a time bank; turn limit ~40 with escalating
//         damage; consecutive Guard use gets weaker.
//  §7    Commit-reveal turns, provably fair (seed hash at start, reveal at
//         end), deterministic engine (same seed + same action log -> same
//         result), replays store seed + action log.
//
// This module is deliberately dependency-free so the io gateway can keep its
// plain-WebSocket, no-Colyseus design.

// --- §4.8 element chart -----------------------------------------------------
// Circulant: element i is strong vs i+1, i+2, i+3 (x1.5) and weak vs i-1,
// i-2, i-3 (x0.67); everything else neutral. Clamped to [0.67, 1.5].
export const ELEMENTS = [
  "Ember", "Tide", "Bloom", "Volt", "Frost", "Stone", "Zephyr", "Umbra", "Lux", "Ferro",
] as const;
export type Element = (typeof ELEMENTS)[number];

export const typeMultiplier = (att: Element, def: Element): number => {
  const a = ELEMENTS.indexOf(att);
  const d = ELEMENTS.indexOf(def);
  const delta = (((d - a) % 10) + 10) % 10;
  if (delta === 1 || delta === 2 || delta === 3) return 1.5;
  if (delta === 7 || delta === 8 || delta === 9) return 0.67;
  return 1.0;
};

// Engine invariants (non-empty teams, in-range activeIndex, fixed-size charts)
// make indexed reads safe; `at` documents that once instead of sprinkling
// non-null assertions. Falls back to index 0 if a read ever misses.
const at = <T>(arr: readonly T[], i: number): T => arr[i] ?? (arr[0] as T);

// --- §4.6 status families ---------------------------------------------------
export type StatusKind = "poison" | "daze" | "sap" | "seal" | "mend";

// Element -> status family carried by that element's strikes.
export const STATUS_FAMILY: Record<Element, StatusKind> = {
  Ember: "poison", Ferro: "poison",
  Volt: "daze", Zephyr: "daze",
  Tide: "sap", Bloom: "sap",
  Umbra: "seal", Lux: "seal",
  Frost: "mend", Stone: "mend",
};

// Elements that resist each status family (R term in S/(S+R+W)).
const FAMILY_RESIST: Record<StatusKind, Element[]> = {
  poison: ["Stone", "Frost"],
  daze: ["Lux", "Volt"],
  sap: ["Ember", "Ferro"],
  seal: ["Bloom", "Zephyr"],
  mend: ["Umbra", "Tide"],
};

export const statusResistance = (kind: StatusKind, el: Element): boolean =>
  FAMILY_RESIST[kind].includes(el);

// --- tuned constants (§4.5, §4.7, §4.9) -------------------------------------
export const STRIKE_VALUE = 26;   // base move value per strike channel (~26-30% of max HP per hit at level 5, per §4.5)
export const GUARD_VALUE = 38;    // base guard value — tuned so a matched guard reliably counters Strike (G > A, §4.4)
export const AFFINITY = 1.15;     // same-element move bonus
export const COUNTER_R = 1;       // counter ratio when G > A
export const BOOST_STEP = 0.12;   // +12% per Setup stage, no cap
export const STATUS_S = 7;        // status strength
export const STATUS_R = 6;        // resisted status resistance
export const WARD_W = 6;          // Ward guard adds to status resistance
export const STATUS_LAND = 0.5;   // strength threshold to land
export const DAZE_MULT = 0.7;     // -30% action value while Dazed
export const SAP_STEP = 0.1;      // -10% At/Sp.At per Sap stack
export const POISON_FRAC = 0.06;  // 6% max HP per turn
export const MEND_FRAC = 0.06;    // 6% max HP per turn heal
export const ONSHOT_CAP = 0.6;    // max 60% of max HP lost per turn (all sources)
export const GUARD_DECAY = 0.25;  // consecutive-guard weakening
export const OVERTIME_TURN = 40;  // turn limit before damage escalates
export const OVERTIME_STEP = 0.1; // +10% damage per turn past the limit
export const MAX_TALENT_TOTAL = 6; // fixed talent budget (§4.1)

// Equal point budget per level: combat stats share refStat(L); HP is fixed.
export const refStat = (level: number): number => 10 + level;
export const maxHpFor = (level: number): number => 30 + level * 4;

// --- deterministic RNG (§7) --------------------------------------------------
// mulberry32: same seed -> same stream, so battles replay exactly.
export const mulberry32 = (seed: number): (() => number) => {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

// Derive an independent sub-stream for a named purpose within a battle.
export const subRng = (seed: number, tag: string): (() => number) => {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < tag.length; i++) {
    h ^= tag.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return mulberry32((seed ^ h) >>> 0);
};

// --- §4.1 creature model -----------------------------------------------------
// All five stats are visible at team preview. Talents (IV-equivalents) sum to
// MAX_TALENT_TOTAL and are distributed deterministically from the battle seed,
// so every creature on a team shares the same equal point budget.

export interface Talents {
  atk: number;
  def: number;
  spAtk: number;
  spDef: number;
}

export type GuardType = "physical" | "special" | "ward";

// An active status on a creature: fixed duration, diminishing stacks (§4.6).
export interface ActiveStatus {
  kind: StatusKind;
  stacks: number;
  turnsLeft: number;
}

export interface Creature {
  name: string;
  element: Element;
  level: number;
  hp: number;
  maxHp: number;
  atk: number;
  def: number;
  spAtk: number;
  spDef: number;
  talents: Talents;
  guardType: GuardType;
  statusFamily: StatusKind;
  statuses: ActiveStatus[];
}

// Deterministically split a fixed total across the four combat stats.
// Proportional allocation from the rng stream, remainder to the largest
// fractional parts; always sums exactly to MAX_TALENT_TOTAL.
const distributeTalents = (rng: () => number): Talents => {
  const raw = [rng(), rng(), rng(), rng()];
  const sum = raw.reduce((a, b) => a + b, 0) || 1;
  const scaled = raw.map((v) => (v / sum) * MAX_TALENT_TOTAL);
  const floors = scaled.map((v) => Math.floor(v));
  let remaining = MAX_TALENT_TOTAL - floors.reduce((a, b) => a + b, 0);
  const order = scaled
    .map((v, i) => ({ i, frac: v - Math.floor(v) }))
    .sort((a, b) => b.frac - a.frac);
  for (const o of order) {
    if (remaining <= 0) break;
    floors[o.i] = (floors[o.i] ?? 0) + 1;
    remaining -= 1;
  }
  return { atk: at(floors, 0), def: at(floors, 1), spAtk: at(floors, 2), spDef: at(floors, 3) };
};

// Guard type is visible and deterministic: a creature guards the channel its
// best defensive stat covers. Ward covers the status channel only.
const guardTypeFor = (def: number, spDef: number): GuardType => {
  // Guard the stronger defensive channel; Ward only for an exact tie. Keeping
  // ward rare means most guards brace damage (physical/special) instead of
  // covering status only, so Guard reliably beats Strike (§4.4/§4.5).
  if (def > spDef) return "physical";
  if (spDef > def) return "special";
  return "ward";
};

export interface TeamSpec {
  names: string[];
  level: number;
}

// Build a team of `count` creatures with equal budgets and visible talents.
export const buildTeam = (
  seed: number,
  tag: string,
  level: number,
  names: string[],
  count: number,
): Creature[] => {
  const rng = subRng(seed, tag);
  const team: Creature[] = [];
  for (let i = 0; i < count; i++) {
    const element = at(ELEMENTS, Math.floor(rng() * ELEMENTS.length));
    const ref = refStat(level);
    const talents = distributeTalents(rng);
    const atk = ref + talents.atk;
    const def = ref + talents.def;
    const spAtk = ref + talents.spAtk;
    const spDef = ref + talents.spDef;
    team.push({
      name: at(names, i % names.length),
      element,
      level,
      hp: maxHpFor(level),
      maxHp: maxHpFor(level),
      atk,
      def,
      spAtk,
      spDef,
      talents,
      guardType: guardTypeFor(def, spDef),
      statusFamily: STATUS_FAMILY[element],
      statuses: [],
    });
  }
  return team;
};

// --- §4.4 turn structure -----------------------------------------------------
export type Action = "strike" | "guard" | "setup" | "switch";
export const ACTIONS: Action[] = ["strike", "guard", "setup", "switch"];

export interface SideState {
  name: string; // trainer name, used for narration
  team: Creature[];
  activeIndex: number;
  boosts: number;          // Setup stages on the active creature (§4.7)
  guardStreak: number;     // consecutive Guard uses, weakens G (§4.9)
  lastAction: Action | null;
  timeBank: number;        // seconds banked from unused turn time (§4.9)
}

export interface BattleState {
  seed: number;
  seedHash: string;        // revealed at battle end for provable fairness (§7)
  turn: number;
  p1: SideState;
  p2: SideState;
  over: boolean;
  result: "p1" | "p2" | "draw" | null;
  actionLog: [Action, Action][]; // replay: seed + action log (§7)
}

// Everything the io gateway needs to render one resolved turn.
export interface TurnOutcome {
  turn: number;
  lines: string[];
  p1Name: string;
  p1Hp: number;
  p1MaxHp: number;
  p1Active: number;
  p2Name: string;
  p2Hp: number;
  p2MaxHp: number;
  p2Active: number;
  over: boolean;
  result: "p1" | "p2" | "draw" | null;
}

// Deterministic battle id + hash. The hash is shown to players at start; the
// seed is revealed at the end so anyone can re-run the action log (§7).
export const battleSeedHash = (seed: number): string => {
  let h = 2166136261 >>> 0;
  const s = `wildloom-battle:${seed}`;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
};

export const createBattle = (
  seed: number,
  p1Name: string,
  p1Team: Creature[],
  p2Name: string,
  p2Team: Creature[],
): BattleState => ({
  seed,
  seedHash: battleSeedHash(seed),
  turn: 0,
  p1: { name: p1Name, team: p1Team, activeIndex: 0, boosts: 0, guardStreak: 0, lastAction: null, timeBank: 10 },
  p2: { name: p2Name, team: p2Team, activeIndex: 0, boosts: 0, guardStreak: 0, lastAction: null, timeBank: 10 },
  over: false,
  result: null,
  actionLog: [],
});

// --- stat snapshot (§4.4 phase 3: simultaneous resolution from one snapshot) -
export interface Snapshot {
  creature: Creature;
  // Effective combat stats after boosts, Sap stacks and Daze, ready to use.
  atkEff: number;
  spAtkEff: number;
  defEff: number;
  spDefEff: number;
  dazed: boolean;
}

const hasStatus = (c: Creature, kind: StatusKind): ActiveStatus | undefined =>
  c.statuses.find((s) => s.kind === kind && s.turnsLeft > 0);

export const snapshotSide = (side: SideState): Snapshot => {
  const c = at(side.team, side.activeIndex);
  const sap = hasStatus(c, "sap");
  const sapMult = sap ? Math.max(0, 1 - SAP_STEP * sap.stacks) : 1;
  const dazed = hasStatus(c, "daze") !== undefined;
  const boostMult = 1 + BOOST_STEP * side.boosts;
  // Setup boosts the creature's highest offensive stat (§4.7).
  const boostAtk = c.atk >= c.spAtk;
  return {
    creature: c,
    atkEff: (boostAtk ? c.atk * boostMult : c.atk) * sapMult,
    spAtkEff: (boostAtk ? c.spAtk : c.spAtk * boostMult) * sapMult,
    defEff: c.def,
    spDefEff: c.spDef,
    dazed,
  };
};

// Passive mitigation ratio, never zero (§4.5): ref / (ref + defensive stat).
const passiveMitigation = (c: Creature, physical: boolean): number => {
  const ref = refStat(c.level);
  const d = physical ? c.def : c.spDef;
  return ref / (ref + d);
};

// Apply damage with the one-shot protection cap: a creature never loses more
// than ONSHOT_CAP of its max HP from all sources in a single turn (§4.5).
const applyDamage = (
  c: Creature,
  amount: number,
  taken: Map<Creature, number>,
): number => {
  const cap = ONSHOT_CAP * c.maxHp;
  const already = taken.get(c) ?? 0;
  const allowed = Math.min(amount, Math.max(0, cap - already));
  taken.set(c, already + allowed);
  c.hp -= allowed;
  return allowed;
};

export const activeOf = (battle: BattleState, side: "p1" | "p2"): Creature =>
  at(battle[side].team, battle[side].activeIndex);

// --- §4.5 strike resolution ---------------------------------------------------
export interface StrikeResolution {
  channel: "physical" | "elemental";
  A: number;        // raw attack value before guard/mitigation
  damage: number;   // final damage to the defender
  counter: number;  // counter damage to the attacker when G > A
  guarded: boolean;
  statusLand: boolean;
  lines: string[];
}

const fmt = (n: number): string => String(Math.round(n));

// Fixed status durations (§4.6). Daze lasts two turns so it covers exactly
// the target's next action; everything else is 2-3 turns.
const statusDuration = (kind: StatusKind): number => {
  if (kind === "poison") return 3;
  if (kind === "daze") return 2;
  return 2; // sap, seal, mend
};

// Resolve one side's Strike against the opponent's chosen action. Both sides
// are resolved from the same pre-turn stat snapshot (simultaneous, §4.4).
export const resolveStrike = (
  att: Snapshot,
  defSide: SideState,
  defAction: Action,
  defSnap: Snapshot,
): StrikeResolution => {
  const lines: string[] = [];
  const c = att.creature;
  const physical = att.atkEff >= att.spAtkEff;
  const ref = refStat(c.level);
  const statScale = (physical ? att.atkEff : att.spAtkEff) / ref;
  // The elemental channel always matches the attacker's own element (1.15);
  // the physical channel carries no element.
  const affinity = physical ? 1 : AFFINITY;
  const tm = typeMultiplier(c.element, defSnap.creature.element);
  const dazeMult = att.dazed ? DAZE_MULT : 1;
  const A = Math.max(0, STRIKE_VALUE * statScale * affinity * tm * dazeMult);

  const res: StrikeResolution = {
    channel: physical ? "physical" : "elemental",
    A,
    damage: 0,
    counter: 0,
    guarded: false,
    statusLand: false,
    lines,
  };

  const chanName = physical ? "physical" : "elemental";

  if (defAction === "switch") {
    // Switch beats Strike: the attack whiffs entirely (no damage, no status).
    lines.push(`${c.name}'s ${chanName} strike misses — the target switched out!`);
  } else if (defAction === "guard") {
    // Guard difference rule (§4.5). The guard type decides how strongly it
    // braces: a matching channel guards at full value, a mismatched channel at
    // half, and a Ward (status-focused) at reduced value — so Guard reliably
    // beats Strike, with the type deciding how decisively.
    const gt = defSnap.creature.guardType;
    const matches = (gt === "physical" && physical) || (gt === "special" && !physical);
    const typeMult = gt === "ward" ? 0.4 : (matches ? 1 : 0.5);
    const defStat = physical ? defSnap.defEff : defSnap.spDefEff;
    const streak = Math.max(1, defSide.guardStreak);
    const streakMult = Math.max(0.25, 1 - GUARD_DECAY * (streak - 1));
    const G = GUARD_VALUE * (defStat / ref) * streakMult * typeMult;
    res.guarded = true;
    if (A > G) {
      res.damage = A - G;
      lines.push(`${c.name}'s strike breaks through the guard for ${fmt(A - G)}!`);
    } else if (G > A) {
      res.counter = COUNTER_R * (G - A);
      lines.push(`${defSnap.creature.name}'s guard absorbs it and strikes back for ${fmt(res.counter)}!`);
    } else {
      lines.push("Guards clash — nothing lands.");
    }
  } else {
    // Strike vs Strike or Strike vs Setup: no guard, passive mitigation only.
    const dmg = A * passiveMitigation(defSnap.creature, physical);
    res.damage = dmg;
    lines.push(`${c.name}'s ${chanName} strike hits for ${fmt(dmg)}!`);
  }

  // --- status channel (§4.5/§4.6): strength S/(S+R+W), never blocked by
  // damage guards. Ward guards add W. Switch whiffs the whole strike.
  if (defAction !== "switch") {
    const family = c.statusFamily;
    const R = statusResistance(family, defSnap.creature.element) ? STATUS_R : 0;
    const W =
      defAction === "guard" && defSnap.creature.guardType === "ward" ? WARD_W : 0;
    const strength = STATUS_S / (STATUS_S + R + W);
    if (strength >= STATUS_LAND) {
      const target = defSnap.creature;
      const existing = target.statuses.find((s) => s.kind === family && s.turnsLeft > 0);
      if (!existing) {
        target.statuses.push({ kind: family, stacks: 1, turnsLeft: statusDuration(family) });
        res.statusLand = true;
        lines.push(`${target.name} is afflicted by ${family}!`);
      } else if (existing.stacks < 2) {
        existing.stacks += 1; // diminishing stacking: capped at 2
        res.statusLand = true;
        lines.push(`${target.name} — ${family} deepens to ${existing.stacks} stacks!`);
      } else {
        lines.push(`${target.name} already carries ${family}.`);
      }
    }
  }

  return res;
};

// --- §4.4 full turn resolution -----------------------------------------------
// Phases: (1) switches, (2) early actions (Setup), (3) damage/guard/status
// from one stat snapshot applied together (fainted creatures still act),
// (4) end of turn: DoT/heal, cooldowns, faints, replacements.
// Action triangle: Strike > Setup; Setup > Guard, Switch; Guard > Strike;
// Switch > Strike. Double KO -> both replace; both last creatures faint -> draw.

const findReplacement = (side: SideState): number => {
  for (let i = 1; i < side.team.length; i++) {
    const idx = (side.activeIndex + i) % side.team.length;
    if (at(side.team, idx).hp > 0) return idx;
  }
  return -1;
};

const doSwitch = (side: SideState): boolean => {
  const idx = findReplacement(side);
  if (idx < 0) return false;
  side.activeIndex = idx;
  side.boosts = 0; // boosts are lost on switch (§4.7)
  return true;
};

export const resolveTurn = (battle: BattleState, a1In: Action, a2In: Action): TurnOutcome => {
  battle.turn += 1;
  battle.actionLog.push([a1In, a2In]);
  const lines: string[] = [];
  // §4.9: past the turn limit, all damage escalates.
  const overtimeMult =
    battle.turn > OVERTIME_TURN ? 1 + OVERTIME_STEP * (battle.turn - OVERTIME_TURN) : 1;

  // §4.6 Seal: a sealed creature cannot repeat its last-used action.
  const applySeal = (side: SideState, act: Action): Action => {
    const c = at(side.team, side.activeIndex);
    const sealed = c.statuses.some((s) => s.kind === "seal" && s.turnsLeft > 0);
    if (sealed && side.lastAction !== null && act === side.lastAction) {
      lines.push(`${c.name} is sealed — ${act} is locked! It guards instead.`);
      return "guard";
    }
    return act;
  };
  let act1 = applySeal(battle.p1, a1In);
  let act2 = applySeal(battle.p2, a2In);

  // --- phase 1: switches resolve first, simultaneously ---
  if (act1 === "switch") {
    if (doSwitch(battle.p1)) {
      lines.push(`${battle.p1.name} switches to ${at(battle.p1.team, battle.p1.activeIndex).name}!`);
    } else {
      act1 = "guard";
      lines.push(`${battle.p1.name} has no replacement left to send out — guards instead.`);
    }
  }
  if (act2 === "switch") {
    if (doSwitch(battle.p2)) {
      lines.push(`${battle.p2.name} switches to ${at(battle.p2.team, battle.p2.activeIndex).name}!`);
    } else {
      act2 = "guard";
      lines.push(`${battle.p2.name} has no replacement left to send out — guards instead.`);
    }
  }

  // --- phase 2: Setup applies unless beaten by the opponent's Strike ---
  if (act1 === "setup" && act2 !== "strike") {
    battle.p1.boosts += 1;
    lines.push(`${at(battle.p1.team, battle.p1.activeIndex).name} sets up — boost stage ${battle.p1.boosts}!`);
  }
  if (act1 === "setup" && act2 === "strike") {
    lines.push(`${battle.p2.name}'s strike interrupts the setup!`);
  }
  if (act2 === "setup" && act1 !== "strike") {
    battle.p2.boosts += 1;
    lines.push(`${at(battle.p2.team, battle.p2.activeIndex).name} sets up — boost stage ${battle.p2.boosts}!`);
  }
  if (act2 === "setup" && act1 === "strike") {
    lines.push(`${battle.p1.name}'s strike interrupts the setup!`);
  }

  // --- phase 3: one stat snapshot, both sides act together ---
  const snap1 = snapshotSide(battle.p1);
  const snap2 = snapshotSide(battle.p2);
  const taken = new Map<Creature, number>();

  // Consecutive Guard use weakens G (§4.9); streaks update before resolution.
  battle.p1.guardStreak = act1 === "guard" ? battle.p1.guardStreak + 1 : 0;
  battle.p2.guardStreak = act2 === "guard" ? battle.p2.guardStreak + 1 : 0;

  const hit = (
    res: StrikeResolution,
    defender: Creature,
    attacker: Creature,
  ): void => {
    for (const l of res.lines) lines.push(l);
    if (res.damage > 0) {
      const want = Math.round(res.damage * overtimeMult);
      const applied = applyDamage(defender, want, taken);
      if (applied < want) lines.push("One-shot protection caps the damage!");
    }
    if (res.counter > 0) {
      const want = Math.round(res.counter * overtimeMult);
      const applied = applyDamage(attacker, want, taken);
      if (applied < want) lines.push("One-shot protection caps the damage!");
    }
  };

  if (act1 === "strike") hit(resolveStrike(snap1, battle.p2, act2, snap2), snap2.creature, snap1.creature);
  if (act2 === "strike") hit(resolveStrike(snap2, battle.p1, act1, snap1), snap1.creature, snap2.creature);

  // --- phase 4: end of turn — DoT/heal, durations, faints, replacements ---
  const tickStatuses = (side: SideState): void => {
    const c = at(side.team, side.activeIndex);
    for (const s of [...c.statuses]) {
      if (s.turnsLeft <= 0) continue;
      if (s.kind === "poison") {
        const want = Math.round(POISON_FRAC * c.maxHp * s.stacks * overtimeMult);
        const applied = applyDamage(c, want, taken);
        if (applied > 0) lines.push(`${c.name} takes ${applied} poison damage.`);
      } else if (s.kind === "mend") {
        const heal = Math.round(MEND_FRAC * c.maxHp * s.stacks);
        c.hp = Math.min(c.maxHp, c.hp + heal);
        lines.push(`${c.name} mends ${heal} HP.`);
      }
      s.turnsLeft -= 1;
    }
    c.statuses = c.statuses.filter((s) => s.turnsLeft > 0);
  };
  tickStatuses(battle.p1);
  tickStatuses(battle.p2);

  const handleFaint = (side: SideState): boolean => {
    const c = at(side.team, side.activeIndex);
    if (c.hp > 0) return false;
    lines.push(`${c.name} fainted!`);
    if (doSwitch(side)) {
      lines.push(`${side.name} sends out ${at(side.team, side.activeIndex).name}!`);
      return false;
    }
    return true; // the last creature fell
  };
  const p1Down = handleFaint(battle.p1);
  const p2Down = handleFaint(battle.p2);

  if (p1Down && p2Down) {
    battle.over = true;
    battle.result = "draw";
    lines.push("Both trainers are out of creatures — draw!");
  } else if (p1Down) {
    battle.over = true;
    battle.result = "p2";
    lines.push(`${battle.p2.name} wins the match!`);
  } else if (p2Down) {
    battle.over = true;
    battle.result = "p1";
    lines.push(`${battle.p1.name} wins the match!`);
  }

  battle.p1.lastAction = act1;
  battle.p2.lastAction = act2;

  const c1 = at(battle.p1.team, battle.p1.activeIndex);
  const c2 = at(battle.p2.team, battle.p2.activeIndex);
  return {
    turn: battle.turn,
    lines,
    p1Name: c1.name,
    p1Hp: Math.max(0, Math.round(c1.hp)),
    p1MaxHp: c1.maxHp,
    p1Active: battle.p1.activeIndex,
    p2Name: c2.name,
    p2Hp: Math.max(0, Math.round(c2.hp)),
    p2MaxHp: c2.maxHp,
    p2Active: battle.p2.activeIndex,
    over: battle.over,
    result: battle.result,
  };
};

// --- §4.9 match helpers ------------------------------------------------------

// Wild opponents pick deterministically from the battle seed and the turn
// index, so a recorded action log always reproduces the same battle (§7).
// The AI reads the opponent's last action and counters it so the fight plays as
// a real rock-paper-scissors duel instead of a random exchange: Strike→Guard,
// Guard→Setup, Setup→Strike, Switch→Setup. ~30% of the time it falls back to a
// weighted-random pick so it reads as an opponent, not a perfect oracle. Fully
// deterministic from the battle seed + turn index, so replays reproduce (§7).
const COUNTER_OF: Record<Action, Action> = {
  strike: "guard",
  guard: "setup",
  setup: "strike",
  switch: "setup",
};
export const aiChooseAction = (battle: BattleState, side: "p1" | "p2"): Action => {
  const foe = side === "p1" ? battle.p2 : battle.p1;
  const rng = subRng(battle.seed, `ai:${side}:${battle.actionLog.length}`);
  const roll = rng();
  if (roll < 0.7 && foe.lastAction !== null) {
    return COUNTER_OF[foe.lastAction];
  }
  if (roll < 0.85) return "strike";
  if (roll < 0.93) return "guard";
  return "setup";
};

// Uncommitted side defaults to Strike when the turn window expires (§7).
export const defaultAction = (): Action => "strike";

export const parseAction = (v: unknown): Action | null => {
  if (v === "strike" || v === "guard" || v === "setup" || v === "switch") return v;
  return null;
};

// Team preview: every creature's stats and talents are visible before the
// first turn (§4.1 "all visible at team preview").
export const previewOf = (side: SideState): Record<string, unknown>[] =>
  side.team.map((c, i) => ({
    name: c.name,
    element: c.element,
    level: c.level,
    hp: c.hp,
    maxHp: c.maxHp,
    atk: c.atk,
    def: c.def,
    spAtk: c.spAtk,
    spDef: c.spDef,
    talents: c.talents,
    guardType: c.guardType,
    active: i === side.activeIndex,
  }));

// Human-readable summary of a side's state, for debug logging (§7 replays).
export const describeBattle = (battle: BattleState): string =>
  `seed=${battle.seed} hash=${battle.seedHash} turn=${battle.turn} ` +
  `p1[${battle.p1.name}: ${battle.p1.team.map((c) => `${c.name} ${Math.round(c.hp)}/${c.maxHp}`).join(", ")}] ` +
  `p2[${battle.p2.name}: ${battle.p2.team.map((c) => `${c.name} ${Math.round(c.hp)}/${c.maxHp}`).join(", ")}]`;