// B09: wild difficulty. From apps/gameserver: node --import tsx wild-difficulty.mts
// Measures live solo hunts: player party of 1, 2 or 3 vs one wild creature.
// Player companions use trainer level; wilds use clamp(trainer + relative)
// with relative in {-1, 0, +1}, matching survey. Meet still starts a solo
// hunt. Optional packs are previewed first and never replace that default.
import assert from "node:assert/strict";
import { PARTY_SIZE, species, type Kind } from "@wildloom/protocol";
import {
  ELEMENTS, OVERTIME_TURN, aiChooseAction, createBattle, resolveTurn, subRng,
  type Action, type BattleState, type Creature,
} from "./src/arcadeBattle.js";
import { clampLevel, materialize, type Identity } from "./src/ecology.js";

export const B09_LEVELS = [5, 25, 50] as const;
export const B09_RELATIVE = [-1, 0, 1] as const;
export const B09_PARTY_SIZES = [1, 2, 3] as const;
export const B09_SEEDS = 48;
export const B09_PACK_SEEDS = 16;
export const B09_SEED_START = 0;
export const B09_POLICIES = ["mixed", "ai"] as const;
export type PlayerPolicy = (typeof B09_POLICIES)[number];

// Same 3v3 mixed request mix used by balance.mts: 50/25/15/10%.
const MIXED_WEIGHTS = { strike: 0.5, guard: 0.25, setup: 0.15, switch: 0.1 } as const;
const STALL_BOUND = OVERTIME_TURN + 12;

type Tally = {
  n: number;
  wins: number;
  draws: number;
  losses: number;
  turns: number[];
};

const emptyTally = (): Tally => ({ n: 0, wins: 0, draws: 0, losses: 0, turns: [] });

const pct = (x: number): string => `${(100 * x).toFixed(2)}%`;
const quantile = (sorted: number[], p: number): number =>
  sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p))]!;

