import type { ExplorationContext } from "./context.js";
import type { AttachSourceOptions, RegisteredSourceInput } from "./types.js";

export const HONUA_EXPLORATION_CONTEXT_KEY = Symbol.for("honua.exploration.context");

export type ContextCallback<T> = (value: T, unsubscribe?: () => void) => void;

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

const reg = new Map<string, RegisteredSourceInput>();
const waiters = new Map<string, Set<(input: RegisteredSourceInput) => void>>();

export function registerHonuaSource(name: string, input: RegisteredSourceInput): void {
  reg.set(name, input);
  waiters.get(name)?.forEach((fn) => fn(input));
}

export function onRegisteredHonuaSource(name: string, cb: (input: RegisteredSourceInput) => void): () => void {
  const set = waiters.get(name) ?? new Set<(input: RegisteredSourceInput) => void>();
  waiters.set(name, set);
  set.add(cb);
  return () => {
    set.delete(cb);
    if (!set.size) waiters.delete(name);
  };
}

export function getRegisteredHonuaSource(name: string): RegisteredSourceInput | undefined {
  return reg.get(name);
}

export function unregisterHonuaSource(name: string): boolean {
  return reg.delete(name);
}

export async function hydrateSourceInput(
  ctx: ExplorationContext,
  input: RegisteredSourceInput,
  fallbackId: string,
  options: Pick<AttachSourceOptions, "colorField" | "load"> = {},
): Promise<void> {
  if (typeof input === "object" && input !== null && "query" in input && typeof input.query === "function") {
    await ctx.attachSource(input, options);
    return;
  }
  if (!input || !("features" in input) || !Array.isArray(input.features)) return;
  if (input.layers) for (const l of input.layers) ctx.registerLayer(l);
  ctx.setFeatures(input.features, {
    sourceId: input.id ?? fallbackId,
    fields: input.fields,
    capabilities: input.capabilities,
    colorField: input.colorField ?? options.colorField,
  });
}

export function requestExplorationContext(
  el: HTMLElement,
  onContext: (context: ExplorationContext) => void,
): () => void {
  let unsub: (() => void) | undefined;
  let bound = false;
  const deliver = (ctx: ExplorationContext, u?: () => void) => {
    bound = true;
    unsub = u;
    onContext(ctx);
  };
  const tid = el.getAttribute("exploration") ?? el.getAttribute("for") ?? el.getAttribute("map");
  const tryId = () => {
    const t =
      tid && typeof document !== "undefined" ? (document.getElementById(tid) as ContextProviderElement | null) : null;
    if (t?.context) {
      deliver(t.context);
      return true;
    }
    return false;
  };
  if (tryId()) return () => unsub?.();
  el.dispatchEvent(new ContextRequestEvent<ExplorationContext>(HONUA_EXPLORATION_CONTEXT_KEY, deliver, true));
  if (!bound && tid && typeof queueMicrotask === "function") queueMicrotask(() => !bound && el.isConnected && tryId());
  return () => {
    unsub?.();
    unsub = undefined;
  };
}
