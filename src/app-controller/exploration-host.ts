/**
 * One state model for markup and code: a controller bound to the exploration
 * context a `<honua-exploration>` element declares.
 *
 * The controller reads and writes that host's context directly, so a
 * selection made in code reaches every control bound to the host, and a
 * filter a chart publishes reaches the controller and its workbench. A
 * controller stays on the context it was created with: assign the host's
 * `context` before creating it, and create a new controller if the host's
 * context is replaced later.
 *
 * @module
 */
import type { ExplorationContext } from "../exploration/index.js";
import { type HonuaController, type HonuaControllerOptions, createHonuaController } from "./controller.js";

/** What the binding needs from a `<honua-exploration>` element. */
export interface HonuaExplorationHostLike {
  readonly context: ExplorationContext;
}

export type HonuaExplorationHostControllerOptions = Omit<HonuaControllerOptions, "explorationContext">;

/** Creates a controller on the host's context. The context stays the host's; disposing the controller leaves it running. */
export function createExplorationHostController(
  host: HonuaExplorationHostLike,
  options: HonuaExplorationHostControllerOptions = {},
): HonuaController {
  return createHonuaController({ ...options, explorationContext: host.context });
}
