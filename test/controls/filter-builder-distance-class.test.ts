import { describe, expect, test } from "vitest";
import { FILTER_BUILDER_MESSAGES } from "../../src/controls/filter-builder-messages.js";
import {
  describeFilterBuilderSpatialRow,
  filterBuilderSpatialMarkup,
} from "../../src/controls/filter-builder-spatial-view.js";
import {
  FILTER_BUILDER_DISTANCE_CONFORMANCE_CLASS,
  type HonuaFilterBuilderSpatialOperator,
  filterBuilderSpatialOperatorsFor,
  filterBuilderSupportsSpatial,
} from "../../src/controls/filter-builder-spatial.js";
import { type HonuaFilterBuilderDraft, compileFilterBuilder } from "../../src/controls/filter-builder.js";
import { HonuaCapabilityNotSupportedError } from "../../src/core/errors.js";
import { point, polygon } from "../../src/core/spatial-filter.js";

const CQL2 = "http://www.opengis.net/spec/cql2/1.0/conf/";
const BASIC = `${CQL2}basic-spatial-functions`;
const BASIC_PLUS = `${CQL2}basic-spatial-functions-plus`;
const SPATIAL = `${CQL2}spatial-functions`;
const DISTANCE = FILTER_BUILDER_DISTANCE_CONFORMANCE_CLASS;
const RING = [
  [-157.86, 21.3],
  [-157.85, 21.3],
  [-157.85, 21.31],
  [-157.86, 21.3],
];
const draft: HonuaFilterBuilderDraft = {
  ownerId: "notification",
  sourceId: "parcels",
  fields: [],
  rows: [],
  references: { sketch: polygon([RING]), selection: { ...point(-157.855, 21.305), label: "the selected parcel" } },
};

describe("spatial operators per advertised class combination", () => {
  test.each<{ classes: readonly string[]; point: readonly HonuaFilterBuilderSpatialOperator[]; polygon: boolean }>([
    { classes: [], point: [], polygon: false },
    { classes: [BASIC], point: ["intersects"], polygon: false },
    { classes: [BASIC, BASIC_PLUS], point: ["intersects"], polygon: true },
    { classes: [BASIC, BASIC_PLUS, SPATIAL], point: ["intersects", "within"], polygon: true },
    { classes: [DISTANCE], point: ["within-distance"], polygon: false },
    { classes: [BASIC, DISTANCE], point: ["intersects", "within-distance"], polygon: false },
    {
      classes: [BASIC, BASIC_PLUS, SPATIAL, DISTANCE],
      point: ["intersects", "within", "within-distance"],
      polygon: true,
    },
    {
      classes: [SPATIAL, `${DISTANCE}/`.toUpperCase()],
      point: ["intersects", "within", "within-distance"],
      polygon: true,
    },
  ])("$classes offers $point", ({ classes, point: operators, polygon: polygonIntersects }) => {
    expect(filterBuilderSpatialOperatorsFor(classes)).toEqual(operators);
    expect(filterBuilderSupportsSpatial(classes, "intersects", "esriGeometryPolygon")).toBe(polygonIntersects);
    expect(filterBuilderSupportsSpatial(classes, "within-distance", "esriGeometryPolygon")).toBe(
      operators.includes("within-distance"),
    );
  });

  test("a distance class from another path does not count", () => {
    expect(filterBuilderSupportsSpatial([`${CQL2}cql2-s-dwithin`], "within-distance", "esriGeometryPoint")).toBe(false);
  });
});

describe("a server without the distance class", () => {
  const conformsTo = [BASIC, BASIC_PLUS, SPATIAL];

  test("keeps the other relations, explains distance and still lets a clause be added", () => {
    const markup = filterBuilderSpatialMarkup({ ...draft, conformsTo }, FILTER_BUILDER_MESSAGES);
    expect(markup).toContain(FILTER_BUILDER_MESSAGES.distanceUnsupported);
    expect(markup).toMatch(/<button type="button" data-add-spatial data-focus="add-spatial" >/);
  });

  test("refuses a distance clause before any request", () => {
    const row = { operator: "within-distance", geometry: "selection", distance: 50 } as const;
    expect(() => compileFilterBuilder({ ...draft, conformsTo, spatialRows: [row] })).toThrow(
      HonuaCapabilityNotSupportedError,
    );
    expect(compileFilterBuilder({ ...draft, conformsTo: [...conformsTo, DISTANCE], spatialRows: [row] }).cql2).toBe(
      "S_DWITHIN(geometry, POINT(-157.855 21.305), 50)",
    );
  });

  test("a server with the distance class shows no distance note", () => {
    const markup = filterBuilderSpatialMarkup(
      { ...draft, conformsTo: [...conformsTo, DISTANCE] },
      FILTER_BUILDER_MESSAGES,
    );
    expect(markup).not.toContain("data-spatial-note");
  });
});

describe("distance in meters", () => {
  const describe = (distance: number, unit: "feet" | "meters" | "kilometers" | "miles") =>
    describeFilterBuilderSpatialRow(
      { operator: "within-distance", geometry: "selection", distance, unit },
      draft.references,
      FILTER_BUILDER_MESSAGES,
    );

  test.each([
    { distance: 250, unit: "meters", words: "Within 250 m of the selected parcel", meters: 250 },
    { distance: 1.5, unit: "kilometers", words: "Within 1500 m (1.5 km) of the selected parcel", meters: 1500 },
    { distance: 1, unit: "miles", words: "Within 1609.344 m (1 mi) of the selected parcel", meters: 1609.344 },
  ] as const)("$distance $unit is sent and described as $meters meters", ({ distance, unit, words, meters }) => {
    expect(describe(distance, unit)).toBe(words);
    const row = { operator: "within-distance", geometry: "selection", distance, unit } as const;
    expect(compileFilterBuilder({ ...draft, spatialRows: [row] }).cql2).toBe(
      `S_DWITHIN(geometry, POINT(-157.855 21.305), ${meters})`,
    );
  });

  test("a clause without a distance yet still says the distance is in meters", () => {
    expect(
      describeFilterBuilderSpatialRow(
        { operator: "within-distance", geometry: "sketch" },
        draft.references,
        FILTER_BUILDER_MESSAGES,
      ),
    ).toBe("Within a distance in meters of the sketched area");
  });
});
