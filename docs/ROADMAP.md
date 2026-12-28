# Wildloom — Graphics & Systems Roadmap

> Archived prototype notes. Use [Expedition queue](EXPEDITION-QUEUE.md)
> for new work and [Expedition design](EXPEDITION.md) for current behavior.

Working plan for the next work sessions. Fusion of the existing Wildloom V2
system with Thomas's "Turn-Based Competitive Arcade" design direction.

## 0. State as of this session (done)

- **Battle-exit crash — fixed.** `WorldHost` unmounted the Phaser world canvas when a
  wild encounter started and remounted it on the way back, leaving the scene pointing at a
  detached canvas. The world canvas now stays mounted (hidden during battle), so the scene
  and the Colyseus world connection survive the trip.
- **Wild-battle recursion — fixed.** `BattleRoom` auto-resolved every turn inside `onCreate`
  (wild threshold was 1 and the pre-set `__wild__` declaration tripped it), throwing
  "cannot disconnect during onCreate". Now requires 2 declarations (player + wild AI) so it
  waits for the player. Verified with a live Colyseus client.
- **Move-declaration hardening — partial.** `BattleScene.canSelectMove` now refuses clicks
  unless `phase === "declaring"`, so a click during resolve/end isn't silently dropped.
  Full fix (see §4) still pending.
- **End-of-session Discord summary — wired into `AGENTS.md`** so every session posts a short
  "Done: …" line to #zownbot.
- **Gameserver `.env` + `process.loadEnvFile()`** so battle logs persist to Postgres.

## 1. Graphics — Option B (full color), SVG-based

Thomas wants full-color (not 8-bit/Gen-1-monochrome) and prefers **SVG** over sprite sheets
because it scales cleanly and avoids asset hunting.

**Approach:** build a small SVG asset pipeline. Author each tile/sprite as an SVG, rasterize
once at load into Phaser textures (`this.textures.addCanvas` / `TextureManager`), then render.
This keeps a single source of truth per visual and lets us theme everything later.

**Order (per Thomas):**
1. **Environment / open world** — biome tile SVGs (grass, water, sand, rock, path) with subtle
   per-tile variation + edge blending so the world stops reading as flat rectangles. Player
   becomes a proper character SVG with a 2–4 frame walk cycle.
2. **Buildings** — structure SVGs (houses, shops, landmarks) placed by the world generator.
3. **Battle sprites** — creature SVGs per species/affinity (replace the placeholder circles),
   with idle + hit animations.
4. **Battle UI last** — Gen-1-style layout (HP bars, move menu, encounter flash) redrawn in SVG.

**Deliverable per step:** an `apps/web/src/game/art/` folder of SVGs + a loader that registers
them as Phaser textures. Start with the world tiles (highest visual impact, lowest risk).

## 2. Design-document fusion (source text received)

Thomas supplied the full text of **"Turn-Based Competitive Arcade: Design Plan" (v0.1)**.
Fusion stance: **Wildloom stays the engine; the arcade plan becomes the competitive protocol
and balance system.** They are compatible — the arcade plan is deliberately engine-agnostic
("deterministic rules engine … same code runs on the server and in the browser").

**Keep from Wildloom (engine layer):**
- Physics-based damage pipeline (stress-over-time, accumulators, modality weights).
- Move composer — players build moves from frames + invested points (matches arcade §4.3
  "template plus invested points" almost exactly).
- Affinity vector space + CHART₀ (the "transparent, published formula" the arcade wants).

**Adopt from the arcade plan (protocol + balance):**
- Simultaneous **commit-reveal** turns; server-authoritative resolution (§4.4, §7).
- Action triangle **Strike > Setup > Guard > Strike**, plus **Switch > Strike** (§4.4). This
  replaces Wildloom's current free-declare-everything turn with a priced action economy.
- **Transparent point pricing** under a fixed budget (§5.1); drawbacks refund points.
- **Deterministic engine** shared by server + browser; provably-fair seed hash + free replays (§7).
- **One-shot protection** (~60% max HP/turn) and a **per-turn damage ceiling** (§4.5, §4.7).
- **Type multiplier clamped to [~0.67, 1.5]** (§4.5, §4.8).

