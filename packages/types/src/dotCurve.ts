// Unified Design V3 §2.2 — canonical damage-over-time curve shape ids.
//
// The evaluator lives in @wildloom/combat (kernels/dot.ts); the shape union
// lives here so types, data JSON and the UI can all reference one vocabulary
// without a circular dependency.

export const DOT_CURVE_SHAPES = ["decay", "ramp", "oscillate", "threshold"] as const;
export type DotCurveShape = (typeof DOT_CURVE_SHAPES)[number];