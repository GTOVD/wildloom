# Wildloom — Battle, Graphics & Full Game Design Plan

> **December 31 update:** **SUPERSEDED for combat direction.** The flat
> damage / rock-paper-scissors model described below is replaced by
> calculus-based damage-over-time combat and full ability customization:
> see [UNIFIED-DESIGN-V3.md](UNIFIED-DESIGN-V3.md), the authoritative
> direction. Kept as a historical draft of the arcade engine only.
>
> **December 28 update:** This is the historical arcade/Godot draft.
> [Expedition](EXPEDITION.md) supersedes its status and visual direction.
> [Actual combat rules](ARCADE-MATH.md) · [Task queue](EXPEDITION-QUEUE.md).
> The browser game now uses original smooth illustrated art, not pixel tiles.

Draft v0.1 — 2026-12-27. Grounded in the current code (arcadeBattle.ts, ioServer.ts, overworld.gd) and the pasted "Turn-Based Competitive Arcade" design plan.

## 0. Current state (verified against code)

The battle engine is **already built and solid** — the problem is not a missing system, it's that the system doesn't *read* as a rock-paper-scissors game and has bugs:

- `arcadeBattle.ts`: full 4-action RPS triangle (Strike beats Setup; Setup beats Guard & Switch; Guard beats Strike; Switch beats Strike), simultaneous resolution from one stat snapshot, damage pipeline (attack value → guard difference rule → status channel → one-shot cap), statuses (poison/daze/sap/seal/mend), boosts, guard decay, overtime turn 40, deterministic seed + action-log replays.
- `ioServer.ts`: wild battles resolve the player's action against a **weighted-random AI**; PvP uses commit-reveal with a time bank; sends battleStart / battleTurn / battleEnd.
- `overworld.gd`: 2×2 action buttons (Strike/Guard/Setup/Switch) + keyboard (Space/Enter/Z/X); HP bars; `in_battle` gates movement.

## 1. Diagnosed problems

### Battle (why it "doesn't work well")
1. **Damage too weak / reads as 0.** A neutral hit is ≈ 7 dmg vs 50 max HP (≈14%); the design target is 25-35% per hit, ~10% per turn average. Against a guard the difference rule can cut it to 0-4, so spamming Strike often lands little or nothing.
2. **AI is weighted-random** (60% strike / 15% guard / 15% setup / 10% switch). It never *reads* your move, so it feels random instead of like an RPS opponent.
3. **`battle_lock` can stick.** Set true on action, cleared only when battleTurn/battleStart arrives. If a turn reply is ever lost, every later action is blocked → the battle stalls.
4. **`in_battle` can stick** (the "freeze"). Cleared only on battleEnd. If battleEnd is lost or the battle never resolves, movement stays blocked forever → "character freezes and can't move."
5. **No flee / idle timeout in wild battles.** A confused or idle player is trapped in a battle they can't exit.
6. **Setup has no visible immediate effect** (it only adds a hidden boost stage), so it reads as "not set up / doesn't work."
7. **The RPS triangle is never shown to the player** — nothing communicates "Strike beats Setup," so the core loop is invisible.
8. Dead `"encounter"` message handler (the server sends `battleStart`, never `encounter`) — cleanup.

### Movement
- Movement code is correct (SPEED = 128 px/s; verified 142 px/s with an injected key). The freeze is a **state** bug (stuck `in_battle`/`battle_lock`), not movement.
- Browser: keys only register when the iframe/canvas has focus. Click-to-focus exists but can be lost; needs to be robust.

### Graphics (vs the pasted ALttP reference)
- Current art is clean but not ALttP level. The reference shows: rich textured grass, defined dirt paths with edges, large layered trees with prominent trunks + shadows, decorative walls/hedges/gates/gems, a saturated palette, and a detailed battle UI (hearts, enemy stats).
- Gaps: no paths; trees lack layering/detail; grass is tufts-only; no decorative structures; flatter palette; simple battle UI.

## 2. Plan

### Phase 1 — Battle: make it a real simultaneous RPS
1.1 Tune damage to the design target: neutral hit ≈ 25-35% of max HP, ~10%/turn average; keep the guard difference rule meaningful. Adjust STRIKE_VALUE / passiveMitigation / reference stat.
1.2 Make the AI **read the player's last action** and counter it (strike→guard, guard→setup, setup→strike, switch→strike) with controlled randomness + team-state awareness; keep it deterministic from the seed.
1.3 Fix battle-state robustness: `battle_lock` auto-clears after a timeout; server guarantees battleEnd; reset `in_battle` on disconnect/timeout.
1.4 Add **flee/run** for wild battles + an idle timeout so the player is never stuck.
1.5 Communicate the RPS triangle in the UI: label what each action beats, show the enemy's last action, and print clear "X beats Y" feedback.
1.6 Make Setup visible: show boost stages and a visual indicator on the active creature.
1.7 Remove the dead `"encounter"` handler; guarantee a single battle UI.
1.8 Add a test harness that verifies simultaneous resolution + the RPS payoff matrix end-to-end.

