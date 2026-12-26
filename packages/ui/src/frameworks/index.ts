/**
 * Derived custom-element type maps for Vue, Svelte, Solid, and Preact consumers.
 * Zero runtime overhead; derived directly from `ELEMENT_REGISTRY` in `@honua/ui`.
 * @packageDocumentation
 */

import type { HonuaElementAttributeName, HonuaElementTag, HonuaElementTagNameMap } from "../elements/register.js";

export type HonuaAttrValue = string | number | boolean | undefined;

export type HonuaElementEventMap = {
  "honua:select": CustomEvent<unknown>;
  "honua:filter-change": CustomEvent<unknown>;
  "honua:camera-change": CustomEvent<unknown>;
  "honua:layer-click": CustomEvent<unknown>;
  "honua:error": CustomEvent<unknown>;
};

export type HonuaElementPropsMap = {
  [K in HonuaElementTag]: Partial<Record<HonuaElementAttributeName<K>, HonuaAttrValue>> & {
    class?: string;
    id?: string;
    slot?: string;
    style?: string;
    part?: string;
  };
};

type FrameworkEventHandlers<Prefix extends string> = {
  [E in keyof HonuaElementEventMap as `${Prefix}${E}`]?: (event: HonuaElementEventMap[E]) => void;
};

/** Vue template / `GlobalComponents`-compatible props map for all registered Honua elements. */
export type HonuaVueCustomElements = {
  [K in HonuaElementTag]: HonuaElementPropsMap[K] & {
    ref?: (instance: HonuaElementTagNameMap[K] | null) => void;
  };
};

/** Svelte `svelteHTML.IntrinsicElements`-compatible props map with `on:honua:*` handlers. */
export type HonuaSvelteIntrinsicElements = {
  [K in HonuaElementTag]: HonuaElementPropsMap[K] & FrameworkEventHandlers<"on:">;
};

/** Solid `JSX.IntrinsicElements`-compatible props map with `on:` event handlers. */
export type HonuaSolidIntrinsicElements = {
  [K in HonuaElementTag]: HonuaElementPropsMap[K] & FrameworkEventHandlers<"on:">;
};

/** Preact `JSX.IntrinsicElements`-compatible props map with standard `on` handlers. */
export type HonuaPreactIntrinsicElements = {
  [K in HonuaElementTag]: HonuaElementPropsMap[K] & FrameworkEventHandlers<"on">;
};
