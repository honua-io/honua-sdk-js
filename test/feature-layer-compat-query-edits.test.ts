import { afterEach, describe, expect, it, vi } from "vitest";

import { FeatureLayerCompat, FeatureTableCompat, QueryCompat } from "../src/client-compat-entry.js";
import { HonuaCapabilityNotSupportedError } from "../src/core/errors.js";

interface RecordingClient {
  metadata: unknown;
  queries: Record<string, unknown>[];
  edits: Record<string, unknown>[];
  metadataLoads: number;
  editResult: unknown;
}

function recordingLayer(recording: Partial<RecordingClient> = {}): {
  layer: FeatureLayerCompat;
  client: RecordingClient;
} {
  const client: RecordingClient = {
    metadata: {},
    queries: [],
    edits: [],
    metadataLoads: 0,
    editResult: { deleteResults: [] },
    ...recording,
  };
  const transport = {
    getLayerMetadata: () => {
      client.metadataLoads += 1;
      return Promise.resolve(client.metadata);
    },
    queryFeatures: (request: Record<string, unknown>) => {
      client.queries.push(request);
      return Promise.resolve({ features: [], count: 3 });
    },
    applyEdits: (request: Record<string, unknown>) => {
      client.edits.push(request);
      return Promise.resolve(client.editResult);
    },
    queryRelatedRecords: () => Promise.resolve({ relatedRecordGroups: [] }),
  };
  const layer = new FeatureLayerCompat({
    url: "https://example.test/rest/services/parcels/FeatureServer/0",
    client: transport as never,
  });
  return { layer, client };
}

const square = {
  rings: [
    [
      [0, 0],
      [0, 10],
      [10, 10],
      [10, 0],
      [0, 0],
    ],
  ],
  spatialReference: { wkid: 3857 },
};

describe("FeatureLayerCompat deletes by graphic", () => {
  it("reads the object ID field from layer metadata when the option is unset", async () => {
    const { layer, client } = recordingLayer({ metadata: { objectIdField: "id" } });

    await layer.applyEdits({ deleteFeatures: [{ attributes: { id: 7 } }] });

    expect(client.metadataLoads).toBe(1);
    expect(client.edits[0]).toMatchObject({ objectIdField: "id", deletes: [7] });
  });

  it("falls back to the OID-typed field when metadata names no objectIdField", async () => {
    const { layer, client } = recordingLayer({
      metadata: { fields: [{ name: "gid", type: "esriFieldTypeOID" }] },
    });

    await layer.applyEdits({ deleteFeatures: [{ attributes: { gid: "12" } }] });

    expect(client.edits[0]).toMatchObject({ deletes: [12] });
  });

  it("rejects a delete entry without a resolvable object ID instead of sending an empty delete", async () => {
    const { layer, client } = recordingLayer({ metadata: { objectIdField: "id" } });

    await expect(layer.applyEdits({ deleteFeatures: [{ attributes: { name: "no id" } }] })).rejects.toThrow(
      /without an object ID in "id"/,
    );
    expect(client.edits).toHaveLength(0);
  });

  it("does not load metadata for numeric deletes", async () => {
    const { layer, client } = recordingLayer();

    await layer.applyEdits({ deletes: [3, 4] });

    expect(client.metadataLoads).toBe(0);
    expect(client.edits[0]).toMatchObject({ deletes: [3, 4] });
  });
});

