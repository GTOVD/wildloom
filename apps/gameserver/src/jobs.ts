/** C12 exploration jobs. One station request: observe a meadow spirit, swim,
 * then return. The reward is a one-time cosmetic field patch, never stats. */

import { habitats, type Kind, type Point } from "@wildloom/protocol";

export const JOB_ID = "meadow-circuit";
export const JOB_TITLE = "Clover Downs circuit";
export const MEADOW_BIOME = "neutral_arena";
export const FIELD_PATCH_ID = "cosmetic.field.clover";
export const FIELD_PATCH_NAME = "Clover Downs field patch";
export const MEADOW_KINDS: readonly Kind[] = habitats[MEADOW_BIOME]!.kinds;

export type JobBook = {
  observed: boolean;
  swam: boolean;
  complete: boolean;
  patch: boolean;
};

export type JobStepView = {
  id: "observe" | "swim" | "return";
  label: string;
  done: boolean;
};

export type JobView = {
  id: typeof JOB_ID;
  title: typeof JOB_TITLE;
  observed: boolean;
  swam: boolean;
  complete: boolean;
  patch?: string;
  steps: JobStepView[];
  hint: string;
};

export function emptyJobs(): JobBook {
  return { observed: false, swam: false, complete: false, patch: false };
}

export function cloneJobs(book: JobBook | undefined): JobBook {
  const src = book ?? emptyJobs();
  return {
    observed: !!src.observed,
    swam: !!src.swam,
    complete: !!src.complete,
    patch: !!src.patch,
  };
}

/** Missing or out-of-order flags collapse to the longest legal prefix. */
export function readJobs(raw: unknown): JobBook {
  if (!raw || typeof raw !== "object") return emptyJobs();
  const src = raw as Record<string, unknown>;
  const observed = src.observed === true;
  const swam = observed && src.swam === true;
  const complete = swam && src.complete === true;
  return {
    observed,
    swam,
    complete,
    patch: complete,
  };
}

export function jobsEqual(a: JobBook, b: JobBook): boolean {
  return a.observed === b.observed && a.swam === b.swam
    && a.complete === b.complete && a.patch === b.patch;
}

export function isMeadowSpirit(
  wild: Point & { element: string },
  biomeAt: (p: Point) => string,
): boolean {
  return biomeAt(wild) === MEADOW_BIOME && (MEADOW_KINDS as readonly string[]).includes(wild.element);
}

export function noteObserve(book: JobBook, meadowSpirit: boolean): JobBook {
  const next = cloneJobs(book);
  if (!meadowSpirit || next.complete || next.observed) return next;
  next.observed = true;
  return next;
}

export function noteSwim(book: JobBook, swimmingInWater: boolean): JobBook {
  const next = cloneJobs(book);
  if (!swimmingInWater || next.complete || !next.observed || next.swam) return next;
  next.swam = true;
  return next;
}

export function noteReturn(book: JobBook, atStation: boolean): JobBook {
  const next = cloneJobs(book);
  if (!atStation || next.complete || !next.swam) return next;
  next.complete = true;
  next.patch = true;
  return next;
}

export function viewJobs(book: JobBook | undefined): JobView {
  const current = readJobs(book);
  const hint = current.complete
    ? `${FIELD_PATCH_NAME} is pinned in this journal. Later visits do not grant another.`
    : !current.observed
      ? "Meet a meadow spirit in Clover Downs, then swim, then return to the field station."
      : !current.swam
        ? "Swim in deep water, then return to the field station."
        : "Return to the field station to receive the field patch.";
  return {
    id: JOB_ID,
    title: JOB_TITLE,
    observed: current.observed,
    swam: current.swam,
    complete: current.complete,
    ...(current.patch ? { patch: FIELD_PATCH_NAME } : {}),
    steps: [
      { id: "observe", label: "Observe a meadow spirit", done: current.observed },
      { id: "swim", label: "Swim", done: current.swam },
      { id: "return", label: "Return to the field station", done: current.complete },
    ],
    hint,
  };
}
