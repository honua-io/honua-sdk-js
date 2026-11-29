import type { Query, Result } from "../../src/contract/types.js";
import type { HonuaFilterBuilderDraft } from "../../src/controls/filter-builder.js";
import { envelope, point, polygon } from "../../src/core/spatial-filter.js";
import { createHonuaFeatureTable } from "../../src/web-components/index.js";

const PARCEL_RING = [
  [-157.86, 21.3],
  [-157.85, 21.3],
  [-157.85, 21.31],
  [-157.86, 21.3],
];

/** A builder draft over the parcels fixture, without rows. */
export const PARCEL_DRAFT: HonuaFilterBuilderDraft = {
  ownerId: "builder",
  sourceId: "parcels",
  fields: [
    { name: "zone", type: "string" },
    { name: "value", type: "number" },
  ],
  rows: [],
  references: {
    sketch: polygon([PARCEL_RING]),
    view: envelope(-158, 21, -157, 22),
    selection: { ...point(-157.855, 21.305), label: "the selected parcel" },
  },
};

export interface SharedFilterShape {
  readonly name: string;
  readonly draft: Partial<HonuaFilterBuilderDraft>;
  /** What a subscribed control's source query carries as `Query.filter`. */
  readonly filter: Record<string, unknown>;
  /** The map style applies it; otherwise the map states why not. */
  readonly styleApplies: boolean;
}

export const SHARED_FILTER_SHAPES: readonly SharedFilterShape[] = [
  {
    name: "an any-of group",
    draft: {
      match: "any",
      rows: [
        { field: "zone", operator: "eq", value: "R1" },
        { field: "value", operator: "gt", value: "500" },
      ],
    },
    filter: { kind: "boolean", operator: "or" },
    styleApplies: true,
  },
  {
    name: "a within-distance clause",
    draft: { spatialRows: [{ operator: "within-distance", geometry: "selection", distance: 50 }] },
    filter: { kind: "spatial", operator: "within-distance", distanceMeters: 50 },
    styleApplies: false,
  },
  {
    name: "more than one area",
    draft: {
      spatialRows: [
        { operator: "intersects", geometry: "sketch" },
        { operator: "within", geometry: "view" },
      ],
    },
    filter: {
      kind: "boolean",
      operator: "and",
      args: [
        { kind: "spatial", operator: "intersects" },
        { kind: "spatial", operator: "within" },
      ],
    },
    styleApplies: false,
  },
];

const PARCEL_ROWS = [
  { OBJECTID: 1, zone: "R1", value: 100 },
  { OBJECTID: 2, zone: "C2", value: 900 },
  { OBJECTID: 3, zone: "C2", value: 200 },
];

/** A feature table over parcels whose source records every query it is sent. */
export function recordingParcelTable() {
  const requests: Query[] = [];
  const source = {
    descriptor: {
      id: "parcels",
      protocol: "geoservices-feature-service" as const,
      locator: { url: "https://example.test/FeatureServer/0" },
      capabilities: new Set(["query" as const]),
      schema: { primaryKey: "OBJECTID" },
    },
    async query(request?: Query): Promise<Result> {
      requests.push(request ?? {});
      return { features: PARCEL_ROWS.map((attributes) => ({ attributes })), exceededTransferLimit: false };
    },
  };
  const columns = [
    { field: "OBJECTID", label: "ID", type: "integer" as const },
    { field: "zone", label: "Zone", type: "string" as const },
  ];
  return { table: createHonuaFeatureTable({ source, sourceId: "parcels", columns }), requests };
}

/** Positions of the parcels a source returns for `query`: the any-of group keeps two of the three. */
export function parcelPositionsFor(query: Query): { positions: Float64Array; featureIds: number[] } {
  const keep = query.filter?.kind === "boolean" && query.filter.operator === "or" ? [1, 2] : [1, 2, 3];
  const rows = PARCEL_ROWS.filter((row) => keep.includes(row.OBJECTID));
  return {
    positions: new Float64Array(rows.flatMap((row) => [-157.855 + row.OBJECTID * 0.01, 21.305])),
    featureIds: rows.map((row) => row.OBJECTID),
  };
}
