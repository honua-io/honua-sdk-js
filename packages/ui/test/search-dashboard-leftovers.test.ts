// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createExplorationContext } from "../src/context.js";
import type { HonuaSearchElement } from "../src/elements/controls.js";
import { defineHonuaElements } from "../src/elements/register.js";
import { registerHonuaSource, unregisterHonuaSource } from "../src/index.js";

beforeEach(() => {
  defineHonuaElements();
  document.body.innerHTML = "";
  window.location.hash = "";
});

afterEach(() => {
  document.body.innerHTML = "";
  window.location.hash = "";
  unregisterHonuaSource("d-leftovers");
  vi.restoreAllMocks();
});

it("notes that search only filters loaded rows when a geocoder or client is set", async () => {
  registerHonuaSource("d-leftovers", {
    features: [
      { type: "Feature", id: "1", geometry: { type: "Point", coordinates: [0, 0] }, properties: { name: "A" } },
    ],
  });
  document.body.innerHTML = `<honua-exploration source="d-leftovers"><honua-search id="s"></honua-search></honua-exploration>`;
  await new Promise((r) => setTimeout(r, 20));
  const search = document.querySelector<HonuaSearchElement>("#s")!;
  search.geocoder = { geocode: async () => [] };
  const input = search.querySelector("input")!;
  input.value = "A";
  input.dispatchEvent(new Event("input", { bubbles: true }));
  await new Promise((r) => setTimeout(r, 20));
  expect(search.querySelector(".honua-search-meta")?.textContent).toContain("loaded rows");
});

it("clamps a sub-day time-slider step to whole days on a day-only date field", async () => {
  const ctx = createExplorationContext({
    features: [
      { type: "Feature", id: "1", geometry: null, properties: { day: "2026-01-01" } },
      { type: "Feature", id: "2", geometry: null, properties: { day: "2026-01-03" } },
    ],
    aggregationProvider: {
      aggregate: async ({ kind }) => ({
        value: kind === "min" ? Date.UTC(2026, 0, 1) : Date.UTC(2026, 0, 3),
        count: 3,
      }),
    },
  });
  const slider = document.createElement("honua-time-slider");
  slider.setAttribute("field", "day");
  slider.setAttribute("step", String(12 * 3_600_000));
  slider.setAttribute("mode", "window");
  (slider as unknown as { context: typeof ctx }).context = ctx;
  document.body.appendChild(slider);
  await vi.waitFor(() => {
    expect(slider.querySelectorAll(".honua-time-bounds span").length).toBeGreaterThan(0);
  });
  const text = slider.textContent ?? "";
  expect(text).not.toMatch(/T\d\d:\d\d/);
  ctx.dispose();
});

it("warns when sync-url cannot save the map view or replaceState fails", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  registerHonuaSource("d-leftovers", {
    features: [
      { type: "Feature", id: "1", geometry: { type: "Point", coordinates: [0, 0] }, properties: { name: "A" } },
    ],
  });
  document.body.innerHTML = `<honua-exploration source="d-leftovers" sync-url><honua-map publish="none"></honua-map></honua-exploration>`;
  await new Promise((r) => setTimeout(r, 30));
  expect(warn).toHaveBeenCalledWith(expect.stringMatching(/sync-url.*publish/i));
});
