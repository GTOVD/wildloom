// E12 before/after channel-guard simulation.
// From apps/gameserver: node --import tsx channel-guards.mts
import assert from "node:assert/strict";
import { RULESET_ID } from "@wildloom/protocol";
import {
  ELEMENTS, LIVE_CHANNEL_GUARDS, OVERTIME_TURN, STATUS_FAMILY, STRICT_GUARD_COVER,
  activeOf, aiChooseAction, buildTeam, createBattle, resolveStrike, resolveTurn,
  snapshotSide, subRng, typeMultiplier, type Action, type BattleRules, type BattleState,
  type Element, type GuardType,
} from "./src/arcadeBattle.js";

const pct = (x: number) => `${(100 * x).toFixed(2)}%`;
const quantile = (sorted: number[], p: number) => sorted[Math.floor((sorted.length - 1) * p)]!;
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

function unit(seed: number, slot: string, level: number, el: Element) {
  const c = buildTeam(seed, slot, level, [slot], 1)[0]!;
  c.element = el;
  c.statusFamily = STATUS_FAMILY[el];
  return c;
}

type Policy = "strike" | "ai" | "mixed";
function play(b: BattleState, policy: Policy) {
  const rng = subRng(b.seed, "balance-policy");
  const choose = (side: "p1" | "p2"): Action => {
    if (policy === "ai") return aiChooseAction(b, side);
    if (policy === "strike") return "strike";
    const r = rng();
    return r < 0.5 ? "strike" : r < 0.75 ? "guard" : r < 0.9 ? "setup" : "switch";
  };
  while (!b.over) {
    assert.ok(b.turn < OVERTIME_TURN + 12, "stall exceeded the 3v3 bound");
    resolveTurn(b, choose("p1"), choose("p2"));
  }
  return b;
}

const live: Partial<BattleRules> = {};
const strict: Partial<BattleRules> = { channelGuards: "strict" };
const absorb: Partial<BattleRules> = { absorbHeal: true };
const through: Partial<BattleRules> = { statusThroughZero: true };

console.log(`E12 channel guards; ruleset ${RULESET_ID}; live cover ${LIVE_CHANNEL_GUARDS}`);
console.log(`Strict rule: physical covers physical, special covers elemental, ward covers both at ${STRICT_GUARD_COVER.ward}`);
console.log("Decision: statuses do not penetrate zero rounded Strike damage on the live default.");

const neutral = ELEMENTS.flatMap(a =>
  ELEMENTS.filter(d => typeMultiplier(a, d) === 1).map(d => ({ a, d })));
const samples = neutral.length * 100;

type CoverRow = { open: number[]; guarded: number[]; zero: number; statusOnZero: number; counter: number };
const emptyRow = (): CoverRow => ({ open: [], guarded: [], zero: 0, statusOnZero: 0, counter: 0 });

function opening(rules: Partial<BattleRules>, forceGuard?: GuardType) {
  const byType: Record<GuardType, CoverRow> = {
    physical: emptyRow(), special: emptyRow(), ward: emptyRow(),
  };
  const all = emptyRow();
  for (let i = 0; i < samples; i++) {
    const { a, d } = neutral[i % neutral.length]!;
    const attacker = unit(i, "A", 5, a);
    const defender = unit(i, "D", 5, d);
    if (forceGuard) defender.guardType = forceGuard;
    const openBattle = createBattle(i, "A", [attacker], "D", [{ ...defender }], rules);
    const guardBattle = createBattle(i, "A", [{ ...attacker }], "D", [{ ...defender }], rules);
    resolveTurn(openBattle, "strike", "strike");
    const before = defender.maxHp;
    const guardedHit = resolveStrike(
      snapshotSide(guardBattle.p1), guardBattle.p2, "guard", snapshotSide(guardBattle.p2), true, guardBattle.rules,
    );
    resolveTurn(guardBattle, "strike", "guard");
    const openFrac = 1 - activeOf(openBattle, "p2").hp / before;
    const guardFrac = 1 - activeOf(guardBattle, "p2").hp / before;
    const row = byType[forceGuard ?? defender.guardType];
    for (const bucket of [all, row]) {
      bucket.open.push(openFrac);
      bucket.guarded.push(guardFrac);
      bucket.zero += Number(Math.round(guardedHit.damage) === 0);
      bucket.statusOnZero += Number(Math.round(guardedHit.damage) === 0 && guardedHit.statusLand);
      bucket.counter += Number(activeOf(guardBattle, "p1").hp < activeOf(guardBattle, "p1").maxHp);
    }
    assert.ok(guardFrac <= openFrac + 1e-12);
  }
  return { all, byType };
}

function printOpening(label: string, report: ReturnType<typeof opening>) {
  const guarded = [...report.all.guarded].sort((a, b) => a - b);
  console.log(
    `${label}: open ${pct(mean(report.all.open))}, guarded ${pct(mean(report.all.guarded))}, ` +
    `p10-90 ${pct(quantile(guarded, 0.1))}-${pct(quantile(guarded, 0.9))}, ` +
    `zero ${pct(report.all.zero / samples)}, status-on-zero ${pct(report.all.statusOnZero / samples)}, ` +
    `counter ${pct(report.all.counter / samples)}`,
  );
  for (const type of ["physical", "special", "ward"] as const) {
    const row = report.byType[type];
    if (!row.open.length) continue;
    console.log(
      `  ${type}: n ${row.open.length}, open ${pct(mean(row.open))}, guarded ${pct(mean(row.guarded))}, ` +
      `zero ${pct(row.zero / row.open.length)}, status-on-zero ${pct(row.statusOnZero / row.open.length)}`,
    );
  }
}

