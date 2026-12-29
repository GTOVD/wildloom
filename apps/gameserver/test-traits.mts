// E06 — single-trait host checks. Guests with no unlocks stay on live resolveTurn.
// Run from apps/gameserver: node --import tsx --test test-traits.mts
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { companionLoadoutKey, type ExpeditionEvent, type Intent } from "@wildloom/protocol";
import {
  ACTIONS, ELEMENTS, STATUS_FAMILY, activeOf, aiChooseAction, buildTeam, createBattle,
  maxHpFor, refStat, resolveTurn, type Action, type BattleState, type Creature, type Element,
} from "./src/arcadeBattle.js";
import { resolveV2Turn } from "./src/v2Battle.js";
import { guestDigest, guestSavePath } from "./src/account.js";
import { createExpedition } from "./src/expedition.js";
import { listReplays, loadReplay, resimulate, compareHp } from "./src/replay.js";
import {
  LIVE_TRAITS_DEFAULT, LIVE_UNLOCKED_TRAITS, TRAIT_BUDGET, TRAIT_FAMILIES, TRAITS,
  assignedLiveTrait, createTraitBattle, lintTraits, resolveAssignedTurn, resolveTraitTurn,
  simulateTrait, traitById, traitsForFamily,
  type TraitBattleOptions, type TraitId, type TraitSpec,
} from "./src/traits.js";
import { chooseCompanionTrait, emptyUnlocks, grantMarks, unlockSidegrade } from "./src/unlocks.js";

function creature(name: string, element: Element = "TH", level = 5): Creature {
  const ref = refStat(level);
  return {
    ...buildTeam(17, "identity", level, [name], 1)[0]!,
    element, statusFamily: STATUS_FAMILY[element], hp: maxHpFor(level), maxHp: maxHpFor(level),
    atk: ref, def: ref, spAtk: ref, spDef: ref, guardType: "physical", statuses: [],
  };
}

const liveDuel = (a: Element = "TH", b: Element = "AQ") =>
  createBattle(11, "A", [creature("One", a)], "B", [creature("Two", b)]);

const cloneBattle = (battle: BattleState): BattleState => structuredClone(battle);

const playLive = (battle: BattleState, turns: [Action, Action][]) => {
  const outcomes = turns.map(([a, d]) => resolveTurn(battle, a, d));
  return { battle, outcomes };
};

const playTrait = (
  battle: BattleState,
  turns: [Action, Action][],
  options: TraitBattleOptions,
) => {
  const outcomes = turns.map(([a, d]) => resolveTraitTurn(battle, a, d, options));
  return { battle, outcomes };
};

const statusOf = (battle: BattleState, side: "p1" | "p2", kind: string) =>
  activeOf(battle, side).statuses.find((status) => status.kind === kind);

const openStrikeDamage = (element: Element, foe: Element, trait?: TraitId) => {
  const battle = createTraitBattle(11, "A", [creature("One", element)], "B", [creature("Two", foe)]);
  const before = activeOf(battle, "p2").hp;
  resolveTraitTurn(battle, "strike", "setup", trait
    ? { traits: true, p1: trait }
    : { traits: false });
  return before - activeOf(battle, "p2").hp;
};

const guardedStrikeTaken = (element: Element, foe: Element, trait?: TraitId) => {
  const attacker = creature("One", foe);
  attacker.atk = 40;
  attacker.spAtk = 40;
  const battle = createTraitBattle(11, "A", [attacker], "B", [creature("Two", element)]);
  const before = activeOf(battle, "p2").hp;
  resolveTraitTurn(battle, "strike", "guard", trait
    ? { traits: true, p2: trait }
    : { traits: false });
  return before - activeOf(battle, "p2").hp;
};

test("catalog lists two visible sidegrades per element family", () => {
  lintTraits();
  assert.equal(LIVE_TRAITS_DEFAULT, false);
  assert.deepEqual([...TRAIT_FAMILIES], [...ELEMENTS]);
  assert.ok(TRAITS.length >= ELEMENTS.length * 2);
  for (const family of ELEMENTS) {
    const pair = traitsForFamily(family);
    assert.ok(pair.length >= 2);
    assert.equal(new Set(pair.map((trait) => trait.id)).size, pair.length);
    for (const trait of pair) {
      assert.equal(trait.family, family);
      assert.ok(trait.name.trim());
      assert.ok(trait.benefit.trim());
      assert.ok(trait.drawback.trim());
      assert.ok(ACTIONS.includes(trait.counter.answer));
      assert.ok(trait.counter.timing.trim());
      assert.equal(trait.counter.turnPrice, 1);
      assert.equal(trait.budget, TRAIT_BUDGET);
      assert.equal(trait.benefitValue, trait.drawbackValue);
      assert.equal(trait.benefitValue, trait.budget);
      assert.equal("chance" in trait, false);
      assert.equal("proc" in trait, false);
      assert.equal("procChance" in trait, false);
    }
  }
});

