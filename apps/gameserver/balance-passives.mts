// WP0-E — AI-vs-AI passive diagnostic. Run from apps/gameserver:
//   node --import tsx balance-passives.mts [seedCount]
//
// Runs seeded random-spawn battles (bell-curve stat teams + random catalog
// passives, exactly the "random player spawn" shape) with LIVE_PASSIVES on,
// and reports pacing + which passives correlate with wins. This is a
// DIAGNOSTIC for hand-tuning — it gates nothing and enforces no win-rate bar
// (Thomas: balance is judged by magnitude + manual tuning + Elo).
import {
  buildTeam, createBattle, aiChooseAction, type Creature,
} from "./src/arcadeBattle.js";
import { rolledWildPassives } from "./src/passiveLoadout.js";
import type { Identity } from "./src/ecology.js";

// LIVE_PASSIVES is read at module load — set the flag before importing v2Battle.
process.env.EXPEDITION_PASSIVES_LIVE = "1";
// eslint-disable-next-line import/first
const { resolveV2Turn } = await import("./src/v2Battle.js");

const SEEDS = Number(process.argv[2] ?? 300);
// 1v1: a faint ends the battle immediately, so the diagnostic needs no
// replacement phase (the live PvP flow handles KO->switch separately).
const TEAM_SIZE = Number(process.argv[3] ?? 1);
const LEVEL = 25;
const BIOME = "neutral_arena";
const MAX_TURNS = 80;
const NAMES = ["Alpha", "Beta", "Gamma"];

const pct = (x: number) => `${(100 * x).toFixed(1)}%`;

type Side = "p1" | "p2";
interface BattleRecord {
  result: "p1" | "p2" | "draw";
  turns: number;
  passives: { p1: string[]; p2: string[] };
}

function identitiesFor(team: Creature[], seed: number, sideOffset: number): Identity[] {
  return team.map((c, i) => ({
    seed: seed + sideOffset + i,
    element: c.element as Identity["element"],
    speciesId: "003",
    stage: 1 as const,
    passives: rolledWildPassives(seed + sideOffset + i * 97, 2),
  }));
}

function runBattle(seed: number): BattleRecord {
  const team1 = buildTeam(seed, "p1", LEVEL, NAMES, TEAM_SIZE);
  const team2 = buildTeam(seed, "p2", LEVEL, NAMES, TEAM_SIZE);
  // Different side offsets so p1 and p2 roll different passive sets.
  const ids = { p1: identitiesFor(team1, seed, 0), p2: identitiesFor(team2, seed, 100000) };
  const battle = createBattle(seed, "P1", team1, "P2", team2);
  let turns = 0;
  while (!battle.over && turns < MAX_TURNS) {
    const a1 = aiChooseAction(battle, "p1");
    const a2 = aiChooseAction(battle, "p2");
    resolveV2Turn(battle, a1, a2, ids, BIOME, { autoReplace: false });
    turns++;
  }
  const result = battle.result === "p1" || battle.result === "p2" ? battle.result : "draw";
  return { result, turns, passives: { p1: ids.p1.flatMap(x => x.passives ?? []), p2: ids.p2.flatMap(x => x.passives ?? []) } };
}

const records: BattleRecord[] = [];
for (let s = 1; s <= SEEDS; s++) records.push(runBattle(s));

// --- pacing + symmetry -----------------------------------------------------
const wins = { p1: 0, p2: 0, draw: 0 };
const turnCounts: number[] = [];
for (const r of records) { wins[r.result]++; turnCounts.push(r.turns); }
turnCounts.sort((a, b) => a - b);
const median = turnCounts[Math.floor(turnCounts.length / 2)]!;
const mean = turnCounts.reduce((a, b) => a + b, 0) / turnCounts.length;

console.log(`AI-vs-AI passive diagnostic — ${SEEDS} seeded random-spawn battles (team ${TEAM_SIZE}, level ${LEVEL}).`);
console.log(`\nPacing: median ${median} turns, mean ${mean.toFixed(1)}, max ${turnCounts[turnCounts.length - 1]}.`);
console.log(`Outcome: p1 ${pct(wins.p1 / SEEDS)} / p2 ${pct(wins.p2 / SEEDS)} / draw ${pct(wins.draw / SEEDS)} (symmetry ~50/50 expected).`);

// --- passive win correlation ----------------------------------------------
const apps = new Map<string, number>();
const winsWith = new Map<string, number>();
for (const r of records) {
  if (r.result === "draw") continue;
  const winnerIds = r.result === "p1" ? r.passives.p1 : r.passives.p2;
  const all = new Set([...r.passives.p1, ...r.passives.p2]);
  for (const pid of all) apps.set(pid, (apps.get(pid) ?? 0) + 1);
  for (const pid of winnerIds) winsWith.set(pid, (winsWith.get(pid) ?? 0) + 1);
}
const MIN_APPS = 8;
const corr = [...apps.entries()]
  .filter(([pid, n]) => n >= MIN_APPS)
  .map(([pid, n]) => ({ pid, n, rate: (winsWith.get(pid) ?? 0) / n }))
  .sort((a, b) => b.rate - a.rate);

console.log(`\nPassive win-correlation (min ${MIN_APPS} appearances, ${corr.length} passives qualify):`);
console.log("  Top over-performers (win rate when equipped):");
for (const c of corr.slice(0, 10)) console.log(`    ${pct(c.rate)}  ${c.pid.padEnd(18)} (${c.n} apps)`);
console.log("  Top under-performers:");
for (const c of corr.slice(-10).reverse()) console.log(`    ${pct(c.rate)}  ${c.pid.padEnd(18)} (${c.n} apps)`);
console.log("\nDiagnostic only — no gating. Tune magnitude_model coefficients, rerun, compare.");