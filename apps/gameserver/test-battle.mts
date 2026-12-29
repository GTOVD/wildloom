// Run from apps/gameserver: node --import tsx --test test-battle.mts
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ACTIONS, DAZE_MULT, ELEMENTS, MAX_TALENT_TOTAL, ONSHOT_CAP, OVERTIME_TURN,
  MEND_FRAC, POISON_FRAC, STATUS_FAMILY, activeOf, aiChooseAction, buildTeam, createBattle, maxHpFor,
  applyReplacement, defaultReplacementIndex, legalSwitchTarget, needsReplacement, previewOf, previewResponses, refStat, resolveStrike, resolveTurn, sanitizeSide, snapshotSide, typeMultiplier,
  type Action, type BattleState, type Creature, type Element,
} from "./src/arcadeBattle.js";
import { pulseArea } from "./src/arcadePhysics.js";
import {
  COUNTER_EFFECTS, COUNTERS, createCounterBattle, lintCounters, type CounterEntry,
} from "./src/counters.js";

function creature(name: string, element: Element = "Ember", level = 5): Creature {
  const ref = refStat(level);
  return {
    ...buildTeam(17, "identity", level, [name], 1)[0]!,
    element, statusFamily: STATUS_FAMILY[element], hp: maxHpFor(level), maxHp: maxHpFor(level),
    atk: ref, def: ref, spAtk: ref, spDef: ref, guardType: "physical",
  };
}

const duel = (a: Element = "Ember", b: Element = "Ember") =>
  createBattle(11, "A", [creature("One", a)], "B", [creature("Two", b)]);
const strike = (b: BattleState, action: Action = "strike") =>
  resolveStrike(snapshotSide(b.p1), b.p2, action, snapshotSide(b.p2));

test("stable identities; exact five-way budgets and centered, bounded marginals", () => {
  const keys = ["hp", "atk", "def", "spAtk", "spDef"] as const;
  const hist = keys.map(() => Array<number>(9).fill(0));
  for (let seed = 0; seed < 8192; seed++) {
    const build = (level: number) => buildTeam(seed, "identity", level, ["I"], 1)[0]!;
    const c = build(1);
    for (const peer of [c, build(100)]) {
      assert.deepEqual(peer.talents, c.talents);
      assert.equal(peer.guardType, c.guardType);
      assert.equal(peer.element, c.element);
      assert.equal(peer.hp, peer.maxHp);
      assert.equal(Object.values(peer.talents).reduce((a, b) => a + b, 0), MAX_TALENT_TOTAL);
      assert.equal(peer.maxHp + peer.atk + peer.def + peer.spAtk + peer.spDef,
        maxHpFor(peer.level) + 4 * refStat(peer.level));
    }
    keys.forEach((k, i) => {
      const t = c.talents[k]!;
      assert.ok(Number.isInteger(t) && t >= 0 && t <= 8);
      assert.equal(c[k], (k === "hp" ? maxHpFor(1) : refStat(1)) + t - 4);
      hist[i]![t]!++;
    });
  }
  for (const h of hist) {
    [1, 8, 28, 56, 70, 56, 28, 8, 1].forEach((weight, i) =>
      assert.ok(Math.abs(h[i]! / 8192 - weight / 256) < 0.02));
  }
});

test("each chart row is reciprocal with 3 wins, 3 losses, 3 neutral peers and self", () => {
  for (const a of ELEMENTS) {
    const row = ELEMENTS.filter(b => a !== b).map(b => {
      const m = typeMultiplier(a, b);
      assert.ok(Math.abs(m * typeMultiplier(b, a) - 1) < 1e-12);
      assert.ok(strike(duel(a, b)).lines.join(" ").includes("×"));
      return Math.sign(m - 1);
    });
    assert.equal(typeMultiplier(a, a), 1);
    for (const n of [-1, 0, 1]) assert.equal(row.filter(m => m === n).length, 3);
  }
  assert.ok(typeMultiplier("Tide", "Ember") > 1);
});

