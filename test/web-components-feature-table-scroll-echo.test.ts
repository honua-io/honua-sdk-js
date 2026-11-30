// @vitest-environment jsdom

import { expect, it, vi } from "vitest";

import { makeEngine, mount, shadow } from "./feature-table-element-fixture.js";

it("ignores a scroll event from a scroller a re-render already replaced", async () => {
  const element = mount();
  const engine = makeEngine();
  element.table = engine;
  await element.refresh();
  const replaced = shadow(element).querySelector<HTMLElement>("[data-scroller]");
  element.setAttribute("label", "Incidents");
  const setScroll = vi.spyOn(engine, "setScroll");

  replaced?.dispatchEvent(new Event("scroll"));
  expect(replaced?.isConnected).toBe(false);
  expect(setScroll).not.toHaveBeenCalled();

  shadow(element).querySelector<HTMLElement>("[data-scroller]")?.dispatchEvent(new Event("scroll"));
  expect(setScroll).toHaveBeenCalledTimes(1);
});
