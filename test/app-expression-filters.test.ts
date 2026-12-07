import fs from "node:fs";
import path from "node:path";

import { expect, it } from "vitest";

import { INCIDENT_SOURCE_ID } from "../examples/realtime-incident-dashboard/src/fixtures.js";
import {
  applyIncidentProjection,
  createIncidentLayerFilter,
} from "../examples/realtime-incident-dashboard/src/projection.js";
import { createFixtureIncidentTransport } from "../examples/realtime-incident-dashboard/src/realtime-fixture.js";
import type { IncidentFeature } from "../examples/realtime-incident-dashboard/src/types.js";
import {
  applyProjection,
  createSpatialAnalyticsWorkbenchSession,
  describeUnsupportedAnalyticsFilters,
} from "../examples/spatial-analytics-workbench/src/model.js";
import { queryFilter } from "../src/contract/query-filter.js";
import { HonuaClient } from "../src/core/client.js";
import { point } from "../src/core/spatial-filter.js";
import { createExplorationContext, selectLinkedViewQueryProjection } from "../src/exploration/index.js";
import {
  type HonuaGeneratedAppFeatureInput,
  type HonuaGeneratedAppRuntimeEvent,
  type HonuaGeneratedAppVersion,
  previewGeneratedApp,
} from "../src/generated-app/index.js";
import { createRealtimeFeatureStore } from "../src/realtime/index.js";
import type { HonuaMapDocument, MaplibreMap } from "../src/runtime/index.js";

const NEAR_PIER = queryFilter.spatial("within-distance", point(-157.8722, 21.3074), { distanceMeters: 500 });
const RECENT_TIME = queryFilter.after("updatedAt", "2026-05-05T17:00:00Z");
const TITLE_PATTERN = queryFilter.like("title", "Harbor%");
const GENERATED_APP_FIXTURES = path.join(process.cwd(), "test/fixtures/generated-app");

function createGeneratedAppMockMap(): MaplibreMap & { readonly filterCalls: Array<[string, unknown]> } {
  const filterCalls: Array<[string, unknown]> = [];
  return {
    filterCalls,
    setStyle() {},
    getStyle: () => ({}),
    setFilter(layerId, filter) {
      filterCalls.push([layerId, filter]);
    },
    setFeatureState() {},
    getFeatureState: () => ({}),
    removeFeatureState() {},
    on() {},
    off() {},
    fitBounds() {},
    removeLayer() {},
    removeSource() {},
  };
}

async function loadGeneratedAppFixture() {
  const readJson = <T>(file: string) =>
    JSON.parse(fs.readFileSync(path.join(GENERATED_APP_FIXTURES, file), "utf8")) as T;
  const map = createGeneratedAppMockMap();
  const client = new HonuaClient({
    baseUrl: "https://mock.honua.test",
    fetchFn: async () => new Response("unused", { status: 200 }),
  });
  const result = await previewGeneratedApp(
    {
      appPackage: readJson<HonuaGeneratedAppVersion>("operations-dashboard-app-package.v1.json"),
      mapPackage: readJson<HonuaMapDocument>("operations-dashboard-map-package.v1.json"),
    },
    {
      mapFactory: () => ({ map }),
      mapLoadOptions: { client, skipCompatibilityCheck: true, applyInitialView: false },
      initialFeatures: readJson<ReadonlyArray<HonuaGeneratedAppFeatureInput>>("operations-dashboard-features.v1.json"),
    },
  );
  if (result.status === "error") throw new Error(result.errors.map((entry) => entry.message).join("; "));
  return { runtime: result.runtime, map };
}

function tableRowIds(model: ReturnType<Awaited<ReturnType<typeof loadGeneratedAppFixture>>["runtime"]["render"]>) {
  const table = model.widgets.find((entry) => entry.id === "incident-table");
  return table && "rows" in table ? table.rows.map((row) => row.id) : [];
}

