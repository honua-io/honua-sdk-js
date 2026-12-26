import type { HonuaElementTag } from "@honua/ui";
import type {
  HonuaElementPropsMap,
  HonuaPreactIntrinsicElements,
  HonuaSolidIntrinsicElements,
  HonuaSvelteIntrinsicElements,
  HonuaVueCustomElements,
} from "@honua/ui/frameworks";
import { expectTypeOf, it } from "vitest";

it("exposes all registered Honua elements across Vue, Svelte, Solid, and Preact maps", () => {
  expectTypeOf<keyof HonuaElementPropsMap>().toEqualTypeOf<HonuaElementTag>();
  expectTypeOf<keyof HonuaVueCustomElements>().toEqualTypeOf<HonuaElementTag>();
  expectTypeOf<keyof HonuaSvelteIntrinsicElements>().toEqualTypeOf<HonuaElementTag>();
  expectTypeOf<keyof HonuaSolidIntrinsicElements>().toEqualTypeOf<HonuaElementTag>();
  expectTypeOf<keyof HonuaPreactIntrinsicElements>().toEqualTypeOf<HonuaElementTag>();
});

it("derives observed attribute props and typed custom events", () => {
  expectTypeOf<"follow-extent">().toMatchTypeOf<keyof HonuaVueCustomElements["honua-indicator"]>();
  expectTypeOf<"on:honua:select">().toMatchTypeOf<keyof HonuaSvelteIntrinsicElements["honua-map"]>();
  expectTypeOf<"on:honua:filter-change">().toMatchTypeOf<keyof HonuaSolidIntrinsicElements["honua-chart"]>();
  expectTypeOf<"onhonua:camera-change">().toMatchTypeOf<keyof HonuaPreactIntrinsicElements["honua-map"]>();
});