test("pulse integral agrees with independent quadrature; defense lowers live damage", () => {
  for (const k of [0, 1e-10, 0.4, 1, 3]) {
    let area = 0;
    for (let i = 0; i < 10000; i++) area += Math.exp(-k * (i + 0.5) / 10000) / 10000;
    assert.ok(Math.abs(pulseArea(k) - area) < 1e-8);
  }
  for (const level of [1, 5, 25, 100]) {
    const b = createBattle(0, "A", [creature("a", "Bloom", level)], "B", [creature("b", "Bloom", level)]);
    const target = activeOf(b, "p2");
    const before = strike(b).damage;
    assert.ok(before / target.maxHp > 0.23 && before / target.maxHp < 0.33);
    target.def++;
    assert.ok(strike(b).damage < before);
  }
});

test("both attacks are planned before effects; doubles KO, replacements and terminal calls", () => {
  for (const reserves of [true, false]) {
    const b = duel("Volt", "Tide");
    const copy = structuredClone(b);
    strike(b);
    assert.deepEqual(b, copy);
    for (const side of [b.p1, b.p2]) {
      side.team[0]!.hp = 1;
      side.boosts = 2;
      if (reserves) side.team.push(creature("Next"));
    }
    resolveTurn(b, "strike", "strike");
    assert.equal(b.result, reserves ? null : "draw");
    for (const side of [b.p1, b.p2]) {
      assert.equal(side.team[0]!.hp, 0);
      if (reserves) {
        assert.equal(side.activeIndex, 1);
        assert.equal(side.boosts, 0);
        assert.equal(side.lastAction, null);
      }
    }
    if (!reserves) {
      const ended = structuredClone(b);
      resolveTurn(b, "strike", "guard");
      assert.deepEqual(b, ended);
    }
  }
});

test("Poison and Mend both wait until next turn; Mend heals its owner and cannot revive", () => {
  const b = duel("Ember", "Frost");
  const a = activeOf(b, "p1");
  const d = activeOf(b, "p2");
  d.element = "Tide"; // unresisted poison; retain Mend to test simultaneous delivery
  const hit = Math.round(strike(b).damage);
  resolveTurn(b, "strike", "strike");
  assert.equal(d.hp, d.maxHp - hit);
  assert.deepEqual(d.statuses.find(s => s.kind === "poison"), { kind: "poison", stacks: 1, turnsLeft: 3 });
  assert.deepEqual(a.statuses, []);
  assert.ok(d.statuses.some(s => s.kind === "mend"));
  const m = duel("Frost", "Ember");
  const self = activeOf(m, "p1");
  self.hp = 20;
  resolveTurn(m, "strike", "setup");
  assert.equal(self.hp, 20);
  assert.equal(self.statuses[0]?.kind, "mend");
  assert.deepEqual(activeOf(m, "p2").statuses, []);
  resolveTurn(m, "guard", "guard");
  assert.equal(self.hp, 20 + Math.round(MEND_FRAC * self.maxHp));
  self.hp = 1;
  resolveTurn(m, "setup", "strike");
  assert.equal(self.hp, 0);
  assert.equal(m.result, "p2");
});

test("Daze acts only next turn, Sap stacks and refreshes, Seal cannot repeat Guard", () => {
  const b = duel("Volt", "Tide");
  const d = activeOf(b, "p2");
  const before = resolveStrike(snapshotSide(b.p2), b.p1, "strike", snapshotSide(b.p1));
  resolveTurn(b, "strike", "strike");
  assert.equal(activeOf(b, "p1").hp, 50 - Math.round(before.damage));
  assert.equal(snapshotSide(b.p2).dazed, true);
  assert.equal(resolveStrike(snapshotSide(b.p2), b.p1, "strike", snapshotSide(b.p1)).A, before.A * DAZE_MULT);
  resolveTurn(b, "setup", "strike");
  assert.equal(snapshotSide(b.p2).dazed, false);
  assert.deepEqual(activeOf(b, "p1").statuses, [{ kind: "sap", stacks: 2, turnsLeft: 2 }]);
  d.statuses = [{ kind: "seal", stacks: 1, turnsLeft: 1 }];
  b.p2.lastAction = "guard";
  resolveTurn(b, "guard", "guard");
  assert.notEqual(b.p2.lastAction, "guard");
});

