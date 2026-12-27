// @vitest-environment jsdom
import { createExplorationContext } from "@honua/ui";
import { expect, it, vi } from "vitest";
import { MapGlController } from "../src/elements/map-gl.js";
import type { MapGlHost, MapLibreLike } from "../src/elements/map.js";

function createTestMap(): MapLibreLike {
  return {
    getBounds: () => ({
      getSouthWest: () => ({ lng: -1, lat: -1 }),
      getNorthEast: () => ({ lng: 1, lat: 1 }),
    }),
    getCenter: () => ({ lng: 0, lat: 0 }),
    getZoom: () => 10,
    getPitch: () => 0,
    getBearing: () => 0,
    jumpTo: () => {},
  };
}

function createTestHost(cx: ReturnType<typeof createExplorationContext>, uStat: ReturnType<typeof vi.fn>): MapGlHost {
  return {
    cx,
    ml: createTestMap(),
    ready: true,
    actorId: "map-1",
    ao: { actorId: "map-1" },
    canPublish: (slice: string) => slice === "extent",
    clearExtCam: () => {},
    glBridge: { uStat },
  } as unknown as MapGlHost;
}

it("refreshes map status bar when publishing its own viewport extent", () => {
  vi.useFakeTimers();
  const cx = createExplorationContext();
  cx.setFeatures([
    { type: "Feature", id: "1", geometry: { type: "Point", coordinates: [0, 0] }, properties: {} },
    { type: "Feature", id: "2", geometry: { type: "Point", coordinates: [20, 20] }, properties: {} },
  ]);

  const uStat = vi.fn();
  new MapGlController(createTestHost(cx, uStat)).easeCamera({ center: [0, 0], zoom: 10 }, 0);
  vi.advanceTimersByTime(150);

  expect(uStat).toHaveBeenCalledTimes(1);
  expect(uStat.mock.calls[0]?.[0].extentFeatures).toHaveLength(1);

  cx.dispose();
  vi.useRealTimers();
});
