import { describe, expect, test } from "vitest";
import {
  compileQueryFilterToCql2Text,
  compileQueryFilterToSql92,
  queryFilter,
  queryFilterConstraints,
} from "../../src/contract/query-filter.js";
import { readFilterBuilderSpatialCql2Json } from "../../src/controls/filter-builder-cql2-json.js";
import { FILTER_BUILDER_MESSAGES } from "../../src/controls/filter-builder-messages.js";
import { describeFilterBuilderSpatialRow } from "../../src/controls/filter-builder-spatial-view.js";
import {
  type HonuaFilterBuilderReferences,
  type HonuaFilterBuilderSpatialRow,
  filterBuilderSpatialOperatorsFor,
  filterBuilderSupportsSpatial,
} from "../../src/controls/filter-builder-spatial.js";
import {
  type HonuaFilterBuilderDraft,
  applyFilterBuilder,
  compileFilterBuilder,
} from "../../src/controls/filter-builder.js";
import { HonuaCapabilityNotSupportedError } from "../../src/core/errors.js";
import { geometryToWkt } from "../../src/core/odata.js";
import { envelope, point, polygon } from "../../src/core/spatial-filter.js";
import {
  createFilterRegistry,
  parseFilterRegistry,
  projectFilterRegistryToQuery,
  serializeFilterRegistry,
} from "../../src/filter-registry/index.js";

const PARCEL_RING = [
  [-157.86, 21.3],
  [-157.85, 21.3],
  [-157.85, 21.31],
  [-157.86, 21.3],
];
const references: HonuaFilterBuilderReferences = {
  sketch: polygon([PARCEL_RING]),
  view: envelope(-158, 21, -157, 22),
  selection: { ...point(-157.855, 21.305), label: "the selected parcel" },
};
const base: HonuaFilterBuilderDraft = {
  ownerId: "notification",
  sourceId: "parcels",
  fields: [{ name: "zone", type: "string" }],
  rows: [],
  references,
};
const CQL2 = "http://www.opengis.net/spec/cql2/1.0/conf/";

function compileSpatial(row: HonuaFilterBuilderSpatialRow, draft: Partial<HonuaFilterBuilderDraft> = {}) {
  return compileFilterBuilder({ ...base, ...draft, spatialRows: [row] });
}

describe("spatial clause serialisation", () => {
  test("intersects a sketched polygon in CQL2 text and JSON", () => {
    const projection = compileSpatial({ operator: "intersects", geometry: "sketch" });
    expect(projection.cql2).toBe(
      "S_INTERSECTS(geometry, POLYGON((-157.86 21.3, -157.85 21.3, -157.85 21.31, -157.86 21.3)))",
    );
    expect(projection.cql2Json).toEqual({
      op: "s_intersects",
      args: [{ property: "geometry" }, { type: "Polygon", coordinates: [PARCEL_RING] }],
    });
  });

  test("within the current map view as a CQL2 bbox", () => {
    const projection = compileSpatial({ operator: "within", geometry: "view" });
    expect(projection.cql2).toBe("S_WITHIN(geometry, POLYGON((-158 21, -157 21, -157 22, -158 22, -158 21)))");
    expect(projection.cql2Json).toEqual({
      op: "s_within",
      args: [{ property: "geometry" }, { bbox: [-158, 21, -157, 22] }],
    });
  });

  test("within a distance of the selection carries meters as the third argument", () => {
    const projection = compileSpatial({
      operator: "within-distance",
      geometry: "selection",
      distance: 500,
      unit: "feet",
    });
    expect(projection.cql2).toBe("S_DWITHIN(geometry, POINT(-157.855 21.305), 152.4)");
    expect(projection.cql2Json).toEqual({
      op: "s_dwithin",
      args: [{ property: "geometry" }, { type: "Point", coordinates: [-157.855, 21.305] }, 152.4],
    });
  });
});

describe("spatial clause round-trip", () => {
  test.each([
    { operator: "intersects", geometry: "sketch" },
    { operator: "within", geometry: "view" },
    { operator: "within-distance", geometry: "selection", distance: 500, unit: "feet" },
    { operator: "within-distance", geometry: "sketch", distance: 1.5, unit: "miles" },
  ] as const)("round-trips through CQL2 JSON: %j", (row) => {
    const projection = compileSpatial(row);
    const read = readFilterBuilderSpatialCql2Json(projection.cql2Json!, references, row.unit);
    expect(read).toEqual(row);
    expect(compileSpatial(read!)).toEqual(projection);
  });

  test("a geometry the host no longer offers does not read back", () => {
    const projection = compileSpatial({ operator: "intersects", geometry: "sketch" });
    expect(readFilterBuilderSpatialCql2Json(projection.cql2Json!, { view: references.view })).toBeUndefined();
  });
});