test("guard cannot amplify damage, weakens on repetition and Ward stops status", () => {
  const b = duel();
  const d = activeOf(b, "p2");
  assert.ok(strike(b, "guard").counter > 0);
  for (const type of ["physical", "special", "ward"] as const) {
    d.guardType = type;
    let last = 0;
    for (let streak = 0; streak < 12; streak++) {
      b.p2.guardStreak = streak;
      const g = strike(b, "guard");
      assert.ok(g.damage >= last && g.damage <= strike(b).damage);
      if (type === "ward") assert.equal(g.statusLand, false);
      last = g.damage;
    }
    assert.ok(last > 0);
  }
  resolveTurn(b, "guard", "setup");
  assert.equal(b.p2.guardStreak, 0);
  assert.equal(b.p2.boosts, 1);
  resolveTurn(b, "strike", "setup");
  assert.equal(b.p2.boosts, 1);
});

test("elemental hits use special defense; resistance and a full block prevent status", () => {
  const b = duel("Ember", "Stone");
  const a = activeOf(b, "p1");
  const d = activeOf(b, "p2");
  a.spAtk++;
  assert.equal(previewOf(b.p1)[0]!.channel, "elemental");
  const hit = strike(b);
  assert.equal(hit.statusLand, false);
  d.def++;
  assert.equal(strike(b).damage, hit.damage);
  d.spDef++;
  assert.ok(strike(b).damage < hit.damage);
  d.element = "Ember";
  d.guardType = "special";
  assert.equal(strike(b).statusLand, true);
  assert.equal(strike(b, "guard").damage, 0);
  assert.equal(strike(b, "guard").statusLand, false);
  resolveTurn(b, "strike", "guard");
  assert.deepEqual(d.statuses, []);
  assert.equal(b.p2.guardStreak, 1);
  assert.ok(strike(b, "guard").damage > 0);
});

test("switch exposes incoming creature; previews are detached and reflect live status", () => {
  const b = duel();
  b.p2.team.push(creature("Incoming"));
  b.p2.boosts = 2;
  b.p2.guardStreak = 2;
  const before = previewOf(b.p2);
  assert.equal(before[0]!.boosts, 2);
  assert.equal(before[0]!.guardStreak, 2);
  assert.equal(before[1]!.boosts, 0);
  resolveTurn(b, "strike", "switch");
  assert.equal(b.p2.team[0]!.hp, 50);
  const d = activeOf(b, "p2");
  assert.ok(d.hp < d.maxHp);
  const view = previewOf(b.p2)[1]!;
  assert.equal(view.channel, "physical");
  assert.equal(view.statusFamily, "poison");
  assert.equal(view.guardStreak, 0);
  assert.equal(view.boosts, 0);
  assert.deepEqual(view.statuses, d.statuses);
  assert.deepEqual(before[1]!.statuses, []);
  for (let i = 0; i < 3; i++) resolveTurn(b, "guard", "guard");
  assert.equal(d.hp, Number(view.hp) - 3 * Math.round(POISON_FRAC * d.maxHp));
  assert.deepEqual(d.statuses, []);
  assert.deepEqual(view.statuses, [{ kind: "poison", stacks: 1, turnsLeft: 3 }]);
});

test("integer damage cap includes overtime and poison; all stall policies terminate", () => {
  const b = duel();
  b.turn = OVERTIME_TURN;
  b.p1.boosts = 99;
  const d = activeOf(b, "p2");
  d.maxHp = d.hp = 51;
  d.statuses.push({ kind: "poison", stacks: 2, turnsLeft: 1 });
  resolveTurn(b, "strike", "setup");
  assert.equal(d.hp, 51 - Math.floor(51 * ONSHOT_CAP));
  for (const act of ["guard", "setup", "switch"] as const) {
    const team = () => buildTeam(5, "same", 5, ["A", "B", "C"], 3);
    const stall = createBattle(0, "A", team(), "B", team());
    while (!stall.over && stall.turn < OVERTIME_TURN + 12) resolveTurn(stall, act, act);
    assert.equal(stall.result, "draw");
  }
});

