// WP1 step 2 — derive point-economy values for the balance registry
// (docs/WP1-PLAN.md §3 statuses, §4 passives, §7 tool contract).
// Run from the repo root:  tsx tools/derive-balance-values.mts
//
// Reads:
//   packages/data/json/balance_values.json    (registry; `reference` anchors + sections to rewrite)
//   packages/data/json/status_conditions.json (status effects → §3 formulas)
//   packages/data/json/passives.json          (passive catalog → sync check + formula ids)
//
// Writes back balance_values.json, recomputing ONLY the derived sections:
//   - `statuses`: per-status {base, value, tier_mult, formula_id, note} from the
//     §3 formula table with the WP1-named `reference` anchors. Formulas are
//     NORMATIVE (D12): every applicable stat_mods/incoming_mods entry is summed;
//     offense mods (D9.3), defensive buffs (mitigation > 1), initiative/recovery
//     mods, incoming_mods < 1, ally mods and passive_per_turn stay unpriced.
//   - `passives`: additive extension per D10 — WP0-E {magnitude, formula} keys
//     are preserved (the combat drift guard reads them); each entry gains
//     {value, formula_id, note} with value = magnitude (the WP0-E model already
//     expresses expected stress-points over the reference battle).
// Entries or sections marked `override: true` are preserved with their
// provenance note (§7.3) and listed in the diff table.
//
// WP0-E sections (`reference` WP0-E keys, `magnitude_model`, `status_model`,
// `status_bases`) are NOT touched — derive-passive-values.mts owns those.

import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const json = (p: string) =>
  JSON.parse(readFileSync(join(root, "packages/data/json", p), "utf8"));

const balance = json("balance_values.json") as Record<string, any>;
const passivesJson = json("passives.json") as Record<string, any>;
const statusJson = json("status_conditions.json") as Record<string, any>;

const R = balance.reference as Record<string, number>;
const TURNS = R.reference_battle_turns;
const INCOMING = R.reference_incoming_stress;
const DOT_PTS = R.dot_points_per_smax_fraction;
const MITIGATION_PTS = R.mitigation_points_per_unit;
const AMPLIFY_PTS = R.amplify_points_per_unit;
const DENIAL_PTS = R.action_denial_points;

const round1 = (x: number) => Math.round(x * 10) / 10;
const isOverride = (o: unknown) =>
  !!o && typeof o === "object" && (o as Record<string, any>).override === true;

// ---------------------------------------------------------------------------
// §3 status derivation (formulas normative per D12).
// ---------------------------------------------------------------------------
interface StatusDerivation {
  base: number;
  formula_id: string;
  note: string;
  unpriced: string[];
}

