// Battle balance + RPS unit test.
// Run: node node_modules/tsx/dist/cli.mjs test-battle.mts
import {
  createBattle,
  buildTeam,
  resolveTurn,
  aiChooseAction,
  maxHpFor,
} from "./src/arcadeBattle.js";

const LVL = 5;
const MAXHP = maxHpFor(LVL);
const team = (seed: number, tag: string) => buildTeam(seed, tag, LVL, ["A", "B", "C"], 3);

let sumPct = 0;
let nStrike = 0;
let dmgNoGuard = 0;
let dmgGuard = 0;
let counterHits = 0;
let nGuard = 0;
let aiCounter = 0;
let nAi = 0;

for (let seed = 1; seed <= 300; seed++) {
  // (1)+(2a) strike vs strike — neutral damage and the no-guard baseline.
  const bNS = createBattle(seed, "P1", team(seed, "p1"), "P2", team(seed, "p2"));
  const nsBefore = bNS.p2.team[0].hp;
  const oNS = resolveTurn(bNS, "strike", "strike");
  const nsDmg = nsBefore - oNS.p2Hp;
  if (nsDmg > 0) {
    sumPct += nsDmg / MAXHP;
    nStrike++;
  }
  dmgNoGuard += nsDmg;

  // (2b) strike vs guard — guard should reduce damage and often counter.
  const bG = createBattle(seed, "P1", team(seed, "p1"), "P2", team(seed, "p2"));
  const gP2Before = bG.p2.team[0].hp;
  const gP1Before = bG.p1.team[0].hp;
  const oG = resolveTurn(bG, "strike", "guard");
  dmgGuard += gP2Before - oG.p2Hp;
  if (gP1Before - oG.p1Hp > 0) counterHits++;
  nGuard++;

  // (3) AI should counter the player's last action (strike -> guard).
  const bAi = createBattle(seed, "P1", team(seed, "p1"), "P2", team(seed, "p2"));
  bAi.p1.lastAction = "strike";
  if (aiChooseAction(bAi, "p2") === "guard") aiCounter++;
  nAi++;
}

console.log(`avg strike dmg (strike vs strike): ${((sumPct / nStrike) * 100).toFixed(1)}% of maxHP  [target 25-35%]`);
console.log(`p2 dmg  no-guard avg: ${(dmgNoGuard / nGuard).toFixed(1)}   with-guard avg: ${(dmgGuard / nGuard).toFixed(1)}  [guard should be lower]`);
console.log(`guard beat the strike (attacker took counter dmg): ${((counterHits / nGuard) * 100).toFixed(1)}%`);
console.log(`AI counters strike->guard: ${((aiCounter / nAi) * 100).toFixed(1)}%  [target ~70%]`);