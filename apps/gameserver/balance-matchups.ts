// B02: machine-readable 10x10 matchup report. Aggregates only; no per-battle logs.
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  ELEMENTS, createBattle, resolveTurn,
  type BattleState, type Creature, type Element,
} from "./src/arcadeBattle.js";

export type MatchupPolicy = "strike" | "ai";
type Result = NonNullable<BattleState["result"]>;

export interface PolicyReport {
  matches: number;
  draws: number;
  drawRate: number;
  elements: Record<Element, { count: number; wins: number; losses: number; draws: number; score: number }>;
  matrix: {
    count: number[][];
    wins: number[][];
    losses: number[][];
    draws: number[][];
    score: number[][];
    p1Score: number[][];
  };
}

export interface MatchupReport {
  ticket: "B02";
  level: 5;
  format: "1v1";
  statuses: true;
  seeds: number;
  seedStart: 0;
  seats: "both";
  drawScore: 0.5;
  identities: "row slot A vs column slot D; seat swap keeps those creatures";
  elements: readonly Element[];
  policies: Record<MatchupPolicy, PolicyReport>;
}

// Per-seed element scores for B03. Kept off the B02 JSON; each seed already
// includes both seats and the mirrored ordered pair.
export type SeedElementScores = Record<MatchupPolicy, Record<Element, number[]>>;

export interface MatchupRun {
  report: MatchupReport;
  seedScores: SeedElementScores;
}

const sideScore = (result: Result, side: "p1" | "p2") =>
  result === "draw" ? 0.5 : result === side ? 1 : 0;

const mirrorResult = (result: Result): Result =>
  result === "p1" ? "p2" : result === "p2" ? "p1" : "draw";

function assertBothSidesSumToOne(result: Result) {
  const p1 = sideScore(result, "p1");
  const p2 = sideScore(result, "p2");
  assert.equal(p1 + p2, 1, "both sides must sum to 1 with draw = 0.5");
}

const emptyGrid = () => ELEMENTS.map(() => ELEMENTS.map(() => 0));

function replaySeatSwap(forward: BattleState, swapped: BattleState) {
  for (const [a1, a2] of forward.actionLog) {
    if (swapped.over) break;
    resolveTurn(swapped, a2, a1);
  }
  assert.ok(swapped.over, "seat-swapped replay must finish");
  assert.equal(swapped.turn, forward.turn);
  assert.equal(swapped.result, mirrorResult(forward.result!));
}