function deriveStatus(st: Record<string, any>): StatusDerivation {
  const dur = typeof st.duration_turns === "number" ? st.duration_turns : 0;
  const kinds: string[] = [];
  const parts: string[] = [];
  const unpriced: string[] = [];
  let total = 0;

  // DoT: dot × duration × dot_points_per_smax_fraction
  if (typeof st.dot_per_turn === "number" && st.dot_per_turn > 0) {
    const pts = st.dot_per_turn * dur * DOT_PTS;
    total += pts;
    kinds.push("dot");
    parts.push(`dot ${st.dot_per_turn}×${dur}×${DOT_PTS}=${round1(pts)}`);
  }

  // stat mods: mitigation shreds priced; precision priced; everything else unpriced.
  for (const [stat, multRaw] of Object.entries(st.stat_mods ?? {})) {
    const mult = multRaw as number;
    if (stat.endsWith("_mitigation") && mult < 1) {
      const pts = (1 - mult) * dur * MITIGATION_PTS * (INCOMING / 40);
      total += pts;
      kinds.push("shred");
      parts.push(
        `shred ${stat} (1−${mult})×${dur}×${MITIGATION_PTS}×${INCOMING}/40=${round1(pts)}`,
      );
    } else if (stat === "precision") {
      const pts = Math.abs(1 - mult) * dur * (AMPLIFY_PTS / 2);
      total += pts;
      kinds.push("precision");
      parts.push(`precision |1−${mult}|×${dur}×${AMPLIFY_PTS}/2=${round1(pts)}`);
    } else {
      // offense mods (D9.3 → WP3), defensive buffs, initiative, recovery, ...
      unpriced.push(`stat_mod ${stat} ${mult}`);
    }
  }

  // Accuracy mod field (same price row as precision).
  if (typeof st.accuracy_mod === "number") {
    const pts = Math.abs(1 - st.accuracy_mod) * dur * (AMPLIFY_PTS / 2);
    if (pts > 0) {
      total += pts;
      kinds.push("precision");
      parts.push(`accuracy |1−${st.accuracy_mod}|×${dur}×${AMPLIFY_PTS}/2=${round1(pts)}`);
    }
  }

  // Incoming amplification: incoming_mods > 1 (summed across entries, D12).
  for (const [k, multRaw] of Object.entries(st.incoming_mods ?? {})) {
    const mult = multRaw as number;
    if (mult > 1) {
      const pts = (mult - 1) * dur * AMPLIFY_PTS;
      total += pts;
      kinds.push("amp");
      parts.push(`amp ${k} (${mult}−1)×${dur}×${AMPLIFY_PTS}=${round1(pts)}`);
    } else if (mult < 1) {
      unpriced.push(`incoming_mod ${k} ${mult}`);
    }
  }

  // Action denial: skip/fail chances × duration × action_denial_points.
  const chance = (st.skip_turn_chance ?? 0) + (st.fail_move_chance ?? 0);
  if (chance > 0) {
    const pts = chance * dur * DENIAL_PTS;
    total += pts;
    kinds.push("denial");
    parts.push(`denial ${chance}×${dur}×${DENIAL_PTS}=${round1(pts)}`);
  }

  // Outgoing nullification: outgoing_mods === 0 (deafened), halved discount.
  for (const [k, multRaw] of Object.entries(st.outgoing_mods ?? {})) {
    const mult = multRaw as number;
    if (mult === 0) {
      const pts = dur * (DENIAL_PTS / 2);
      total += pts;
      kinds.push("nullify");
      parts.push(`nullify ${k} 0×${dur}×${DENIAL_PTS}/2=${round1(pts)}`);
    } else {
      unpriced.push(`outgoing_mod ${k} ${mult}`);
    }
  }

  if (st.ally_outgoing_mods) unpriced.push("ally_outgoing_mods");
  if (st.passive_per_turn) unpriced.push("passive_per_turn");

  // Canonical kind order for a stable formula_id.
  const order = ["dot", "shred", "amp", "denial", "precision", "nullify"];
  const uniq = [...new Set(kinds)].sort((a, b) => order.indexOf(a) - order.indexOf(b));
  return {
    base: round1(total),
    formula_id: `s3.${uniq.join("+")}`,
    note: parts.join("; ") || "no priced §3 effect",
    unpriced,
  };
}

// ---------------------------------------------------------------------------
// Rewrite `statuses` (derived) + extend `passives` (additive, D10).
// ---------------------------------------------------------------------------
const tierMult = Array.isArray(balance.status_tier_mult) ? balance.status_tier_mult : [0, 1, 1.8, 3.2];
const oldStatuses = (balance.statuses ?? {}) as Record<string, any>;
const newStatuses: Record<string, any> = {
  _doc:
    "WP1 point-economy status pricing: cost(tier) = base × tier_mult[tier]. DERIVED by tools/derive-balance-values.mts from status_conditions.json via the §3 formula table with the `reference` anchors; formulas are normative (D12) — values are summed across all applicable stat/incoming mods, offense mods wait for WP3 (D9.3). `value` mirrors `base` (step 2 acceptance shape). Manual overrides: set \"override\": true + a note on an entry to have the tool preserve it.",
};
const statusRows: Array<{ id: string; old: number | undefined; d: StatusDerivation; preserved: boolean }> = [];

for (const [id, stRaw] of Object.entries(statusJson)) {
  if (id.startsWith("_")) continue;
  const old = oldStatuses[id];
  if (isOverride(old)) {
    newStatuses[id] = old;
    statusRows.push({ id, old: old?.base, d: { base: old?.base ?? 0, formula_id: old?.formula_id ?? "override", note: old?.note ?? "", unpriced: [] }, preserved: true });
    continue;
  }
  const d = deriveStatus(stRaw as Record<string, any>);
  if (!Number.isFinite(d.base) || d.base <= 0) {
    console.error(`FATAL: statuses.${id} derived base ${d.base} is not a finite number > 0`);
    process.exit(1);
  }
  newStatuses[id] = {
    base: d.base,
    value: d.base,
    tier_mult: [...tierMult],
    formula_id: d.formula_id,
    note: d.note,
  };
  statusRows.push({ id, old: old?.base, d, preserved: false });
}

// Preserve registry statuses absent from status_conditions.json (§7.3
// preservation contract — milestone review fix: they used to be dropped
// silently while the warning below claimed they were kept).
for (const [id, entry] of Object.entries(oldStatuses)) {
  if (id.startsWith("_")) continue;
  if (!(id in newStatuses)) newStatuses[id] = entry;
}

