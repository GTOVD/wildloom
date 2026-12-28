// Reproducible diagnostics. From apps/gameserver: node --import tsx balance.mts
import assert from "node:assert/strict";
import {
  ELEMENTS, OVERTIME_TURN, STATUS_FAMILY, aiChooseAction, buildTeam, createBattle,
  resolveTurn, subRng, typeMultiplier, type Action, type BattleState, type Element,
} from "./src/arcadeBattle.js";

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
