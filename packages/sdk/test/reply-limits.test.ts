import { type HonuaOptions, createHonua } from "@honua/sdk";
import { createOfflineQueue } from "@honua/sdk/offline";
import type { Geometry } from "geojson";
import { describe, expect, it, vi } from "vitest";
import { type StoredGeometry, readRow } from "../src/cloud-native/flatgeobuf-row.js";
import type { FlatGeobufHeader } from "../src/cloud-native/types.js";
import { createHttpTransport } from "../src/http.js";
import { readData } from "../src/server-reply.js";
import { decodeWkb } from "../src/wkb.js";

const baseUrl = "https://example.org";
const TOO_LARGE = { code: "honua.reply.too_large", retryable: false };
const CHUNK = new Uint8Array(100).fill(32);

/** A reply that never ends by itself. */
function endlessReply(init?: ResponseInit) {
  const cancel = vi.fn();
  const pull = vi.fn((controller: ReadableStreamDefaultController<Uint8Array>) => controller.enqueue(CHUNK));
  const fetch = vi.fn(async () => new Response(new ReadableStream({ pull, cancel }), init));
  return { cancel, pull, fetch };
}

const openTransport = (options: HonuaOptions) => createHttpTransport({ baseUrl, maxReplyBytes: 1_000, ...options });

