// F11 closed level-cap vote record. Ranked stays off, so the vote stays
// closed. A record may list at most two additional caps for publication.
// Live friendly duels stay at level 5. Open Arena stays available.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { rankedLive } from "./rankedGate.js";

export const F11_TICKET = "F11" as const;
export const FRIENDLY_LEVEL_CAP = 5;
export const MAX_ADDITIONAL_LEVEL_CAPS = 2;
export const SEASON_VOTE_FILE = "season-vote.json";
export const LEVEL_CAP_MIN = 1;
export const LEVEL_CAP_MAX = 100;

export type SeasonVoteStatus = "closed";

export interface SeasonVoteRecord {
  ticket: typeof F11_TICKET;
  kind: "level-cap-vote";
  status: SeasonVoteStatus;
  voteOpen: false;
  rankedLive: false;
  liveFriendly: typeof FRIENDLY_LEVEL_CAP;
  maxAdditional: typeof MAX_ADDITIONAL_LEVEL_CAPS;
  additional: number[];
  liveAdditional: [];
  openArenaKept: true;
  ballots: [];
  note: string;
}

const CLOSED_NOTE =
  "The level-cap vote is closed while ranked is off. A closed record may list " +
  "at most two additional caps. Live friendly duels stay at level 5. Open Arena " +
  "stays available. Extra listed caps are not live formats.";

export class SeasonVoteError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SeasonVoteError";
  }
}

export function liveFriendlyLevelCap(_record?: SeasonVoteRecord): typeof FRIENDLY_LEVEL_CAP {
  return FRIENDLY_LEVEL_CAP;
}

export function liveAdditionalLevelCaps(_record?: SeasonVoteRecord): [] {
  return [];
}

export function assertAdditionalLevelCaps(additional: readonly number[]): number[] {
  if (additional.length > MAX_ADDITIONAL_LEVEL_CAPS) {
    throw new SeasonVoteError(
      `a season may vote at most ${MAX_ADDITIONAL_LEVEL_CAPS} additional level caps`,
    );
  }
  const caps = additional.map((cap) => {
    if (!Number.isInteger(cap) || cap < LEVEL_CAP_MIN || cap > LEVEL_CAP_MAX) {
      throw new SeasonVoteError(`level cap ${cap} is outside ${LEVEL_CAP_MIN}-${LEVEL_CAP_MAX}`);
    }
    if (cap === FRIENDLY_LEVEL_CAP) {
      throw new SeasonVoteError("the live friendly level-5 cap is already published");
    }
    return cap;
  });
  if (new Set(caps).size !== caps.length) {
    throw new SeasonVoteError("additional level caps must be distinct");
  }
  return caps;
}

export function defaultClosedVote(): SeasonVoteRecord {
  return buildClosedVoteRecord();
}

export function buildClosedVoteRecord(opts: {
  additional?: readonly number[];
} = {}): SeasonVoteRecord {
  if (rankedLive()) {
    throw new SeasonVoteError("F11 vote record must not run with ranked live");
  }
  const additional = assertAdditionalLevelCaps(opts.additional ?? []);
  return {
    ticket: F11_TICKET,
    kind: "level-cap-vote",
    status: "closed",
    voteOpen: false,
    rankedLive: false,
    liveFriendly: FRIENDLY_LEVEL_CAP,
    maxAdditional: MAX_ADDITIONAL_LEVEL_CAPS,
    additional,
    liveAdditional: [],
    openArenaKept: true,
    ballots: [],
    note: CLOSED_NOTE,
  };
}

export function parseSeasonVote(raw: unknown): SeasonVoteRecord {
  if (!raw || typeof raw !== "object") {
    throw new SeasonVoteError("season vote record must be an object");
  }
  const row = raw as Record<string, unknown>;
  if (row.ticket !== F11_TICKET) {
    throw new SeasonVoteError("season vote record ticket must be F11");
  }
  if (row.kind !== "level-cap-vote") {
    throw new SeasonVoteError("season vote record kind must be level-cap-vote");
  }
  if (row.status !== "closed" || row.voteOpen !== false) {
    throw new SeasonVoteError("no level-cap vote is open while ranked is off");
  }
  if (row.rankedLive !== false) {
    throw new SeasonVoteError("F11 vote record must not run with ranked live");
  }
  if (row.liveFriendly !== FRIENDLY_LEVEL_CAP) {
    throw new SeasonVoteError("the live friendly cap stays level 5");
  }
  if (row.maxAdditional !== MAX_ADDITIONAL_LEVEL_CAPS) {
    throw new SeasonVoteError(
      `a season may vote at most ${MAX_ADDITIONAL_LEVEL_CAPS} additional level caps`,
    );
  }
  if (!Array.isArray(row.additional)) {
    throw new SeasonVoteError("season vote additional caps must be a list");
  }
  if (!Array.isArray(row.liveAdditional) || row.liveAdditional.length !== 0) {
    throw new SeasonVoteError("a closed vote does not enable extra live level caps");
  }
  if (row.openArenaKept !== true) {
    throw new SeasonVoteError("Open Arena stays available beside any listed level caps");
  }
  if (!Array.isArray(row.ballots) || row.ballots.length !== 0) {
    throw new SeasonVoteError("the level-cap vote is closed");
  }
  return buildClosedVoteRecord({ additional: row.additional as number[] });
}

export function loadSeasonVote(path: string): SeasonVoteRecord {
  if (!existsSync(path)) return defaultClosedVote();
  return parseSeasonVote(JSON.parse(readFileSync(path, "utf8")) as unknown);
}

export function writeSeasonVote(record: SeasonVoteRecord, path: string): string {
  const closed = parseSeasonVote(record);
  writeFileSync(path, `${JSON.stringify(closed, null, 2)}\n`, "utf8");
  return path;
}

export function openSeasonVote(): never {
  throw new SeasonVoteError("no level-cap vote is open while ranked is off");
}

export function castLevelCapBallot(_cap?: number): never {
  throw new SeasonVoteError("the level-cap vote is closed");
}