test("replays and mirrored turns agree under all action pairs", () => {
  const game = (a: string, b: string) => createBattle(19, a, buildTeam(19, a, 5, [a], 3), b, buildTeam(19, b, 5, [b], 3));
  const b = game("A", "B");
  const mirror = game("B", "A");
  for (const a of ACTIONS) for (const d of ACTIONS) {
    resolveTurn(b, a, d);
    resolveTurn(mirror, d, a);
    assert.deepEqual(b.p1, mirror.p2);
    assert.deepEqual(b.p2, mirror.p1);
  }
  while (!b.over && b.turn < 65) resolveTurn(b, aiChooseAction(b, "p1"), aiChooseAction(b, "p2"));
  assert.ok(b.over);
  const replay = game("A", "B");
  for (const [a, d] of b.actionLog) resolveTurn(replay, a, d);
  assert.deepEqual(b, replay);
});

test("omitted battle rules still apply statuses; statuses:false disables them only", () => {
  const make = (rules?: { statuses?: boolean }) =>
    createBattle(11, "A", [creature("One", "Ember")], "B", [creature("Two", "Tide")], rules);

  const omitted = make();
  const explicitOn = make({ statuses: true });
  assert.equal(omitted.rules.statuses, true);
  assert.equal(explicitOn.rules.statuses, true);
  resolveTurn(omitted, "strike", "setup");
  resolveTurn(explicitOn, "strike", "setup");
  assert.ok(activeOf(omitted, "p2").statuses.some(s => s.kind === "poison"));
  assert.deepEqual(activeOf(omitted, "p2").statuses, activeOf(explicitOn, "p2").statuses);
  assert.equal(activeOf(omitted, "p2").hp, activeOf(explicitOn, "p2").hp);

  const poisoned = activeOf(omitted, "p2");
  const afterHit = poisoned.hp;
  resolveTurn(omitted, "guard", "guard");
  assert.equal(poisoned.hp, afterHit - Math.round(POISON_FRAC * poisoned.maxHp));

  const off = make({ statuses: false });
  assert.equal(off.rules.statuses, false);
  const target = activeOf(off, "p2");
  const before = target.hp;
  resolveTurn(off, "strike", "setup");
  assert.ok(target.hp < before);
  assert.deepEqual(activeOf(off, "p1").statuses, []);
  assert.deepEqual(target.statuses, []);
  const afterStrike = target.hp;
  resolveTurn(off, "guard", "guard");
  assert.equal(target.hp, afterStrike);
});

test("preview HP matches resolveTurn for 100 deterministic examples", () => {
  const forecasts: Action[] = ["strike", "guard", "setup"];
  let checked = 0;
  for (let i = 0; checked < 100; i++) {
    const seed = 1000 + i * 17;
    const level = [5, 12, 25, 40][i % 4]!;
    const battle = createBattle(
      seed,
      "A",
      buildTeam(seed, "preview-a", level, ["A1", "A2", "A3"], 1 + (i % 3)),
      "B",
      buildTeam(seed + 3, "preview-b", level, ["B1", "B2", "B3"], 1 + ((i + 1) % 3)),
    );
    const warmup = i % 5;
    for (let t = 0; t < warmup && !battle.over; t++) {
      const a = ACTIONS[(seed + t) % 3]!;
      const d = ACTIONS[(seed + t * 2 + 1) % 3]!;
      resolveTurn(battle, a, d);
    }
    if (battle.over) continue;
    if (i % 7 === 0) battle.p2.guardStreak = 1 + (i % 4);
    if (i % 11 === 0) battle.turn = 40;
    const before = structuredClone(battle);
    const myAction = forecasts[i % 3]!;
    const seat = i % 2 === 0 ? "p1" : "p2";
    const mine = sanitizeSide(seat === "p1" ? battle.p1 : battle.p2);
    const theirs = sanitizeSide(seat === "p1" ? battle.p2 : battle.p1);
    const preview = previewResponses(mine, theirs, myAction, {
      statuses: battle.rules.statuses !== false,
      turn: battle.turn,
    });
    assert.deepEqual(battle, before);
    assert.equal(preview.length, 3);
    assert.deepEqual(preview.map(row => row.response), forecasts);
    for (const row of preview) {
      const clone = structuredClone(before);
      const outcome = seat === "p1"
        ? resolveTurn(clone, myAction, row.response)
        : resolveTurn(clone, row.response, myAction);
      const myHp = seat === "p1" ? outcome.p1Hp : outcome.p2Hp;
      const theirHp = seat === "p1" ? outcome.p2Hp : outcome.p1Hp;
      assert.equal(row.myHp, myHp);
      assert.equal(row.theirHp, theirHp);
      assert.equal(row.myHp, Math.round(row.myHp));
      assert.equal(row.theirHp, Math.round(row.theirHp));
      assert.equal(row.damage, Math.round(row.damage));
      assert.equal(row.counter, Math.round(row.counter));
      assert.equal(row.incoming, Math.round(row.incoming));
      if (row.response === "guard") {
        assert.equal(row.guardStreak, (seat === "p1" ? before.p2 : before.p1).guardStreak);
      }
    }
    const open = previewResponses(sanitizeSide(battle.p1), sanitizeSide(battle.p2), "strike", { turn: battle.turn });
    const braced = open.find(row => row.response === "guard")!;
    const raw = open.find(row => row.response === "setup")!;
    assert.ok(braced.damage <= raw.damage);
    checked++;
  }
  assert.equal(checked, 100);
});