### Phase 2 — Movement & bug fixes
2.1 Fix the freeze: guaranteed battle termination + state reset; an abort/flee key (e.g., Escape) as a stuck-recovery.
2.2 Audit every movement gate so nothing blocks movement outside battle.
2.3 Handle disconnect/reconnect mid-battle (restore or cleanly abort).
2.4 Edge-case tests: double encounter, encounter during PvP, battle while moving, one-shot/KO paths.
2.5 Make browser keyboard focus robust (click-to-focus, refocus on interaction).

### Phase 3 — Graphics: match ALttP
3.1 Grass: ALttP-style textured pattern (subtle dither/checker + sparse tufts), not tufts-only.
3.2 Paths: defined dirt roads with darker edges + worn texture.
3.3 Trees: larger layered canopies (2-3 tone), prominent trunks, ground shadows; distinct oak/pine variants.
3.4 Decor: walls, hedges, gates, gems, flowers as placeable features (like the reference).
3.5 Palette: richer, more saturated colors matching the reference.
3.6 Battle UI: styled HP bars/hearts, enemy stats panel, team preview, visible action triangle.
3.7 Water/sand/other biomes: match reference detail.
3.8 Regenerate assets, rebuild the web export, screenshot-verify against the reference.

### Phase 4 — Full creature-battler design (from the pasted plan)
4.1 Creatures: rolling (3 candidates, keep 1), 1-2 elemental types, stat shapes, 1-2 passive traits, talents (fixed-sum, no perfect roll), equal power budget per level.
4.2 Moves: point-buy loadouts (start 8/creature), move = template + invested points (damage channels, guard value, status power, side effects, optional early-phase), steep costs at extremes, drawbacks refund points, currency unlocks (no real-money power).
4.3 Progression: training points (player-assigned, per-stat limits scaling with level), level = total budget, format level caps (trained-past-cap scaled back), community-voted formats, respec with auto-refund, Open Arena (everything unlocked).
4.4 Match structure: team preview (all stats visible), bring 3 of 6, 15-20s decision timer + time bank, turn limit + overtime (escalating damage past ~turn 40), double-KO draws (0.5 each), disconnect grace.
4.5 Type chart: ~10 original elements, circulant (each strong vs 3 / weak vs 3 / neutral rest), max multiplier 1.5, min ~0.67; guard moves carry element for affinity/on-block only.
4.6 Balance system: common point currency, analytic base prices, interaction pricing + stacking penalties, hard rules for unpriceable effects (turn denial/immunity/unbounded healing), empirical self-play calibration (fit win-probability model), live win-rate-vs-pick-rate signals, counter linter (every effect declares its counter), payoff check (solve the RPS mixed-strategy equilibrium; repricing dominated actions).
4.7 Rating/matchmaking: per-game/per-format ladders, placement (~10 games, formula published, one-directional), fixed small K (16-24) with stakes shown pre-match, rating-proximity matchmaking (window widens with wait), open challenges, calibration bots for cold start, anti-abuse (win-trading/smurfs), inactivity doesn't lower rating, optional seasonal leaderboards.
4.8 Netcode: server-authoritative, commit-reveal turns, provably fair (publish seed hash at start, reveal at end), deterministic shared TS engine (server + browser), free replays (seed + action log), reconnect restores state.
4.9 QoL: unrated link-up battles via share code, instant rematch, spectating, shareable replays, team import/export, public damage calculator, practice bots (same engine), starter templates, full numbers on screen.

### Phase 5 — Verification & polish
5.1 E2E harness: battle resolution, damage targets, RPS equilibrium, rating updates (idempotent, transactional).
5.2 Screenshot + playtest verification against the ALttP reference.
5.3 Balance simulation: sweeper teams ~50% win rate vs balanced teams; strengthen counters before adding caps.
5.4 Published changelogs + balance reports; small damped seasonal patches with auto-refunds.

## 3. Recommended execution order
- **First: Phase 1 + Phase 2** (battle RPS + freeze/bugs) — these are the "it doesn't work" complaints and unblock everything else.
- **Then: Phase 3** (graphics) — the visible "looks like ALttP" win.
- **Then: Phase 4** (full design) iteratively, one subsystem at a time.
- **Phase 5** runs alongside every phase.