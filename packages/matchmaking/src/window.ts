/** Opening public-rating window, in Elo points. */
export const BASE_WINDOW = 50;
/** Wait interval after which the window grows. */
export const WIDEN_EVERY_MS = 10_000;
/** Points added to the window after each wait interval. */
export const WIDEN_STEP = 50;
/** Hard cap so sparse queues cannot pair arbitrary ratings. */
export const MAX_WINDOW = 400;

/** Public-rating window after `waitMs` in queue. */
export function ratingWindow(waitMs: number): number {
  const waited = Number.isFinite(waitMs) ? Math.max(0, waitMs) : 0;
  const steps = Math.floor(waited / WIDEN_EVERY_MS);
  return Math.min(MAX_WINDOW, BASE_WINDOW + steps * WIDEN_STEP);
}