describe("combining spatial and attribute clauses", () => {
  const zoneRow = { field: "zone", operator: "eq", value: "R1" } as const;
  const nearSelection = { operator: "within-distance", geometry: "selection", distance: 100, unit: "meters" } as const;

  test("match all joins every clause with AND", () => {
    const projection = compileFilterBuilder({ ...base, rows: [zoneRow], spatialRows: [nearSelection] });
    expect(projection.cql2).toBe("(zone = 'R1') AND (S_DWITHIN(geometry, POINT(-157.855 21.305), 100))");
    expect(projection.cql2Json?.op).toBe("and");
  });

  test("match any groups the rows with OR while the extent still narrows them", () => {
    const projection = compileFilterBuilder({
      ...base,
      match: "any",
      rows: [zoneRow],
      spatialRows: [nearSelection],
      extent: [-158, 21, -157, 22],
    });
    expect(projection.cql2).toBe(
      "((zone = 'R1') OR (S_DWITHIN(geometry, POINT(-157.855 21.305), 100))) AND (S_INTERSECTS(geometry, POLYGON((-158 21, -157 21, -157 22, -158 22, -158 21))))",
    );
    expect(projection.cql2Json).toMatchObject({ op: "and", args: [{ op: "or" }, { op: "s_intersects" }] });
  });
});

describe("servers that do not advertise spatial conformance", () => {
  test("each operator needs its CQL2 class", () => {
    const basic = [`${CQL2}basic-cql2`, `${CQL2}basic-spatial-functions`];
    expect(filterBuilderSupportsSpatial(basic, "intersects", "esriGeometryPoint")).toBe(true);
    expect(filterBuilderSupportsSpatial(basic, "intersects", "esriGeometryPolygon")).toBe(false);
    expect(
      filterBuilderSupportsSpatial([`${CQL2}basic-spatial-functions-plus`], "intersects", "esriGeometryPolygon"),
    ).toBe(true);
    expect(filterBuilderSupportsSpatial(basic, "within", "esriGeometryPoint")).toBe(false);
    expect(filterBuilderSupportsSpatial([`${CQL2}spatial-functions/`], "within-distance", "esriGeometryPolygon")).toBe(
      false,
    );
    expect(filterBuilderSpatialOperatorsFor([`${CQL2}basic-cql2`])).toEqual([]);
    expect(filterBuilderSpatialOperatorsFor(undefined)).toEqual(["intersects", "within", "within-distance"]);
  });

  test("a clause the server cannot evaluate is refused before any request", () => {
    const conformsTo = [`${CQL2}basic-cql2`, `${CQL2}basic-spatial-functions`];
    expect(() => compileSpatial({ operator: "within", geometry: "view" }, { conformsTo })).toThrow(
      HonuaCapabilityNotSupportedError,
    );
    expect(compileSpatial({ operator: "intersects", geometry: "selection" }, { conformsTo }).cql2).toContain(
      "S_INTERSECTS",
    );
    expect(() => compileSpatial({ operator: "intersects", geometry: "view" }, { conformsTo })).toThrow(
      HonuaCapabilityNotSupportedError,
    );
  });
});

describe("spatial clause validation and words", () => {
  test.each([
    { operator: "within-distance", geometry: "selection" },
    { operator: "within-distance", geometry: "selection", distance: -1 },
    { operator: "within-distance", geometry: "selection", distance: Number.NaN },
    { operator: "within-distance", geometry: "selection", distance: 700, unit: "miles" },
    { operator: "within-distance", geometry: "selection", distance: 5, unit: "leagues" },
    { operator: "touches", geometry: "selection" },
    { operator: "intersects", geometry: "elsewhere" },
  ])("rejects %j", (row) => {
    expect(() => compileSpatial(row as unknown as HonuaFilterBuilderSpatialRow)).toThrow();
  });
});