it("generated-app runtime evaluates any-of and attribute-only expression clauses", async () => {
  const { runtime, map } = await loadGeneratedAppFixture();
  const anyOf = queryFilter.or(queryFilter.eq("district", "Harbor"), queryFilter.eq("severity", "high"));
  runtime.context.dispatch({ kind: "set-filter", id: "any-of", clause: { expression: anyOf } });
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  const anyOfModel = runtime.render();

  expect(tableRowIds(anyOfModel)).toEqual([1001, 1002, 1004, 1005]);
  expect(anyOfModel.filterDiagnostics).toBeUndefined();
  expect(map.filterCalls.at(-1)).toEqual([
    "incident-points",
    ["all", ["any", ["==", "district", "Harbor"], ["==", "severity", "high"]]],
  ]);

  runtime.context.dispatch({ kind: "clear-filter", id: "any-of" });
  const combo = queryFilter.and(
    queryFilter.isIn("district", ["Downtown", "Harbor"]),
    queryFilter.between("OBJECTID", 1001, 1004),
    queryFilter.isNull("resolvedAt"),
    queryFilter.not(queryFilter.eq("status", "monitoring")),
  );
  runtime.context.dispatch({ kind: "set-filter", id: "combo", clause: { expression: combo } });
  expect(tableRowIds(runtime.render())).toEqual([1001, 1002]);
  runtime.dispose();
});

it("generated-app runtime reports within-distance, temporal, and pattern clauses", async () => {
  const { runtime } = await loadGeneratedAppFixture();
  const events: HonuaGeneratedAppRuntimeEvent[] = [];
  runtime.on((event) => events.push(event));

  runtime.context.dispatch({ kind: "set-filter", id: "near-harbor", clause: { expression: NEAR_PIER } });
  runtime.context.dispatch({ kind: "set-filter", id: "recent-only", clause: { expression: RECENT_TIME } });
  runtime.context.dispatch({ kind: "set-filter", id: "title-like", clause: { expression: TITLE_PATTERN } });
  runtime.context.dispatch({
    kind: "set-filter",
    id: "scopedAway",
    clause: { expression: NEAR_PIER, appliesTo: ["other-source"] },
  });
  const model = runtime.render();

  expect(model.filterDiagnostics).toHaveLength(3);
  expect(model.filterDiagnostics?.[0]?.message).toContain("location");
  expect(model.filterDiagnostics?.[1]?.message).toContain("time");
  expect(model.filterDiagnostics?.[2]?.message).toContain("text pattern");
  expect(events.filter((event) => event.type === "filter-not-evaluated").map((event) => event.clauseId)).toEqual([
    "near-harbor",
    "recent-only",
    "title-like",
  ]);
  runtime.dispose();
});

it("realtime-incident-dashboard evaluates any-of and attribute-only expression clauses", () => {
  const store = createRealtimeFeatureStore<IncidentFeature>();
  store.connect(createFixtureIncidentTransport(), { sourceId: INCIDENT_SOURCE_ID });
  const context = createExplorationContext({ datasetId: "incident-expr", sourceIds: [INCIDENT_SOURCE_ID] });
  const filterView = context.connectView({ id: "incident-filters", role: "filter" });

  const anyOf = queryFilter.or(queryFilter.eq("severity", "critical"), queryFilter.eq("status", "monitoring"));
  filterView.setFilter("any-of", { expression: anyOf, appliesTo: [INCIDENT_SOURCE_ID] });
  let projection = selectLinkedViewQueryProjection(context.state, { sourceId: INCIDENT_SOURCE_ID });
  const anyOfResult = applyIncidentProjection(store.state, projection);
  expect(anyOfResult.incidents.map((incident) => incident.id)).toEqual(["INC-1001", "INC-1003"]);
  expect(anyOfResult.filterWarnings).toEqual([]);
  expect(createIncidentLayerFilter(projection)).toEqual([
    "all",
    ["==", "$type", "Point"],
    ["any", ["==", "severity", "critical"], ["==", "status", "monitoring"]],
  ]);

  filterView.clearFilter("any-of");
  const combo = queryFilter.and(
    queryFilter.isIn("severity", ["critical", "high"]),
    queryFilter.between("etaMinutes", 8, 18),
    queryFilter.isNull("safeDemoRecord"),
    queryFilter.not(queryFilter.eq("status", "assigned")),
  );
  filterView.setFilter("combo", { expression: combo });
  projection = selectLinkedViewQueryProjection(context.state, { sourceId: INCIDENT_SOURCE_ID });
  expect(applyIncidentProjection(store.state, projection).incidents.map((incident) => incident.id)).toEqual([
    "INC-1001",
    "INC-1004",
  ]);
  context.dispose();
});

