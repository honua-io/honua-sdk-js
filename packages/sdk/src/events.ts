import type { HonuaEvent, HonuaEventMap, HonuaSubscription, SubscribeOptions } from "./types.js";

export function createSubscription(cleanup: () => void, signal?: AbortSignal): HonuaSubscription {
  let active = true;
  const unsubscribe = (() => {
    if (!active) return;
    active = false;
    signal?.removeEventListener("abort", unsubscribe);
    cleanup();
  }) as HonuaSubscription;

  unsubscribe[Symbol.dispose] = unsubscribe;

  if (signal) {
    if (signal.aborted) {
      unsubscribe();
    } else {
      signal.addEventListener("abort", unsubscribe, { once: true });
    }
  }

  return unsubscribe;
}

export interface HonuaEventBus {
  on<K extends keyof HonuaEventMap>(
    topic: K,
    handler: (event: HonuaEvent<HonuaEventMap[K]>) => void,
    options?: SubscribeOptions,
  ): HonuaSubscription;
  emit<K extends keyof HonuaEventMap>(
    topic: K,
    data: HonuaEventMap[K],
    meta?: { readonly sourceId?: string; readonly cursor?: string },
  ): HonuaEvent<HonuaEventMap[K]>;
  clear(): void;
  readonly listenerCount: number;
}

export function createEventBus(): HonuaEventBus {
  return createChildBus();
}

export function createChildBus(parent?: HonuaEventBus): HonuaEventBus {
  const listeners = new Map<string, Set<(event: HonuaEvent<any>) => void>>();

  return {
    on(topic, handler, options) {
      const key = String(topic);
      if (options?.signal?.aborted) {
        return createSubscription(() => {});
      }
      let set = listeners.get(key);
      if (!set) {
        set = new Set();
        listeners.set(key, set);
      }
      set.add(handler);
      return createSubscription(() => {
        const current = listeners.get(key);
        if (!current) return;
        current.delete(handler);
        if (current.size === 0) listeners.delete(key);
      }, options?.signal);
    },

    emit(topic, data, meta) {
      const key = String(topic);
      const event: HonuaEvent<any> = {
        topic: key,
        time: new Date().toISOString(),
        ...(meta?.sourceId !== undefined ? { sourceId: meta.sourceId } : {}),
        ...(meta?.cursor !== undefined ? { cursor: meta.cursor } : {}),
        data,
      };
      const set = listeners.get(key);
      if (set) {
        for (const fn of Array.from(set)) {
          fn(event);
        }
      }
      parent?.emit(topic, data, meta);
      return event;
    },

    clear() {
      listeners.clear();
      parent = undefined;
    },

    get listenerCount() {
      let total = 0;
      for (const set of listeners.values()) total += set.size;
      return total;
    },
  };
}
