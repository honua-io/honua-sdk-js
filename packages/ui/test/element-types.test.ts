// @vitest-environment jsdom
import {
  HONUA_ELEMENT_ATTRIBUTES,
  type HonuaElementAttributeName,
  type HonuaIndicatorElement,
  type HonuaMapElement,
} from "@honua/ui";
import type { HonuaIntrinsicElements } from "@honua/ui/react";
import { expect, expectTypeOf, it } from "vitest";

it("infers custom element types from document.querySelector", () => {
  expectTypeOf(document.querySelector("honua-map")).toEqualTypeOf<HonuaMapElement | null>();
  expectTypeOf(document.querySelector("honua-indicator")).toEqualTypeOf<HonuaIndicatorElement | null>();
  expect(HONUA_ELEMENT_ATTRIBUTES["honua-scale-bar"]).toEqual(["unit", "position", "max-width"]);
});

it("derives React JSX prop names from observedAttributes", () => {
  expectTypeOf<HonuaElementAttributeName<"honua-scale-bar">>().toEqualTypeOf<"unit" | "position" | "max-width">();
  expectTypeOf<"follow-extent">().toMatchTypeOf<keyof HonuaIntrinsicElements["honua-indicator"]>();
  expectTypeOf<"popup-fields">().toMatchTypeOf<keyof HonuaIntrinsicElements["honua-map"]>();
  expectTypeOf<"allow-reorder">().toMatchTypeOf<keyof HonuaIntrinsicElements["honua-layer-list"]>();
});