const replayCounter = (entry: CounterEntry) => {
  const battle = createCounterBattle(entry);
  const outcomes = entry.sequence.turns.map(([a, d]) => resolveTurn(battle, a, d));
  return { battle, outcomes };
};

test("counter registry lists a reachable answer for every action and status", () => {
  lintCounters();
  assert.deepEqual(COUNTERS.map(entry => entry.effect), [...COUNTER_EFFECTS]);
  for (const entry of COUNTERS) {
    assert.ok(ACTIONS.includes(entry.answer));
    assert.ok(entry.timing.length > 0);
    assert.equal(entry.turnPrice, 1);
    assert.ok(entry.sequence.turns.length > 0);
    const asked = entry.sequence.turns[entry.answerTurn]!;
    assert.equal(entry.answerSide === "p1" ? asked[0] : asked[1], entry.answer);
  }
});

test("counter registry fails if an effect lacks a reachable answer or cites a nonexistent action", () => {
  assert.throws(
    () => lintCounters(COUNTERS.filter(entry => entry.effect !== "daze")),
    /effect daze lacks a reachable answer/,
  );
  const unknown = COUNTERS.map(entry =>
    entry.effect === "strike" ? { ...entry, answer: "heal" as Action } : entry);
  assert.throws(() => lintCounters(unknown), /cites a nonexistent action: heal/);
  const cited = COUNTERS.map(entry =>
    entry.effect === "setup"
      ? { ...entry, sequence: { ...entry.sequence, turns: [["strike", "wait" as Action]] } }
      : entry);
  assert.throws(() => lintCounters(cited), /cites a nonexistent action: wait/);
  const stranded = COUNTERS.map(entry =>
    entry.effect === "poison"
      ? { ...entry, sequence: { ...entry.sequence, p2: [{ name: "Two", element: "Tide" as const }] } }
      : entry);
  assert.throws(() => lintCounters(stranded), /effect poison lacks a reachable answer/);
});

