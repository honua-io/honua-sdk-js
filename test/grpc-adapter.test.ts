import { create } from "@bufbuild/protobuf";
import { describe, expect, it } from "vitest";
import { HonuaCapabilityNotSupportedError } from "../src/core/errors.js";
import { fromProtoQueryResponse, streamProtoPages, toProtoQueryRequest } from "../src/core/grpc-adapter.js";
import type { QueryFeaturesRequest } from "../src/core/types.js";
import {
  AttributeValueSchema,
  CoordinateSchema,
  CoordinateSequenceSchema,
  DistanceUnit,
  ExtentSchema,
  type Feature,
  FeaturePageSchema,
  FeatureSchema,
  FieldDefinitionSchema,
  FieldType,
  GeometrySchema,
  GeometryType,
  MultiPointGeometrySchema,
  NullValue,
  PointGeometrySchema,
  PolygonGeometrySchema,
  PolylineGeometrySchema,
  QueryFeaturesResponseSchema,
  SpatialReferenceSchema,
  SpatialRelationship,
} from "../src/gen/geospatial/v1/index.js";

describe("toProtoQueryRequest", () => {
  it("converts a minimal request", () => {
    const result = toProtoQueryRequest({
      serviceId: "svc1",
      layerId: 0,
    });

    expect(result.serviceId).toBe("svc1");
    expect(result.layerId).toBe(0);
    expect(result.where).toBe("1=1");
    expect(result.returnGeometry).toBe(true);
  });

  it("converts where clause and outFields", () => {
    const result = toProtoQueryRequest({
      serviceId: "test",
      layerId: 1,
      where: "name = 'A'",
      outFields: ["name", "value"],
      returnGeometry: false,
    });

    expect(result.where).toBe("name = 'A'");
    expect(result.outFields).toEqual(["name", "value"]);
    expect(result.returnGeometry).toBe(false);
  });

  it("converts string outFields to array", () => {
    const result = toProtoQueryRequest({
      serviceId: "test",
      layerId: 0,
      outFields: "name, value, status",
    });

    expect(result.outFields).toEqual(["name", "value", "status"]);
  });

  it("converts objectIds from array", () => {
    const result = toProtoQueryRequest({
      serviceId: "test",
      layerId: 0,
      objectIds: [1, 2, 3],
    });

    expect(result.objectIds).toEqual([1n, 2n, 3n]);
  });

  it("converts objectIds from string", () => {
    const result = toProtoQueryRequest({
      serviceId: "test",
      layerId: 0,
      objectIds: "10,20,30",
    });

    expect(result.objectIds).toEqual([10n, 20n, 30n]);
  });

  it("converts pagination parameters", () => {
    const result = toProtoQueryRequest({
      serviceId: "test",
      layerId: 0,
      resultOffset: 100,
      resultRecordCount: 50,
    });

    expect(result.resultOffsetLong).toBe(100n);
    expect(result.resultRecordCountLong).toBe(50n);
  });

  it("rejects paging values that cannot be represented exactly as protobuf int64", () => {
    expect(() =>
      toProtoQueryRequest({ serviceId: "svc", layerId: 0, resultOffset: Number.MAX_SAFE_INTEGER + 1 }),
    ).toThrow("resultOffset must be a non-negative safe integer");
    expect(() => toProtoQueryRequest({ serviceId: "svc", layerId: 0, resultRecordCount: 1.5 })).toThrow(
      "resultRecordCount must be a non-negative safe integer",
    );
    expect(() => toProtoQueryRequest({ serviceId: "svc", layerId: 0, resultOffset: -1 })).toThrow(
      "resultOffset must be a non-negative safe integer",
    );
  });

  it("rejects numeric object IDs that cannot be represented exactly as protobuf int64", () => {
    expect(() =>
      toProtoQueryRequest({ serviceId: "svc", layerId: 0, objectIds: [Number.MAX_SAFE_INTEGER + 1] }),
    ).toThrow("objectIds must contain only safe integers");
  });

  it("requires canonical signed-int64 object ID strings without losing precision", () => {
    const result = toProtoQueryRequest({
      serviceId: "svc",
      layerId: 0,
      objectIds: "9223372036854775807,-9223372036854775808",
    });
    expect(result.objectIds).toEqual([9223372036854775807n, -9223372036854775808n]);
    for (const objectIds of ["10,,30", "0x10", "+10", "-0", "9223372036854775808"]) {
      expect(() => toProtoQueryRequest({ serviceId: "svc", layerId: 0, objectIds })).toThrow(/objectIds/);
    }
  });

  it("converts orderByFields and returnDistinct", () => {
    const result = toProtoQueryRequest({
      serviceId: "test",
      layerId: 0,
      orderByFields: "name ASC",
      returnDistinctValues: true,
    });

    expect(result.orderBy).toBe("name ASC");
    expect(result.returnDistinct).toBe(true);
  });

  it("maps returnCountOnly, returnExtentOnly, and returnIdsOnly from extraParams", () => {
    const result = toProtoQueryRequest({
      serviceId: "test",
      layerId: 0,
      extraParams: {
        returnCountOnly: true,
        returnExtentOnly: "1",
        returnIdsOnly: "false",
      },
    });

    expect(result.returnCountOnly).toBe(true);
    expect(result.returnExtentOnly).toBe(true);
    expect(result.returnIdsOnly).toBe(false);
  });

  it.each<Partial<QueryFeaturesRequest>>([
    { outStatistics: [{ statisticType: "count", onStatisticField: "OBJECTID" }] },
    { groupByFieldsForStatistics: "STATE" },
    { extraParams: { outStatistics: "[]" } },
    { extraParams: { groupByFieldsForStatistics: "STATE" } },
  ])("refuses unsupported aggregation before sending a gRPC request: %j", (aggregation) => {
    expect(() => toProtoQueryRequest({ serviceId: "test", layerId: 0, ...aggregation })).toThrow(
      HonuaCapabilityNotSupportedError,
    );
  });

  it("maps spatial filter from canonical geometry + spatialRel", () => {
    const result = toProtoQueryRequest({
      serviceId: "test",
      layerId: 0,
      geometry: { xmin: -120, ymin: 30, xmax: -110, ymax: 40, spatialReference: { wkid: 4326 } },
      spatialRel: "intersects",
    });

    expect(result.spatialFilter).toBeDefined();
    expect(result.spatialFilter?.spatialRelationship).toBe(SpatialRelationship.INTERSECTS);
    expect(result.spatialFilter?.spatialReference?.wkid).toBe(4326);
    expect(result.spatialFilter?.geometry?.shape.case).toBe("polygon");
  });

  it("defaults an untagged geometry to WGS84 on the gRPC filter", () => {
    const result = toProtoQueryRequest({
      serviceId: "test",
      layerId: 0,
      geometry: { x: -157.8, y: 21.3 },
    });

    expect(result.spatialFilter?.spatialReference?.wkid).toBe(4326);
  });

  it("maps outSr from request object", () => {
    const result = toProtoQueryRequest({
      serviceId: "test",
      layerId: 0,
      outSr: { wkid: 3857, latestWkid: 102100 },
    });

    expect(result.outSr?.wkid).toBe(3857);
    expect(result.outSr?.latestWkid).toBe(102100);
  });

  it("maps outSr from extraParams fallback", () => {
    const result = toProtoQueryRequest({
      serviceId: "test",
      layerId: 0,
      extraParams: { outSR: 4326 },
    });

    expect(result.outSr?.wkid).toBe(4326);
  });

  it("maps spatial filter distance and unit options", () => {
    const result = toProtoQueryRequest({
      serviceId: "test",
      layerId: 0,
      geometry: { x: -157.85, y: 21.3 },
      distance: 15.5,
      units: "miles",
      nearestCount: 12,
      returnDistance: true,
    });

    expect(result.spatialFilter?.distance).toBe(15.5);
    expect(result.spatialFilter?.distanceUnit).toBe(DistanceUnit.MILES);
    expect(result.spatialFilter?.nearestCount).toBe(12);
    expect(result.spatialFilter?.returnDistance).toBe(true);
  });
});

