// B05: local payoff matrix. From apps/gameserver: node --import tsx payoffs.mts
// Each legal action pair is resolved from an identical cloned snapshot.
// Unavailable Switch is omitted. Combat coefficients are not retuned.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  ACTIONS, buildTeam, createBattle, resolveTurn,
  type Action, type BattleState, type SideState,
} from "./src/arcadeBattle.js";

const LEVEL = 5;
const CONTINUATION_TURNS = 2;
const SEAT_TOLERANCE = 1e-9;

const cloneBattle = (battle: BattleState): BattleState => structuredClone(battle);

const livingBench = (side: SideState): boolean =>
  side.team.some((creature, index) => index !== side.activeIndex && creature.hp > 0);

// Strike/Guard/Setup stay requestable; Seal substitutes inside resolveTurn.
// Switch is legal only when a living bench ally exists.
export const legalActions = (side: SideState): Action[] =>
  ACTIONS.filter((action) => action !== "switch" || livingBench(side));

const teamHp = (side: SideState): { hp: number; maxHp: number } => {
  let hp = 0;
  let maxHp = 0;
  for (const creature of side.team) {
    hp += Math.max(0, creature.hp);
    maxHp += creature.maxHp;
  }
  return { hp, maxHp };
};

// Net HP fraction from p1's view. Seat swap swaps the two fractions, so the
// difference negates. Team totals keep Switch and replacements from looking
// like a heal when the active creature changes.
export const hpFractionNet = (battle: BattleState): number => {
  const p1 = teamHp(battle.p1);
  const p2 = teamHp(battle.p2);
  const p1Frac = p1.maxHp === 0 ? 0 : p1.hp / p1.maxHp;
  const p2Frac = p2.maxHp === 0 ? 0 : p2.hp / p2.maxHp;
  return p1Frac - p2Frac;
};

export const reverseSeats = (battle: BattleState): BattleState => {
  const copy = cloneBattle(battle);
  return {
    ...copy,
    p1: copy.p2,
    p2: copy.p1,
    result: copy.result === "p1" ? "p2" : copy.result === "p2" ? "p1" : copy.result,
    actionLog: copy.actionLog.map(([a1, a2]) => [a2, a1]),
  };
};

const legalPairs = (battle: BattleState): [Action, Action][] => {
  const pairs: [Action, Action][] = [];
  for (const a1 of legalActions(battle.p1)) {
    for (const a2 of legalActions(battle.p2)) pairs.push([a1, a2]);
  }
  return pairs;
};

// Expected HP-fraction net after `depth` further turns, averaging every legal
// pair at each ply. A finished match is absorbing and keeps its HP net.
const continuationValue = (battle: BattleState, depth: number): number => {
  if (battle.over || depth === 0) return hpFractionNet(battle);
  const pairs = legalPairs(battle);
  let sum = 0;
  for (const [a1, a2] of pairs) {
    const next = cloneBattle(battle);
    resolveTurn(next, a1, a2);
    sum += continuationValue(next, depth - 1);
  }
  return sum / pairs.length;
};

// Immediate HP fraction plus the two-turn continuation value. Continuation is
// 0 once the scored pair already ended the match, so terminal HP is not doubled.
export const scoreActionPair = (snapshot: BattleState, a1: Action, a2: Action): number => {
  const clone = cloneBattle(snapshot);
  resolveTurn(clone, a1, a2);
  const hp = hpFractionNet(clone);
  const cont = clone.over ? 0 : continuationValue(clone, CONTINUATION_TURNS);
  return hp + cont;
};

export interface PayoffMatrix {
  rows: Action[];
  cols: Action[];
  values: number[][];
}

export const payoffMatrix = (snapshot: BattleState): PayoffMatrix => {
  const before = cloneBattle(snapshot);
  const rows = legalActions(snapshot.p1);
  const cols = legalActions(snapshot.p2);
  const values = rows.map((a1) => cols.map((a2) => scoreActionPair(snapshot, a1, a2)));
  assert.deepEqual(snapshot, before, "scoring must not mutate the source snapshot");
  return { rows, cols, values };
};

const cell = (matrix: PayoffMatrix, a1: Action, a2: Action): number => {
  const i = matrix.rows.indexOf(a1);
  const j = matrix.cols.indexOf(a2);
  assert.ok(i >= 0 && j >= 0, `missing payoff cell ${a1} vs ${a2}`);
  return matrix.values[i]![j]!;
};

export const assertSeatReversal = (snapshot: BattleState, matrix: PayoffMatrix): number => {
  const reversed = payoffMatrix(reverseSeats(snapshot));
  let maxAbs = 0;
  for (const a1 of matrix.rows) {
    for (const a2 of matrix.cols) {
      const forward = cell(matrix, a1, a2);
      const swapped = cell(reversed, a2, a1);
      const residual = Math.abs(forward + swapped);
      maxAbs = Math.max(maxAbs, residual);
      assert.ok(
        residual <= SEAT_TOLERANCE,
        `seat reversal must negate net utility for ${a1} vs ${a2}: ${forward} + ${swapped} = ${forward + swapped}`,
      );
    }
  }
  return maxAbs;
};

