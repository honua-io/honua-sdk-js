/**
 * `RelatedQuery.pagination`: one window over the related records of every
 * origin, sent upstream as `resultOffset`/`resultRecordCount` over REST and as
 * `page_size` plus a bounded token walk over gRPC, and refused when the server
 * ignores it.
 */

import { create, fromBinary, toBinary } from "@bufbuild/protobuf";
import { describe, expect, it, vi } from "vitest";

import {
  PROTOCOL_DEFAULT_CAPABILITIES,
  type Protocol,
  type SourceDescriptor,
  createDataset,
} from "../../src/contract/index.js";
import { HonuaClient } from "../../src/core/client.js";
import { HonuaCapabilityNotSupportedError } from "../../src/core/errors.js";
import {
  FieldType,
  GeometryType,
  QueryRelatedRecordsRequestSchema,
  QueryRelatedRecordsResponseSchema,
} from "../../src/gen/geospatial/v1/index.js";
import { wireResponse } from "../helpers/grpc-edit-wire.js";
import { geoservicesRelatedRecordsResponse, jsonResponse, makeMockClient } from "./shared.js";

type Responder = (url: URL) => Response;

function restSource(protocol: Protocol, respond: Responder) {
  const kind = protocol === "geoservices-map-service" ? "MapServer" : "FeatureServer";
  const client = makeMockClient({ routes: [[`/rest/services/Parcels/${kind}/0/queryRelatedRecords`, respond]] });
  return createDataset({
    id: "parcels",
    client,
    skipCompatibilityCheck: true,
    sources: [
      {
        id: "parcels",
        protocol,
        locator: { url: "https://mock/", serviceId: "Parcels", layerId: 0 },
        capabilities: PROTOCOL_DEFAULT_CAPABILITIES[protocol],
      } satisfies SourceDescriptor,
    ],
  }).source("parcels")!;
}

for (const protocol of ["geoservices-feature-service", "geoservices-map-service"] as const) {
  it(`${protocol} sends the window and reports records past it`, async () => {
    const seen: URLSearchParams[] = [];
    const source = restSource(protocol, (url) => {
      seen.push(url.searchParams);
      return jsonResponse({ ...geoservicesRelatedRecordsResponse(), exceededTransferLimit: true });
    });

    const related = await source.queryRelated({
      relationshipId: 0,
      sourceIds: [1],
      pagination: { offset: 4, limit: 2 },
    });

    expect(seen[0]?.get("resultOffset")).toBe("4");
    expect(seen[0]?.get("resultRecordCount")).toBe("2");
    expect(related.exceededTransferLimit).toBe(true);
    expect(related.groups[0]?.features).toHaveLength(2);
  });
}

it("sends no window when the caller asks for none", async () => {
  const seen: URLSearchParams[] = [];
  const source = restSource("geoservices-feature-service", (url) => {
    seen.push(url.searchParams);
    return jsonResponse(geoservicesRelatedRecordsResponse());
  });

  const related = await source.queryRelated({ relationshipId: 0, sourceIds: [1] });

  expect(seen[0]?.has("resultOffset")).toBe(false);
  expect(seen[0]?.has("resultRecordCount")).toBe(false);
  expect(related.exceededTransferLimit).toBeUndefined();
});

it("refuses a response larger than the window instead of returning it", async () => {
  const source = restSource("geoservices-feature-service", () => jsonResponse(geoservicesRelatedRecordsResponse()));

  const failure = source.queryRelated({ relationshipId: 0, sourceIds: [1], pagination: { limit: 1 } });

  await expect(failure).rejects.toBeInstanceOf(HonuaCapabilityNotSupportedError);
  await expect(failure).rejects.toMatchObject({ capability: "queryRelated.pagination" });
});

it("rejects a negative offset, a zero limit and a missing limit before any request", async () => {
  const respond = vi.fn(() => jsonResponse(geoservicesRelatedRecordsResponse()));
  const source = restSource("geoservices-feature-service", respond);

  await expect(source.queryRelated({ relationshipId: 0, sourceIds: [1], pagination: { offset: -1 } })).rejects.toThrow(
    RangeError,
  );
  await expect(source.queryRelated({ relationshipId: 0, sourceIds: [1], pagination: { limit: 0 } })).rejects.toThrow(
    RangeError,
  );
  await expect(source.queryRelated({ relationshipId: 0, sourceIds: [1], pagination: { offset: 4 } })).rejects.toThrow(
    RangeError,
  );
  expect(respond).not.toHaveBeenCalled();
});