console.log(`L5 neutral openings, ${samples} trials, natural guard types`);
const liveOpen = opening(live);
const strictOpen = opening(strict);
printOpening("live soft", liveOpen);
printOpening("strict", strictOpen);

console.log("Forced guard types, same openings");
for (const type of ["physical", "special", "ward"] as const) {
  printOpening(`live ${type}`, opening(live, type));
  printOpening(`strict ${type}`, opening(strict, type));
}

const throughOpen = opening(through);
printOpening("status-through-zero", throughOpen);

const absorbHeals: number[] = [];
let absorbOver = 0;
let liveHeal = 0;
for (let i = 0; i < samples; i++) {
  const { a, d } = neutral[i % neutral.length]!;
  const attacker = unit(i, "A", 5, a);
  const defender = unit(i, "D", 5, d);
  defender.hp = Math.max(1, defender.maxHp - 10);
  const hpBefore = defender.hp;
  const liveBattle = createBattle(i, "A", [{ ...attacker }], "D", [{ ...defender }], live);
  const paidBattle = createBattle(i, "A", [{ ...attacker }], "D", [{ ...defender }], absorb);
  const open = resolveStrike(snapshotSide(liveBattle.p1), liveBattle.p2, "strike", snapshotSide(liveBattle.p2), true, liveBattle.rules);
  const guarded = resolveStrike(snapshotSide(liveBattle.p1), liveBattle.p2, "guard", snapshotSide(liveBattle.p2), true, liveBattle.rules);
  resolveTurn(liveBattle, "strike", "guard");
  resolveTurn(paidBattle, "strike", "guard");
  const liveHp = activeOf(liveBattle, "p2").hp;
  const paidHp = activeOf(paidBattle, "p2").hp;
  const heal = Math.max(0, paidHp - liveHp);
  const prevention = Math.max(0, Math.round(open.damage) - Math.round(guarded.damage));
  absorbHeals.push(heal);
  liveHeal += Number(liveHp > hpBefore);
  if (heal > prevention) absorbOver++;
}
console.log(
  `absorb-heal openings: mean heal ${mean(absorbHeals).toFixed(3)} HP, max ${Math.max(...absorbHeals)}, ` +
  `live Guard healed ${liveHeal}/${samples}, over-prevention ${absorbOver}/${samples}`,
);
assert.equal(absorbOver, 0);
assert.equal(liveHeal, 0);

const repeats = 128;
function duelScores(rules: Partial<BattleRules>, policy: Policy) {
  const scores = new Map<Element, number>(ELEMENTS.map(el => [el, 0]));
  let draws = 0;
  const turns: number[] = [];
  for (const a of ELEMENTS) for (const d of ELEMENTS) for (let i = 0; i < repeats; i++) {
    const b = play(createBattle(i, "A", [unit(i, "A", 5, a)], "D", [unit(i, "D", 5, d)], rules), policy);
    const score = b.result === "draw" ? 0.5 : b.result === "p1" ? 1 : 0;
    scores.set(a, scores.get(a)! + score);
    scores.set(d, scores.get(d)! + 1 - score);
    draws += Number(b.result === "draw");
    turns.push(b.turn);
  }
  turns.sort((a, b) => a - b);
  const perElement = 2 * repeats * ELEMENTS.length;
  return { scores, draws, turns, perElement, pairCount: repeats * ELEMENTS.length ** 2 };
}

function printScores(label: string, row: ReturnType<typeof duelScores>) {
  console.log(
    `${label}: draws ${pct(row.draws / row.pairCount)}; turns p50/p90/max ` +
    `${quantile(row.turns, 0.5)}/${quantile(row.turns, 0.9)}/${row.turns.at(-1)}; ` +
    ELEMENTS.map(el => `${el} ${pct(row.scores.get(el)! / row.perElement)}`).join(", "),
  );
}

console.log(`L5 1v1, ${repeats} seeds per ordered pair, both seats`);
for (const policy of ["strike", "ai", "mixed"] as const) {
  const before = duelScores(live, policy);
  const after = duelScores(strict, policy);
  printScores(`live ${policy}`, before);
  printScores(`strict ${policy}`, after);
  console.log(
    `${policy} strict-minus-live: ` +
    ELEMENTS.map(el => {
      const delta = (after.scores.get(el)! - before.scores.get(el)!) / before.perElement;
      return `${el} ${delta > 0 ? "+" : ""}${(100 * delta).toFixed(2)}pp`;
    }).join(", "),
  );
}

const absorbAi = duelScores(absorb, "ai");
printScores("absorb-heal ai", absorbAi);

const matches = 2000;
function triples(rules: Partial<BattleRules>, policy: Policy) {
  const turns: number[] = [];
  let draws = 0;
  let overtime = 0;
  for (let i = 0; i < matches; i++) {
    const team = (tag: string) => buildTeam(i, tag, 5, [tag], 3);
    const b = play(createBattle(i, "A", team("A"), "D", team("D"), rules), policy);
    turns.push(b.turn);
    draws += Number(b.result === "draw");
    overtime += Number(b.turn > OVERTIME_TURN);
  }
  turns.sort((a, b) => a - b);
  return { turns, draws, overtime };
}

console.log(`L5 random 3v3, ${matches} seeds, mixed 50/25/15/10`);
for (const [label, rules] of [["live", live], ["strict", strict], ["absorb-heal", absorb]] as const) {
  const row = triples(rules, "mixed");
  console.log(
    `${label} mixed: draws ${pct(row.draws / matches)}, turns p50/p90/max ` +
    `${quantile(row.turns, 0.5)}/${quantile(row.turns, 0.9)}/${row.turns.at(-1)}, overtime ${pct(row.overtime / matches)}`,
  );
}
