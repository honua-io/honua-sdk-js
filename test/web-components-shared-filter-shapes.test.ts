// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { watchAnalyticsStatistics } from "../src/analytics/index.js";
import { type HonuaFilterBuilderElement, defineHonuaFilterBuilder } from "../src/controls/filter-builder-element.js";
import { applyFilterBuilder } from "../src/controls/filter-builder.js";
import { createDeckGlAdapter, projectDeckGlHexbins } from "../src/deckgl/index.js";
import { createFilterRegistry, projectFilterRegistryToQuery } from "../src/filter-registry/index.js";
import {
  HONUA_MAP_FILTER_GAPS_EVENT,
  type HonuaChartElement,
  type HonuaExplorationElement,
  type HonuaIndicatorElement,
  type HonuaMapFilterGapsDetail,
  bindHonuaChartToStatistic,
  defineHonuaWebComponents,
  linkFeatureTableToExploration,
} from "../src/web-components/index.js";
import { parcelSource } from "./analytics-parcel-source.js";
import {
  PARCEL_DRAFT,
  SHARED_FILTER_SHAPES,
  type SharedFilterShape,
  parcelPositionsFor,
  recordingParcelTable,
} from "./helpers/shared-filter-shapes.js";

class Layer {
  readonly id: string;
  constructor(readonly props: Readonly<Record<string, unknown>>) {
    this.id = props.id as string;
  }
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function append<T extends HTMLElement>(tag: string, attributes: Record<string, string>): T {
  const element = document.createElement(tag) as T;
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
  document.body.append(element);
  return element;
}

function mapStub() {
  const element = append<HTMLElement>("honua-map", { exploration: "view", "exploration-layers": "parcels-fill" });
  const setFilter = vi.fn();
  Object.defineProperty(element, "map", { value: { setFilter, getLayer: () => ({ source: "parcels" }) } });
  const gaps: HonuaMapFilterGapsDetail[] = [];
  element.addEventListener(HONUA_MAP_FILTER_GAPS_EVENT, (event) => gaps.push((event as CustomEvent).detail));
  return { setFilter, gaps };
}

async function dashboard(shape: SharedFilterShape) {
  const { widgets, calls } = parcelSource({ pushdown: true });
  const map = mapStub();
  const indicator = append<HonuaIndicatorElement>("honua-indicator", { exploration: "view" });
  indicator.statisticSource = { widgets, statistic: { kind: "aggregate" }, artifactId: "parcel-count" };
  const builder = append<HonuaFilterBuilderElement>("honua-filter-builder", { id: "builder", exploration: "view" });
  builder.draft = { ...PARCEL_DRAFT, ...shape.draft };
  const exploration = append<HonuaExplorationElement>("honua-exploration", { id: "view", sources: "parcels" });
  const { table, requests } = recordingParcelTable();
  const unlinkTable = linkFeatureTableToExploration(
    table,
    exploration.context.connectView({ id: "grid", role: "grid" }),
  );
  const view = exploration.context.connectView({ id: "dashboard", role: "chart" });
  const batch = watchAnalyticsStatistics(
    widgets,
    { byZone: { kind: "grouped-count", field: "zone" } },
    { view, artifactId: "zones" },
  );
  const chart = append<HonuaChartElement>("honua-chart", {});
  bindHonuaChartToStatistic(chart, batch.figure("byZone"), { id: "zones" });
  await flush();
  const release = (): void => {
    unlinkTable();
    batch.dispose();
  };
  return { builder, map, calls, requests, release };
}

beforeEach(() => {
  defineHonuaWebComponents();
  defineHonuaFilterBuilder();
  document.body.replaceChildren();
});

afterEach(() => vi.restoreAllMocks());

async function reachesQueryingControls(shape: SharedFilterShape): Promise<void> {
  const { builder, calls, requests, release } = await dashboard(shape);
  const before = calls.length;
  await builder.apply();
  await flush();
  const filtered = calls.slice(before).map((call) => call.query);
  expect(filtered.some((query) => !query.aggregation?.groupBy?.length)).toBe(true);
  expect(filtered.some((query) => query.aggregation?.groupBy?.includes("zone"))).toBe(true);
  for (const query of filtered) expect(query.filter).toMatchObject(shape.filter);
  expect(requests.at(-1)?.filter).toMatchObject(shape.filter);
  release();
}

async function reachesMapStyle(shape: SharedFilterShape): Promise<void> {
  const { builder, map, release } = await dashboard(shape);
  await builder.apply();
  await flush();
  const applied = map.setFilter.mock.calls.at(-1)?.[1];
  const gaps = map.gaps.at(-1)?.gaps ?? [];
  if (shape.styleApplies) {
    expect(applied).toMatchObject(["any", ["==", ["get", "zone"], "R1"], [">", ["get", "value"], 500]]);
    expect(gaps).toEqual([]);
  } else {
    expect(applied).toBeNull();
    expect(gaps).toEqual([
      'The map cannot apply the shared filter "filter-builder:builder:0" because it tests location; the layer still shows features that filter excludes.',
    ]);
  }
  release();
}

function reachesHexbin(shape: SharedFilterShape): void {
  const registry = createFilterRegistry();
  applyFilterBuilder(registry, { ...PARCEL_DRAFT, ...shape.draft });
  const { query, runtimeFilterGaps } = projectFilterRegistryToQuery(registry.snapshot, { sourceId: "parcels" });
  expect(query.filter).toMatchObject(shape.filter);
  expect(runtimeFilterGaps?.length ?? 0).toBe(shape.styleApplies ? 0 : 1);
  const { positions, featureIds } = parcelPositionsFor(query);
  const adapter = createDeckGlAdapter({ peers: { ScatterplotLayer: Layer, SolidPolygonLayer: Layer } });
  const bins = projectDeckGlHexbins(adapter, {
    layerId: "parcels",
    positions,
    radiusMeters: 50,
    identity: { sourceId: "parcels", planId: "shared", featureIds },
  });
  expect(bins.totals.count).toBe(featureIds.length);
}

describe.each(SHARED_FILTER_SHAPES)("shared filter state holds $name", (shape) => {
  it("reaches the indicator, the chart and the table as the source query filter", () => reachesQueryingControls(shape));
  it("is applied by the map style, or the map says in words why not", () => reachesMapStyle(shape));
  it("reaches a hexbin through the registry's query projection", () => reachesHexbin(shape));
});