describe("FeatureLayerCompat query properties", () => {
  it("sends every Query property of a count query to the service", async () => {
    const { layer, client } = recordingLayer();

    const count = await layer.queryFeatureCount(
      new QueryCompat({
        geometry: square,
        spatialRelationship: "contains",
        objectIds: [1],
        orderByFields: ["NAME DESC", "OBJECTID"],
        num: 50,
        start: 10,
        outSpatialReference: { wkid: 4326 },
      }),
    );

    expect(count).toBe(3);
    expect(client.queries[0]).toMatchObject({
      where: "1=1",
      geometry: square,
      geometryType: "esriGeometryPolygon",
      spatialRel: "esriSpatialRelContains",
      objectIds: [1],
      orderByFields: "NAME DESC,OBJECTID",
      resultRecordCount: 50,
      resultOffset: 10,
      outSr: { wkid: 4326 },
      returnGeometry: false,
      extraParams: { returnCountOnly: true },
    });
  });

  it("maps the Honua spellings for queryFeatures, queryObjectIds and queryExtent alike", async () => {
    const { layer, client } = recordingLayer();
    const options = { geometry: { x: 1, y: 2 }, spatialRel: "within", resultRecordCount: 5, outSr: 3857 };

    await layer.queryFeatures(options);
    await layer.queryObjectIds(options);
    await layer.queryExtent(options);

    for (const request of client.queries) {
      expect(request).toMatchObject({
        geometry: { x: 1, y: 2 },
        geometryType: "esriGeometryPoint",
        spatialRel: "esriSpatialRelWithin",
        resultRecordCount: 5,
        outSr: 3857,
      });
    }
  });

  it("sends a query time extent as the time parameter", async () => {
    const { layer, client } = recordingLayer();

    await layer.queryFeatures({ timeExtent: { start: new Date(1000), end: null } });

    expect(client.queries[0]?.extraParams).toEqual({ time: "1000,null" });
  });

  it("refuses a query property it cannot send", async () => {
    const { layer, client } = recordingLayer();

    await expect(layer.queryFeatures({ gdbVersion: "edit" } as never)).rejects.toThrow(
      HonuaCapabilityNotSupportedError,
    );
    await expect(layer.queryFeatures({ geometry: square, spatialRelationship: "relation" })).rejects.toThrow(
      HonuaCapabilityNotSupportedError,
    );
    expect(client.queries).toHaveLength(0);
  });

  it("refuses a spatial filter on an in-memory layer instead of ignoring it", async () => {
    const layer = new FeatureLayerCompat({ source: [{ attributes: { OBJECTID: 1 }, geometry: { x: 50, y: 50 } }] });

    await expect(layer.queryFeatureCount({ geometry: square })).rejects.toThrow(HonuaCapabilityNotSupportedError);
    await expect(layer.queryFeatures({ num: 1 })).resolves.toMatchObject({
      features: [{ attributes: { OBJECTID: 1 } }],
    });
  });
});

describe("FeatureLayerCompat paged queries", () => {
  it("pages a Query instance through queryFeaturesAll", async () => {
    const { layer, client } = recordingLayer();

    await layer.queryFeaturesAll(new QueryCompat({ where: "status = 'active'", orderByFields: ["NAME"] }) as never);

    expect(client.queries[0]).toMatchObject({
      where: "status = 'active'",
      orderByFields: "NAME",
      extraParams: { resultOffset: 0, resultRecordCount: 2000 },
    });
  });

  it("advances past the first page of an in-memory layer even when the query names a start", async () => {
    const source = [1, 2, 3].map((id) => ({ attributes: { OBJECTID: id } }));
    const layer = new FeatureLayerCompat({ source });

    const features = await layer.queryFeaturesAll({ start: 0, pageSize: 2 });

    expect(features.map((feature) => feature.attributes.OBJECTID)).toEqual([1, 2, 3]);
  });
});

describe("FeatureLayerCompat edits event", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("carries addedFeatures, updatedFeatures and deletedFeatures from successful results", async () => {
    const { layer } = recordingLayer({
      editResult: {
        addResults: [{ objectId: 11, globalId: "{A}", success: true }],
        updateResults: [{ objectId: 12, success: false, error: { code: 400, description: "rejected" } }],
        deleteResults: [{ objectId: 7, success: true }],
      },
    });
    const events: Record<string, unknown>[] = [];
    layer.on("edits", (event) => events.push(event as Record<string, unknown>));

    await layer.applyEdits({
      addFeatures: [{ attributes: { NAME: "new" } }],
      updateFeatures: [{ attributes: { OBJECTID: 12 } }],
      deletes: [7],
    });

    expect(events[0]).toMatchObject({
      addedFeatures: [{ objectId: 11, globalId: "{A}" }],
      updatedFeatures: [],
      deletedFeatures: [{ objectId: 7 }],
    });
  });

  it("logs a failing edits listener instead of discarding the error", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { layer } = recordingLayer();
    const failure = new TypeError("listener failed");
    layer.on("edits", () => {
      throw failure;
    });

    await layer.applyEdits({ deletes: [1] });

    expect(consoleError).toHaveBeenCalledWith(expect.any(String), failure);
  });
});

describe("FeatureTableCompat object IDs", () => {
  it("keys rows by the object ID field the query response names", async () => {
    const transport = {
      getLayerMetadata: () => Promise.resolve({}),
      queryFeatures: () =>
        Promise.resolve({ objectIdFieldName: "gid", features: [{ attributes: { gid: 5, NAME: "a" } }] }),
      applyEdits: () => Promise.resolve({}),
      queryRelatedRecords: () => Promise.resolve({}),
    };
    const layer = new FeatureLayerCompat({
      url: "https://example.test/rest/services/parcels/FeatureServer/0",
      client: transport as never,
    });

    const rows = await new FeatureTableCompat({ layer }).refresh();

    expect(rows.map((row) => row.objectId)).toEqual([5]);
  });
});