const METADATA = {
  relatedLayerId: 3,
  objectIdFieldName: "OBJECTID",
  globalIdFieldName: "",
  geometryType: GeometryType.NONE,
  fields: [{ name: "status", fieldType: FieldType.STRING }],
};

function row(id: number) {
  return { id: BigInt(id), attributes: { status: { value: { case: "stringValue" as const, value: `s${id}` } } } };
}

/** Three pages of two rows each, across two origins, chained by tokens. */
function threePageServer() {
  const requests: { pageSize: number; pageToken: string }[] = [];
  const pages: Record<string, { groups: { objectId: bigint; features: ReturnType<typeof row>[] }[]; next: string }> = {
    "": { groups: [{ objectId: 1n, features: [row(10), row(11)] }], next: "p2" },
    p2: {
      groups: [
        { objectId: 1n, features: [row(12)] },
        { objectId: 2n, features: [row(20)] },
      ],
      next: "p3",
    },
    p3: { groups: [{ objectId: 2n, features: [row(21), row(22)] }], next: "" },
  };
  const fetchFn = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    const wire = fromBinary(QueryRelatedRecordsRequestSchema, (init?.body as Uint8Array).subarray(5));
    requests.push({ pageSize: wire.pageSize, pageToken: wire.pageToken });
    const page = pages[wire.pageToken];
    const response = create(QueryRelatedRecordsResponseSchema, {
      ...METADATA,
      groups: page?.groups ?? [],
      nextPageToken: page?.next ?? "",
    });
    return wireResponse(toBinary(QueryRelatedRecordsResponseSchema, response));
  });
  const client = new HonuaClient({ baseUrl: "https://example.test", transport: "grpc-web", fetchFn });
  const source = createDataset({
    id: "fixture",
    client,
    skipCompatibilityCheck: true,
    sources: [
      {
        id: "source",
        protocol: "grpc",
        locator: { url: "https://example.test", serviceId: "inspections", layerId: 0 },
        capabilities: new Set(["queryRelated"]),
      },
    ],
  }).source("source")!;
  return { source, requests };
}

function relatedIds(groups: readonly { sourceId: unknown; features: readonly { attributes: unknown }[] }[]) {
  return groups.map((group) => ({
    sourceId: group.sourceId,
    rows: group.features.map((feature) => (feature.attributes as { OBJECTID: number }).OBJECTID),
  }));
}

describe("related-record pagination over gRPC", () => {
  it("sends the limit as page_size and stops walking tokens once the window is full", async () => {
    const { source, requests } = threePageServer();

    const related = await source.queryRelated({ relationshipId: 2, sourceIds: [1, 2], pagination: { limit: 2 } });

    expect(requests).toEqual([{ pageSize: 2, pageToken: "" }]);
    expect(related.exceededTransferLimit).toBe(true);
    expect(relatedIds(related.groups)).toEqual([{ sourceId: 1, rows: [10, 11] }]);
  });

  it("keeps one window across origins and reports the last page as complete", async () => {
    const { source, requests } = threePageServer();

    const middle = await source.queryRelated({
      relationshipId: 2,
      sourceIds: [1, 2],
      pagination: { offset: 2, limit: 2 },
    });
    expect(relatedIds(middle.groups)).toEqual([
      { sourceId: 1, rows: [12] },
      { sourceId: 2, rows: [20] },
    ]);
    expect(middle.exceededTransferLimit).toBe(true);

    const last = await source.queryRelated({
      relationshipId: 2,
      sourceIds: [1, 2],
      pagination: { offset: 4, limit: 2 },
    });
    expect(relatedIds(last.groups)).toEqual([{ sourceId: 2, rows: [21, 22] }]);
    expect(last.exceededTransferLimit).toBe(false);
    expect(requests.map((request) => request.pageToken)).toEqual(["", "p2", "", "p2", "p3"]);
  });
});

it("refuses a gRPC window too deep to reach within the page budget", async () => {
  const { source, requests } = threePageServer();
  const deep = source.queryRelated({ relationshipId: 2, sourceIds: [1], pagination: { offset: 5000, limit: 2 } });
  await expect(deep).rejects.toThrow(RangeError);
  expect(requests).toEqual([]);
});