test("each counter claim is witnessed by replaying its sequence", () => {
  for (const entry of COUNTERS) {
    const { battle, outcomes } = replayCounter(entry);
    const last = outcomes[outcomes.length - 1]!;
    assert.equal(last.turn, entry.sequence.turns.length);

    if (entry.effect === "strike") {
      const open = createCounterBattle(entry);
      for (const [a, d] of entry.sequence.baseline!) resolveTurn(open, a, d);
      assert.ok(activeOf(battle, "p2").hp > activeOf(open, "p2").hp);
      assert.equal(battle.p2.lastAction, "guard");
    } else if (entry.effect === "guard") {
      assert.equal(battle.p1.boosts, 1);
      assert.equal(battle.p1.lastAction, "setup");
    } else if (entry.effect === "setup") {
      assert.equal(battle.p2.boosts, 0);
      assert.ok(outcomes[0]!.lines.some(line => line.includes("interrupts")));
    } else if (entry.effect === "switch") {
      assert.equal(battle.p2.activeIndex, 1);
      assert.equal(battle.p2.team[0]!.hp, battle.p2.team[0]!.maxHp);
      assert.ok(activeOf(battle, "p2").hp < activeOf(battle, "p2").maxHp);
      assert.equal(battle.p1.lastAction, "strike");
    } else if (entry.effect === "poison") {
      const bench = battle.p2.team[0]!;
      assert.equal(battle.p2.activeIndex, 1);
      assert.ok(bench.statuses.some(status => status.kind === "poison"));
      assert.deepEqual(activeOf(battle, "p2").statuses, []);
      const paused = createCounterBattle(entry);
      resolveTurn(paused, "strike", "setup");
      resolveTurn(paused, "guard", "switch");
      const hp = paused.p2.team[0]!.hp;
      const left = paused.p2.team[0]!.statuses.find(status => status.kind === "poison")!.turnsLeft;
      resolveTurn(paused, "guard", "guard");
      assert.equal(paused.p2.team[0]!.hp, hp);
      assert.equal(paused.p2.team[0]!.statuses.find(status => status.kind === "poison")!.turnsLeft, left);
    } else if (entry.effect === "daze") {
      assert.equal(battle.p2.activeIndex, 1);
      assert.equal(snapshotSide(battle.p2).dazed, false);
      assert.ok(battle.p2.team[0]!.statuses.some(status => status.kind === "daze"));
    } else if (entry.effect === "sap") {
      assert.equal(battle.p2.activeIndex, 1);
      assert.deepEqual(activeOf(battle, "p2").statuses, []);
      assert.ok(battle.p2.team[0]!.statuses.some(status => status.kind === "sap"));
    } else if (entry.effect === "seal") {
      const sealed = createCounterBattle(entry);
      resolveTurn(sealed, "strike", "strike");
      assert.ok(activeOf(sealed, "p2").statuses.some(status => status.kind === "seal"));
      assert.equal(sealed.p2.lastAction, "strike");
      const answered = resolveTurn(sealed, "setup", "guard");
      assert.equal(sealed.p2.lastAction, "guard");
      assert.equal(answered.lines.some(line => line.includes("seal locks")), false);
    } else if (entry.effect === "mend") {
      const open = createCounterBattle(entry);
      for (const [a, d] of entry.sequence.baseline!) resolveTurn(open, a, d);
      assert.deepEqual(activeOf(battle, "p1").statuses, []);
      assert.ok(activeOf(open, "p1").statuses.some(status => status.kind === "mend"));
      assert.equal(battle.p2.lastAction, "guard");
    } else {
      assert.fail(`no witness check for ${entry.effect}`);
    }
  }
});

const trio = (side: string) => [creature(`${side}1`), creature(`${side}2`), creature(`${side}3`)];

test("directed switch validates live bench, resets boosts, and the incoming target takes the hit", () => {
  const b = createBattle(11, "A", [creature("One")], "B", trio("B"));
  b.p2.boosts = 3;
  b.p2.guardStreak = 2;
  assert.equal(legalSwitchTarget(b.p2, 2), true);
  assert.equal(legalSwitchTarget(b.p2, 0), false);
  assert.equal(legalSwitchTarget(b.p2, 9), false);
  b.p2.team[1]!.hp = 0;
  assert.equal(legalSwitchTarget(b.p2, 1), false);
  const kept = b.p2.team[0]!.hp;
  resolveTurn(b, "strike", { move: "switch", target: 2 });
  assert.equal(b.p2.activeIndex, 2);
  assert.equal(b.p2.team[0]!.hp, kept);
  assert.equal(b.p2.team[1]!.hp, 0);
  assert.ok(b.p2.team[2]!.hp < b.p2.team[2]!.maxHp);
  assert.equal(b.p2.boosts, 0);
  assert.equal(b.p2.guardStreak, 0);
  assert.deepEqual(b.actionLog[0], ["strike", { move: "switch", target: 2 }]);
  const replay = createBattle(11, "A", [creature("One")], "B", trio("B"));
  replay.p2.boosts = 3;
  replay.p2.guardStreak = 2;
  replay.p2.team[1]!.hp = 0;
  resolveTurn(replay, "strike", { move: "switch", target: 2 });
  assert.deepEqual(b.p2, replay.p2);
});