// Passives: additive extension. Catalog ↔ registry sync is fail-fast.
const oldPassives = (balance.passives ?? {}) as Record<string, any>;
const newPassives: Record<string, any> = {};
const catalogIds = Object.keys(passivesJson).filter((k) => !k.startsWith("_"));
const missing: string[] = [];
let extended = 0;
let preservedPassives = 0;
let valueChanged = 0;

for (const id of catalogIds) {
  const old = oldPassives[id];
  if (!old || typeof old !== "object" || typeof old.magnitude !== "number") {
    missing.push(id);
    continue;
  }
  if (isOverride(old)) {
    newPassives[id] = old;
    preservedPassives++;
    continue;
  }
  const def = passivesJson[id] as Record<string, any>;
  const effects: Record<string, any>[] = Array.isArray(def.effects)
    ? def.effects
    : def.effect
      ? [def.effect]
      : [];
  const kinds = [...new Set(effects.map((e) => String(e.kind ?? "unknown")))];
  const formulaId = kinds.length ? kinds.join("+") : "none";
  const value = old.magnitude;
  if (old.value !== undefined && old.value !== value) valueChanged++;
  newPassives[id] = {
    ...old, // WP0-E keys first (magnitude, formula) — drift guard reads them
    value,
    formula_id: formulaId,
    note: `WP0-E magnitude model: expected stress-points over the ${TURNS}-turn reference battle (${old.formula ?? formulaId}); value mirrors magnitude per D10`,
  };
  extended++;
}

const orphanPassives = Object.keys(oldPassives).filter((k) => !k.startsWith("_") && !catalogIds.includes(k));
// Keep orphans verbatim (§7.3) — milestone review fix: they used to be
// dropped by the assignment below despite the "(kept)" warning.
for (const id of orphanPassives) newPassives[id] = oldPassives[id];

if (missing.length) {
  console.error(
    `FATAL: ${missing.length} catalog passive(s) missing a WP0-E magnitude in the registry — run \`pnpm balance:derive\` (derive-passive-values.mts) first: ${missing.join(", ")}`,
  );
  process.exit(1);
}

balance.statuses = newStatuses;
balance.passives = newPassives;
writeFileSync(
  join(root, "packages/data/json", "balance_values.json"),
  JSON.stringify(balance, null, 2) + "\n",
  "utf8",
);

// ---------------------------------------------------------------------------
// Diff table (old → new → why) + sanity ordering (D12).
// ---------------------------------------------------------------------------
console.log(`WP1 derive-balance-values: ${statusRows.length} statuses, ${catalogIds.length} passives.`);
console.log("\nStatus diff (old base → new base → why):");
const byBase = [...statusRows].sort((a, b) => b.d.base - a.d.base);
for (const r of byBase) {
  const tag = r.preserved ? " [PRESERVED override]" : "";
  const oldStr = r.old === undefined ? "—" : String(r.old);
  console.log(
    `  ${r.id.padEnd(12)} ${oldStr.padStart(6)} → ${String(r.d.base).padStart(6)}  ${r.d.formula_id}${tag}`,
  );
  if (!r.preserved) {
    console.log(`      why: ${r.d.note}`);
    if (r.d.unpriced.length) console.log(`      unpriced: ${r.d.unpriced.join(", ")}`);
  }
}

console.log(
  `\nPassives: ${extended} extended with {value, formula_id, note} (value = WP0-E magnitude), ${preservedPassives} preserved (override), ${valueChanged} value drift(s) corrected.`,
);
if (orphanPassives.length) {
  console.log(`WARNING: ${orphanPassives.length} registry passive(s) not in passives.json (kept): ${orphanPassives.join(", ")}`);
}

// Sanity ordering restated per D12: frozen > seared > hypothermic at tier 1.
const base = (id: string) => newStatuses[id]?.base ?? NaN;
const frozen = base("frozen");
const seared = base("seared");
const hypo = base("hypothermic");
const orderingOk = frozen > seared && seared > hypo;
console.log(
  `\nTier-1 sanity (D12): frozen ${frozen} > seared ${seared} > hypothermic ${hypo} → ${orderingOk ? "PASS" : "FAIL"}`,
);
console.log(`Top tier (documented, D12): ${byBase.slice(0, 4).map((r) => `${r.id} ${r.d.base}`).join(", ")}`);

if (!orderingOk) process.exit(1);