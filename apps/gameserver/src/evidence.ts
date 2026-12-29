// D08 evidence standard. Every live effect and isolated prototype must name a
// source, an observable prediction, dimensionless scaling, a counterexample,
// a gameplay cost, tests and a player-facing sentence. Combat numbers stay in
// arcadeBattle.ts; this module only parses docs/EVIDENCE.md and fails closed.
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { TRAITS, type TraitId } from "./traits.js";

export const EVIDENCE_FIELDS = [
  "source",
  "prediction",
  "scaling",
  "counterexample",
  "cost",
  "tests",
  "playerSentence",
] as const;
export type EvidenceField = (typeof EVIDENCE_FIELDS)[number];

export const EVIDENCE_FIELD_LABELS: Record<EvidenceField, string> = {
  source: "Source",
  prediction: "Observable prediction",
  scaling: "Dimensionless scaling",
  counterexample: "Counterexample",
  cost: "Gameplay cost",
  tests: "Tests",
  playerSentence: "Player-facing sentence",
};

const EVIDENCE_FIELD_MISSING: Record<EvidenceField, string> = {
  source: "a source",
  prediction: "an observable prediction",
  scaling: "dimensionless scaling",
  counterexample: "a counterexample",
  cost: "a gameplay cost",
  tests: "tests",
  playerSentence: "a player-facing sentence",
};

export const LIVE_EVIDENCE_IDS = [
  "strike", "guard", "setup", "switch",
  "poison", "daze", "sap", "seal", "mend",
  "damping", "matchup", "overtime",
] as const;

export const PROTOTYPE_EVIDENCE_IDS = [
  "wetness",
  "wetness.lab",
  "heat",
  ...TRAITS.map((trait) => trait.id),
] as const;

export const REQUIRED_EVIDENCE_IDS = [
  ...LIVE_EVIDENCE_IDS,
  ...PROTOTYPE_EVIDENCE_IDS,
] as const;

export interface EvidenceEntry {
  id: string;
  source: string;
  prediction: string;
  scaling: string;
  counterexample: string;
  cost: string;
  tests: string;
  playerSentence: string;
}

const LABEL_TO_FIELD = new Map<string, EvidenceField>(
  EVIDENCE_FIELDS.map((field) => [EVIDENCE_FIELD_LABELS[field], field]),
);

const SI_UNIT = /\b(joules?|newtons?|watts?|kilowatts?|pascals?|kelvins?|celsius|meters?|metres?|kilograms?|seconds?)\b/i;
const PATH_TOKEN = /(?:apps|packages|docs)\/[A-Za-z0-9_./-]+\.(?:ts|mts|mjs|md)/g;
const ENTRY_ID = /^[a-z][a-z0-9._-]*$/;
const FIELD_LINE = /^-\s+([^:]+):\s*(.*)$/;

const here = dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = resolve(here, "../../..");
export const EVIDENCE_DOC = resolve(REPO_ROOT, "docs/EVIDENCE.md");

const fail = (message: string): never => {
  throw new Error(message);
};

const emptyEntry = (id: string): EvidenceEntry => ({
  id,
  source: "",
  prediction: "",
  scaling: "",
  counterexample: "",
  cost: "",
  tests: "",
  playerSentence: "",
});

export const readUtf8 = (path: string): string => {
  const buf = readFileSync(path);
  if (buf.length >= 2 && ((buf[0] === 0xff && buf[1] === 0xfe) || (buf[0] === 0xfe && buf[1] === 0xff))) {
    fail(`${path} is not UTF-8`);
  }
  const text = buf.toString("utf8");
  if (text.includes("\uFFFD")) fail(`${path} is not valid UTF-8`);
  return text;
};