it("realtime-incident-dashboard reports within-distance, temporal, and pattern clauses", () => {
  const store = createRealtimeFeatureStore<IncidentFeature>();
  store.connect(createFixtureIncidentTransport(), { sourceId: INCIDENT_SOURCE_ID });
  const context = createExplorationContext({ datasetId: "incident-expr-warn", sourceIds: [INCIDENT_SOURCE_ID] });
  const filterView = context.connectView({ id: "incident-filters", role: "filter" });

  filterView.setFilter("severity", { field: "severity", operator: "=", value: "critical" });
  filterView.setFilter("near-pier", { expression: NEAR_PIER });
  filterView.setFilter("recent-only", { expression: RECENT_TIME });
  filterView.setFilter("title-like", { expression: TITLE_PATTERN });
  filterView.setFilter("scopedAway", { expression: NEAR_PIER, appliesTo: ["other-source"] });

  const projection = selectLinkedViewQueryProjection(context.state, { sourceId: INCIDENT_SOURCE_ID });
  const result = applyIncidentProjection(store.state, projection);
  expect(result.incidents.map((incident) => incident.id)).toEqual(["INC-1001"]);
  expect(result.filterWarnings).toHaveLength(3);
  expect(result.filterWarnings[0]).toContain("location");
  expect(result.filterWarnings[1]).toContain("time");
  expect(result.filterWarnings[2]).toContain("text pattern");
  context.dispose();
});

it("spatial-analytics-workbench evaluates any-of and attribute-only expression clauses", () => {
  const session = createSpatialAnalyticsWorkbenchSession();
  session.selectAoi("airport-corridor");
  const jobId = session.startAnalysis();
  session.advanceJob(jobId);
  session.advanceJob(jobId);

  const anyOf = queryFilter.or(queryFilter.eq("risk", "high"), queryFilter.lte("score", 40));
  session.views.filters.setFilter("any-of", { expression: anyOf });
  expect(session.visibleFeatures().map((feature) => feature.id)).toEqual(["route-1003", "facility-1006"]);
  expect(session.filterWarnings()).toEqual([]);

  session.views.filters.clearFilter("any-of");
  const combo = queryFilter.and(
    queryFilter.isIn("zone", ["AE", "X"]),
    queryFilter.between("score", 50, 80),
    queryFilter.isNotNull("floodZone"),
    queryFilter.not(queryFilter.eq("risk", "moderate")),
  );
  session.views.filters.setFilter("combo", { expression: combo });
  expect(session.visibleFeatures().map((feature) => feature.id)).toEqual(["route-1003"]);
  expect(applyProjection(session.dataset.features, session.currentProjection()).map((feature) => feature.id)).toEqual([
    "route-1003",
  ]);
  session.dispose();
});

it("spatial-analytics-workbench reports within-distance, temporal, and pattern clauses", () => {
  const session = createSpatialAnalyticsWorkbenchSession();
  session.selectAoi("airport-corridor");
  session.views.filters.setFilter("risk", { field: "risk", operator: "=", value: "high" });
  session.views.filters.setFilter("near-airport", { expression: NEAR_PIER });
  session.views.filters.setFilter("recent-only", { expression: RECENT_TIME });
  session.views.filters.setFilter("title-like", { expression: TITLE_PATTERN });
  session.views.filters.setFilter("scopedAway", { expression: NEAR_PIER, appliesTo: ["other-source"] });

  const warnings = session.filterWarnings();
  expect(warnings).toHaveLength(3);
  expect(warnings[0]).toContain("location");
  expect(warnings[1]).toContain("time");
  expect(warnings[2]).toContain("text pattern");
  expect(describeUnsupportedAnalyticsFilters(session.currentProjection(), session.dataset.resultSourceId)).toEqual(
    warnings,
  );
  expect(session.createReport().warnings).toEqual(expect.arrayContaining([...warnings]));

  const jobId = session.startAnalysis();
  session.advanceJob(jobId);
  session.advanceJob(jobId);
  expect(session.latestOutput()?.warnings).toEqual(expect.arrayContaining([...warnings]));
  session.dispose();
});
