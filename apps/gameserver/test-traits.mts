// E06 — single-trait host checks. Live resolveTurn stays the default path.
// Run from apps/gameserver: node --import tsx --test test-traits.mts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  ACTIONS, ELEMENTS, STATUS_FAMILY, activeOf, aiChooseAction, buildTeam, createBattle,
  maxHpFor, refStat, resolveTurn, type Action, type BattleState, type Creature, type Element,
} from "./src/arcadeBattle.js";
import {
  LIVE_TRAITS_DEFAULT, TRAIT_BUDGET, TRAIT_FAMILIES, TRAITS, createTraitBattle,
  lintTraits, resolveTraitTurn, simulateTrait, traitById, traitsForFamily,
  type TraitBattleOptions, type TraitId, type TraitSpec,
} from "./src/traits.js";

function creature(name: string, element: Element = "Ember", level = 5): Creature {
  const ref = refStat(level);
  return {
    ...buildTeam(17, "identity", level, [name], 1)[0]!,
    element, statusFamily: STATUS_FAMILY[element], hp: maxHpFor(level), maxHp: maxHpFor(level),
    atk: ref, def: ref, spAtk: ref, spDef: ref, guardType: "physical", statuses: [],
  };
}

const liveDuel = (a: Element = "Ember", b: Element = "Tide") =>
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
  assert.equal(TRAITS.length, ELEMENTS.length * 2);
  for (const family of ELEMENTS) {
    const pair = traitsForFamily(family);
    assert.equal(pair.length, 2);
    assert.equal(new Set(pair.map((trait) => trait.id)).size, 2);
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
    () => lintTraits(TRAITS.filter((trait) => trait.family !== "Ember")),
    /family Ember lacks two sidegrades/,
  );
});

test("omitted trait option matches live resolveTurn and live Expedition defaults", () => {
  assert.equal(LIVE_TRAITS_DEFAULT, false);
  const live = liveDuel();
  const omitted = cloneBattle(live);
  const explicitOff = cloneBattle(live);
  const withIdsButOff = cloneBattle(live);
  resolveTurn(live, "strike", "setup");
  resolveTraitTurn(omitted, "strike", "setup");
  resolveTraitTurn(explicitOff, "strike", "setup", { traits: false, p1: "ember.kindling" });
  resolveTraitTurn(withIdsButOff, "strike", "setup", { p1: "ember.kindling", p2: "tide.breakwater" });
  assert.deepEqual(omitted, live);
  assert.deepEqual(explicitOff, live);
  assert.deepEqual(withIdsButOff, live);
  assert.deepEqual(live.rules, {
    statuses: true, channelGuards: "soft", absorbHeal: false, statusThroughZero: false,
  });

  const expedition = readFileSync(new URL("./src/expedition.ts", import.meta.url), "utf8");
  assert.match(expedition, /createBattle\(seed, first\.save\.name/);
  assert.match(expedition, /resolveTurn\(state, a, b/);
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
  const battle = liveDuel("Ember", "Tide");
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
  const first = createTraitBattle(11, "A", [creature("One", "Ember")], "B", [creature("Two", "Tide")]);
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
  Ember: "Tide",
  Ferro: "Tide",
  Volt: "Tide",
  Zephyr: "Tide",
  Tide: "Volt",
  Bloom: "Volt",
  Umbra: "Tide",
  Lux: "Tide",
  Frost: "Ember",
  Stone: "Ember",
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
      activeOf(live, "p1").atk = 40;
      activeOf(live, "p1").spAtk = 40;
      const traited = cloneBattle(live);
      playLive(live, [["strike", "setup"], ["strike", "guard"]]);
      playTrait(traited, [["strike", "setup"], ["strike", "guard"]], { traits: true, p2: trait.id });
      assert.ok(activeOf(traited, "p2").hp > activeOf(live, "p2").hp);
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
        [creature("Two", foe), creature("Bench", "Volt")],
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
  assert.equal(kindling.family, "Ember");
  assert.match(kindling.benefit, /poison/i);
  assert.match(kindling.drawback, /strike/i);
  assert.equal(kindling.counter.answer, "switch");
  for (const trait of TRAITS) {
    const preview = `${trait.name}: ${trait.benefit} Drawback: ${trait.drawback} Counter: ${trait.counter.answer}.`;
    assert.ok(preview.includes(trait.benefit));
    assert.ok(preview.includes(trait.drawback));
  }
});
