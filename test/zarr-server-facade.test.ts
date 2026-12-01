import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";

import { HonuaClient } from "../src/core/client.js";
import { HonuaZarrServiceError, createZarrClient } from "../src/zarr/index.js";
import type { ZarrStoreRegistration, ZarrVariableMetadata } from "../src/zarr/types.js";

const PNG = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

const temperature: ZarrVariableMetadata = {
  name: "temperature",
  shape: [12, 256, 256],
  chunks: [1, 64, 64],
  dataType: "float32",
  compressor: "gzip",
  dimensionNames: ["time", "y", "x"],
};

const scanned: ZarrStoreRegistration = {
  id: 41,
  layerId: 7,
  name: "temperature",
  description: null,
  provider: "AwsS3",
  bucket: "coverage-data",
  rootPath: "temperature/daily.zarr",
  zarrFormat: 3,
  srid: 4326,
  variableCount: 1,
  primaryVariable: "temperature",
  variables: [temperature],
  metadataScannedAt: "2026-08-13T00:00:00Z",
  createdAt: "2026-08-12T00:00:00Z",
};

const TILE = {
  tileMatrixSetId: "WorldCRS84Quad",
  z: 2,
  x: 1,
  y: 1,
  storageExtent: [-180, -90, 180, 90],
  tileMatrixSrid: 4326,
} as const;

function pngResponse(): Response {
  return new Response(PNG, { headers: { "Content-Type": "image/png", "Content-Length": String(PNG.byteLength) } });
}

function recordingClient(respond: (request: Request) => Response, apiKey?: string) {
  const requests: Request[] = [];
  const fetchFn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    requests.push(request);
    return respond(request);
  });
  const client = new HonuaClient({ baseUrl: "https://zarr.example", fetchFn, ...(apiKey ? { apiKey } : {}) });
  return { zarr: createZarrClient(client), requests, fetchFn };
}

function json(value: unknown): Response {
  return new Response(JSON.stringify(value), { headers: { "Content-Type": "application/json" } });
}

/** Answer the layer's registration list with `layer`, and every other request with `tile`. */
function layerFacade(
  tile: (request: Request) => Response,
  layer: readonly ZarrStoreRegistration[] = [scanned],
): (request: Request) => Response {
  return (request) => (new URL(request.url).pathname === "/api/v1/admin/zarr-stores" ? json(layer) : tile(request));
}

function withVariable(change: Partial<ZarrVariableMetadata>, zarrFormat: 2 | 3 = 3): ZarrStoreRegistration {
  return { ...scanned, zarrFormat, variables: [{ ...temperature, ...change }] };
}

function problem(status: number, title: string): Response {
  return new Response(JSON.stringify({ status, title }), {
    status,
    headers: { "Content-Type": "application/problem+json" },
  });
}

describe("Zarr server facade: bounded server execution", () => {
  it("reads the layer's registrations, then sends one bounded tile request and nothing else", async () => {
    const { zarr, requests } = recordingClient(layerFacade(pngResponse));

    const result = await zarr.tileForRegistration(scanned, { ...TILE, variable: "temperature" });

    expect(result).toMatchObject({ status: 200, contentType: "image/png", bytes: PNG });
    expect(requests.map((request) => `${request.method} ${new URL(request.url).pathname}`)).toEqual([
      "GET /api/v1/admin/zarr-stores",
      "GET /api/v1/datacubes/7/tiles/WorldCRS84Quad/2/1/1",
    ]);
    const request = requests[1];
    const url = new URL(request?.url ?? "");
    expect(request?.method).toBe("GET");
    expect(url.pathname).toBe("/api/v1/datacubes/7/tiles/WorldCRS84Quad/2/1/1");
    expect([...url.searchParams.keys()]).toEqual(["variable"]);
    expect(await request?.text()).toBe("");
  });

  it("stops reading a streamed tile body at the byte ceiling when no length is declared", async () => {
    const { zarr } = recordingClient(
      layerFacade(
        () =>
          new Response(
            new ReadableStream({
              pull(controller) {
                controller.enqueue(new Uint8Array(1024));
              },
            }),
            { headers: { "Content-Type": "image/png" } },
          ),
      ),
    );

    await expect(zarr.tileForRegistration(scanned, { ...TILE, maxResponseBytes: 4096 })).rejects.toMatchObject({
      reason: "response-too-large",
      detail: { limit: 4096 },
    });
  });
});

