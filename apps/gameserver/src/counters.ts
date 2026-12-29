// B04 counter registry. Declares how to answer each live action and status,
// including timing and the turn price of that answer. Combat numbers stay in
// arcadeBattle.ts; this module only names reachable replies and a witnessed
// sequence for each claim. Tests replay those sequences and fail if an effect
// lacks a reachable answer or cites a nonexistent action.
import {
  ACTIONS, STATUS_FAMILY, activeOf, buildTeam, createBattle, maxHpFor, refStat,
  resolveTurn, type Action, type BattleState, type Creature, type Element,
} from "./arcadeBattle.js";

export const COUNTER_EFFECTS = [
  "strike", "guard", "setup", "switch",
  "poison", "daze", "sap", "seal", "mend",
] as const;
export type CounterEffect = (typeof COUNTER_EFFECTS)[number];

export interface CounterFighter {
  name: string;
  element: Element;
}

export interface CounterSequence {
  seed: number;
  p1: CounterFighter[];
  p2: CounterFighter[];
  turns: [Action, Action][];
  // Optional same-setup line used to show the unanswered effect.
  baseline?: [Action, Action][];
}

export interface CounterEntry {
  effect: CounterEffect;
  answer: Action;
  timing: string;
  turnPrice: number;
  answerSide: "p1" | "p2";
  answerTurn: number;
  sequence: CounterSequence;
}

const fighter = (name: string, element: Element): Creature => {
  const level = 5;
  const ref = refStat(level);
  return {
    ...buildTeam(17, "identity", level, [name], 1)[0]!,
    element,
    statusFamily: STATUS_FAMILY[element],
    hp: maxHpFor(level),
    maxHp: maxHpFor(level),
    atk: ref,
    def: ref,
    spAtk: ref,
    spDef: ref,
    guardType: "physical",
    statuses: [],
  };
};

const teamOf = (members: CounterFighter[]): Creature[] =>
  members.map((member) => fighter(member.name, member.element));

export const COUNTERS: CounterEntry[] = [
  {
    effect: "strike",
    answer: "guard",
    timing: "Same turn, simultaneous with the incoming Strike. Guard uses the pre-turn streak.",
    turnPrice: 1,
    answerSide: "p2",
    answerTurn: 0,
    sequence: {
      seed: 11,
      p1: [{ name: "One", element: "Ember" }],
      p2: [{ name: "Two", element: "Ember" }],
      turns: [["strike", "guard"]],
      baseline: [["strike", "setup"]],
    },
  },
  {
    effect: "guard",
    answer: "setup",
    timing: "Same turn. Guard does not interrupt Setup, so the answering side gains a boost stage.",
    turnPrice: 1,
    answerSide: "p1",
    answerTurn: 0,
    sequence: {
      seed: 11,
      p1: [{ name: "One", element: "Ember" }],
      p2: [{ name: "Two", element: "Ember" }],
      turns: [["setup", "guard"]],
    },
  },
  {
    effect: "setup",
    answer: "strike",
    timing: "Same turn. Strike interrupts Setup before the boost stage is added.",
    turnPrice: 1,
    answerSide: "p1",
    answerTurn: 0,
    sequence: {
      seed: 11,
      p1: [{ name: "One", element: "Ember" }],
      p2: [{ name: "Two", element: "Ember" }],
      turns: [["strike", "setup"]],
    },
  },
  {
    effect: "switch",
    answer: "strike",
    timing: "Same turn. Switch resolves before strikes, so Strike hits the incoming creature.",
    turnPrice: 1,
    answerSide: "p1",
    answerTurn: 0,
    sequence: {
      seed: 11,
      p1: [{ name: "One", element: "Ember" }],
      p2: [{ name: "Two", element: "Ember" }, { name: "Incoming", element: "Tide" }],
      turns: [["strike", "switch"]],
    },
  },
  {
    effect: "poison",
    answer: "switch",
    timing: "After poison lands, Switch on a later turn. Benched poison pauses and does not tick.",
    turnPrice: 1,
    answerSide: "p2",
    answerTurn: 1,
    sequence: {
      seed: 11,
      p1: [{ name: "One", element: "Ember" }],
      p2: [{ name: "Two", element: "Tide" }, { name: "Bench", element: "Volt" }],
      turns: [["strike", "setup"], ["guard", "switch"], ["guard", "guard"]],
    },
  },
  {
    effect: "daze",
    answer: "switch",
    timing: "On the dazed turn, Switch before snapshots. The incoming creature is not dazed.",
    turnPrice: 1,
    answerSide: "p2",
    answerTurn: 1,
    sequence: {
      seed: 11,
      p1: [{ name: "One", element: "Volt" }],
      p2: [{ name: "Two", element: "Tide" }, { name: "Bench", element: "Ember" }],
      turns: [["strike", "setup"], ["setup", "switch"]],
    },
  },
  {
    effect: "sap",
    answer: "switch",
    timing: "After sap lands, Switch on a later turn. Benched sap pauses on the withdrawn creature.",
    turnPrice: 1,
    answerSide: "p2",
    answerTurn: 1,
    sequence: {
      seed: 11,
      p1: [{ name: "One", element: "Tide" }],
      p2: [{ name: "Two", element: "Volt" }, { name: "Bench", element: "Frost" }],
      turns: [["strike", "setup"], ["guard", "switch"]],
    },
  },
  {
    effect: "seal",
    answer: "guard",
    timing: "On the sealed turn, choose an action other than lastAction. Seal lasts one active turn.",
    turnPrice: 1,
    answerSide: "p2",
    answerTurn: 1,
    sequence: {
      seed: 11,
      p1: [{ name: "One", element: "Umbra" }],
      p2: [{ name: "Two", element: "Tide" }],
      turns: [["strike", "strike"], ["setup", "guard"]],
    },
  },
  {
    effect: "mend",
    answer: "guard",
    timing: "Same turn. A Guard that blocks the Strike leaves zero damage, so Mend does not land.",
    turnPrice: 1,
    answerSide: "p2",
    answerTurn: 0,
    sequence: {
      seed: 11,
      p1: [{ name: "One", element: "Frost" }],
      p2: [{ name: "Two", element: "Ember" }],
      turns: [["strike", "guard"]],
      baseline: [["strike", "setup"]],
    },
  },
];

