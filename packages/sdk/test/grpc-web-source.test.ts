import { create, fromBinary, toBinary } from "@bufbuild/protobuf";
import {
  type QueryFeaturesRequest,
  QueryFeaturesRequestSchema,
  QueryFeaturesResponseSchema,
} from "@honua/geospatial-grpc/geospatial/v1/feature_service_pb.js";
import { HonuaCapabilityNotSupportedError, HonuaValidationError, createHonua, filter } from "@honua/sdk";
import { GRPC_WEB_TRAILER_FLAG, decodeGrpcWebFrames, encodeGrpcWebFrame } from "@honua/sdk/grpc-web";
import { queryAll } from "@honua/sdk/query";
import { expect, it, vi } from "vitest";

const baseUrl = "https://host.example/test";
const extent = { xmin: 1, ymin: 2, xmax: 5, ymax: 6 };
const largeId = "9007199254740993";
const service = "parks";
const layer = 0;

function reply(request: QueryFeaturesRequest) {
  const first = request.resultOffsetLong === 0n;
  const payload = create(QueryFeaturesResponseSchema, {
    count: 2n,
    extent,
    exceededTransferLimit: first,
    features: [
      {
        id: first ? BigInt(largeId) : 2n,
        attributes: { name: { value: { case: "stringValue", value: "Park" } } },
        geometry: { shape: { case: "point", value: { x: 1, y: 2 } } },
      },
    ],
  });
  const frame = encodeGrpcWebFrame(toBinary(QueryFeaturesResponseSchema, payload));
  const trailers = encodeGrpcWebFrame(new TextEncoder().encode("grpc-status: 0\r\n"), GRPC_WEB_TRAILER_FLAG);
  return new Response(Uint8Array.from([...frame, ...trailers]));
}

it("uses the generated QueryFeatures wire contract with service-local identity, auth, paging, count and extent", async () => {
  const requests: QueryFeaturesRequest[] = [];
  await using client = createHonua({
    baseUrl,
    transport: "grpc-web",
    token: "test",
    fetch: async (input, init) => {
      expect(String(input)).toBe(`${baseUrl}/geospatial.v1.FeatureService/QueryFeatures`);
      expect(init?.method).toBe("POST");
      const headers = new Headers(init?.headers);
      expect(headers.get("authorization")).toBe("Bearer test");
      expect(headers.get("content-type")).toBe("application/grpc-web+proto");
      const { messages } = decodeGrpcWebFrames(init?.body as Uint8Array);
      const request = fromBinary(QueryFeaturesRequestSchema, messages[0]);
      requests.push(request);
      return reply(request);
    },
  });
  const source = client.layer(service, layer);
  expect((await client.open({ service, layer })).protocol).toBe("grpc");
  expect(source.protocol).toBe("grpc");
  expect(client.layer(service, layer, { protocol: "geoservices" }).protocol).toBe("geoservices");
  const result = await queryAll(source, { filter: filter.eq("name", "Park"), fields: ["name"], limit: 2 });
  expect(result.features.map((f) => f.id)).toEqual([largeId, 2]);
  expect(result.features[0].properties).toEqual({ name: "Park" });
  expect(result.features[0].geometry).toEqual({ type: "Point", coordinates: [1, 2] });
  expect(await source.count()).toBe(2);
  expect(await source.extent()).toEqual([extent.xmin, extent.ymin, extent.xmax, extent.ymax]);
  expect(requests[0]).toMatchObject({
    serviceId: service,
    layerId: layer,
    outFields: ["name"],
    resultRecordCountLong: 2n,
    returnGeometry: true,
  });
  expect(requests[0].where).toContain("'Park'");
  expect(requests[1].resultOffsetLong).toBe(1n);
  expect(requests[2].returnCountOnly).toBe(true);
  expect(requests[3].returnExtentOnly).toBe(true);
});

it("blocks unsupported gRPC operations without dispatch", async () => {
  const fetch = vi.fn().mockResolvedValueOnce(Response.json({ capabilities: [] }));
  await using client = createHonua({ baseUrl, transport: "grpc-web", fetch });
  const source = client.layer(service, layer);
  expect((await source.inspect()).capabilities).toMatchObject({ edit: false, spatialFilter: true });
  expect(fetch.mock.calls.map(([address]) => String(address))).toEqual([`${baseUrl}/api/v1/capabilities/manifest`]);
  fetch.mockClear();
  await expect(source.applyEdits({ deletes: [1] })).rejects.toBeInstanceOf(HonuaCapabilityNotSupportedError);
  await expect(source.query({ time: ["2026-01-01", "2026-02-01"] })).rejects.toBeInstanceOf(
    HonuaCapabilityNotSupportedError,
  );
  expect(fetch).not.toHaveBeenCalled();
});

it("does not claim a stream that the server has not described (#3163)", async () => {
  const describe = async () => Response.json({ name: "Parks", capabilities: "Query" });
  await using client = createHonua({ baseUrl, transport: "grpc-web", fetch: describe });
  expect((await client.layer(service, layer).inspect()).capabilities.stream).toBe(false);
});

it("rejects missing gRPC status, unsupported frame flags and non-terminal trailers", async () => {
  const data = encodeGrpcWebFrame(new Uint8Array());
  const fetch = vi.fn().mockResolvedValueOnce(new Response(Uint8Array.from(data)));
  await using client = createHonua({ baseUrl, transport: "grpc-web", fetch });
  await expect(client.layer(service, layer).query()).rejects.toThrow(/grpc-status/);
  const trailers = encodeGrpcWebFrame(new Uint8Array(), GRPC_WEB_TRAILER_FLAG);
  expect(() => decodeGrpcWebFrames(Uint8Array.from([...trailers, ...data]))).toThrow(HonuaValidationError);
  const compressed = encodeGrpcWebFrame(new Uint8Array(), 1);
  expect(() => decodeGrpcWebFrames(compressed)).toThrow(HonuaValidationError);
  fetch.mockResolvedValueOnce(new Response(Uint8Array.from(compressed)));
  await expect(client.layer(service, layer).query()).rejects.toThrow(/frame flags/);
});

it("repeats a query while the service is unavailable, and lets the caller ask again for a failed page", async () => {
  const unavailable = () => {
    const trailers = new TextEncoder().encode("grpc-status: 14\r\ngrpc-message: Restarting\r\n");
    return new Response(new Uint8Array(encodeGrpcWebFrame(trailers, GRPC_WEB_TRAILER_FLAG)));
  };
  const answers = [unavailable, reply, unavailable, unavailable, reply];
  await using client = createHonua({
    baseUrl,
    transport: "grpc-web",
    retries: 1,
    fetch: async (_input, init) => {
      const { messages } = decodeGrpcWebFrames(init?.body as Uint8Array);
      return answers.shift()!(fromBinary(QueryFeaturesRequestSchema, messages[0]));
    },
  });
  const first = await client.layer(service, layer).query();
  await expect(first.nextPage?.()).rejects.toMatchObject({ code: "honua.grpc.14", retryable: true });
  expect((await first.nextPage?.())?.features.map(({ id }) => id)).toEqual([2]);
  expect(answers).toHaveLength(0);
});