describe("fromProtoQueryResponse", () => {
  it("converts a standard feature response", () => {
    const feature = create(FeatureSchema);
    feature.id = 1n;

    const nameAttr = create(AttributeValueSchema);
    nameAttr.value = { case: "stringValue", value: "TestName" };
    feature.attributes["name"] = nameAttr;

    const geometry = create(GeometrySchema);
    const point = create(PointGeometrySchema);
    point.x = -157.8;
    point.y = 21.3;
    geometry.shape = { case: "point", value: point };
    feature.geometry = geometry;

    const response = create(QueryFeaturesResponseSchema);
    response.objectIdFieldName = "objectid";
    response.geometryType = GeometryType.POINT;

    const sr = create(SpatialReferenceSchema);
    sr.wkid = 4326;
    response.spatialReference = sr;

    const field = create(FieldDefinitionSchema);
    field.name = "name";
    field.alias = "Display name";
    field.fieldType = FieldType.STRING;
    field.length = 255;
    field.nullable = true;
    response.fields = [field];

    response.features = [feature];

    const result = fromProtoQueryResponse(response) as any;

    expect(result.objectIdFieldName).toBe("objectid");
    expect(result.geometryType).toBe("Point");
    expect(result.spatialReference).toEqual({ wkid: 4326 });
    expect(result.fields).toHaveLength(1);
    expect(result.fields[0].name).toBe("name");
    expect(result.fields[0].alias).toBe("Display name");
    expect(result.fields[0].type).toBe("string");
    expect(result.features).toHaveLength(1);
    expect(result.features[0].attributes.name).toBe("TestName");
    expect(result.features[0].geometry).toEqual({ x: -157.8, y: 21.3 });
  });

  it("converts count-only response", () => {
    const response = create(QueryFeaturesResponseSchema);
    response.count = 42n;

    const result = fromProtoQueryResponse(response) as any;

    expect(result.count).toBe(42);
    expect(result.features).toBeUndefined();
  });

  it("converts unsafe count-only response values to strings", () => {
    const response = create(QueryFeaturesResponseSchema);
    response.count = 9007199254740993n;

    const result = fromProtoQueryResponse(response) as any;

    expect(result.count).toBe("9007199254740993");
    expect(result.features).toBeUndefined();
  });

  it("converts zero-count count-only response", () => {
    const response = create(QueryFeaturesResponseSchema);
    response.count = 0n;

    const result = fromProtoQueryResponse(response) as any;

    expect(result.count).toBe(0);
    expect(result.features).toBeUndefined();
  });

  it("converts ids-only response", () => {
    const response = create(QueryFeaturesResponseSchema);
    response.objectIdFieldName = "objectid";
    response.objectIds = [1n, 2n, 3n];

    const result = fromProtoQueryResponse(response) as any;

    expect(result.objectIdFieldName).toBe("objectid");
    expect(result.objectIds).toEqual([1, 2, 3]);
    expect(result.features).toBeUndefined();
  });

  it("converts unsafe ids-only response values to strings", () => {
    const response = create(QueryFeaturesResponseSchema);
    response.objectIdFieldName = "objectid";
    response.objectIds = [1n, 9007199254740993n];

    const result = fromProtoQueryResponse(response) as any;

    expect(result.objectIds).toEqual([1, "9007199254740993"]);
    expect(result.features).toBeUndefined();
  });

  it("converts empty ids-only response", () => {
    const response = create(QueryFeaturesResponseSchema);
    response.objectIdFieldName = "objectid";
    response.objectIds = [];

    const result = fromProtoQueryResponse(response) as any;

    expect(result.objectIdFieldName).toBe("objectid");
    expect(result.objectIds).toEqual([]);
    expect(result.features).toBeUndefined();
    expect(result.count).toBeUndefined();
  });

  it("converts extent-only response", () => {
    const response = create(QueryFeaturesResponseSchema);
    const ext = create(ExtentSchema);
    ext.xmin = -10;
    ext.ymin = -20;
    ext.xmax = 30;
    ext.ymax = 40;
    const extSr = create(SpatialReferenceSchema);
    extSr.wkid = 4326;
    ext.spatialReference = extSr;
    response.extent = ext;

    const result = fromProtoQueryResponse(response) as any;

    expect(result.extent.xmin).toBe(-10);
    expect(result.extent.ymin).toBe(-20);
    expect(result.extent.xmax).toBe(30);
    expect(result.extent.ymax).toBe(40);
    expect(result.extent.spatialReference.wkid).toBe(4326);
  });

  it("converts null attribute values", () => {
    const feature = create(FeatureSchema);
    feature.id = 1n;

    const nullAttr = create(AttributeValueSchema);
    nullAttr.value = { case: "nullValue", value: NullValue.NULL_VALUE };
    feature.attributes["status"] = nullAttr;

    const response = create(QueryFeaturesResponseSchema);
    response.objectIdFieldName = "objectid";
    response.features = [feature];

    const result = fromProtoQueryResponse(response) as any;

    expect(result.features[0].attributes.status).toBeNull();
  });

  it("converts numeric attribute types", () => {
    const feature = create(FeatureSchema);
    feature.id = 1n;

    const int32Attr = create(AttributeValueSchema);
    int32Attr.value = { case: "int32Value", value: 42 };
    feature.attributes["count"] = int32Attr;

    const int64Attr = create(AttributeValueSchema);
    int64Attr.value = { case: "int64Value", value: 9007199254740991n };
    feature.attributes["bigId"] = int64Attr;

    const doubleAttr = create(AttributeValueSchema);
    doubleAttr.value = { case: "doubleValue", value: 3.14 };
    feature.attributes["ratio"] = doubleAttr;

    const floatAttr = create(AttributeValueSchema);
    floatAttr.value = { case: "floatValue", value: 2.5 };
    feature.attributes["score"] = floatAttr;

    const response = create(QueryFeaturesResponseSchema);
    response.objectIdFieldName = "objectid";
    response.features = [feature];

    const result = fromProtoQueryResponse(response) as any;

    expect(result.features[0].attributes.count).toBe(42);
    expect(result.features[0].attributes.bigId).toBe(9007199254740991);
    expect(result.features[0].attributes.ratio).toBe(3.14);
    expect(result.features[0].attributes.score).toBe(2.5);
  });

  it("converts unsafe int64 attribute values to strings", () => {
    const feature = create(FeatureSchema);
    feature.id = 1n;

    const int64Attr = create(AttributeValueSchema);
    int64Attr.value = { case: "int64Value", value: 9007199254740993n };
    feature.attributes["bigId"] = int64Attr;

    const response = create(QueryFeaturesResponseSchema);
    response.objectIdFieldName = "objectid";
    response.features = [feature];

    const result = fromProtoQueryResponse(response) as any;

    expect(result.features[0].attributes.bigId).toBe("9007199254740993");
  });

  it("converts boolean and datetime attributes", () => {
    const feature = create(FeatureSchema);
    feature.id = 1n;

    const boolAttr = create(AttributeValueSchema);
    boolAttr.value = { case: "boolValue", value: true };
    feature.attributes["active"] = boolAttr;

    const dtAttr = create(AttributeValueSchema);
    dtAttr.value = { case: "datetimeValue", value: 1704067200000n };
    feature.attributes["created"] = dtAttr;

    const response = create(QueryFeaturesResponseSchema);
    response.objectIdFieldName = "objectid";
    response.features = [feature];

    const result = fromProtoQueryResponse(response) as any;

    expect(result.features[0].attributes.active).toBe(true);
    expect(result.features[0].attributes.created).toBe(1704067200000);
  });

  it("converts polyline geometry", () => {
    const feature = create(FeatureSchema);
    feature.id = 1n;

    const geometry = create(GeometrySchema);
    const polyline = create(PolylineGeometrySchema);
    const path = create(CoordinateSequenceSchema);
    const c1 = create(CoordinateSchema);
    c1.x = 0;
    c1.y = 0;
    const c2 = create(CoordinateSchema);
    c2.x = 10;
    c2.y = 10;
    path.coords = [c1, c2];
    polyline.paths = [path];
    geometry.shape = { case: "polyline", value: polyline };
    feature.geometry = geometry;

    const response = create(QueryFeaturesResponseSchema);
    response.objectIdFieldName = "objectid";
    response.geometryType = GeometryType.LINE_STRING;
    response.features = [feature];

    const result = fromProtoQueryResponse(response) as any;

    expect(result.features[0].geometry).toEqual({
      paths: [
        [
          [0, 0],
          [10, 10],
        ],
      ],
    });
  });

  it("converts polygon geometry with the exterior wound clockwise", () => {
    const feature = create(FeatureSchema);
    feature.id = 1n;

    const geometry = create(GeometrySchema);
    const polygon = create(PolygonGeometrySchema);
    const ring = create(CoordinateSequenceSchema);
    const coords = [
      [0, 0],
      [10, 0],
      [10, 10],
      [0, 10],
      [0, 0],
    ].map(([x, y]) => {
      const c = create(CoordinateSchema);
      c.x = x;
      c.y = y;
      return c;
    });
    ring.coords = coords;
    polygon.rings = [ring];
    geometry.shape = { case: "polygon", value: polygon };
    feature.geometry = geometry;

    const response = create(QueryFeaturesResponseSchema);
    response.objectIdFieldName = "objectid";
    response.geometryType = GeometryType.POLYGON;
    response.features = [feature];

    const result = fromProtoQueryResponse(response) as any;

    expect(result.features[0].geometry).toEqual({
      rings: [
        [
          [0, 0],
          [0, 10],
          [10, 10],
          [10, 0],
          [0, 0],
        ],
      ],
    });
  });

  it("converts multipoint geometry", () => {
    const feature = create(FeatureSchema);
    feature.id = 1n;

    const geometry = create(GeometrySchema);
    const multiPoint = create(MultiPointGeometrySchema);
    const p1 = create(PointGeometrySchema);
    p1.x = 1;
    p1.y = 2;
    const p2 = create(PointGeometrySchema);
    p2.x = 3;
    p2.y = 4;
    multiPoint.points = [p1, p2];
    geometry.shape = { case: "multiPoint", value: multiPoint };
    feature.geometry = geometry;

    const response = create(QueryFeaturesResponseSchema);
    response.objectIdFieldName = "objectid";
    response.geometryType = GeometryType.MULTI_POINT;
    response.features = [feature];

    const result = fromProtoQueryResponse(response) as any;

    expect(result.features[0].geometry).toEqual({
      points: [
        [1, 2],
        [3, 4],
      ],
    });
  });

  it("handles feature with no geometry", () => {
    const feature = create(FeatureSchema);
    feature.id = 1n;

    const nameAttr = create(AttributeValueSchema);
    nameAttr.value = { case: "stringValue", value: "NoGeom" };
    feature.attributes["name"] = nameAttr;

    const response = create(QueryFeaturesResponseSchema);
    response.objectIdFieldName = "objectid";
    response.features = [feature];

    const result = fromProtoQueryResponse(response) as any;

    expect(result.features[0].geometry).toBeUndefined();
    expect(result.features[0].attributes.name).toBe("NoGeom");
  });

  it("maps field types correctly", () => {
    const response = create(QueryFeaturesResponseSchema);
    response.objectIdFieldName = "objectid";

    const fieldTypes: Array<[FieldType, string]> = [
      [FieldType.STRING, "string"],
      [FieldType.INTEGER, "integer"],
      [FieldType.BIG_INTEGER, "big-integer"],
      [FieldType.DOUBLE, "double"],
      [FieldType.FLOAT, "float"],
      [FieldType.BOOLEAN, "boolean"],
      [FieldType.DATE_TIME, "date-time"],
      [FieldType.BINARY, "binary"],
      [FieldType.UUID, "uuid"],
    ];

    response.fields = fieldTypes.map(([ft], i) => {
      const f = create(FieldDefinitionSchema);
      f.name = `field_${i}`;
      f.fieldType = ft;
      return f;
    });

    const result = fromProtoQueryResponse(response) as any;

    fieldTypes.forEach(([, expectedType], i) => {
      expect(result.fields[i].type).toBe(expectedType);
    });
  });

  it("sets exceededTransferLimit when true", () => {
    const response = create(QueryFeaturesResponseSchema);
    response.objectIdFieldName = "objectid";
    response.exceededTransferLimit = true;
    response.features = [create(FeatureSchema)];

    const result = fromProtoQueryResponse(response) as any;

    expect(result.exceededTransferLimit).toBe(true);
  });

  it("omits exceededTransferLimit when false", () => {
    const response = create(QueryFeaturesResponseSchema);
    response.objectIdFieldName = "objectid";
    response.exceededTransferLimit = false;
    response.features = [create(FeatureSchema)];

    const result = fromProtoQueryResponse(response) as any;

    expect(result.exceededTransferLimit).toBeUndefined();
  });

  it("converts point geometry with z and m", () => {
    const feature = create(FeatureSchema);
    feature.id = 1n;

    const geometry = create(GeometrySchema);
    const point = create(PointGeometrySchema);
    point.x = 10;
    point.y = 20;
    point.z = 100;
    point.m = 0.5;
    geometry.shape = { case: "point", value: point };
    feature.geometry = geometry;

    const response = create(QueryFeaturesResponseSchema);
    response.objectIdFieldName = "objectid";
    response.features = [feature];

    const result = fromProtoQueryResponse(response) as any;

    expect(result.features[0].geometry).toEqual({ x: 10, y: 20, z: 100, m: 0.5 });
  });

  it("converts multipoint geometry with m and no z using Esri [x, y, m] coordinates", () => {
    const feature = create(FeatureSchema);
    feature.id = 1n;

    const geometry = create(GeometrySchema);
    const multiPoint = create(MultiPointGeometrySchema);
    const p1 = create(PointGeometrySchema);
    p1.x = 1;
    p1.y = 2;
    p1.m = 9;
    multiPoint.points = [p1];
    geometry.shape = { case: "multiPoint", value: multiPoint };
    feature.geometry = geometry;

    const response = create(QueryFeaturesResponseSchema);
    response.objectIdFieldName = "objectid";
    response.features = [feature];

    const result = fromProtoQueryResponse(response) as any;
    const coords = result.features[0].geometry.points[0] as number[];
    // M-without-Z follows Esri's [x, y, m] convention — no NaN placeholder,
    // which would serialize to invalid JSON null.
    expect(coords).toEqual([1, 2, 9]);
  });

  it("converts polyline geometry with m and no z using Esri [x, y, m] coordinates", () => {
    const feature = create(FeatureSchema);
    feature.id = 1n;

    const geometry = create(GeometrySchema);
    const polyline = create(PolylineGeometrySchema);
    const path = create(CoordinateSequenceSchema);
    const c1 = create(CoordinateSchema);
    c1.x = 0;
    c1.y = 0;
    c1.m = 3;
    path.coords = [c1];
    polyline.paths = [path];
    geometry.shape = { case: "polyline", value: polyline };
    feature.geometry = geometry;

    const response = create(QueryFeaturesResponseSchema);
    response.objectIdFieldName = "objectid";
    response.features = [feature];

    const result = fromProtoQueryResponse(response) as any;
    const coords = result.features[0].geometry.paths[0][0] as number[];
    // M-without-Z follows Esri's [x, y, m] convention — no NaN placeholder,
    // which would serialize to invalid JSON null.
    expect(coords).toEqual([0, 0, 3]);
  });

  describe("object ID from Feature.id (honua-server#5330)", () => {
    function featureResponse(objectIdFieldName: string, features: Feature[]) {
      const response = create(QueryFeaturesResponseSchema);
      response.objectIdFieldName = objectIdFieldName;
      response.geometryType = GeometryType.POINT;
      response.features = features;
      return response;
    }

    function protoFeature(id: bigint, attributes: Record<string, string | bigint> = {}) {
      const feature = create(FeatureSchema);
      feature.id = id;
      for (const [key, value] of Object.entries(attributes)) {
        const attr = create(AttributeValueSchema);
        attr.value = typeof value === "bigint" ? { case: "int64Value", value } : { case: "stringValue", value };
        feature.attributes[key] = attr;
      }
      return feature;
    }

    it("restores the object ID under the declared field name", () => {
      const result = fromProtoQueryResponse(
        featureResponse("objectid", [protoFeature(7n, { name: "A" }), protoFeature(8n, { name: "B" })]),
      ) as any;

      expect(result.features.map((f: any) => f.attributes)).toEqual([
        { name: "A", objectid: 7 },
        { name: "B", objectid: 8 },
      ]);
    });

    it("uses a custom object ID field name", () => {
      const result = fromProtoQueryResponse(featureResponse("FID", [protoFeature(12n)])) as any;

      expect(result.features[0].attributes).toEqual({ FID: 12 });
    });

    it("keeps unsafe int64 object IDs exact as decimal strings", () => {
      const result = fromProtoQueryResponse(
        featureResponse("objectid", [protoFeature(9007199254740993n), protoFeature(-9223372036854775808n)]),
      ) as any;

      expect(result.features[0].attributes.objectid).toBe("9007199254740993");
      expect(result.features[1].attributes.objectid).toBe("-9223372036854775808");
    });

    it("keeps an attribute a legacy server already sent under the field name", () => {
      const result = fromProtoQueryResponse(
        featureResponse("objectid", [protoFeature(3n, { objectid: 3n }), protoFeature(4n, { OBJECTID: 4n })]),
      ) as any;

      expect(result.features[0].attributes).toEqual({ objectid: 3 });
      expect(result.features[1].attributes).toEqual({ OBJECTID: 4 });
    });

    function withNullAttribute(feature: Feature, name: string): Feature {
      const attr = create(AttributeValueSchema);
      attr.value = { case: "nullValue", value: NullValue.NULL_VALUE };
      feature.attributes[name] = attr;
      return feature;
    }

    it("replaces a null attribute under the object ID field name with Feature.id", () => {
      const result = fromProtoQueryResponse(
        featureResponse("id", [withNullAttribute(protoFeature(16n, { name: "A" }), "ID")]),
      ) as any;

      expect(result.features[0].attributes).toEqual({ name: "A", ID: 16 });
    });

    it("keeps a non-null value when another casing of the field name is null", () => {
      const result = fromProtoQueryResponse(
        featureResponse("id", [withNullAttribute(protoFeature(16n, { id: 5n }), "ID")]),
      ) as any;

      expect(result.features[0].attributes).toEqual({ id: 5, ID: null });
    });

    it("leaves a null object ID attribute alone when the feature has no object ID", () => {
      const result = fromProtoQueryResponse(featureResponse("id", [withNullAttribute(protoFeature(0n), "id")])) as any;

      expect(result.features[0].attributes).toEqual({ id: null });
    });

    it("replaces a null attribute under the global ID field name with Feature.global_id", () => {
      const feature = withNullAttribute(protoFeature(2n), "globalid");
      feature.globalId = "{8C1B6A0E-3E64-4B7F-9D3A-2B1C0F5E7A11}";
      const response = featureResponse("objectid", [feature]);
      response.globalIdFieldName = "GlobalID";

      const result = fromProtoQueryResponse(response) as any;

      expect(result.features[0].attributes).toEqual({
        objectid: 2,
        globalid: "{8C1B6A0E-3E64-4B7F-9D3A-2B1C0F5E7A11}",
      });
    });

    it("keeps a differing custom public ID rather than overwriting it", () => {
      const result = fromProtoQueryResponse(
        featureResponse("parcel_id", [protoFeature(5n, { parcel_id: "P-0005" })]),
      ) as any;

      expect(result.features[0].attributes).toEqual({ parcel_id: "P-0005" });
    });

    it("adds nothing when the object ID field name is absent or redacted", () => {
      const result = fromProtoQueryResponse(featureResponse("", [protoFeature(9n, { name: "A" })])) as any;

      expect(result.features[0].attributes).toEqual({ name: "A" });
    });

    it("adds nothing for features without an object ID such as distinct projections", () => {
      const result = fromProtoQueryResponse(featureResponse("objectid", [protoFeature(0n, { zone: "R1" })])) as any;

      expect(result.features[0].attributes).toEqual({ zone: "R1" });
    });

    it("leaves count, ids-only and extent envelopes unchanged", () => {
      const count = create(QueryFeaturesResponseSchema);
      count.count = 3n;
      expect(fromProtoQueryResponse(count)).toEqual({ count: 3 });

      const ids = create(QueryFeaturesResponseSchema);
      ids.objectIdFieldName = "objectid";
      ids.objectIds = [1n, 9007199254740993n];
      expect(fromProtoQueryResponse(ids)).toEqual({
        objectIdFieldName: "objectid",
        objectIds: [1, "9007199254740993"],
      });

      const extent = create(QueryFeaturesResponseSchema);
      extent.objectIdFieldName = "objectid";
      const ext = create(ExtentSchema);
      ext.xmin = 0;
      ext.ymin = 0;
      ext.xmax = 1;
      ext.ymax = 1;
      extent.extent = ext;
      expect(fromProtoQueryResponse(extent)).toEqual({
        extent: { xmin: 0, ymin: 0, xmax: 1, ymax: 1, spatialReference: undefined },
      });
    });
  });
});