test("illegal directed switch targets default to guard; omitted target still takes the next living ally", () => {
  const illegal = createBattle(11, "A", [creature("One")], "B", trio("B"));
  illegal.p2.team[1]!.hp = 0;
  resolveTurn(illegal, "guard", { move: "switch", target: 0 });
  assert.equal(illegal.p2.activeIndex, 0);
  assert.equal(illegal.p2.lastAction, "guard");
  resolveTurn(illegal, "guard", { move: "switch", target: 1 });
  assert.equal(illegal.p2.activeIndex, 0);
  resolveTurn(illegal, "guard", { move: "switch", target: 8 });
  assert.equal(illegal.p2.activeIndex, 0);

  const auto = createBattle(11, "A", [creature("One")], "B", trio("B"));
  auto.p2.team[1]!.hp = 0;
  auto.p2.boosts = 2;
  resolveTurn(auto, "strike", "switch");
  assert.equal(auto.p2.activeIndex, 2);
  assert.equal(auto.p2.boosts, 0);
  assert.ok(auto.p2.team[2]!.hp < auto.p2.team[2]!.maxHp);
  assert.deepEqual(auto.actionLog[0], ["strike", "switch"]);
});

test("simultaneous KO replacements skip fainted bench and send a living ally", () => {
  const b = createBattle(11, "A", trio("A"), "B", trio("B"));
  b.p1.team[0]!.hp = 1;
  b.p2.team[0]!.hp = 1;
  b.p1.team[1]!.hp = 0;
  b.p2.team[1]!.hp = 0;
  resolveTurn(b, "strike", "strike");
  assert.equal(b.p1.team[0]!.hp, 0);
  assert.equal(b.p2.team[0]!.hp, 0);
  assert.equal(b.p1.activeIndex, 2);
  assert.equal(b.p2.activeIndex, 2);
  assert.ok(b.p1.team[2]!.hp > 0);
  assert.ok(b.p2.team[2]!.hp > 0);
  assert.equal(b.over, false);
});

test("held KO replacements wait for a chosen living bench ally", () => {
  const b = createBattle(11, "A", trio("A"), "B", trio("B"));
  b.p1.team[0]!.hp = 1;
  resolveTurn(b, "strike", "strike", { autoReplace: false });
  assert.equal(b.p1.team[0]!.hp, 0);
  assert.equal(b.p1.activeIndex, 0);
  assert.equal(needsReplacement(b.p1), true);
  assert.equal(defaultReplacementIndex(b.p1), 1);
  assert.equal(applyReplacement(b.p1, 2), true);
  assert.equal(b.p1.activeIndex, 2);
  assert.equal(b.p1.boosts, 0);
  assert.equal(needsReplacement(b.p1), false);
  assert.equal(b.over, false);
});

test("simultaneous held KOs accept independent send-ins without deadlock", () => {
  const b = createBattle(11, "A", trio("A"), "B", trio("B"));
  b.p1.team[0]!.hp = 1;
  b.p2.team[0]!.hp = 1;
  resolveTurn(b, "strike", "strike", { autoReplace: false });
  assert.equal(b.p1.activeIndex, 0);
  assert.equal(b.p2.activeIndex, 0);
  assert.equal(needsReplacement(b.p1), true);
  assert.equal(needsReplacement(b.p2), true);
  assert.equal(applyReplacement(b.p1, 2), true);
  assert.equal(applyReplacement(b.p2, 1), true);
  assert.equal(b.p1.activeIndex, 2);
  assert.equal(b.p2.activeIndex, 1);
  assert.equal(b.over, false);
});