describe("a reply that is larger than the client accepts", () => {
  it("is not read to its end, and not asked for again", async () => {
    const { cancel, pull, fetch } = endlessReply();
    await expect(openTransport({ fetch }).json("/a")).rejects.toMatchObject(TOO_LARGE);
    expect(cancel).toHaveBeenCalled();
    expect(pull.mock.calls.length).toBeLessThan(15);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("is refused by its announced size before it is read", async () => {
    const { pull, fetch } = endlessReply({ headers: { "content-length": "1001" } });
    await expect(openTransport({ fetch }).json("/a")).rejects.toMatchObject(TOO_LARGE);
    expect(pull.mock.calls.length).toBeLessThan(3);
  });

  it("is refused as bytes", async () => {
    const { fetch } = endlessReply();
    await expect(openTransport({ fetch }).request("/a", {}, readData)).rejects.toMatchObject(TOO_LARGE);
  });

  it("does not hide the status of an error", async () => {
    const { cancel, fetch } = endlessReply({ status: 404 });
    await expect(openTransport({ fetch }).json("/a")).rejects.toMatchObject({ status: 404 });
    expect(cancel).toHaveBeenCalled();
  });
});

describe("the size limit of replies", () => {
  it("leaves the outcome of an edit unknown", async () => {
    const { fetch } = endlessReply();
    await using client = createHonua({ baseUrl, fetch, maxReplyBytes: 1_000 });
    const layer = client.layer("parks", 0);
    const queue = createOfflineQueue(client, { user: "ana", storage: null });
    queue.enqueue(layer.id, { deletes: [1] });
    await expect(queue.flush(layer)).rejects.toMatchObject({ code: "honua.edit.indeterminate" });
    expect(queue.pending()).toHaveLength(1);
  });

  it("ends an event stream whose event does not end", async () => {
    const { cancel, fetch } = endlessReply({ headers: { "content-type": "text/event-stream" } });
    await using client = createHonua({ baseUrl, fetch, maxReplyBytes: 1_000 });
    const stream = client.layer("parks", 0).stream({ url: `${baseUrl}/events` });
    await vi.waitFor(() => expect(cancel).toHaveBeenCalled());
    await stream.close();
  });
});

it("reads a reply up to the limit, and any reply without one", async () => {
  const text = JSON.stringify("x".repeat(998));
  const fetch = async () => new Response(text);
  expect(await openTransport({ fetch }).json("/a")).toHaveLength(998);
  expect(await openTransport({ fetch, maxReplyBytes: Number.POSITIVE_INFINITY }).json("/a")).toHaveLength(998);
  await expect(openTransport({ fetch, maxReplyBytes: 999 }).json("/a")).rejects.toMatchObject(TOO_LARGE);
});

describe("a fetch function whose replies have no web stream", () => {
  const bytes = new TextEncoder().encode(
    JSON.stringify({ success: true, deleteResults: [{ objectId: 1, success: true }] }),
  );
  const nodeReply = (init: { readonly body?: object | null; readonly headers?: Record<string, string> }) => {
    const headers = new Headers({ "content-type": "application/json", ...init.headers });
    const arrayBuffer = vi.fn(async () => bytes.buffer);
    return { ok: true, status: 200, redirected: false, url: "", body: init.body, headers, arrayBuffer };
  };
  const fetchFrom = (reply: object) => vi.fn(async () => reply as Response);

  it.each([{ body: { pipe() {} } }, { body: null }, {}])("reads the reply %j up to the limit", async (init) => {
    const fetch = fetchFrom(nodeReply(init));
    await using client = createHonua({ baseUrl, fetch });
    expect(await client.layer("parks", 0).applyEdits({ deletes: [1] })).toMatchObject({ committed: true });
    const small = openTransport({ fetch, maxReplyBytes: bytes.length - 1 });
    await expect(small.json("/a")).rejects.toMatchObject(TOO_LARGE);
  });

  it("refuses the announced size before the reply is read and releases its body", async () => {
    const cancel = vi.fn(async () => {});
    const reply = nodeReply({ body: { pipe() {}, cancel }, headers: { "content-length": "1001" } });
    await expect(openTransport({ fetch: fetchFrom(reply) }).json("/a")).rejects.toMatchObject(TOO_LARGE);
    expect(reply.arrayBuffer).not.toHaveBeenCalled();
    expect(cancel).toHaveBeenCalledTimes(1);
  });
});

it("has a limit when the application sets none", async () => {
  const headers = { "content-length": String(64 * 1024 * 1024 + 1) };
  const { fetch } = endlessReply({ headers });
  await expect(createHttpTransport({ baseUrl, fetch }).json("/a")).rejects.toMatchObject(TOO_LARGE);
});

it.each([0, -1, Number.NaN])("does not accept the limit %s", (maxReplyBytes) => {
  expect(() => createHonua({ baseUrl, maxReplyBytes })).toThrow("maxReplyBytes");
});

it("fails with a typed error for JSON that is nested too deeply to be read", async () => {
  const levels = 20_000;
  const geometry = `${'{"type":"GeometryCollection","geometries":['.repeat(levels)}${"]}".repeat(levels)}`;
  const text = `{"type":"FeatureCollection","features":[{"type":"Feature","id":1,"properties":{},"geometry":${geometry}}]}`;
  await using client = createHonua({ baseUrl, fetch: async () => new Response(text) });
  const file = await client.open(`${baseUrl}/places.geojson`);
  await expect(file.query()).rejects.toMatchObject({ code: "honua.reply.unreadable", retryable: false });
});

describe("a geometry of nested collections", () => {
  const TOO_DEEP = expect.objectContaining({ code: "honua.geometry.too_deep" });
  const depthOf = (geometry: Geometry | null): number =>
    geometry?.type === "GeometryCollection" ? 1 + depthOf(geometry.geometries[0]) : 1;
  const nestedWkb = (levels: number) => {
    const collection = [1, 7, 0, 0, 0, 1, 0, 0, 0];
    const point = [1, 1, 0, 0, 0, ...new Uint8Array(16)];
    return Uint8Array.from([...Array.from({ length: levels - 1 }, () => collection).flat(), ...point]);
  };
  const nestedRow = (levels: number): StoredGeometry =>
    ({
      type: () => (levels > 1 ? 7 : 1),
      xy: () => 0,
      xyLength: () => 2,
      zLength: () => 0,
      endsLength: () => 0,
      parts: () => nestedRow(levels - 1),
      partsLength: () => 1,
    }) as unknown as StoredGeometry;
  const readNestedRow = (levels: number) => {
    const row = { geometry: () => nestedRow(levels), propertiesArray: () => null };
    return readRow(0, row, { columns: [], geometryType: 0 } as unknown as FlatGeobufHeader).geometry;
  };

  it.each([
    ["WKB", (levels: number) => decodeWkb(nestedWkb(levels))],
    ["a FlatGeobuf row", (levels: number) => readNestedRow(levels)],
  ])("is read from %s up to 32 levels", (_format, read) => {
    expect(depthOf(read(32))).toBe(32);
    for (const levels of [33, 20_000]) {
      let error: unknown;
      try {
        read(levels);
      } catch (caught) {
        error = caught;
      }
      expect(error).toEqual(TOO_DEEP);
    }
  });
});