describe("streamProtoPages", () => {
  it("yields feature arrays from pages", async () => {
    const page1 = create(FeaturePageSchema);
    const f1 = create(FeatureSchema);
    f1.id = 1n;
    const f2 = create(FeatureSchema);
    f2.id = 2n;
    page1.features = [f1, f2];
    page1.isLastPage = false;

    const page2 = create(FeaturePageSchema);
    const f3 = create(FeatureSchema);
    f3.id = 3n;
    page2.features = [f3];
    page2.isLastPage = true;

    async function* mockStream() {
      yield page1;
      yield page2;
    }

    const pages: unknown[][] = [];
    for await (const batch of streamProtoPages(mockStream())) {
      pages.push(batch);
    }

    expect(pages).toHaveLength(2);
    expect(pages[0]).toHaveLength(2);
    expect(pages[1]).toHaveLength(1);
  });

  it("stops on empty last page", async () => {
    const page1 = create(FeaturePageSchema);
    const f1 = create(FeatureSchema);
    f1.id = 1n;
    page1.features = [f1];
    page1.isLastPage = false;

    const page2 = create(FeaturePageSchema);
    page2.features = [];
    page2.isLastPage = true;

    async function* mockStream() {
      yield page1;
      yield page2;
    }

    const pages: unknown[][] = [];
    for await (const batch of streamProtoPages(mockStream())) {
      pages.push(batch);
    }

    expect(pages).toHaveLength(1);
  });

  it("handles single page stream", async () => {
    const page = create(FeaturePageSchema);
    const f1 = create(FeatureSchema);
    f1.id = 1n;
    page.features = [f1];
    page.isLastPage = true;

    async function* mockStream() {
      yield page;
    }

    const pages: unknown[][] = [];
    for await (const batch of streamProtoPages(mockStream())) {
      pages.push(batch);
    }

    expect(pages).toHaveLength(1);
    expect(pages[0]).toHaveLength(1);
  });

  it("handles empty stream", async () => {
    const page = create(FeaturePageSchema);
    page.features = [];
    page.isLastPage = true;

    async function* mockStream() {
      yield page;
    }

    const pages: unknown[][] = [];
    for await (const batch of streamProtoPages(mockStream())) {
      pages.push(batch);
    }

    expect(pages).toHaveLength(0);
  });

  it("restores object IDs on every page from first-page metadata", async () => {
    const page1 = create(FeaturePageSchema);
    page1.objectIdFieldName = "objectid";
    const f1 = create(FeatureSchema);
    f1.id = 1n;
    page1.features = [f1];

    const page2 = create(FeaturePageSchema);
    const f2 = create(FeatureSchema);
    f2.id = 9007199254740993n;
    const f3 = create(FeatureSchema);
    f3.id = 0n;
    page2.features = [f2, f3];
    page2.isLastPage = true;

    async function* mockStream() {
      yield page1;
      yield page2;
    }

    const pages: any[][] = [];
    for await (const batch of streamProtoPages(mockStream())) {
      pages.push(batch);
    }

    expect(pages.map((page) => page.map((f) => f.attributes))).toEqual([
      [{ objectid: 1 }],
      [{ objectid: "9007199254740993" }, {}],
    ]);
  });

  it("keeps object ID metadata from an empty first page", async () => {
    const page1 = create(FeaturePageSchema);
    page1.objectIdFieldName = "OBJECTID";

    const page2 = create(FeaturePageSchema);
    const f1 = create(FeatureSchema);
    f1.id = -4n;
    page2.features = [f1];
    page2.isLastPage = true;

    async function* mockStream() {
      yield page1;
      yield page2;
    }

    const pages: any[][] = [];
    for await (const batch of streamProtoPages(mockStream())) {
      pages.push(batch);
    }

    expect(pages).toEqual([[{ attributes: { OBJECTID: -4 } }]]);
  });

  it("adds no object ID to streamed features when metadata is absent", async () => {
    const page = create(FeaturePageSchema);
    const f1 = create(FeatureSchema);
    f1.id = 1n;
    page.features = [f1];
    page.isLastPage = true;

    async function* mockStream() {
      yield page;
    }

    const pages: any[][] = [];
    for await (const batch of streamProtoPages(mockStream())) {
      pages.push(batch);
    }

    expect(pages[0][0].attributes).toEqual({});
  });
});

