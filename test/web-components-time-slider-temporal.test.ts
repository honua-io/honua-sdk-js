// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TemporalAsOfResponse, TemporalCapability } from "../src/core/temporal-types.js";
import { type HonuaTimeSliderElement, defineHonuaWebComponents } from "../src/web-components/index.js";

const SUPPORTED_CAP: TemporalCapability = {
  serviceId: "parcels",
  layerId: 0,
  supportsHistory: true,
  supportsAsOf: true,
  cursorKind: "Generation",
  currentGeneration: 10,
  deferred: { supportsDiff: true, supportsTimeline: true, supportsAttribution: false, supportsRollback: false },
};

const SAMPLE_SNAPSHOT: TemporalAsOfResponse = {
  serviceId: "parcels",
  layerId: 0,
  requestedCursorKind: "Timestamp",
  resolvedGeneration: 8,
  currentGeneration: 10,
  features: [{ objectId: 1, operation: "Insert", changedAt: "2026-10-01T00:00:00.000Z" }],
};

beforeEach(() => {
  defineHonuaWebComponents();
  document.body.replaceChildren();
});

describe("<honua-time-slider> temporal history binding", () => {
  it("marks slider unavailable when layer capabilities report no as-of history", async () => {
    const slider = document.createElement("honua-time-slider") as HonuaTimeSliderElement;
    document.body.append(slider);
    const client = {
      capabilities: vi.fn(async () => ({ ...SUPPORTED_CAP, supportsHistory: false, supportsAsOf: false })),
      queryAsOf: vi.fn(),
    };
    const binding = slider.bindTemporalHistory({
      client,
      layer: { serviceId: "parcels", layerId: 0 },
      onSnapshot: () => undefined,
    });
    await binding.refresh();
    expect(slider.getAttribute("unavailable-reason")).toContain("temporal as-of history");
    expect(client.queryAsOf).not.toHaveBeenCalled();
  });
});

describe("<honua-time-slider> temporal scrubbing", () => {
  it("queries as-of on honua-time-change and disposes cleanly on disconnect", async () => {
    const slider = document.createElement("honua-time-slider") as HonuaTimeSliderElement;
    document.body.append(slider);
    const snapshots: TemporalAsOfResponse[] = [];
    const client = { capabilities: vi.fn(async () => SUPPORTED_CAP), queryAsOf: vi.fn(async () => SAMPLE_SNAPSHOT) };
    slider.bindTemporalHistory({
      client,
      layer: { serviceId: "parcels", layerId: 0 },
      limit: 100,
      onSnapshot: (snap) => snapshots.push(snap),
    });

    const endMs = Date.UTC(2026, 9, 1, 12, 0, 0);
    slider.dispatchEvent(
      new CustomEvent("honua-time-change", { detail: { window: { start: endMs - 3600_000, end: endMs } } }),
    );
    await vi.waitFor(() => expect(snapshots).toHaveLength(1));
    expect(client.queryAsOf).toHaveBeenCalledWith(
      { serviceId: "parcels", layerId: 0 },
      expect.objectContaining({ timestamp: "2026-10-01T12:00:00.000Z", limit: 100 }),
    );

    slider.remove();
    slider.dispatchEvent(
      new CustomEvent("honua-time-change", { detail: { window: { start: endMs, end: endMs + 1 } } }),
    );
    await Promise.resolve();
    expect(client.queryAsOf).toHaveBeenCalledTimes(1);
  });
});
