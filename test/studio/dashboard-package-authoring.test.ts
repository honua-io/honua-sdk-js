import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  HonuaDashboardPackageError,
  addDashboardWidget,
  createDashboardPackage,
  readDashboardPackage,
  referenceDashboardMap,
  removeDashboardWidget,
  serializeDashboardPackage,
} from "../../src/studio/index.js";

const FIXTURE_DIR = path.join(process.cwd(), "test", "fixtures", "studio-dashboard-package");

function fixtureBytes(name: string): string {
  return fs.readFileSync(path.join(FIXTURE_DIR, name), "utf8");
}

function authorParcelDashboard() {
  const created = createDashboardPackage({
    packageId: "dashboard-parcels-001",
    title: "Parcel permits",
    description: "Open permits by zone, with the parcel map.",
    data: { sourceId: "parcels", previewLimit: 500 },
    bindings: { sourceId: "parcels", primaryKey: "parcel_id", titleField: "address", categoryField: "zone" },
    metadata: { audience: "permit desk" },
  });
  const withMap = referenceDashboardMap(created, { mapPackageId: "map-parcels-001" });
  const steps = [
    { id: "map", kind: "map", sourceId: "parcels", showLegend: true },
    { id: "draft-note", kind: "count", sourceId: "parcels" },
    {
      id: "by-zone",
      kind: "chart",
      chartKind: "categories",
      title: "Permits by zone",
      sourceId: "parcels",
      groupBy: "zone",
    },
    { id: "total", kind: "count", label: "Open permits", sourceId: "parcels" },
  ] as const;
  const withWidgets = steps.reduce((pkg, widget) => addDashboardWidget(pkg, widget), withMap);
  return removeDashboardWidget(withWidgets, "draft-note");
}

describe("dashboard package authoring helpers", () => {
  it("author the canonical handoff bytes", () => {
    expect(serializeDashboardPackage(authorParcelDashboard())).toBe(fixtureBytes("authored.v1.json"));
  });

  it("refuse a duplicate widget id instead of replacing the widget", () => {
    const pkg = authorParcelDashboard();
    expect(() => addDashboardWidget(pkg, { id: "map", kind: "map" })).toThrow(HonuaDashboardPackageError);
  });

  it("refuse to author what the v1 schema rejects, with its diagnostics", () => {
    const attempt = () => createDashboardPackage({ packageId: "d", data: { sourceId: " " } });
    expect(attempt).toThrow(HonuaDashboardPackageError);
    try {
      attempt();
    } catch (error) {
      expect((error as HonuaDashboardPackageError).diagnostics).toContainEqual(
        expect.objectContaining({ code: "missing-dashboard-source-id", path: "data.sourceId" }),
      );
    }
  });

  it("reference a map by id only, never copying the map document in", () => {
    const map = { mapPackageId: "map-2", format: "honua_map_package.v1", sourceBindings: [] };
    const pkg = referenceDashboardMap(authorParcelDashboard(), map);
    expect(pkg.mapPackageId).toBe("map-2");
    expect(JSON.stringify(pkg)).not.toContain("sourceBindings");
  });

  it("keep own extension keys whose names shadow object built-ins", () => {
    const pkg = createDashboardPackage({ packageId: "d", data: { sourceId: "parcels" } });
    const extended = addDashboardWidget({ ...pkg, constructor: "kept" } as typeof pkg, { id: "w", kind: "count" });
    expect(Object.hasOwn(extended, "constructor")).toBe(true);
  });

  it("return the same package when removing a widget that is not there", () => {
    const pkg = authorParcelDashboard();
    expect(removeDashboardWidget(pkg, "missing")).toBe(pkg);
  });
});

describe("dashboard package bytes", () => {
  it("refuse to serialize a package whose JSON form the schema rejects", () => {
    const pkg = createDashboardPackage({ packageId: "d", data: { sourceId: "parcels" } });
    const sneaky = { ...pkg, metadata: { toJSON: () => "not an object" } } as unknown as typeof pkg;
    expect(() => serializeDashboardPackage(sneaky)).toThrow(HonuaDashboardPackageError);
  });

  it("reject a whitespace-only packageId", () => {
    const bytes = JSON.stringify({ ...JSON.parse(fixtureBytes("authored.v1.json")), packageId: "  " });
    expect(readDashboardPackage(bytes).diagnostics).toContainEqual(
      expect.objectContaining({ code: "missing-package-id" }),
    );
  });
});

describe("read-only consumer handoff", () => {
  it("returns authored bytes unchanged, and re-serializing them is byte-identical", () => {
    const bytes = fixtureBytes("authored.v1.json");
    const read = readDashboardPackage(bytes);
    expect(read.valid).toBe(true);
    expect(read.bytes).toBe(bytes);
    expect(read.pkg && serializeDashboardPackage(read.pkg)).toBe(bytes);
  });

  it("keeps unknown additive properties and the author's whitespace", () => {
    const bytes = fixtureBytes("additive-fields.v1.json");
    const read = readDashboardPackage(bytes);
    expect(read.valid, JSON.stringify(read.diagnostics)).toBe(true);
    expect(read.bytes).toBe(bytes);
    expect(read.pkg?.refreshIntervalSeconds).toBe(60);
    expect(read.pkg?.layout.widgets[0]).toMatchObject({ accent: "teal" });
  });

  it("fails closed on a format this SDK does not write, and never rewrites it", () => {
    const bytes = fixtureBytes("unknown-format.v2.json");
    const read = readDashboardPackage(bytes);
    expect(read.valid).toBe(false);
    expect(read.pkg).toBeUndefined();
    expect(read.bytes).toBe(bytes);
    expect(read.diagnostics).toContainEqual(
      expect.objectContaining({ code: "unsupported-format", path: "format", severity: "error" }),
    );
  });

  it("reports bytes that are not JSON", () => {
    expect(readDashboardPackage("{").diagnostics).toEqual([expect.objectContaining({ code: "invalid-package" })]);
  });
});