**Conflicts to reconcile:**
- Wildloom has **12 affinities**; the arcade plan says **"~10 elements."** → see §3.
- Wildloom already has **no Speed stat** — aligns with arcade §4.1. Decide on the optional
  sixth **Recovery** stat (open decision #4).
- Wildloom statuses → map onto arcade §4.6 deterministic statuses (Poison/Daze/Sap/Seal/Mend
  families; resistances per family, not per status).

## 3. Affinity balance — counts & type chart

**Count decision.** Wildloom ships **12 affinities**; the arcade plan calls for **"~10 elements."**
Recommendation: **keep all 12** — they are already built, Thomas likes them, and the circulant
balance below works identically at 12. (If a tighter competitive meta is ever wanted, fold two
together later — e.g. Sonic→Aero and Corrosive→Aqueous — to reach 10. The engine takes any count,
so that is a data change, not a rewrite.)

**Circulant chart (arcade §4.8).** Fix one cycle order; every affinity is *strong against* the
next **3** in the cycle and *weak to* the previous **3**, neutral to the other **5**. Multiplier
clamped to **1.5 max / ~0.67 min** in both directions. Because every element has exactly 3
strengths and 3 weaknesses, **no element is globally better** — counterplay is symmetric.

Proposed cycle (each beats the next three):
`Thermal → Plasmic → Galvanic → Aero → Sonic → Luminous → Void → Corrosive → Flora → Aqueous → Mineral → Cryo → (loops to Thermal)`

| Affinity | Strong against | Weak to |
|---|---|---|
| Thermal | Plasmic, Galvanic, Aero | Cryo, Mineral, Aqueous |
| Plasmic | Galvanic, Aero, Sonic | Thermal, Cryo, Mineral |
| Galvanic | Aero, Sonic, Luminous | Plasmic, Thermal, Cryo |
| Aero | Sonic, Luminous, Void | Galvanic, Plasmic, Thermal |
| Sonic | Luminous, Void, Corrosive | Aero, Galvanic, Plasmic |
| Luminous | Void, Corrosive, Flora | Sonic, Aero, Galvanic |
| Void | Corrosive, Flora, Aqueous | Luminous, Sonic, Aero |
| Corrosive | Flora, Aqueous, Mineral | Void, Luminous, Sonic |
| Flora | Aqueous, Mineral, Cryo | Corrosive, Void, Luminous |
| Aqueous | Mineral, Cryo, Thermal | Flora, Corrosive, Void |
| Mineral | Cryo, Thermal, Plasmic | Aqueous, Flora, Corrosive |
| Cryo | Thermal, Plasmic, Galvanic | Mineral, Aqueous, Flora |

**Counts / spawn weights.** Seed spawn tables at roughly **equal weight** across the 9 MVP
affinities (Thermal, Cryo, Aqueous, Galvanic, Mineral, Flora, Aero, Luminous, Void); hold
Sonic/Corrosive/Plasmic for a later wave. Per arcade §4.1 each creature rolls **1–2 types** with
an **equal total point budget** — RNG shapes the distribution, never the total. Talents always sum
to a fixed total so there is no "perfect roll."

**Balance guardrails (arcade §4.5/§4.7/§5).** One-shot cap ~60% max HP/turn; typical hit 25–35%,
average ~10%/turn. Per-turn damage ceiling bounds uncapped boost stacking. Every move/effect must
declare its counter (counter-linter). Self-play + a fitted win-probability model set the true
values; move prices toward them.

## 4. Move-declaration bug (full fix)

Symptom: a declared move sometimes doesn't execute. Root causes to address:
1. **Declaration overwrite** — rapid clicks replace the stored action; only the last counts.
   Fix: lock input once a declaration is accepted for the turn (disable buttons until the next
   declare phase).
2. **Phase race** — a click landing after `resolveTurn` starts is dropped. Fix: the phase guard
   (done) plus queue-or-reject with user feedback instead of silence.
3. **Cooldown silent-skip** — `executeAction` returns early on cooldown with no message. Fix:
   surface "on cooldown" in the battle log.

## 5. Session sequencing

1. Verify battle-exit fix end-to-end in the browser (walk → encounter → fight → return).
2. Finish the move-declaration fix (§4).
3. Start graphics §1 step 1 (world tiles + player sprite in SVG).
4. Implement the arcade battle protocol (commit-reveal turns + Strike/Setup/Guard/Switch
   triangle) on top of the Wildloom engine (§2).
5. Apply the affinity type chart + spawn weights (§3).
6. Buildings, then battle sprites, then battle UI.

## 6. Balance rework & affinity star UI (added this session)

Thomas flagged the combat balance as "weird" and wants it reworked; he also wants the affinity
chart shown as a **giant star** in the UI. Graphics/open-world stay the priority (§1); this is
queued behind it.

**Combat balance rework (attack / guard / status / outcome budget):**
- Rework the composer's **outcome budget** (Panel 6: α/β/γ/φ/ψ summing to 1.0) — it does not map
  cleanly onto the arcade channel model. Move to arcade §4.5 **channels** (Physical / Elemental /
  Status), each priced; guard uses the **difference rule** (A vs G); **Ward** guards cover status.
- **Add stat boosts** — Wildloom has none today. Adopt arcade §4.7 **Setup**: +12–15%/stage, no
  stack cap, lost on switch, bounded by a per-turn damage ceiling, priced counters (Sap/Daze/Seal).
- Keep the physics pipeline as the resolver underneath the priced channels.

**Affinity star UI:**
- Render the 12-affinity chart as a **giant star** node-graph above the move-composer sliders so
  tuning an affinity slider lights up its strong/weak edges live.
- Open question: Thomas described "each strong against one / weak against another." Confirm
  whether he wants a 1-to-1 star (each beats/loses to exactly one) or the §3 3-strong/3-weak chart
  drawn in a star layout. Default to §3 unless he says otherwise.