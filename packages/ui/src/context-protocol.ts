import type { ExplorationContext } from "./context.js";
import type { RegisteredSourceInput } from "./types.js";

export const HONUA_EXPLORATION_CONTEXT_KEY = Symbol.for("honua.exploration.context");

export type ContextCallback<T> = (value: T, unsubscribe?: () => void) => void;

/**
 * Standard W3C Community Group `context-request` event.
 * Enables zero-MutationObserver hierarchical discovery between `<honua-*>` descendants
 * and their enclosing `<honua-exploration>` provider.
 */
export class ContextRequestEvent<T = ExplorationContext> extends Event {
  readonly context: unknown;
  readonly callback: ContextCallback<T>;
  readonly subscribe: boolean;

  constructor(context: unknown, callback: ContextCallback<T>, subscribe = true) {
    super("context-request", { bubbles: true, composed: true, cancelable: true });
    this.context = context;
    this.callback = callback;
    this.subscribe = subscribe;
  }
}

export interface ContextProviderElement extends HTMLElement {
  readonly context: ExplorationContext;
}

const sourceRegistry = new Map<string, RegisteredSourceInput>();
const sourceWaiters = new Map<string, Set<(input: RegisteredSourceInput) => void>>();

/**
 * Register a local or mock source by name so declarative `<honua-exploration source="maui-parcels">`
 * hydrates with zero imperative glue, regardless of script execution order.
 */
export function registerHonuaSource(name: string, input: RegisteredSourceInput): void {
  sourceRegistry.set(name, input);
  const listeners = sourceWaiters.get(name);
  if (listeners) {
    for (const fn of [...listeners]) {
      fn(input);
    }
  }
}

export function onRegisteredHonuaSource(name: string, callback: (input: RegisteredSourceInput) => void): () => void {
  let set = sourceWaiters.get(name);
  if (!set) {
    set = new Set();
    sourceWaiters.set(name, set);
  }
  set.add(callback);
  return () => {
    set?.delete(callback);
    if (set && set.size === 0) sourceWaiters.delete(name);
  };
}

export function getRegisteredHonuaSource(name: string): RegisteredSourceInput | undefined {
  return sourceRegistry.get(name);
}

export function unregisterHonuaSource(name: string): boolean {
  return sourceRegistry.delete(name);
}

export function requestExplorationContext(
  element: HTMLElement,
  onContext: (context: ExplorationContext) => void,
): () => void {
  let providerUnsubscribe: (() => void) | undefined;
  let bound = false;

  const deliver = (ctx: ExplorationContext, unsub?: () => void) => {
    bound = true;
    providerUnsubscribe = unsub;
    onContext(ctx);
  };

  // 1. Explicit target reference (`for`, `exploration`, or `map` attribute)
  const targetId =
    element.getAttribute("exploration") ?? element.getAttribute("for") ?? element.getAttribute("map") ?? null;
  if (targetId && typeof document !== "undefined") {
    const targetEl = document.getElementById(targetId) as ContextProviderElement | null;
    if (targetEl && "context" in targetEl && targetEl.context) {
      deliver(targetEl.context);
      return () => {
        providerUnsubscribe?.();
      };
    }
  }

  // 2. W3C `context-request` event bubbling up to nearest `<honua-exploration>`
  const req = new ContextRequestEvent<ExplorationContext>(HONUA_EXPLORATION_CONTEXT_KEY, deliver, true);
  element.dispatchEvent(req);

  // 3. Fallback when sibling `<honua-exploration>` mounts after a referenced child
  if (!bound && targetId && typeof queueMicrotask === "function") {
    queueMicrotask(() => {
      if (bound || !element.isConnected) return;
      const targetEl = document.getElementById(targetId) as ContextProviderElement | null;
      if (targetEl && "context" in targetEl && targetEl.context) {
        deliver(targetEl.context);
      }
    });
  }

  return () => {
    providerUnsubscribe?.();
    providerUnsubscribe = undefined;
  };
}