export const parseEvidenceLedger = (markdown: string): EvidenceEntry[] => {
  const entries: EvidenceEntry[] = [];
  let current: EvidenceEntry | null = null;
  const seenFields = new Set<EvidenceField>();

  const flush = (): void => {
    if (!current) return;
    entries.push(current);
    current = null;
    seenFields.clear();
  };

  for (const raw of markdown.split(/\r?\n/)) {
    const line = raw.trimEnd();
    const heading = /^###\s+(\S+)\s*$/.exec(line);
    if (heading) {
      flush();
      const id = heading[1] ?? "";
      if (!ENTRY_ID.test(id)) fail(`evidence heading ${id} is not a ledger id`);
      current = emptyEntry(id);
      continue;
    }
    if (!current) continue;
    const fieldLine = FIELD_LINE.exec(line.trim());
    if (!fieldLine) continue;
    const label = (fieldLine[1] ?? "").trim();
    const field = LABEL_TO_FIELD.get(label);
    if (!field) continue;
    if (seenFields.has(field)) fail(`effect ${current.id} repeats ${EVIDENCE_FIELD_LABELS[field]}`);
    seenFields.add(field);
    current[field] = (fieldLine[2] ?? "").trim();
  }
  flush();
  return entries;
};

const pathsIn = (text: string): string[] => text.match(PATH_TOKEN) ?? [];

const requireExistingPaths = (id: string, field: EvidenceField, text: string, root: string): void => {
  const paths = pathsIn(text);
  if (paths.length === 0) {
    fail(`effect ${id} ${EVIDENCE_FIELD_LABELS[field]} cites no repository path`);
  }
  for (const rel of paths) {
    if (!existsSync(resolve(root, rel))) {
      fail(`effect ${id} ${EVIDENCE_FIELD_LABELS[field]} cites missing path ${rel}`);
    }
  }
};

export const lintEvidenceEntries = (
  entries: readonly EvidenceEntry[],
  options: { root?: string; requiredIds?: readonly string[] } = {},
): void => {
  const root = options.root ?? REPO_ROOT;
  const requiredIds = options.requiredIds ?? REQUIRED_EVIDENCE_IDS;
  const seen = new Set<string>();

  for (const id of requiredIds) {
    if (!entries.some((entry) => entry.id === id)) {
      fail(`effect ${id} lacks an evidence entry`);
    }
  }

  for (const entry of entries) {
    if (seen.has(entry.id)) fail(`duplicate evidence entry ${entry.id}`);
    seen.add(entry.id);

    for (const field of EVIDENCE_FIELDS) {
      if (!entry[field].trim()) {
        fail(`effect ${entry.id} lacks ${EVIDENCE_FIELD_MISSING[field]}`);
      }
    }

    requireExistingPaths(entry.id, "source", entry.source, root);
    requireExistingPaths(entry.id, "tests", entry.tests, root);

    if (SI_UNIT.test(entry.scaling)) {
      fail(`effect ${entry.id} dimensionless scaling cites an SI unit`);
    }
    if (!/[0-9%/×x]|dimensionless|ratio|fraction|multiplier|percent/i.test(entry.scaling)) {
      fail(`effect ${entry.id} lacks dimensionless scaling`);
    }
    if (!/[.!?]$/.test(entry.playerSentence.trim())) {
      fail(`effect ${entry.id} lacks a player-facing sentence`);
    }
    if (entry.playerSentence.trim().length < 24) {
      fail(`effect ${entry.id} lacks a player-facing sentence`);
    }
  }
};

export const lintEvidenceMarkdown = (
  markdown: string,
  options: { root?: string; requiredIds?: readonly string[] } = {},
): EvidenceEntry[] => {
  const entries = parseEvidenceLedger(markdown);
  lintEvidenceEntries(entries, options);
  return entries;
};

export const lintEvidenceFile = (
  path: string = EVIDENCE_DOC,
  options: { root?: string; requiredIds?: readonly string[] } = {},
): EvidenceEntry[] => {
  if (!existsSync(path)) fail(`evidence ledger missing: ${path}`);
  return lintEvidenceMarkdown(readUtf8(path), options);
};

export const traitEvidenceIds = (): TraitId[] => TRAITS.map((trait) => trait.id);
