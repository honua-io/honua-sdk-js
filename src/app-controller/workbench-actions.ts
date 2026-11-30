/**
 * Running a registered workbench action and calling a persistence hook, with
 * every failure turned into an outcome or a typed controller error.
 *
 * @module
 */
import { HonuaControllerError } from "./controller.js";
import type { HonuaWorkbenchActionDefinition, HonuaWorkbenchActionOutcome } from "./workbench-types.js";
import type { HonuaWorkbench } from "./workbench.js";

export function workbenchError(message: string): HonuaControllerError {
  return new HonuaControllerError("invalid-workbench", `HonuaWorkbench ${message}`);
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export interface WorkbenchActionRun {
  readonly action: HonuaWorkbenchActionDefinition;
  readonly input: unknown;
  readonly workbench: HonuaWorkbench;
  /** Whether the host configured the publish hook a `published` action needs. */
  readonly canPublish: boolean;
}

/** Runs the action; a thrown or rejected handler is a `failed` outcome, a published action with no hook is `refused`. */
export async function runWorkbenchAction(run: WorkbenchActionRun): Promise<HonuaWorkbenchActionOutcome> {
  const base = { actionId: run.action.id, mutationClass: run.action.mutationClass };
  if (run.action.mutationClass === "published" && !run.canPublish) {
    return { ...base, status: "refused", errorMessage: "A published action needs a proposePublication hook." };
  }
  try {
    return {
      ...base,
      status: "completed",
      result: await run.action.run({ input: run.input, workbench: run.workbench }),
    };
  } catch (error) {
    return { ...base, status: "failed", errorMessage: messageOf(error) };
  }
}

/** Calls a host persistence hook, reporting a throw as a `persistence-failed` controller error. */
export async function callPersistenceHook<T>(name: string, call: () => T | Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (error) {
    throw new HonuaControllerError("persistence-failed", `HonuaWorkbench ${name} hook failed: ${messageOf(error)}`);
  }
}