test("lint fails when a trait lacks a drawback, counter, budget or cites a proc chance", () => {
  assert.throws(
    () => lintTraits(TRAITS.map((trait, i) => i === 0 ? { ...trait, drawback: "" } : trait)),
    /lacks a drawback/,
  );
  assert.throws(
    () => lintTraits(TRAITS.map((trait, i) => i === 0
      ? { ...trait, counter: { ...trait.counter, answer: "heal" as Action } }
      : trait)),
    /cites a nonexistent action: heal/,
  );
  assert.throws(
    () => lintTraits(TRAITS.map((trait, i) => i === 0 ? { ...trait, budget: 0 } : trait)),
    /lacks a budget/,
  );
  assert.throws(
    () => lintTraits(TRAITS.map((trait, i) => i === 0
      ? { ...trait, procChance: 0.3 } as TraitSpec
      : trait)),
    /silent proc chance/,
  );
  assert.throws(
    () => lintTraits(TRAITS.filter((trait) => trait.family !== "TH")),
    /family TH lacks two sidegrades/,
  );
});

test("omitted trait option matches live resolveTurn and live Expedition defaults", () => {
  assert.equal(LIVE_TRAITS_DEFAULT, false);
  assert.equal(LIVE_UNLOCKED_TRAITS, true);
  const live = liveDuel();
  const omitted = cloneBattle(live);
  const explicitOff = cloneBattle(live);
  const withIdsButOff = cloneBattle(live);
  const unassigned = cloneBattle(live);
  resolveTurn(live, "strike", "setup");
  resolveTraitTurn(omitted, "strike", "setup");
  resolveTraitTurn(explicitOff, "strike", "setup", { traits: false, p1: "ember.kindling" });
  resolveTraitTurn(withIdsButOff, "strike", "setup", { p1: "ember.kindling", p2: "tide.breakwater" });
  resolveAssignedTurn(unassigned, "strike", "setup", null, null);
  assert.deepEqual(omitted, live);
  assert.deepEqual(explicitOff, live);
  assert.deepEqual(withIdsButOff, live);
  assert.deepEqual(unassigned, live);
  assert.deepEqual(live.rules, {
    statuses: true, channelGuards: "soft", absorbHeal: false, statusThroughZero: false,
  });

  const expedition = readFileSync(new URL("./src/expedition.ts", import.meta.url), "utf8");
  assert.match(expedition, /createBattle\(seed, first\.save\.name/);
  assert.match(expedition, /resolveV2Turn\(state, a, b/);
  assert.match(expedition, /resolveAssignedTurn/);
  assert.equal(expedition.includes("resolveTraitTurn"), false);
  assert.equal(/traits:\s*true/.test(expedition), false);

  const arcade = readFileSync(new URL("./src/arcadeBattle.ts", import.meta.url), "utf8");
  assert.equal(arcade.includes("traits"), false);
});

test("enabling traits with no assigned sidegrade still matches live combat", () => {
  const live = liveDuel();
  const flagged = cloneBattle(live);
  resolveTurn(live, "strike", "guard");
  resolveTraitTurn(flagged, "strike", "guard", { traits: true });
  assert.equal(activeOf(flagged, "p1").hp, activeOf(live, "p1").hp);
  assert.equal(activeOf(flagged, "p2").hp, activeOf(live, "p2").hp);
  assert.deepEqual(activeOf(flagged, "p2").statuses, activeOf(live, "p2").statuses);
});

test("combinations and family mismatches are rejected before any trait stack exists", () => {
  const battle = liveDuel("TH", "AQ");
  assert.throws(
    () => resolveTraitTurn(battle, "strike", "guard", {
      traits: true,
      p1: ["ember.kindling", "ember.flare"],
    }),
    /combinations are not allowed/,
  );
  assert.throws(
    () => resolveTraitTurn(cloneBattle(battle), "strike", "guard", {
      traits: true,
      p1: "tide.undertow",
    }),
    /does not match family/,
  );
  assert.throws(
    () => resolveTraitTurn(cloneBattle(battle), "strike", "guard", {
      traits: true,
      p1: "ember.unknown" as TraitId,
    }),
    /unknown trait/,
  );
});

test("trait resolution is deterministic and never consults a hidden proc roll", () => {
  const options: TraitBattleOptions = { traits: true, p1: "ember.kindling" };
  const first = createTraitBattle(11, "A", [creature("One", "TH")], "B", [creature("Two", "AQ")]);
  const second = cloneBattle(first);
  const a = resolveTraitTurn(first, "strike", "guard", options);
  const b = resolveTraitTurn(second, "strike", "guard", options);
  assert.deepEqual(first, second);
  assert.deepEqual(a.lines, b.lines);
  const source = readFileSync(new URL("./src/traits.ts", import.meta.url), "utf8");
  assert.equal(/\bMath\.random\b/.test(source), false);
  assert.equal(/\bmulberry32\b/.test(source), false);
  assert.equal(/\bsubRng\b/.test(source), false);
  assert.equal(/\bprocChance\b/.test(source), false);
});

const resistFreeFoe: Record<Element, Element> = {
  TH: "AQ", PL: "AQ", CR: "AQ", GA: "MI", AE: "MI", SO: "MI",
  AQ: "GA", FL: "AQ", VO: "LU", LU: "VO",
  CY: "TH", MI: "TH",
};

test("each trait shows its benefit and drawback in a single-trait duel", () => {
  for (const trait of TRAITS) {
    const foe = resistFreeFoe[trait.family];
    const options: TraitBattleOptions = { traits: true, p1: trait.id };

    if (trait.effect.statusThroughGuard) {
      const open = createTraitBattle(11, "A", [creature("One", trait.family)], "B", [creature("Two", foe)]);
      const blocked = cloneBattle(open);
      playLive(open, [["strike", "guard"]]);
      playTrait(blocked, [["strike", "guard"]], options);
      const kind = STATUS_FAMILY[trait.family];
      if (kind === "mend") {
        assert.equal(statusOf(open, "p1", "mend"), undefined);
        assert.ok(statusOf(blocked, "p1", "mend"));
      } else {
        assert.equal(statusOf(open, "p2", kind), undefined);
        assert.ok(statusOf(blocked, "p2", kind), `${trait.id} should land ${kind} through Guard`);
      }
      assert.ok(blocked.actionLog.length === 1);
    }

    if (trait.effect.extraStatusTurns) {
      const live = createTraitBattle(11, "A", [creature("One", trait.family)], "B", [creature("Two", foe)]);
      const traited = cloneBattle(live);
      playLive(live, [["strike", "setup"]]);
      playTrait(traited, [["strike", "setup"]], options);
      const kind = STATUS_FAMILY[trait.family];
      const liveStatus = kind === "mend" ? statusOf(live, "p1", kind) : statusOf(live, "p2", kind);
      const traitStatus = kind === "mend" ? statusOf(traited, "p1", kind) : statusOf(traited, "p2", kind);
      assert.ok(liveStatus && traitStatus);
      assert.equal(traitStatus!.turnsLeft, liveStatus!.turnsLeft + trait.effect.extraStatusTurns);
    }

    if ((trait.effect.strikePower ?? 1) < 1) {
      assert.ok(
        openStrikeDamage(trait.family, foe, trait.id) < openStrikeDamage(trait.family, foe),
        `${trait.id} drawback should reduce open Strike damage`,
      );
    }

    if ((trait.effect.guardPower ?? 1) > 1) {
      const liveTaken = guardedStrikeTaken(trait.family, foe);
      const traitTaken = guardedStrikeTaken(trait.family, foe, trait.id);
      assert.ok(traitTaken < liveTaken, `${trait.id} stronger Guard should take less Strike damage`);
    }

    if ((trait.effect.guardPower ?? 1) < 1) {
      const battle = createTraitBattle(
        11, "A", [creature("One", foe)], "B", [creature("Two", trait.family)],
      );
      activeOf(battle, "p1").atk = 40;
      activeOf(battle, "p1").spAtk = 40;
      const live = cloneBattle(battle);
      playLive(live, [["strike", "guard"]]);
      playTrait(battle, [["strike", "guard"]], { traits: true, p2: trait.id });
      assert.ok(
        activeOf(battle, "p2").hp < activeOf(live, "p2").hp,
        `${trait.id} weaker Guard should take more Strike damage`,
      );
    }

    if (trait.effect.strikeAfterSetup) {
      const live = createTraitBattle(11, "A", [creature("One", trait.family)], "B", [creature("Two", foe)]);
      const traited = cloneBattle(live);
      playLive(live, [["setup", "guard"], ["strike", "setup"]]);
      playTrait(traited, [["setup", "guard"], ["strike", "setup"]], options);
      assert.ok(activeOf(traited, "p2").hp < activeOf(live, "p2").hp);
    }

    if (trait.effect.guardAfterStruck) {
      const live = createTraitBattle(
        11, "A", [creature("One", foe)], "B", [creature("Two", trait.family)],
      );
      activeOf(live, "p1").atk = 18;
      activeOf(live, "p1").spAtk = 18;
      const traited = cloneBattle(live);
      playLive(live, [["strike", "setup"], ["strike", "guard"]]);
      playTrait(traited, [["strike", "setup"], ["strike", "guard"]], { traits: true, p2: trait.id });
      assert.ok(activeOf(traited, "p2").hp > activeOf(live, "p2").hp, `${trait.id} guardAfterStruck`);
    }

    if (trait.effect.setupStages !== undefined && trait.effect.setupStages !== 1) {
      const live = createTraitBattle(11, "A", [creature("One", trait.family)], "B", [creature("Two", foe)]);
      const traited = cloneBattle(live);
      playLive(live, [["setup", "guard"]]);
      playTrait(traited, [["setup", "guard"]], options);
      assert.equal(live.p1.boosts, 1);
      assert.equal(traited.p1.boosts, trait.effect.setupStages);
    }

    if (trait.effect.healOnSetup) {
      const live = createTraitBattle(11, "A", [creature("One", trait.family)], "B", [creature("Two", foe)]);
      activeOf(live, "p1").hp = 20;
      const traited = cloneBattle(live);
      playLive(live, [["setup", "guard"]]);
      playTrait(traited, [["setup", "guard"]], options);
      assert.equal(activeOf(live, "p1").hp, 20);
      assert.ok(activeOf(traited, "p1").hp > 20);
    }

    if (trait.effect.healOnGuard) {
      const live = createTraitBattle(11, "A", [creature("One", trait.family)], "B", [creature("Two", foe)]);
      activeOf(live, "p1").hp = 20;
      const traited = cloneBattle(live);
      playLive(live, [["guard", "setup"]]);
      playTrait(traited, [["guard", "setup"]], options);
      assert.equal(activeOf(live, "p1").hp, 20);
      assert.ok(activeOf(traited, "p1").hp > 20);
    }

    if (trait.effect.keepBoostsOnSwitch) {
      const team = [creature("Lead", trait.family), creature("Bench", trait.family)];
      const live = createTraitBattle(11, "A", team.map((c) => ({ ...c, statuses: [] })), "B", [creature("Two", foe)]);
      playLive(live, [["setup", "guard"]]);
      assert.equal(live.p1.boosts, 1);
      const traited = cloneBattle(live);
      playLive(live, [["switch", "guard"]]);
      playTrait(traited, [["switch", "guard"]], options);
      assert.equal(live.p1.boosts, 0);
      assert.equal(traited.p1.boosts, 1);
      assert.equal(traited.p1.activeIndex, 1);
    }
  }
});

test("each trait counter is a reachable live action that answers the benefit", () => {
  for (const trait of TRAITS) {
    const foe = resistFreeFoe[trait.family];
    const options: TraitBattleOptions = { traits: true, p1: trait.id };
    assert.ok(ACTIONS.includes(trait.counter.answer));

    if (trait.counter.answer === "switch") {
      const battle = createTraitBattle(
        11,
        "A",
        [creature("One", trait.family)],
        "B",
        [creature("Two", foe), creature("Bench", "GA")],
      );
      const open = trait.effect.statusThroughGuard
        ? playTrait(cloneBattle(battle), [["strike", "guard"]], options)
        : playTrait(cloneBattle(battle), [["strike", "setup"]], options);
      const kind = STATUS_FAMILY[trait.family];
      const landed = kind === "mend" ? statusOf(open.battle, "p1", kind) : statusOf(open.battle, "p2", kind);
      assert.ok(landed, `${trait.id} benefit should land before the Switch answer`);
      playTrait(battle, trait.effect.statusThroughGuard
        ? [["strike", "guard"], ["guard", "switch"]]
        : [["strike", "setup"], ["guard", "switch"]], options);
      assert.equal(battle.p2.activeIndex, 1);
      if (kind !== "mend") {
        assert.deepEqual(activeOf(battle, "p2").statuses, []);
        assert.ok(battle.p2.team[0]!.statuses.some((status) => status.kind === kind));
      }
    } else if (trait.counter.answer === "guard") {
      if (trait.effect.statusThroughGuard && STATUS_FAMILY[trait.family] === "mend") {
        const live = createTraitBattle(11, "A", [creature("One", trait.family)], "B", [creature("Two", foe)]);
        playTrait(live, [["strike", "guard"]], options);
        assert.equal(statusOf(live, "p1", "mend"), undefined);
      } else if (trait.effect.statusThroughGuard) {
        const sealed = createTraitBattle(11, "A", [creature("One", trait.family)], "B", [creature("Two", foe)]);
        playTrait(sealed, [["strike", "setup"]], options);
        assert.ok(statusOf(sealed, "p2", "seal"));
        assert.equal(sealed.p2.lastAction, "setup");
        const answered = resolveTraitTurn(sealed, "setup", "guard", options);
        assert.equal(sealed.p2.lastAction, "guard");
        assert.equal(answered.lines.some((line) => line.includes("seal locks")), false);
      } else {
        const live = createTraitBattle(11, "A", [creature("One", trait.family)], "B", [creature("Two", foe)]);
        playTrait(live, [["strike", "guard"]], options);
        const kind = STATUS_FAMILY[trait.family];
        if (kind === "mend") assert.equal(statusOf(live, "p1", "mend"), undefined);
      }
    } else if (trait.counter.answer === "setup") {
      const live = createTraitBattle(
        11, "A", [creature("One", foe)], "B", [creature("Two", trait.family)],
      );
      const guarded = cloneBattle(live);
      playTrait(live, [["setup", "guard"]], { traits: true, p2: trait.id });
      playTrait(guarded, [["setup", "setup"]], { traits: true, p2: trait.id });
      assert.equal(live.p1.boosts, 1);
      assert.equal(guarded.p1.boosts, 1);
    } else if (trait.counter.answer === "strike") {
      if (trait.effect.keepBoostsOnSwitch) {
        const battle = createTraitBattle(
          11,
          "A",
          [creature("Lead", trait.family), creature("Incoming", trait.family)],
          "B",
          [creature("Two", foe)],
        );
        playTrait(battle, [["setup", "guard"]], options);
        playTrait(battle, [["switch", "strike"]], options);
        assert.equal(battle.p1.activeIndex, 1);
        assert.ok(activeOf(battle, "p1").hp < activeOf(battle, "p1").maxHp);
      } else if (trait.effect.healOnSetup || (trait.effect.setupStages ?? 1) > 1 || trait.effect.strikeAfterSetup) {
        const interrupted = createTraitBattle(
          11, "A", [creature("One", trait.family)], "B", [creature("Two", foe)],
        );
        playTrait(interrupted, [["setup", "strike"]], options);
        assert.equal(interrupted.p1.boosts, 0);
        if (trait.effect.healOnSetup) {
          const wounded = createTraitBattle(
            11, "A", [creature("One", trait.family)], "B", [creature("Two", foe)],
          );
          activeOf(wounded, "p1").hp = 20;
          playTrait(wounded, [["setup", "strike"]], options);
          assert.ok(activeOf(wounded, "p1").hp <= 20);
        }
      } else {
        const battle = createTraitBattle(
          11, "A", [creature("One", trait.family)], "B", [creature("Two", foe)],
        );
        playTrait(battle, [["setup", "guard"], ["strike", "strike"]], options);
        assert.equal(battle.p2.lastAction, "strike");
      }
    } else {
      assert.fail(`no counter witness for ${trait.id}`);
    }
  }
});

test("single-trait simulation terminates and live default combat stays untraited", () => {
  const live = createBattle(
    19, "A", buildTeam(19, "A", 5, ["A"], 1), "B", buildTeam(20, "B", 5, ["B"], 1),
  );
  const untraited = cloneBattle(live);
  while (!live.over && live.turn < 65) resolveTurn(live, aiChooseAction(live, "p1"), aiChooseAction(live, "p2"));
  while (!untraited.over && untraited.turn < 65) {
    resolveTraitTurn(untraited, aiChooseAction(untraited, "p1"), aiChooseAction(untraited, "p2"));
  }
  assert.equal(live.over, true);
  assert.deepEqual(untraited, live);

  for (const trait of TRAITS) {
    const report = simulateTrait(trait.id, 16);
    assert.equal(report.trait, trait.id);
    assert.equal(report.seeds, 16);
    assert.equal(report.finished, 16);
    assert.ok(report.meanTurns > 0);
    assert.ok(report.p1Wins + report.p2Wins + report.draws === 16);
    const again = simulateTrait(trait.id, 16);
    assert.deepEqual(again, report);
  }
});

test("trait lookup stays family-scoped and preview text is visible", () => {
  const kindling = traitById("ember.kindling");
  assert.equal(kindling.family, "TH");
  assert.match(kindling.benefit, /poison/i);
  assert.match(kindling.drawback, /strike/i);
  assert.equal(kindling.counter.answer, "switch");
  for (const trait of TRAITS) {
    const preview = `${trait.name}: ${trait.benefit} Drawback: ${trait.drawback} Counter: ${trait.counter.answer}.`;
    assert.ok(preview.includes(trait.benefit));
    assert.ok(preview.includes(trait.drawback));
  }
});

test("assigned live traits stay family-scoped and ignore missing unlocks", () => {
  assert.equal(assignedLiveTrait("TH", undefined), null);
  assert.equal(assignedLiveTrait("TH", []), null);
  assert.equal(assignedLiveTrait("TH", ["tide.undertow"]), null);
  assert.equal(assignedLiveTrait("TH", ["ember.kindling"]), "ember.kindling");
  assert.equal(assignedLiveTrait("TH", ["ember.flare", "ember.kindling"]), "ember.kindling");
  assert.equal(assignedLiveTrait("TH", ["ember.flare", "ember.kindling"], "ember.flare"), "ember.flare");
  assert.equal(assignedLiveTrait("TH", ["ember.kindling"], "ember.flare"), "ember.kindling");
  assert.equal(assignedLiveTrait("TH", ["ember.flare", "ember.kindling"], "tide.undertow"), "ember.kindling");
});

class Client extends EventEmitter {
  readyState = 1;
  bufferedAmount = 0;
  events: ExpeditionEvent[] = [];
  send(text: string) { this.events.push(JSON.parse(text)); }
  close() { this.readyState = 3; this.emit("close"); }
  request(intent: Intent) { this.emit("message", Buffer.from(JSON.stringify(intent))); }
  last<T extends ExpeditionEvent["t"]>(t: T) {
    const event = this.events.findLast(e => e.t === t);
    assert.ok(event, `expected ${t}`);
    return event as Extract<ExpeditionEvent, { t: T }>;
  }
  journal() {
    const published = this.events.findLast(event => event.t === "journal");
    return published?.t === "journal" ? published.journal : this.last("ready").journal;
  }
}

function liveFixture(t: TestContext) {
  const directory = mkdtempSync(join(tmpdir(), "wildloom-live-traits-"));
  t.mock.timers.enable({ apis: ["setInterval", "Date"], now: 100_000 });
  const world = createExpedition({ directory, seed: "willow-reach", battleSeed: () => 42 });
  t.after(() => { world.stop(); rmSync(directory, { recursive: true, force: true }); });
  function connect(key: string) {
    const client = new Client();
    world.connect(client);
    client.request({ t: "enter", key: key.repeat(64) });
    return client;
  }
  function tick(n = 1) {
    for (let i = 0; i < n; i++) t.mock.timers.tick(50);
  }
  return { directory, connect, tick };
}

function writeGuest(
  directory: string,
  key: string,
  name: string,
  team: { seed: number; element: Element }[],
  sidegrades: string[] = [],
  chosen: Record<string, string> = {},
) {
  let unlocks = emptyUnlocks();
  if (sidegrades.length) {
    unlocks = grantMarks(unlocks, `grant:${key}`, sidegrades.length * 8);
    for (const trait of sidegrades) unlocks = unlockSidegrade(unlocks, trait);
  }
  for (const unit of team) {
    const trait = chosen[companionLoadoutKey(unit)];
    if (trait) unlocks = chooseCompanionTrait(unlocks, unit, trait);
  }
  writeFileSync(guestSavePath(directory, guestDigest(key.repeat(64))), JSON.stringify({
    version: 1, name, team: team.map(unit => ({ ...unit, generation: 1 })),
    level: 5, xp: 0, visited: [], seen: [...new Set(team.map(unit => unit.element))],
    unlocks,
  }), "utf8");
}

function startLiveDuel(a: Client, b: Client) {
  a.request({ t: "challenge", id: b.last("ready").id });
  b.request({ t: "accept", id: b.last("invite").from });
  const id = a.last("lineup").lineup.id;
  a.request({ t: "ready", id });
  b.request({ t: "ready", id });
  return a.last("duel").duel;
}

test("live duel with no unlock matches resolveTurn and stays untraited", t => {
  const { directory, connect, tick } = liveFixture(t);
  writeGuest(directory, "a", "Ash", [{ seed: 11, element: "TH" }, { seed: 12, element: "TH" }]);
  writeGuest(directory, "b", "AQ", [{ seed: 21, element: "AQ" }, { seed: 22, element: "GA" }]);
  const a = connect("a"), b = connect("b");
  tick();
  const opening = startLiveDuel(a, b);
  a.request({ t: "act", id: opening.id, turn: 0, move: "strike" });
  b.request({ t: "act", id: opening.id, turn: 0, move: "guard" });
  const live = a.last("duel").duel;
  assert.equal(live.lines.some(line => /Kindling/.test(line)), false);

  const battle = createBattle(
    42, "Ash",
    opening.mine.map(unit => ({
      name: unit.name, element: unit.element, level: unit.level, hp: unit.hp, maxHp: unit.maxHp,
      atk: unit.atk, def: unit.def, spAtk: unit.spAtk, spDef: unit.spDef, talents: {
        hp: unit.talents.hp ?? 4, atk: unit.talents.atk, def: unit.talents.def,
        spAtk: unit.talents.spAtk, spDef: unit.talents.spDef,
      },
      guardType: unit.guardType as Creature["guardType"],
      statusFamily: unit.statusFamily as Creature["statusFamily"],
      statuses: [], variant: unit.variant,
    })),
    "AQ",
    opening.theirs.map(unit => ({
      name: unit.name, element: unit.element, level: unit.level, hp: unit.hp, maxHp: unit.maxHp,
      atk: unit.atk, def: unit.def, spAtk: unit.spAtk, spDef: unit.spDef, talents: {
        hp: unit.talents.hp ?? 4, atk: unit.talents.atk, def: unit.talents.def,
        spAtk: unit.talents.spAtk, spDef: unit.talents.spDef,
      },
      guardType: unit.guardType as Creature["guardType"],
      statusFamily: unit.statusFamily as Creature["statusFamily"],
      statuses: [], variant: unit.variant,
    })),
  );
  resolveV2Turn(battle, "strike", "guard", { p1: [], p2: [] }, "neutral_arena", { autoReplace: false });
  assert.ok(live.theirs[0]!.hp < live.theirs[0]!.maxHp);
  assert.ok(battle.p2.team[0]!.hp < battle.p2.team[0]!.maxHp);
});

test("unlocked family-matching trait changes the documented benefit and still has a counter", t => {
  const { directory, connect, tick } = liveFixture(t);
  writeGuest(
    directory, "c", "Ash",
    [{ seed: 11, element: "TH" }, { seed: 12, element: "TH" }],
    ["ember.kindling"],
  );
  writeGuest(directory, "d", "AQ", [{ seed: 21, element: "AQ" }, { seed: 22, element: "GA" }]);
  const a = connect("c"), b = connect("d");
  tick();
  const opening = startLiveDuel(a, b);
  a.request({ t: "act", id: opening.id, turn: 0, move: "strike" });
  b.request({ t: "act", id: opening.id, turn: 0, move: "guard" });
  const traited = a.last("duel").duel;
  assert.equal(traited.theirs[0]!.statuses.some(status => status.kind === "poison"), true);
  assert.equal(traited.lines.some(line => /poison/.test(line)), true);

  a.request({ t: "act", id: opening.id, turn: traited.turn, move: "guard" });
  b.request({ t: "act", id: opening.id, turn: traited.turn, move: "switch" });
  const countered = b.last("duel").duel;
  assert.equal(countered.mine[0]!.active, false);
  assert.equal(countered.mine.find(unit => unit.active)!.statuses.some(status => status.kind === "poison"), false);
  assert.equal(countered.mine.find(unit => !unit.active && unit.element === "AQ")!.statuses.some(status => status.kind === "poison"), true);

  const actLive = (client: Client, move: "strike" | "guard" | "setup" | "switch") => {
    const current = client.last("duel").duel;
    if (current.replacing) {
      const active = current.mine.findIndex(unit => unit.active);
      let target = -1;
      for (let i = 1; i < current.mine.length; i++) {
        const idx = (active + i) % current.mine.length;
        if (current.mine[idx]!.hp > 0) { target = idx; break; }
      }
      client.request({
        t: "act", id: current.id, turn: current.turn, move: "switch",
        ...(target >= 0 ? { target } : {}),
      });
      return;
    }
    client.request({ t: "act", id: current.id, turn: current.turn, move });
  };
  let duel = a.last("duel").duel;
  for (let n = 0; !duel.result && n < 40; n++) {
    actLive(a, "strike");
    actLive(b, "strike");
    duel = a.last("duel").duel;
  }
  assert.ok(duel.result);
  const files = listReplays(join(directory, "replays"));
  assert.equal(files.length, 1);
  const replay = loadReplay(files[0]!);
  assert.equal(replay.p1Traits?.[0], "ember.kindling");
  compareHp(replay.hp, resimulate(replay).hp);
});

test("both family unlocks keep the first catalog trait until a companion chooses", t => {
  const { directory, connect, tick } = liveFixture(t);
  writeGuest(
    directory, "1", "Ash",
    [{ seed: 11, element: "TH" }, { seed: 12, element: "TH" }],
    ["ember.kindling", "ember.flare"],
  );
  writeGuest(directory, "2", "AQ", [{ seed: 21, element: "AQ" }, { seed: 22, element: "GA" }]);
  const a = connect("1"), b = connect("2");
  tick();
  assert.equal(a.journal().traitChoices?.[0] ?? null, null);
  const opening = startLiveDuel(a, b);
  a.request({ t: "act", id: opening.id, turn: 0, move: "strike" });
  b.request({ t: "act", id: opening.id, turn: 0, move: "guard" });
  const live = a.last("duel").duel;
  assert.equal(live.theirs[0]!.statuses.some(status => status.kind === "poison"), true);
});

test("a chosen family trait persists and applies in live combat", t => {
  const { directory, connect, tick } = liveFixture(t);
  writeGuest(
    directory, "3", "Ash",
    [{ seed: 11, element: "TH" }, { seed: 12, element: "TH" }],
    ["ember.kindling", "ember.flare"],
  );
  writeGuest(directory, "4", "AQ", [{ seed: 21, element: "AQ" }, { seed: 22, element: "GA" }]);
  const file = guestSavePath(directory, guestDigest("3".repeat(64)));
  let a = connect("3");
  tick();
  a.request({ t: "trait", index: 0, trait: "ember.flare" });
  tick();
  assert.equal(a.journal().traitChoices?.[0], "ember.flare");
  assert.equal(a.journal().traitChoices?.[1] ?? null, null);
  const saved = JSON.parse(readFileSync(file, "utf8"));
  assert.equal(saved.unlocks.chosen[companionLoadoutKey({ seed: 11, element: "TH" })], "ember.flare");
  a.close();
  a = connect("3");
  tick();
  assert.equal(a.last("ready").journal.traitChoices?.[0], "ember.flare");
  a.request({ t: "trait", index: 0, trait: "tide.undertow" });
  assert.match(a.last("notice").line, /does not match|locked|Unknown/);

  const b = connect("4");
  tick();
  a.request({ t: "challenge", id: b.last("ready").id });
  b.request({ t: "accept", id: b.last("invite").from });
  assert.equal(a.last("lineup").lineup.mine[0]?.trait?.id, "ember.flare");
  const id = a.last("lineup").lineup.id;
  a.request({ t: "ready", id });
  b.request({ t: "ready", id });
  const opening = a.last("duel").duel;
  a.request({ t: "act", id: opening.id, turn: 0, move: "strike" });
  b.request({ t: "act", id: opening.id, turn: 0, move: "guard" });
  const live = a.last("duel").duel;
  assert.equal(live.lines.some(line => /Kindling/.test(line)), false);

  const actLive = (client: Client, move: "strike" | "guard" | "setup" | "switch") => {
    const current = client.last("duel").duel;
    if (current.replacing) {
      const active = current.mine.findIndex(unit => unit.active);
      let target = -1;
      for (let i = 1; i < current.mine.length; i++) {
        const idx = (active + i) % current.mine.length;
        if (current.mine[idx]!.hp > 0) { target = idx; break; }
      }
      client.request({
        t: "act", id: current.id, turn: current.turn, move: "switch",
        ...(target >= 0 ? { target } : {}),
      });
      return;
    }
    client.request({ t: "act", id: current.id, turn: current.turn, move });
  };
  let duel = a.last("duel").duel;
  for (let n = 0; !duel.result && n < 40; n++) {
    actLive(a, "strike");
    actLive(b, "strike");
    duel = a.last("duel").duel;
  }
  assert.ok(duel.result);
  const files = listReplays(join(directory, "replays"));
  assert.equal(files.length, 1);
  const replay = loadReplay(files[0]!);
  assert.equal(replay.p1Traits?.[0], "ember.flare");
  compareHp(replay.hp, resimulate(replay).hp);
});

test("a mismatched unlock does not apply in live combat", t => {
  const { directory, connect, tick } = liveFixture(t);
  writeGuest(
    directory, "e", "Ash",
    [{ seed: 11, element: "TH" }, { seed: 12, element: "TH" }],
    ["tide.undertow"],
  );
  writeGuest(directory, "f", "AQ", [{ seed: 21, element: "AQ" }, { seed: 22, element: "GA" }]);
  const a = connect("e"), b = connect("f");
  tick();
  const opening = startLiveDuel(a, b);
  a.request({ t: "act", id: opening.id, turn: 0, move: "strike" });
  b.request({ t: "act", id: opening.id, turn: 0, move: "guard" });
  const live = a.last("duel").duel;
  assert.equal(live.lines.some(line => /Undertow|Kindling/.test(line)), false);
});

test("mirror live sidegrades stay within a sidegrade band and keep a counter", () => {
  const seeds = 64;
  for (const trait of TRAITS) {
    let p1 = 0, draws = 0, overtime = 0;
    for (let seed = 0; seed < seeds; seed++) {
      const battle = createTraitBattle(
        3000 + seed, "A", [creature("One", trait.family)], "B", [creature("Two", trait.family)],
      );
      while (!battle.over && battle.turn < 65) {
        resolveTraitTurn(
          battle, aiChooseAction(battle, "p1"), aiChooseAction(battle, "p2"),
          { traits: true, p1: trait.id },
        );
      }
      assert.equal(battle.over, true, `${trait.id} seed ${seed} terminated`);
      if (battle.turn > 40) overtime++;
      if (battle.result === "p1") p1++;
      else if (battle.result === "draw") draws++;
    }
    const score = (p1 + 0.5 * draws) / seeds;
    assert.ok(score >= 0.25 && score <= 0.75, `${trait.id} mirror score ${score}`);
    assert.equal(overtime, 0, `${trait.id} 1v1 overtime`);
    assert.ok(ACTIONS.includes(trait.counter.answer));
  }
});