export function runMatchupReport(opts: {
  repeats: number;
  play: (battle: BattleState, policy: MatchupPolicy) => BattleState;
  unit: (seed: number, slot: string, level: number, el: Element) => Creature;
  outPath?: string;
}): MatchupRun {
  const { repeats, play, unit } = opts;
  const policies = {} as Record<MatchupPolicy, PolicyReport>;
  const seedScores = {} as SeedElementScores;
  const matchesPerSeed = 4 * ELEMENTS.length;

  for (const policy of ["strike", "ai"] as const) {
    const count = emptyGrid();
    const wins = emptyGrid();
    const losses = emptyGrid();
    const draws = emptyGrid();
    const rowScore = emptyGrid();
    const colScore = emptyGrid();
    const p1Score = emptyGrid();
    const p1Wins = emptyGrid();
    const p2Wins = emptyGrid();
    const directedForward = emptyGrid();
    const directedSwap = emptyGrid();
    let matchDraws = 0;
    let matches = 0;
    const seedScoreSum = ELEMENTS.map(() => Array.from({ length: repeats }, () => 0));
    const seedScoreCount = ELEMENTS.map(() => Array.from({ length: repeats }, () => 0));

    for (let i = 0; i < ELEMENTS.length; i++) {
      for (let j = 0; j < ELEMENTS.length; j++) {
        const a = ELEMENTS[i]!;
        const d = ELEMENTS[j]!;
        for (let seed = 0; seed < repeats; seed++) {
          const forward = play(
            createBattle(seed, "A", [unit(seed, "A", 5, a)], "D", [unit(seed, "D", 5, d)]),
            policy,
          );
          const swapped = createBattle(seed, "D", [unit(seed, "D", 5, d)], "A", [unit(seed, "A", 5, a)]);
          replaySeatSwap(forward, swapped);

          const forwardResult = forward.result!;
          const swappedResult = swapped.result!;
          assertBothSidesSumToOne(forwardResult);
          assertBothSidesSumToOne(swappedResult);

          const forwardP1 = sideScore(forwardResult, "p1");
          const swapP1 = sideScore(swappedResult, "p1");
          assert.equal(
            forwardP1 + swapP1, 1,
            `${policy} ${a} vs ${d} seed ${seed}: seat-swapped directed scores must sum to 1`,
          );

          // Seat 1: row/A is p1. Seat 2: row/A is p2. Column/D is the other side.
          const seats = [
            { row: forwardP1, col: sideScore(forwardResult, "p2"), p1: forwardP1, result: forwardResult },
            { row: sideScore(swappedResult, "p2"), col: swapP1, p1: swapP1, result: swappedResult },
          ] as const;
          for (const seat of seats) {
            assert.equal(seat.row + seat.col, 1);
            seedScoreSum[i]![seed]! += seat.row;
            seedScoreCount[i]![seed]! += 1;
            seedScoreSum[j]![seed]! += seat.col;
            seedScoreCount[j]![seed]! += 1;
            count[i]![j]! += 1;
            rowScore[i]![j]! += seat.row;
            colScore[i]![j]! += seat.col;
            p1Score[i]![j]! += seat.p1;
            wins[i]![j]! += Number(seat.row === 1);
            losses[i]![j]! += Number(seat.row === 0);
            draws[i]![j]! += Number(seat.row === 0.5);
            p1Wins[i]![j]! += Number(seat.result === "p1");
            p2Wins[i]![j]! += Number(seat.result === "p2");
            matchDraws += Number(seat.result === "draw");
            matches += 1;
          }
          directedForward[i]![j]! += forwardP1;
          directedSwap[i]![j]! += swapP1;
        }

        const n = count[i]![j]!;
        assert.equal(n, repeats * 2);
        assert.equal(wins[i]![j]! + losses[i]![j]! + draws[i]![j]!, n);
        assert.equal(rowScore[i]![j]! + colScore[i]![j]!, n, `${policy} ${a} vs ${d}: both sides sum to 1`);
        assert.equal(
          directedForward[i]![j]! / repeats + directedSwap[i]![j]! / repeats, 1,
          `${policy} ${a} vs ${d}: directed scores must sum to 1 after seat swaps`,
        );
        if (i === j) {
          assert.equal(p1Score[i]![j]!, n / 2, `${policy} ${a} diagonal p1 score must be 0.5 after seat swaps`);
          assert.equal(p1Wins[i]![j]!, p2Wins[i]![j]!, `${policy} ${a} diagonal wins must match after seat swaps`);
          wins[i]![j] = p1Wins[i]![j]!;
          losses[i]![j] = p2Wins[i]![j]!;
        }
      }
    }

    const score = ELEMENTS.map((_, i) => ELEMENTS.map((__, j) =>
      i === j ? p1Score[i]![j]! / count[i]![j]! : rowScore[i]![j]! / count[i]![j]!));
    const p1Mean = p1Score.map((row, i) => row.map((total, j) => total / count[i]![j]!));
    for (let i = 0; i < ELEMENTS.length; i++) {
      assert.equal(score[i]![i], 0.5);
      for (let j = 0; j < ELEMENTS.length; j++) {
        if (i === j) continue;
        // Same creatures, scored from each side: row of (i,j) and column of (i,j).
        assert.equal(rowScore[i]![j]! / count[i]![j]! + colScore[i]![j]! / count[i]![j]!, 1);
      }
    }

    const elements = Object.fromEntries(ELEMENTS.map((el, i) => {
      let elCount = 0, elWins = 0, elLosses = 0, elDraws = 0, elScore = 0;
      for (let j = 0; j < ELEMENTS.length; j++) {
        // As row vs every column, then as column vs every row. Same B01 pairing.
        elCount += count[i]![j]! + count[j]![i]!;
        elDraws += draws[i]![j]! + draws[j]![i]!;
        elScore += rowScore[i]![j]! + colScore[j]![i]!;
        if (i === j) {
          elWins += p1Wins[i]![j]! + p2Wins[i]![j]!;
          elLosses += p1Wins[i]![j]! + p2Wins[i]![j]!;
        } else {
          elWins += wins[i]![j]! + (count[j]![i]! - wins[j]![i]! - draws[j]![i]!);
          elLosses += losses[i]![j]! + wins[j]![i]!;
        }
      }
      assert.equal(elWins + elLosses + elDraws, elCount);
      return [el, { count: elCount, wins: elWins, losses: elLosses, draws: elDraws, score: elScore / elCount }];
    })) as PolicyReport["elements"];

    seedScores[policy] = Object.fromEntries(ELEMENTS.map((el, i) => {
      const scores = seedScoreSum[i]!.map((sum, seed) => {
        assert.equal(
          seedScoreCount[i]![seed], matchesPerSeed,
          `${policy} ${el} seed ${seed}: cluster must keep both seats and the mirrored match`,
        );
        return sum / matchesPerSeed;
      });
      const mean = scores.reduce((total, score) => total + score, 0) / repeats;
      assert.ok(
        Math.abs(mean - elements[el].score) < 1e-12,
        `${policy} ${el}: seed-mean must match B02 element score`,
      );
      return [el, scores];
    })) as Record<Element, number[]>;

    policies[policy] = {
      matches,
      draws: matchDraws,
      drawRate: matchDraws / matches,
      elements,
      matrix: { count, wins, losses, draws, score, p1Score: p1Mean },
    };
  }

  const report: MatchupReport = {
    ticket: "B02",
    level: 5,
    format: "1v1",
    statuses: true,
    seeds: repeats,
    seedStart: 0,
    seats: "both",
    drawScore: 0.5,
    identities: "row slot A vs column slot D; seat swap keeps those creatures",
    elements: ELEMENTS,
    policies,
  };

  const outPath = opts.outPath ?? join(dirname(fileURLToPath(import.meta.url)), "balance-matchups.json");
  writeFileSync(outPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  return { report, seedScores };
}
