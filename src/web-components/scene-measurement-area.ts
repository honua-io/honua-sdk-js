/** Rings whose spherical area `<honua-scene-measurement>` refuses to report. */

import type { SceneAnalysisPosition } from "../scene-workspace/analysis-widgets.js";
import { ringSelfIntersects } from "./measurement-units.js";

const FULL_TURN_DEGREES = 360;
const HALF_TURN_DEGREES = 180;

export type SceneAreaProblem = "self-intersecting" | "encloses-pole";

/** Signed longitude change from one vertex to the next, the short way round. */
function longitudeStep(from: SceneAnalysisPosition, to: SceneAnalysisPosition): number {
  const delta = to.longitude - from.longitude;
  return delta - Math.round(delta / FULL_TURN_DEGREES) * FULL_TURN_DEGREES;
}

/** Whether walking the closed ring turns a full circle of longitude, which only a ring around a pole does. */
function enclosesPole(positions: readonly SceneAnalysisPosition[]): boolean {
  let winding = 0;
  positions.forEach((position, index) => {
    winding += longitudeStep(position, positions[(index + 1) % positions.length] as SceneAnalysisPosition);
  });
  return Math.abs(winding) > HALF_TURN_DEGREES;
}

/** Why the ring has no single area the spherical sum can report, or `undefined` when it does. */
export function sceneAreaProblem(positions: readonly SceneAnalysisPosition[]): SceneAreaProblem | undefined {
  if (ringSelfIntersects(positions.map(({ longitude, latitude }) => [longitude, latitude] as const))) {
    return "self-intersecting";
  }
  return enclosesPole(positions) ? "encloses-pole" : undefined;
}