export const createCounterBattle = (entry: CounterEntry): BattleState =>
  createBattle(
    entry.sequence.seed,
    "A",
    teamOf(entry.sequence.p1),
    "B",
    teamOf(entry.sequence.p2),
  );

const livingReplacement = (battle: BattleState, side: "p1" | "p2"): boolean => {
  const team = battle[side].team;
  const active = battle[side].activeIndex;
  for (let i = 1; i < team.length; i++) {
    if ((team[(active + i) % team.length]?.hp ?? 0) > 0) return true;
  }
  return false;
};

const sealed = (battle: BattleState, side: "p1" | "p2"): boolean =>
  activeOf(battle, side).statuses.some((status) => status.kind === "seal" && status.turnsLeft > 0);

const requested = (turn: [Action, Action], side: "p1" | "p2"): Action =>
  side === "p1" ? turn[0] : turn[1];

const isAction = (value: unknown): value is Action =>
  typeof value === "string" && (ACTIONS as readonly string[]).includes(value);

const fail = (message: string): never => {
  throw new Error(message);
};

// Fail closed: every live action and status needs a reachable answer that
// names a real action and is demonstrated by its witnessed sequence.
export const lintCounters = (entries: readonly CounterEntry[] = COUNTERS): void => {
  for (const effect of COUNTER_EFFECTS) {
    const found = entries.filter((entry) => entry.effect === effect);
    if (found.length === 0) fail(`effect ${effect} lacks a reachable answer`);
  }

  for (const entry of entries) {
    if (!COUNTER_EFFECTS.includes(entry.effect)) {
      fail(`unknown effect ${String(entry.effect)}`);
    }
    if (entry.answer == null) {
      fail(`effect ${entry.effect} lacks a reachable answer`);
    }
    if (!isAction(entry.answer)) {
      fail(`effect ${entry.effect} cites a nonexistent action: ${String(entry.answer)}`);
    }
    if (!entry.timing.trim()) fail(`effect ${entry.effect} lacks timing`);
    if (!Number.isInteger(entry.turnPrice) || entry.turnPrice < 1) {
      fail(`effect ${entry.effect} lacks a turn price`);
    }
    if (!entry.sequence.turns.length) {
      fail(`effect ${entry.effect} lacks a witnessed sequence`);
    }
    if (entry.answerTurn < 0 || entry.answerTurn >= entry.sequence.turns.length) {
      fail(`effect ${entry.effect} lacks a reachable answer`);
    }

    for (const turn of entry.sequence.turns) {
      for (const action of turn) {
        if (!isAction(action)) {
          fail(`effect ${entry.effect} cites a nonexistent action: ${String(action)}`);
        }
      }
    }
    for (const turn of entry.sequence.baseline ?? []) {
      for (const action of turn) {
        if (!isAction(action)) {
          fail(`effect ${entry.effect} cites a nonexistent action: ${String(action)}`);
        }
      }
    }

    const answerTurn = entry.sequence.turns[entry.answerTurn];
    if (answerTurn === undefined) fail(`effect ${entry.effect} lacks a witnessed sequence`);
    else if (requested(answerTurn, entry.answerSide) !== entry.answer) {
      fail(`effect ${entry.effect} lacks a reachable answer`);
    }

    const battle = createCounterBattle(entry);
    for (let i = 0; i < entry.sequence.turns.length; i++) {
      const turn = entry.sequence.turns[i]!;
      if (i === entry.answerTurn) {
        if (entry.answer === "switch" && !livingReplacement(battle, entry.answerSide)) {
          fail(`effect ${entry.effect} lacks a reachable answer`);
        }
        if (sealed(battle, entry.answerSide) && entry.answer === battle[entry.answerSide].lastAction) {
          fail(`effect ${entry.effect} lacks a reachable answer`);
        }
      }
      const beforeIndex = battle[entry.answerSide].activeIndex;
      const answeringName = activeOf(battle, entry.answerSide).name;
      const outcome = resolveTurn(battle, turn[0], turn[1]);
      if (i === entry.answerTurn) {
        if (entry.answer === "switch") {
          if (battle[entry.answerSide].activeIndex === beforeIndex) {
            fail(`effect ${entry.effect} lacks a reachable answer`);
          }
        } else if (battle[entry.answerSide].lastAction !== entry.answer) {
          fail(`effect ${entry.effect} lacks a reachable answer`);
        }
        if (outcome.lines.some((line) => line.includes("seal locks") && line.includes(answeringName))) {
          fail(`effect ${entry.effect} lacks a reachable answer`);
        }
      }
    }
  }
};
