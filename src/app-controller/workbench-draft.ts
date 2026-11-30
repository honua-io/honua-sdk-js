/**
 * The version a workbench's draft is based on, and the ordering of saves
 * against it. Saves run one at a time, each against the version the previous
 * one left; a save that resolves after another draft was opened is stale and
 * changes nothing.
 *
 * @module
 */
import type { HonuaWorkbenchPersistenceResult, HonuaWorkbenchVersion } from "./workbench-types.js";

export interface WorkbenchSaveResult {
  readonly result: HonuaWorkbenchPersistenceResult;
  /** False when another draft was opened while the save was in flight. */
  readonly current: boolean;
}

export class WorkbenchDraftBase {
  #base: HonuaWorkbenchVersion;
  #generation = 0;
  #queue: Promise<unknown> = Promise.resolve();

  public constructor(base: HonuaWorkbenchVersion | undefined) {
    this.#base = { ...base };
  }

  public version(): HonuaWorkbenchVersion {
    return { ...this.#base };
  }

  /** Switches to another draft; saves still in flight for the previous one become stale. */
  public open(base: HonuaWorkbenchVersion): void {
    this.#generation += 1;
    this.#base = { ...base };
  }

  /** Queues a save; on success, and only while still current, the base moves to the stored version. */
  public save(
    store: (base: HonuaWorkbenchVersion) => Promise<HonuaWorkbenchPersistenceResult>,
  ): Promise<WorkbenchSaveResult> {
    const generation = this.#generation;
    const run = async (): Promise<WorkbenchSaveResult> => {
      if (generation !== this.#generation) return { result: {}, current: false };
      const result = await store(this.version());
      const current = generation === this.#generation;
      if (current && !result.conflict)
        this.#base = { version: result.version, concurrencyToken: result.concurrencyToken };
      return { result, current };
    };
    const queued = this.#queue.then(run, run);
    this.#queue = queued.catch(() => undefined);
    return queued;
  }
}
