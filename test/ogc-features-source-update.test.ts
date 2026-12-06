import { expect, it, vi } from "vitest";

import { createDataset } from "../src/contract/source.js";
import { PROTOCOL_DEFAULT_CAPABILITIES, type SourceDescriptor } from "../src/contract/types.js";
import { HonuaClient } from "../src/core/client.js";

interface ObservedRequest {
  readonly method: string;
  readonly pathname: string;
  readonly contentType: string | undefined;
  readonly body: unknown;
}

function parcelsSource() {
  const requests: ObservedRequest[] = [];
  const descriptor: SourceDescriptor = {
    id: "parcels",
    protocol: "ogc-features",
    locator: { url: "https://features.example.test", collectionId: "parcels" },
    capabilities: PROTOCOL_DEFAULT_CAPABILITIES["ogc-features"],
  };
  const client = new HonuaClient({
    baseUrl: descriptor.locator.url,
    fetchFn: vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      if (init?.method === "PATCH" || init?.method === "PUT") {
        requests.push({
          method: init.method,
          pathname: url.pathname,
          contentType: (init.headers as Record<string, string>)["Content-Type"],
          body: JSON.parse(String(init.body)),
        });
        return new Response(JSON.stringify({ type: "Feature", id: 7, properties: {} }), {
          status: 200,
          headers: { "content-type": "application/geo+json" },
        });
      }
      return new Response(JSON.stringify({ links: [] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }),
  });
  const source = createDataset({ id: "ds", client, skipCompatibilityCheck: true, sources: [descriptor] }).source(
    "parcels",
  );
  if (!source) throw new Error("parcels source missing");
  return { source, requests };
}

it("sends an update as a merge patch carrying only the sent attributes", async () => {
  const { source, requests } = parcelsSource();

  const result = await source.applyEdits({ updates: [{ id: 7, attributes: { status: "closed" }, geometry: null }] });

  expect(result.updated).toEqual([{ id: 7, success: true }]);
  expect(requests).toEqual([
    {
      method: "PATCH",
      pathname: "/ogc/features/collections/parcels/items/7",
      contentType: "application/merge-patch+json",
      body: { properties: { status: "closed" } },
    },
  ]);
});

it("includes the geometry in the patch when the update carries one", async () => {
  const { source, requests } = parcelsSource();
  const geometry = { type: "Point", coordinates: [1, 2] };

  await source.applyEdits({ updates: [{ id: 7, attributes: {}, geometry }] });

  expect(requests[0]?.body).toEqual({ properties: {}, geometry });
});