const fmt = (n: number): string => {
  const sign = n > 0 ? "+" : n < 0 ? "-" : " ";
  return `${sign}${Math.abs(n).toFixed(3)}`;
};

const printMatrix = (label: string, snapshot: BattleState, matrix: PayoffMatrix): void => {
  const p1 = snapshot.p1.team.map((c) => `${c.element} ${Math.round(c.hp)}/${c.maxHp}`).join(", ");
  const p2 = snapshot.p2.team.map((c) => `${c.element} ${Math.round(c.hp)}/${c.maxHp}`).join(", ");
  console.log(`${label}  turn ${snapshot.turn}  p1[${p1}]  p2[${p2}]`);
  console.log(`legal p1: ${matrix.rows.join("/")}  p2: ${matrix.cols.join("/")}`);
  const header = `${"".padEnd(8)}${matrix.cols.map((a) => a.padStart(8)).join("")}`;
  console.log(header);
  for (const [i, a1] of matrix.rows.entries()) {
    const row = matrix.values[i]!.map((v) => fmt(v).padStart(8)).join("");
    console.log(`${a1.padEnd(8)}${row}`);
  }
};

const team = (seed: number, tag: string, count: number) =>
  buildTeam(seed, tag, LEVEL, Array.from({ length: count }, (_, i) => `${tag}${i + 1}`), count);

const opening = (seed: number, count: number): BattleState =>
  createBattle(seed, "A", team(seed, "A", count), "B", team(seed + 1, "B", count));

const afterTurns = (battle: BattleState, pairs: [Action, Action][]): BattleState => {
  const next = cloneBattle(battle);
  for (const [a1, a2] of pairs) {
    if (next.over) break;
    resolveTurn(next, a1, a2);
  }
  return next;
};

const faintBench = (battle: BattleState, side: "p1" | "p2"): BattleState => {
  const next = cloneBattle(battle);
  for (const [i, creature] of next[side].team.entries()) {
    if (i !== next[side].activeIndex) creature.hp = 0;
  }
  return next;
};

export interface B05Case {
  label: string;
  snapshot: BattleState;
  expectSwitch: { p1: boolean; p2: boolean };
}

export const B05_CASES: B05Case[] = [
  {
    label: "L5 1v1 opening",
    snapshot: opening(5, 1),
    expectSwitch: { p1: false, p2: false },
  },
  {
    label: "L5 3v3 opening",
    snapshot: opening(7, 3),
    expectSwitch: { p1: true, p2: true },
  },
  {
    label: "L5 3v3 after strike/setup, setup/guard",
    snapshot: afterTurns(opening(7, 3), [["strike", "setup"], ["setup", "guard"]]),
    expectSwitch: { p1: true, p2: true },
  },
  {
    label: "L5 3v3 p2 bench fainted",
    snapshot: faintBench(opening(11, 3), "p2"),
    expectSwitch: { p1: true, p2: false },
  },
];

const ranDirectly = (): boolean => {
  const entry = process.argv[1];
  if (!entry) return false;
  const href = pathToFileURL(resolve(entry)).href;
  return href === import.meta.url || href.toLowerCase() === import.meta.url.toLowerCase();
};

const runB05 = (): void => {
  console.log(
    `B05 local payoff matrix. L${LEVEL}. Score = HP fraction net + ${CONTINUATION_TURNS}-turn continuation. ` +
      `Unavailable Switch omitted. Seat tolerance ${SEAT_TOLERANCE}.`,
  );

  let worstSeat = 0;
  for (const fixture of B05_CASES) {
    const { snapshot, label, expectSwitch } = fixture;
    assert.equal(legalActions(snapshot.p1).includes("switch"), expectSwitch.p1, `${label}: p1 Switch legality`);
    assert.equal(legalActions(snapshot.p2).includes("switch"), expectSwitch.p2, `${label}: p2 Switch legality`);
    if (!expectSwitch.p1) assert.ok(!legalActions(snapshot.p1).includes("switch"));
    if (!expectSwitch.p2) assert.ok(!legalActions(snapshot.p2).includes("switch"));

    const matrix = payoffMatrix(snapshot);
    assert.deepEqual(matrix.rows, legalActions(snapshot.p1));
    assert.deepEqual(matrix.cols, legalActions(snapshot.p2));
    assert.equal(matrix.values.length, matrix.rows.length);
    for (const row of matrix.values) assert.equal(row.length, matrix.cols.length);

    const seatResidual = assertSeatReversal(snapshot, matrix);
    worstSeat = Math.max(worstSeat, seatResidual);
    printMatrix(label, snapshot, matrix);
    console.log(`seat-reversal max |U+U'| ${seatResidual.toExponential(2)}`);
    console.log("");
  }

  console.log(`B05 seat reversal: all cases negate net utility; worst residual ${worstSeat.toExponential(2)}`);
};

if (ranDirectly()) runB05();
