import { expect, it, vi } from "vitest";

import type { Query } from "../src/contract/types.js";
import {
  type HonuaWebComponentRuntimeLike,
  createHonuaWebComponentControllerFromRuntime,
} from "../src/web-components/index.js";

function mapPackage() {
  return {
    mapPackageId: "component-test",
    format: "honua_map_package.v1" as const,
    sourceBindings: [],
    legend: [{ label: "Open incident", color: "#dc2626" }],
    initialView: { center: [-157.86, 21.3] as const, zoom: 10 },
    mapSpec: {
      version: 8 as const,
      sources: {
        incidents: {
          type: "geojson",
          data: { type: "FeatureCollection", features: [] },
        },
      },
      layers: [
        {
          id: "incident-points",
          type: "circle",
          source: "incidents",
          metadata: { title: "Incidents" },
          paint: { "circle-color": "#dc2626" },
        },
      ],
    },
  };
}

function runtimeWith(
  query: NonNullable<ReturnType<NonNullable<HonuaWebComponentRuntimeLike["dataset"]>["source"]>>["query"],
) {
  return {
    mapPackage: mapPackage(),
    composedStyle: mapPackage().mapSpec,
    getLegend: () => [],
    setLayerVisibility: vi.fn(),
    setViewState: vi.fn(),
    dataset: { source: () => ({ query }) },
  } satisfies HonuaWebComponentRuntimeLike;
}

function page(names: readonly string[], ids?: readonly number[]) {
  return {
    features: names.map((name, index) => ({
      attributes: { OBJECTID: ids?.[index] ?? index + 1, name },
      geometry: null,
    })),
    totalCount: 5000,
    exceededTransferLimit: true,
    fields: [
      { name: "OBJECTID", type: "esriFieldTypeOID" },
      { name: "name", type: "esriFieldTypeString" },
    ],
  };
}

async function refreshOnEveryNotification(controller: ReturnType<typeof createHonuaWebComponentControllerFromRuntime>) {
  const tables: Promise<{ totalCount: number; exceededTransferLimit?: boolean }>[] = [];
  controller.subscribe(() => tables.push(controller.queryFeatures("incidents")));
  for (let settled = 0; settled < tables.length; settled = tables.length) await Promise.all(tables);
  return Promise.all(tables);
}

it("reports the source's total and transfer limit after the page is cached, with bounded queries", async () => {
  const query = vi.fn(async () => page(["Harbor", "Kakaako"]));
  const tables = await refreshOnEveryNotification(createHonuaWebComponentControllerFromRuntime(runtimeWith(query)));

  expect(tables.at(-1)).toMatchObject({ totalCount: 5000, exceededTransferLimit: true });
  expect(query).toHaveBeenCalledTimes(1);
});

it("queries an empty Layer once instead of looping", async () => {
  const query = vi.fn(async () => ({ ...page([]), totalCount: 0, exceededTransferLimit: false }));
  await refreshOnEveryNotification(createHonuaWebComponentControllerFromRuntime(runtimeWith(query)));

  expect(query).toHaveBeenCalledTimes(1);
});

it("reads the text fields before a first search, so it still searches the source", async () => {
  const query = vi.fn(async (request?: Query) => (request?.filter ? page(["Waikiki pier"]) : page(["Harbor"])));
  const controller = createHonuaWebComponentControllerFromRuntime(runtimeWith(query), { searchFields: ["name"] });

  const results = await controller.search("waikiki", { sourceId: "incidents" });

  expect(query).toHaveBeenCalledTimes(2);
  expect(query.mock.calls[0]?.[0]).toMatchObject({ pagination: { limit: 1 } });
  expect(results.map((result) => result.label)).toEqual(["Waikiki pier"]);
});

it("searches the source, not only the cached page", async () => {
  const query = vi.fn(async (request?: Query) => (request?.filter ? page(["Waikiki pier"]) : page(["Harbor"])));
  const controller = createHonuaWebComponentControllerFromRuntime(runtimeWith(query), { searchFields: ["name"] });
  await controller.queryFeatures("incidents");

  const results = await controller.search("waikiki", { sourceId: "incidents" });

  expect(query).toHaveBeenLastCalledWith(
    expect.objectContaining({
      filter: {
        kind: "pattern",
        operator: "like",
        operand: { kind: "property", name: "name" },
        pattern: "%waikiki%",
        caseSensitive: false,
      },
    }),
  );
  expect(results.map((result) => result.label)).toEqual(["Waikiki pier"]);
});

it("preserves literal substring matching when filter text contains SQL LIKE wildcards", async () => {
  const query = vi.fn(async (request?: Query) =>
    request?.filter ? { ...page(["A_B", "ACB"]), totalCount: 2, exceededTransferLimit: false } : page(["Harbor"]),
  );
  const controller = createHonuaWebComponentControllerFromRuntime(runtimeWith(query));
  await controller.queryFeatures("incidents");

  const table = await controller.queryFeatures("incidents", { filter: { text: "A_B" } });

  expect(table.rows.map((row) => row.attributes.name)).toEqual(["A_B"]);
  expect(table.totalCount).toBe(1);
});

it("retains numeric feature-ID matches when searching a runtime source with text fields", async () => {
  const query = vi.fn(async (request?: Query) => (request?.filter ? page(["Harbor"], [42]) : page(["Kakaako"], [1])));
  const controller = createHonuaWebComponentControllerFromRuntime(runtimeWith(query), { searchFields: ["name"] });
  await controller.queryFeatures("incidents");

  const results = await controller.search("42", { sourceId: "incidents" });

  expect(query).toHaveBeenLastCalledWith(
    expect.objectContaining({
      filter: {
        kind: "boolean",
        operator: "or",
        args: [
          {
            kind: "pattern",
            operator: "like",
            operand: { kind: "property", name: "name" },
            pattern: "%42%",
            caseSensitive: false,
          },
          {
            kind: "comparison",
            operator: "eq",
            left: { kind: "property", name: "OBJECTID" },
            right: { kind: "literal", value: 42 },
          },
        ],
      },
    }),
  );
  expect(results.map((result) => result.featureId)).toEqual([42]);
});