describe("spatial references and scope", () => {
  test("a reference outside WGS84 is refused rather than sent without its CRS", () => {
    const mercator = { sketch: envelope(-17_580_000, 2_420_000, -17_570_000, 2_430_000, { wkid: 3857 }) };
    expect(() => compileSpatial({ operator: "intersects", geometry: "sketch" }, { references: mercator })).toThrow(
      "WGS84",
    );
  });

  test("a reference with only a WKT spatial reference is refused", () => {
    const wktOnly = { sketch: { ...point(0, 0), geometry: { x: 0, y: 0, spatialReference: { wkt: "PROJCS[...]" } } } };
    expect(() => compileSpatial({ operator: "intersects", geometry: "sketch" }, { references: wktOnly })).toThrow(
      "WGS84",
    );
  });

  test("a map extent needs basic-spatial-functions-plus when conformance is given", () => {
    const conformsTo = [`${CQL2}basic-spatial-functions`];
    expect(() => compileFilterBuilder({ ...base, conformsTo, extent: [-158, 21, -157, 22] })).toThrow(
      HonuaCapabilityNotSupportedError,
    );
  });

  test("a missing reference geometry is refused", () => {
    expect(() => compileSpatial({ operator: "intersects", geometry: "sketch" }, { references: {} })).toThrow(
      "Choose a geometry the map provides.",
    );
  });

  test("describes each clause in words", () => {
    const describe = (row: HonuaFilterBuilderSpatialRow) =>
      describeFilterBuilderSpatialRow(row, references, FILTER_BUILDER_MESSAGES);
    expect(describe({ operator: "within-distance", geometry: "selection", distance: 500, unit: "feet" })).toBe(
      "Within 152.4 m (500 ft) of the selected parcel",
    );
    expect(describe({ operator: "intersects", geometry: "sketch" })).toBe("Intersects the sketched area");
    expect(describe({ operator: "within", geometry: "view" })).toBe("Within the current map view");
  });
});

describe("shared registry", () => {
  test("one intersects or within area survives serialisation", () => {
    const registry = createFilterRegistry();
    applyFilterBuilder(registry, {
      ...base,
      rows: [{ field: "zone", operator: "eq", value: "R1" }],
      spatialRows: [{ operator: "within", geometry: "sketch" }],
    });
    const restored = parseFilterRegistry(serializeFilterRegistry(registry.snapshot));
    const query = projectFilterRegistryToQuery(restored, { sourceId: "parcels" }).query;
    expect(query.where).toBe("(zone = 'R1')");
    expect(query.spatialFilter).toEqual({ ...references.sketch, spatialRel: "esriSpatialRelWithin" });
  });

  test.each<Partial<HonuaFilterBuilderDraft>>([
    {
      match: "any",
      rows: [{ field: "zone", operator: "eq", value: "R1" }],
      spatialRows: [{ operator: "within", geometry: "view" }],
    },
    { spatialRows: [{ operator: "within-distance", geometry: "selection", distance: 5 }] },
    { spatialRows: [{ operator: "intersects", geometry: "sketch" }], extent: [-158, 21, -157, 22] },
  ])(
    "shares a draft no field clause can hold, through serialisation, as the filter the builder queries: %j",
    (draft) => {
      const registry = createFilterRegistry();
      const { query } = applyFilterBuilder(registry, { ...base, ...draft });
      const restored = parseFilterRegistry(serializeFilterRegistry(registry.snapshot));
      const shared = projectFilterRegistryToQuery(restored, { sourceId: "parcels" }).query;
      const [rows, extent] = draft.extent && query.filter?.kind === "boolean" ? query.filter.args : [query.filter];
      expect(shared.filter).toEqual(rows);
      expect(shared.spatialFilter?.geometry).toEqual(extent?.kind === "spatial" ? extent.geometry.geometry : undefined);
    },
  );
});

describe("canonical within-distance predicate", () => {
  const nearPoint = queryFilter.spatial("within-distance", point(-157.855, 21.305), { distanceMeters: 50 });

  test("a capability profile that names within-distance keeps it in the allow lists", () => {
    const allowed = queryFilterConstraints({
      spatialPredicates: ["within-distance"],
      filterOperators: ["within-distance"],
    });
    expect(allowed).toEqual({
      supportedFilterOperators: ["within-distance"],
      supportedSpatialPredicates: ["within-distance"],
    });
    expect(compileQueryFilterToCql2Text(nearPoint, { protocol: "ogc-features", ...allowed }, geometryToWkt)).toBe(
      "S_DWITHIN(geometry, POINT(-157.855 21.305), 50)",
    );
  });

  test("protocols without a distance predicate refuse it", () => {
    expect(() => compileQueryFilterToSql92(nearPoint, { protocol: "geoservices" })).toThrow(
      HonuaCapabilityNotSupportedError,
    );
  });

  test("distance is required by within-distance and refused elsewhere", () => {
    const withoutDistance = queryFilter.spatial("within-distance", point(0, 0));
    const intersectsWithDistance = queryFilter.spatial("intersects", point(0, 0), { distanceMeters: 5 });
    for (const filter of [withoutDistance, intersectsWithDistance])
      expect(() => compileQueryFilterToSql92(filter, { protocol: "geoservices" })).toThrow(
        HonuaCapabilityNotSupportedError,
      );
  });
});
