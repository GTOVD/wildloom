// Reproducible diagnostics. From apps/gameserver: node --import tsx balance.mts
import assert from "node:assert/strict";
import {
  ELEMENTS, OVERTIME_TURN, STATUS_FAMILY, aiChooseAction, buildTeam, createBattle,
  resolveTurn, subRng, typeMultiplier, type Action, type BattleState, type Element,
} from "./src/arcadeBattle.js";
import { runMatchupReport } from "./balance-matchups.js";
import { formatSweeperLines, runSweeperReport } from "./balance-sweepers.js";
import { formatUncertaintyLines, runUncertaintyReport } from "./balance-uncertainty.js";
import { GENERATION_VERSION, RULESET_ID } from "@wildloom/protocol";

console.log(`Ruleset ${RULESET_ID}; generation ${GENERATION_VERSION}`);

const pct = (x: number) => `${(100 * x).toFixed(2)}%`;
const quantile = (sorted: number[], p: number) => sorted[Math.floor((sorted.length - 1) * p)]!;
function unit(seed: number, slot: string, level: number, el: Element) {
  const c = buildTeam(seed, slot, level, [slot], 1)[0]!;
  c.element = el;
  c.statusFamily = STATUS_FAMILY[el];
  return c;
}

// Sample every directed neutral pair including self, using the same identities
// across levels. Count every hit, including a zero after rounding.
const neutral = ELEMENTS.flatMap(a =>
  ELEMENTS.filter(d => typeMultiplier(a, d) === 1).map(d => ({ a, d })));
