// @vitest-environment jsdom
import { HonuaNetworkError, filter } from "@honua/sdk";
import { type HonuaExplorationElement, type HonuaTimeSliderElement, defineHonuaElements } from "@honua/ui";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { openPointLayer } from "../../sdk/test/support/point-layer.js";
import { LARGE, settle, show } from "./support/dashboard.js";

beforeAll(() => defineHonuaElements());
afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

const click = (selector: string) => document.querySelector<HTMLElement>(selector)!.click();

/** A dashboard on a large layer whose next rows do not arrive. */
async function showRefreshing(html: string): Promise<HonuaExplorationElement> {
  const { source } = openPointLayer(LARGE);
  const dashboard = show(html);
  await dashboard.context.attachSource(source);
  await settle();
  vi.spyOn(source, "query").mockReturnValue(new Promise(() => {}));
  return dashboard;
}

it("does not offer any export while the rows are being read again", async () => {
  const dashboard = await showRefreshing('<honua-export formats="csv,geojson,png,style"></honua-export>');
  const enabled = () => document.querySelectorAll("honua-export button:not(:disabled)").length;
  expect(enabled()).toBe(4);
  const exported = vi.fn();
  dashboard.addEventListener("honua:export", exported);
  dashboard.context.setFilter("rank", filter.eq("rank", 1));
  for (const button of document.querySelectorAll<HTMLElement>("honua-export button")) button.click();
  expect(exported).not.toHaveBeenCalled();
  await settle();
  expect(enabled()).toBe(0);
});

it("does not offer the CSV of a widget while the rows are being read again", async () => {
  const dashboard = await showRefreshing("<honua-chart menu group-by='zone'></honua-chart>");
  click("[data-wc-menu]");
  expect(document.querySelector("[data-wc-act=export-csv]")).not.toBeNull();
  const acted = vi.fn();
  dashboard.addEventListener("honua:widget-action", acted);
  dashboard.context.setFilter("rank", filter.eq("rank", 1));
  click("[data-wc-act=export-csv]");
  expect(acted).not.toHaveBeenCalled();
  await settle();
  if (!document.querySelector(".honua-wc-menu")) click("[data-wc-menu]");
  expect(document.querySelector("[data-wc-act=export-csv]")).toBeNull();
});

it("stops the playback of the time slider when the rows cannot be read", async () => {
  const { source } = openPointLayer(LARGE);
  const { context } = show('<honua-time-slider field="rank" interval="120"></honua-time-slider>');
  await context.attachSource(source);
  await vi.waitFor(() => expect(document.querySelector("[data-time-toggle]:not(:disabled)")).not.toBeNull());
  const slider = document.querySelector<HonuaTimeSliderElement>("honua-time-slider")!;
  const query = vi.spyOn(source, "query").mockRejectedValue(new HonuaNetworkError("connection lost"));
  slider.play();
  await vi.waitFor(() => expect(context.getSnapshot().error).toBe("connection lost"));
  const asked = query.mock.calls.length;
  await new Promise((done) => setTimeout(done, 400));
  expect(query.mock.calls.length).toBe(asked);
  query.mockRestore();
  context.setFilter("rank", filter.eq("rank", 1));
  await vi.waitFor(() => expect(document.querySelector("[data-time-toggle]")?.textContent).toBe("Play"), 5_000);
});

it("saves the camera that the page sets after the user moved a map that says no more", async () => {
  document.body.innerHTML = "<honua-exploration sync-url></honua-exploration>";
  const { context } = document.querySelector<HonuaExplorationElement>("honua-exploration")!;
  const addressView = () => new URLSearchParams(location.hash.slice(1)).get("cam");
  context.setExtent([10, 50, 12, 52], "map", { center: [11, 51], zoom: 7, pitch: 0, bearing: 0 });
  await vi.waitFor(() => expect(addressView()).toBe("11.0000,51.0000,7.00"));
  context.setCamera({ center: [-30, 10], zoom: 4 });
  await vi.waitFor(() => expect(addressView()).toBe("-30.0000,10.0000,4.00"));
  history.replaceState(null, "", location.pathname);
});

it("keeps the view of a link in the address of a map without WebGL, and follows its buttons", async () => {
  history.replaceState(null, "", "#cam=10.8000,50.4000,6.50");
  const addressView = () => new URLSearchParams(location.hash.slice(1)).get("cam");
  document.body.innerHTML = "<honua-exploration sync-url><honua-map></honua-map></honua-exploration>";
  const place = { type: "Feature", id: 1, geometry: { type: "Point", coordinates: [10, 50] }, properties: {} } as const;
  document.querySelector<HonuaExplorationElement>("honua-exploration")!.setFeatures([place], "places");
  await vi.waitFor(() => expect(document.querySelector("honua-map svg path, honua-map svg circle")).not.toBeNull());
  await settle();
  expect(addressView()).toBe("10.8000,50.4000,6.50");
  document.querySelector<HTMLElement>('honua-map [data-map-action="zoom-in"]')!.click();
  await vi.waitFor(() => expect(addressView()).toBe("10.8000,50.4000,6.82"));
  history.replaceState(null, "", location.pathname);
});
