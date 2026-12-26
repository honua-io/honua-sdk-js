import { create, fromBinary, toBinary } from "@bufbuild/protobuf";
import {
  type ApplyEditsRequest,
  ApplyEditsRequestSchema,
  ApplyEditsResponseSchema,
} from "@honua/geospatial-grpc/geospatial/v1/feature_service_pb.js";
import { HonuaValidationError, createHonua } from "@honua/sdk";
import { decodeGrpcWebFrames, encodeGrpcWebFrame } from "@honua/sdk/grpc-web";
import { expect, it } from "vitest";

const baseUrl = "https://gis.example";
const trailers = () => encodeGrpcWebFrame(new TextEncoder().encode("grpc-status: 0\r\n"), 0x80);

function replyBytes(init: Parameters<typeof create<typeof ApplyEditsResponseSchema>>[1]): Uint8Array {
  const msg = encodeGrpcWebFrame(toBinary(ApplyEditsResponseSchema, create(ApplyEditsResponseSchema, init)));
  const trailer = trailers();
  const out = new Uint8Array(msg.byteLength + trailer.byteLength);
  out.set(msg, 0);
  out.set(trailer, msg.byteLength);
  return out;
}

it("sends adds, updates, deletes, Z coordinates, and idempotency keys via FeatureService/ApplyEdits", async () => {
  let captured: ApplyEditsRequest | undefined;
  const fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    expect(String(input)).toBe(`${baseUrl}/geospatial.v1.FeatureService/ApplyEdits`);
    const frame = decodeGrpcWebFrames(init?.body as Uint8Array).messages[0];
    captured = fromBinary(ApplyEditsRequestSchema, frame);
    return new Response(
      replyBytes({
        addResults: [{ objectId: 101n, success: true }],
        updateResults: [{ objectId: 5n, success: true }],
        deleteResults: [{ objectId: 9n, success: true }],
      }),
    );
  };
  await using client = createHonua({ baseUrl, transport: "grpc-web", fetch });
  const result = await client.layer("parcels", 0).applyEdits(
    {
      adds: [{ type: "Feature", geometry: { type: "Point", coordinates: [-156.3, 20.8, 42] }, properties: { n: 7 } }],
      updates: [{ type: "Feature", id: 5, geometry: null, properties: { ok: true } }],
      deletes: [9],
    },
    { rollbackOnFailure: false, idempotencyKey: "key-1" },
  );
  expect(result).toEqual({
    rollbackOnFailure: false,
    committed: true,
    adds: [{ id: 101, success: true }],
    updates: [{ id: 5, success: true }],
    deletes: [{ id: 9, success: true }],
  });
  expect(captured).toMatchObject({
    serviceId: "parcels",
    layerId: 0,
    idempotencyKey: "key-1",
    rollbackOnFailure: false,
  });
  expect(captured?.adds[0].attributes.n.value).toEqual({ case: "int32Value", value: 7 });
  expect(captured?.adds[0].geometry?.shape.case === "point" && captured.adds[0].geometry.shape.value.z).toBe(42);
  expect(captured?.updates[0].id).toBe(5n);
  expect(captured?.deletes).toEqual([9n]);
});

it("reports partial failures, rejects non-integer ids, and marks lost replies indeterminate without a key", async () => {
  await using client = createHonua({
    baseUrl,
    transport: "grpc-web",
    fetch: async () =>
      new Response(replyBytes({ deleteResults: [{ objectId: 9n, success: false, error: { message: "Locked" } }] })),
  });
  const source = client.layer("parcels", 0);
  const partial = await source.applyEdits({ deletes: [9] }, { rollbackOnFailure: false });
  expect(partial.committed).toBe(false);
  expect(partial.deletes).toEqual([{ id: 9, success: false, error: "Locked" }]);
  await expect(source.applyEdits({ deletes: ["abc"] })).rejects.toBeInstanceOf(HonuaValidationError);

  await using dropping = createHonua({
    baseUrl,
    transport: "grpc-web",
    fetch: async () => {
      throw new TypeError("network reset");
    },
  });
  await expect(dropping.layer("parcels", 0).applyEdits({ deletes: [1] })).rejects.toMatchObject({
    code: "honua.edit.indeterminate",
  });
});