describe("Zarr server facade: unsupported layouts fail before transfer", () => {
  it.each([
    ["blosc", withVariable({ compressor: "blosc" }), "unsupported-codec"],
    ["zstd", withVariable({ compressor: "zstd" }), "unsupported-codec"],
    ["sharding", withVariable({ compressor: "sharding_indexed" }), "unsupported-codec"],
    ["crc32c", withVariable({ compressor: "crc32c" }), "unsupported-codec"],
    ["big-endian chunks", withVariable({ dataType: ">f4", compressor: null }, 2), "unsupported-dtype"],
    ["no X/Y axes", withVariable({ dimensionNames: ["time", "band", "level"] }), "no-tileable-variable"],
    ["a pending scan", { ...scanned, zarrFormat: null, variables: null }, "metadata-pending"],
    ["a projected store", { ...scanned, srid: 3857 }, "spatial-reference-mismatch"],
  ] as const)("refuses %s with no request", async (_case, registration, code) => {
    const { zarr, fetchFn } = recordingClient(layerFacade(pngResponse));

    await expect(zarr.tileForRegistration(registration, TILE)).rejects.toMatchObject({ reason: code });
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("assesses the variable the tile asks for, not the primary one", async () => {
    const withAuxiliary = {
      ...scanned,
      variables: [temperature, { ...temperature, name: "mask", compressor: "zstd" }],
    };
    const { zarr, fetchFn } = recordingClient(layerFacade(pngResponse));

    await expect(zarr.tileForRegistration(withAuxiliary, { ...TILE, variable: "mask" })).rejects.toMatchObject({
      reason: "unsupported-codec",
      detail: { variable: "mask" },
    });
    expect(fetchFn).not.toHaveBeenCalled();
  });
});

describe("Zarr server facade: the tile comes from the registration asked for", () => {
  it("refuses when the layer serves another scanned store first", async () => {
    const other = { ...scanned, id: 40, name: "salinity" };
    const { zarr, requests } = recordingClient(layerFacade(pngResponse, [other, scanned]));

    await expect(zarr.tileForRegistration(scanned, TILE)).rejects.toMatchObject({
      reason: "registration-not-served",
      detail: { layerId: 7, registrationId: 41, servedRegistrationId: 40 },
    });
    expect(requests).toHaveLength(1);
  });

  it("re-assesses the store's current metadata before the tile request", async () => {
    const rescanned = withVariable({ compressor: "blosc" });
    const { zarr, requests } = recordingClient(layerFacade(pngResponse, [rescanned]));

    await expect(zarr.tileForRegistration(scanned, TILE)).rejects.toMatchObject({ reason: "unsupported-codec" });
    expect(requests).toHaveLength(1);
  });

  it("refuses a tile matrix SRID that contradicts the named tile matrix set", async () => {
    const { zarr, fetchFn } = recordingClient(layerFacade(pngResponse));

    await expect(
      zarr.tileForRegistration(scanned, { ...TILE, tileMatrixSetId: "WebMercatorQuad", tileMatrixSrid: 4326 }),
    ).rejects.toMatchObject({ reason: "spatial-reference-mismatch", detail: { expectedSrid: 3857 } });
    expect(fetchFn).not.toHaveBeenCalled();
  });
});

describe("Zarr server facade: protected access fails closed", () => {
  it.each([
    [401, "Credential expired"],
    [403, "Layer belongs to another tenant"],
    [404, "Not found"],
  ])("surfaces a %i refusal as a typed service error with no tile bytes", async (status, title) => {
    const { zarr, requests } = recordingClient(() => problem(status, title), "expired-fixture-key");

    const failure = await zarr.tileForRegistration(scanned, TILE).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(HonuaZarrServiceError);
    expect(failure).toMatchObject({ reason: "service-error", statusCode: status });
    expect(requests.every((request) => request.headers.get("X-API-Key") === "expired-fixture-key")).toBe(true);
  });

  it("refuses another tenant's registration instead of returning an empty scan", async () => {
    const { zarr } = recordingClient(() => problem(403, "Layer belongs to another tenant"));

    await expect(zarr.get(41)).rejects.toMatchObject({ reason: "service-error", statusCode: 403 });
    await expect(zarr.list(7)).rejects.toMatchObject({ reason: "service-error", statusCode: 403 });
  });

  it("keeps the credential out of the tile handoff URL", () => {
    const { zarr } = recordingClient(layerFacade(pngResponse), "fixture-key");

    expect(zarr.tileUrl({ ...TILE, layerId: 7 })).not.toContain("fixture-key");
  });
});

describe("direct Zarr reader independence", () => {
  it("builds the direct reader without the server facade client", () => {
    const zarrSource = path.resolve(__dirname, "../src/zarr");
    const directModules = readdirSync(zarrSource).filter((file) => file.startsWith("direct-"));

    expect(directModules.length).toBeGreaterThan(0);
    for (const file of directModules) {
      expect(readFileSync(path.join(zarrSource, file), "utf8"), file).not.toMatch(/from "\.\/client\.js"/);
    }
  });
});