describe("fromProtoQueryResponse request mode", () => {
  it("decodes a zero count with layer metadata as count-only when the request asked for a count", () => {
    const response = create(QueryFeaturesResponseSchema, {
      count: 0n,
      objectIdFieldName: "objectid",
      geometryType: GeometryType.POINT,
      spatialReference: create(SpatialReferenceSchema, { wkid: 4326 }),
    });

    const result = fromProtoQueryResponse(response, {
      globalIds: [],
      serviceId: "s",
      layerId: 0,
      returnCountOnly: true,
    });

    expect(result).toEqual({ count: 0 });
  });
});

describe("gRPC multi-part polygon spatial filters", () => {
  it("sends a two-part polygon spatial filter as a multiPolygon", () => {
    const result = toProtoQueryRequest({
      serviceId: "test",
      layerId: 0,
      geometry: {
        rings: [
          [
            [0, 0],
            [0, 1],
            [1, 1],
            [1, 0],
            [0, 0],
          ],
          [
            [5, 5],
            [5, 6],
            [6, 6],
            [6, 5],
            [5, 5],
          ],
        ],
        spatialReference: { wkid: 4326 },
      },
      spatialRel: "intersects",
    });

    const shape = result.spatialFilter?.geometry?.shape;
    expect(shape?.case).toBe("multiPolygon");
    expect(shape?.case === "multiPolygon" ? shape.value.polygons.map((polygon) => polygon.rings.length) : []).toEqual([
      1, 1,
    ]);
  });
});
