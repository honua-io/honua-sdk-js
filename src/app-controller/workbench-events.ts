/**
 * The workbench's typed event listeners plus its untyped change listeners,
 * which external stores (React's `useSyncExternalStore`) subscribe to.
 *
 * @module
 */
import { type FilterClause, type Unsubscribe, isExpressionFilterClause } from "../exploration/index.js";
import type {
  HonuaWorkbenchEvent,
  HonuaWorkbenchEventFor,
  HonuaWorkbenchEventType,
  HonuaWorkbenchFilterChangeEvent,
} from "./workbench-types.js";

type WorkbenchListener = (event: HonuaWorkbenchEvent) => void;

export class WorkbenchEventHub {
  readonly #listeners = new Map<HonuaWorkbenchEventType, Set<WorkbenchListener>>();
  readonly #changeListeners = new Set<() => void>();
  #revision = 0;

  /** Counts changes, so an external store can tell a stale snapshot from a current one. */
  public get revision(): number {
    return this.#revision;
  }

  public on<TType extends HonuaWorkbenchEventType>(
    type: TType,
    listener: (event: HonuaWorkbenchEventFor<TType>) => void,
  ): Unsubscribe {
    const listeners = this.#listeners.get(type) ?? new Set<WorkbenchListener>();
    this.#listeners.set(type, listeners);
    const registered = listener as WorkbenchListener;
    listeners.add(registered);
    return () => {
      listeners.delete(registered);
    };
  }

  public subscribe(listener: () => void): Unsubscribe {
    this.#changeListeners.add(listener);
    return () => {
      this.#changeListeners.delete(listener);
    };
  }

  /** Delivers a typed event, then tells every change listener. */
  public emit(event: HonuaWorkbenchEvent): void {
    for (const listener of [...(this.#listeners.get(event.type) ?? [])]) listener(event);
    this.notifyChange();
  }

  public notifyChange(): void {
    this.#revision += 1;
    for (const listener of [...this.#changeListeners]) listener();
  }

  public clear(): void {
    this.#listeners.clear();
    this.#changeListeners.clear();
  }
}

/** The `filter-change` event for the shared filters, naming the clauses that are filter expressions. */
export function filterChangeEvent(filters: Readonly<Record<string, FilterClause>>): HonuaWorkbenchFilterChangeEvent {
  const expressionClauseIds = Object.entries(filters)
    .filter(([, clause]) => isExpressionFilterClause(clause))
    .map(([id]) => id);
  return { type: "filter-change", mutationClass: "local", filters, expressionClauseIds };
}