const mixSeed = (...parts: number[]): number => {
  let h = 2166136261 >>> 0;
  for (const part of parts) {
    h ^= part >>> 0;
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h;
};

const identitySeed = (base: number, tag: number): number => mixSeed(base, tag, 0x9e3779b1);

const mixedAction = (battle: BattleState): Action => {
  const rng = subRng(battle.seed, `b09-mixed:p1:${battle.actionLog.length}`);
  const roll = rng();
  if (roll < MIXED_WEIGHTS.strike) return "strike";
  if (roll < MIXED_WEIGHTS.strike + MIXED_WEIGHTS.guard) return "guard";
  if (roll < MIXED_WEIGHTS.strike + MIXED_WEIGHTS.guard + MIXED_WEIGHTS.setup) return "setup";
  return "switch";
};

const playerAction = (battle: BattleState, policy: PlayerPolicy): Action =>
  policy === "ai" ? aiChooseAction(battle, "p1") : mixedAction(battle);

// Live wild hunts: first PARTY_SIZE roster members at trainer level vs one
// materialized wild at the resident's displayed level.
export const liveWildTeams = (
  identityBase: number,
  starter: Kind,
  partySize: number,
  trainerLevel: number,
  wildElement: Kind,
  relative: number,
): { player: Creature[]; wild: Creature[]; wildLevel: number } => {
  assert.ok(partySize >= 1 && partySize <= PARTY_SIZE);
  const player: Creature[] = [];
  for (let i = 0; i < partySize; i++) {
    const element = i === 0 ? starter : ELEMENTS[(ELEMENTS.indexOf(starter) + i * 3) % ELEMENTS.length]!;
    const identity: Identity = { seed: identitySeed(identityBase, i + 1), element };
    player.push(materialize(identity, trainerLevel));
  }
  const wildLevel = clampLevel(trainerLevel + relative);
  const wildIdentity: Identity = { seed: identitySeed(identityBase, 100), element: wildElement };
  return { player, wild: [materialize(wildIdentity, wildLevel)], wildLevel };
};

export const packWildTeams = (
  identityBase: number,
  starter: Kind,
  partySize: number,
  trainerLevel: number,
  wildElement: Kind,
  relative: number,
): { player: Creature[]; wild: Creature[]; wildLevel: number } => {
  const solo = liveWildTeams(identityBase, starter, partySize, trainerLevel, wildElement, relative);
  const wild = [...solo.wild];
  for (let slot = 1; slot < PARTY_SIZE; slot++) {
    const element = ELEMENTS[(ELEMENTS.indexOf(wildElement) + slot * 3) % ELEMENTS.length]!;
    wild.push(materialize({ seed: identitySeed(identityBase, 100 + slot), element }, solo.wildLevel));
  }
  return { player: solo.player, wild, wildLevel: solo.wildLevel };
};

const playEncounter = (
  battleSeed: number,
  player: Creature[],
  wild: Creature[],
  policy: PlayerPolicy,
  expectedWilds: number,
): BattleState => {
  const battle = createBattle(battleSeed, "Scout", structuredClone(player), "Wild", structuredClone(wild));
  assert.equal(battle.p2.team.length, expectedWilds);
  while (!battle.over) {
    assert.ok(battle.turn < STALL_BOUND, "wild hunt exceeded the stall bound");
    resolveTurn(battle, playerAction(battle, policy), aiChooseAction(battle, "p2"));
  }
  return battle;
};

const playWild = (
  battleSeed: number,
  player: Creature[],
  wild: Creature[],
  policy: PlayerPolicy,
): BattleState => playEncounter(battleSeed, player, wild, policy, 1);

const record = (tally: Tally, battle: BattleState): void => {
  tally.n++;
  tally.turns.push(battle.turn);
  if (battle.result === "p1") tally.wins++;
  else if (battle.result === "draw") tally.draws++;
  else tally.losses++;
};

const summarize = (tally: Tally): string => {
  const turns = [...tally.turns].sort((a, b) => a - b);
  const win = tally.wins / tally.n;
  const draw = tally.draws / tally.n;
  const loss = tally.losses / tally.n;
  return `n=${tally.n} win ${pct(win)} draw ${pct(draw)} loss ${pct(loss)} ` +
    `turns p50/p90/max ${quantile(turns, 0.5)}/${quantile(turns, 0.9)}/${turns.at(-1)}`;
};

const key = (...parts: Array<string | number>): string => parts.join("|");

function run(): void {
  const byPolicyParty = new Map<string, Tally>();
  const byPolicyPartyLevelRel = new Map<string, Tally>();
  const byPolicyPartyStarter = new Map<string, Tally>();
  const byPolicyLevelPartyRelStarter = new Map<string, Tally>();
  const overall = new Map<PlayerPolicy, Tally>(B09_POLICIES.map((p) => [p, emptyTally()]));

  const bump = (map: Map<string, Tally>, id: string, battle: BattleState): void => {
    const tally = map.get(id) ?? emptyTally();
    record(tally, battle);
    map.set(id, tally);
  };

  console.log("B09 wild difficulty — live solo hunts");
  console.log("Rules: player party uses trainer level; wild uses clamp(trainer + relative).");
  console.log("Wild AI is the live counter-reading policy. Player policies: mixed 50/25/15/10 and AI.");
  console.log(`Seeds ${B09_SEED_START}–${B09_SEED_START + B09_SEEDS - 1} per starter × wild element × relative × party × level.`);
  console.log("Meet still starts one wild creature. Optional packs need an explicit preview.");
  console.log("");

  // Replay check: same identities and seed reproduce the same result.
  {
    const teams = liveWildTeams(7, "Bloom", 3, 5, "Tide", 0);
    const paired = liveWildTeams(7, "Bloom", 3, 5, "Tide", 1);
    assert.equal(teams.player[0]!.talents.atk, paired.player[0]!.talents.atk);
    assert.equal(teams.wild[0]!.level, 5);
    assert.equal(paired.wild[0]!.level, 6);
    const a = playWild(7, teams.player, teams.wild, "mixed");
    const b = playWild(7, teams.player, teams.wild, "mixed");
    assert.equal(a.result, b.result);
    assert.equal(a.turn, b.turn);
    assert.deepEqual(a.actionLog, b.actionLog);
    assert.equal(teams.wild.length, 1);
    assert.equal(teams.player.length, 3);
    assert.equal(teams.player[0]!.level, 5);
    assert.equal(teams.wild[0]!.level, 5);
  }

  for (const policy of B09_POLICIES) {
    for (const trainerLevel of B09_LEVELS) {
      for (const partySize of B09_PARTY_SIZES) {
        for (const relative of B09_RELATIVE) {
          for (const starter of ELEMENTS) {
            for (const wildElement of ELEMENTS) {
              for (let i = 0; i < B09_SEEDS; i++) {
                const sample = B09_SEED_START + i;
                // Identities stay paired across relative wild levels so ±1
                // changes the displayed level only. Battle seeds still vary
                // by cell so AI rolls are not reused across matchups.
                const identityBase = mixSeed(
                  sample, trainerLevel, partySize,
                  ELEMENTS.indexOf(starter), ELEMENTS.indexOf(wildElement),
                );
                const battleSeed = mixSeed(identityBase, relative + 1, 0x85ebca6b);
                const teams = liveWildTeams(
                  identityBase,
                  starter,
                  partySize,
                  trainerLevel,
                  wildElement,
                  relative,
                );
                const battle = playWild(battleSeed, teams.player, teams.wild, policy);
                record(overall.get(policy)!, battle);
                bump(byPolicyParty, key(policy, partySize), battle);
                bump(byPolicyPartyLevelRel, key(policy, trainerLevel, partySize, relative), battle);
                bump(byPolicyPartyStarter, key(policy, partySize, starter), battle);
                bump(byPolicyLevelPartyRelStarter, key(policy, trainerLevel, partySize, relative, starter), battle);
              }
            }
          }
        }
      }
    }
  }

  for (const policy of B09_POLICIES) {
    console.log(`=== player ${policy} vs live wild AI ===`);
    console.log(`overall: ${summarize(overall.get(policy)!)}`);
    console.log("by party size (Nv1):");
    for (const partySize of B09_PARTY_SIZES) {
      console.log(`  ${partySize}v1: ${summarize(byPolicyParty.get(key(policy, partySize))!)}`);
    }
    console.log("by trainer level × party × relative wild level:");
    for (const trainerLevel of B09_LEVELS) {
      for (const partySize of B09_PARTY_SIZES) {
        for (const relative of B09_RELATIVE) {
          const wildLevel = clampLevel(trainerLevel + relative);
          const label = relative > 0 ? `+${relative}` : String(relative);
          console.log(
            `  L${trainerLevel} ${partySize}v1 wild ${label} (Lv${wildLevel}): ` +
            summarize(byPolicyPartyLevelRel.get(key(policy, trainerLevel, partySize, relative))!),
          );
        }
      }
    }
    console.log("by starter × party size (all levels and relatives pooled):");
    for (const partySize of B09_PARTY_SIZES) {
      const cells = ELEMENTS.map((starter) => {
        const tally = byPolicyPartyStarter.get(key(policy, partySize, starter))!;
        return `${starter} ${pct(tally.wins / tally.n)}`;
      });
      console.log(`  ${partySize}v1: ${cells.join(", ")}`);
    }
    console.log("L5 equal-level starter win rates:");
    for (const partySize of B09_PARTY_SIZES) {
      const cells = ELEMENTS.map((starter) => {
        const tally = byPolicyLevelPartyRelStarter.get(key(policy, 5, partySize, 0, starter))!;
        return `${starter} ${pct(tally.wins / tally.n)}`;
      });
      console.log(`  L5 ${partySize}v1 wild +0: ${cells.join(", ")}`);
    }
    console.log("");
  }

  console.log("Optional pack trial — previewed 3-wild teams, never the Meet default");
  console.log(`Pack seeds ${B09_SEED_START}–${B09_SEED_START + B09_PACK_SEEDS - 1} per starter × lead element × relative × party × level.`);
  const packOverall = new Map<PlayerPolicy, Tally>(B09_POLICIES.map((p) => [p, emptyTally()]));
  const packByPolicyParty = new Map<string, Tally>();
  for (const policy of B09_POLICIES) {
    for (const trainerLevel of B09_LEVELS) {
      for (const partySize of B09_PARTY_SIZES) {
        for (const relative of B09_RELATIVE) {
          for (const starter of ELEMENTS) {
            for (const wildElement of ELEMENTS) {
              for (let i = 0; i < B09_PACK_SEEDS; i++) {
                const sample = B09_SEED_START + i;
                const identityBase = mixSeed(
                  sample, trainerLevel, partySize,
                  ELEMENTS.indexOf(starter), ELEMENTS.indexOf(wildElement), 0xb09,
                );
                const battleSeed = mixSeed(identityBase, relative + 1, 0x85ebca6b);
                const teams = packWildTeams(
                  identityBase, starter, partySize, trainerLevel, wildElement, relative,
                );
                const battle = playEncounter(battleSeed, teams.player, teams.wild, policy, PARTY_SIZE);
                record(packOverall.get(policy)!, battle);
                bump(packByPolicyParty, key(policy, partySize), battle);
              }
            }
          }
        }
      }
    }
    console.log(`=== player ${policy} vs optional pack AI ===`);
    console.log(`overall: ${summarize(packOverall.get(policy)!)}`);
    for (const partySize of B09_PARTY_SIZES) {
      console.log(`  ${partySize}v3: ${summarize(packByPolicyParty.get(key(policy, partySize))!)}`);
    }
    console.log("");
  }

  console.log("Meet still begins a solo hunt. Packs start only after packPreview and packStart.");
  console.log(`Species names used for identities: ${ELEMENTS.map((el) => species[el]).join(", ")}.`);
}

run();