const samples = neutral.length * 100;
console.log(`Neutral opening damage / target max HP: ${samples} trials per level, including self`);
for (const level of [1, 5, 25, 50, 100]) {
  const damage: number[] = [];
  let guarded = 0;
  let counter = 0;
  let aiGuard = 0;
  for (let i = 0; i < samples; i++) {
    const { a, d } = neutral[i % neutral.length]!;
    for (const action of ["strike", "guard"] as const) {
      const attacker = unit(i, "A", level, a);
      const defender = unit(i, "D", level, d);
      const b = createBattle(i, "A", [attacker], "D", [defender]);
      resolveTurn(b, "strike", action);
      const fraction = 1 - defender.hp / defender.maxHp;
      if (action === "strike") {
        damage.push(fraction);
        aiGuard += Number(aiChooseAction(b, "p2") === "guard");
      } else {
        guarded += fraction;
        counter += Number(attacker.hp < attacker.maxHp);
        assert.ok(fraction <= damage[i]!);
      }
    }
  }
  damage.sort((a, b) => a - b);
  const mean = damage.reduce((a, b) => a + b, 0) / samples;
  console.log(`L${level}: mean ${pct(mean)}, p10-90 ${pct(quantile(damage, 0.1))}-${pct(quantile(damage, 0.9))}, ` +
    `guarded ${pct(guarded / samples)}, counter ${pct(counter / samples)}, AI guard after strike ${pct(aiGuard / samples)}`);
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

const repeats = 128;
console.log(`L5 1v1, ${repeats} seeds per ordered pair (including self). Score = win + 0.5 draw, both seats.`);
for (const policy of ["strike", "ai"] as const) {
  const scores = new Map<Element, number>(ELEMENTS.map(el => [el, 0]));
  let draws = 0;
  for (const a of ELEMENTS) for (const d of ELEMENTS) for (let i = 0; i < repeats; i++) {
    const b = play(createBattle(i, "A", [unit(i, "A", 5, a)], "D", [unit(i, "D", 5, d)]), policy);
    const score = b.result === "draw" ? 0.5 : b.result === "p1" ? 1 : 0;
    scores.set(a, scores.get(a)! + score);
    scores.set(d, scores.get(d)! + 1 - score);
    draws += Number(b.result === "draw");
  }
  const perElement = 2 * repeats * ELEMENTS.length;
  console.log(`${policy}: draws ${pct(draws / (repeats * ELEMENTS.length ** 2))}; ` +
    ELEMENTS.map(el => `${el} ${pct(scores.get(el)! / perElement)}`).join(", "));
}

// B01: same seeds, teams and recorded actions; statuses on vs explicit off.
// Statuses-on omits the rules option so this stays the production default.
const focus: Element[] = ["Stone", "Bloom", "Volt"];
const emptyScores = () => new Map<Element, number>(ELEMENTS.map(el => [el, 0]));
const addPairScore = (scores: Map<Element, number>, a: Element, d: Element, result: BattleState["result"]) => {
  const score = result === "draw" ? 0.5 : result === "p1" ? 1 : 0;
  scores.set(a, scores.get(a)! + score);
  scores.set(d, scores.get(d)! + 1 - score);
};
const scoreText = (scores: Map<Element, number>, perElement: number) =>
  ELEMENTS.map(el => `${el} ${pct(scores.get(el)! / perElement)}`).join(", ");
const deltaText = (on: Map<Element, number>, off: Map<Element, number>, perElement: number) =>
  ELEMENTS.map(el => {
    const delta = (off.get(el)! - on.get(el)!) / perElement;
    const sign = delta > 0 ? "+" : "";
    return `${el} ${sign}${(100 * delta).toFixed(2)}pp`;
  }).join(", ");

console.log(`B01 L5 1v1 statuses on vs off, ${repeats} seeds per ordered pair. Same teams; statuses-off replays statuses-on actions.`);
for (const policy of ["strike", "ai"] as const) {
  const onScores = emptyScores();
  const offScores = emptyScores();
  let onDraws = 0;
  let offDraws = 0;
  let longerOff = 0;
  let shorterOff = 0;
  const pairCount = repeats * ELEMENTS.length ** 2;
  const perElement = 2 * repeats * ELEMENTS.length;
  for (const a of ELEMENTS) for (const d of ELEMENTS) for (let i = 0; i < repeats; i++) {
    const on = play(createBattle(i, "A", [unit(i, "A", 5, a)], "D", [unit(i, "D", 5, d)]), policy);
    const off = createBattle(i, "A", [unit(i, "A", 5, a)], "D", [unit(i, "D", 5, d)], { statuses: false });
    for (const [a1, a2] of on.actionLog) {
      if (off.over) break;
      resolveTurn(off, a1, a2);
    }
    play(off, policy);
    addPairScore(onScores, a, d, on.result);
    addPairScore(offScores, a, d, off.result);
    onDraws += Number(on.result === "draw");
    offDraws += Number(off.result === "draw");
    longerOff += Number(off.turn > on.turn);
    shorterOff += Number(off.turn < on.turn);
  }
  console.log(`${policy} statuses-on: draws ${pct(onDraws / pairCount)}; ${scoreText(onScores, perElement)}`);
  console.log(`${policy} statuses-off: draws ${pct(offDraws / pairCount)}; ${scoreText(offScores, perElement)}`);
  console.log(`${policy} off-minus-on: ${deltaText(onScores, offScores, perElement)}`);
  console.log(`${policy} match length vs on: off longer ${pct(longerOff / pairCount)}, shorter ${pct(shorterOff / pairCount)}`);
  for (const el of focus) {
    const on = onScores.get(el)! / perElement;
    const off = offScores.get(el)! / perElement;
    const family = STATUS_FAMILY[el];
    console.log(`${policy} ${el} (${family}): on ${pct(on)}, off ${pct(off)}, delta ${((off - on) * 100).toFixed(2)}pp`);
  }
}

const matches = 2000;
console.log(`L5 random 3v3, ${matches} seeds per policy; mixed requests 50/25/15/10% strike/guard/setup/switch`);
for (const policy of ["strike", "ai", "mixed"] as const) {
  const turns: number[] = [];
  let wins = 0;
  let draws = 0;
  let overtime = 0;
  for (let i = 0; i < matches; i++) {
    const team = (tag: string) => buildTeam(i, tag, 5, [tag], 3);
    const b = play(createBattle(i, "A", team("A"), "D", team("D")), policy);
    turns.push(b.turn);
    wins += Number(b.result === "p1");
    draws += Number(b.result === "draw");
    overtime += Number(b.turn > OVERTIME_TURN);
  }
  turns.sort((a, b) => a - b);
  console.log(`${policy}: P1 wins ${pct(wins / matches)}, draws ${pct(draws / matches)}, ` +
    `turns p50/p90/max ${quantile(turns, 0.5)}/${quantile(turns, 0.9)}/${turns.at(-1)}, overtime ${pct(overtime / matches)}`);
}

// B02: same L5 1v1 seeds and strike/AI policies as B01. Each ordered pair is
// replayed with seats swapped so directed scores can be checked for symmetry.
const matchupRun = runMatchupReport({
  repeats,
  unit,
  play: (battle, policy) => play(battle, policy),
});
const matchups = matchupRun.report;
console.log(`B02 matchup report: L5 1v1, ${repeats} B01 seeds, both seats, statuses on. Wrote balance-matchups.json`);
for (const policy of ["strike", "ai"] as const) {
  const row = matchups.policies[policy];
  const diag = ELEMENTS.map((el, i) => row.matrix.p1Score[i]![i]!);
  assert.ok(diag.every(score => score === 0.5), `${policy} diagonal p1 scores must be 0.5 after seat swaps`);
  console.log(`${policy} B02: draws ${pct(row.drawRate)}; ` +
    ELEMENTS.map(el => `${el} ${pct(row.elements[el].score)}`).join(", "));
}

// B03: paired bootstrap by seed on the B01/B02 report range. Reserved seeds
// stay unused for intervals. B08 later retuned one coefficient.
const uncertainty = runUncertaintyReport({
  repeats,
  matchups,
  seedScores: matchupRun.seedScores,
});
for (const line of formatUncertaintyLines(uncertainty, focus)) console.log(line);

// B07: mirrored 3v3 sweeper policies vs mixed. Setup still has no automatic
// stage cap.
const sweepers = runSweeperReport();
for (const line of formatSweeperLines(sweepers)) console.log(line);

// B08: reserved holdout 128-255. These seeds were not used to choose the
// DAZE_MULT patch. Score strike and AI the same way as the report range.
const holdoutStart = repeats;
console.log(`B08 holdout L5 1v1, seeds ${holdoutStart}-${holdoutStart + repeats - 1}, ${repeats} seeds per ordered pair. Score = win + 0.5 draw, both seats.`);
for (const policy of ["strike", "ai"] as const) {
  const scores = new Map<Element, number>(ELEMENTS.map(el => [el, 0]));
  let draws = 0;
  for (const a of ELEMENTS) for (const d of ELEMENTS) for (let i = 0; i < repeats; i++) {
    const seed = holdoutStart + i;
    const b = play(createBattle(seed, "A", [unit(seed, "A", 5, a)], "D", [unit(seed, "D", 5, d)]), policy);
    const score = b.result === "draw" ? 0.5 : b.result === "p1" ? 1 : 0;
    scores.set(a, scores.get(a)! + score);
    scores.set(d, scores.get(d)! + 1 - score);
    draws += Number(b.result === "draw");
  }
  const perElement = 2 * repeats * ELEMENTS.length;
  const outside = ELEMENTS.filter(el => {
    const score = scores.get(el)! / perElement;
    return score < 0.45 || score > 0.55;
  });
  console.log(`B08 holdout ${policy}: draws ${pct(draws / (repeats * ELEMENTS.length ** 2))}; ` +
    ELEMENTS.map(el => `${el} ${pct(scores.get(el)! / perElement)}`).join(", "));
  console.log(`B08 holdout ${policy} outside 45-55%: ${outside.length ? outside.map(el => `${el} ${pct(scores.get(el)! / perElement)}`).join(", ") : "none"}`);
}
