import { createHonua } from "@honua/sdk";
import { createOfflineQueue } from "@honua/sdk/offline";
import { describe, expect, it, vi } from "vitest";

const baseUrl = "https://example.org";
const FOLLOWED = { code: "honua.http.redirect_followed", retryable: false };

/** What a fetch function gives back, with the address and the flag that only a real request sets. */
function replyFrom(body: unknown, { url, redirected }: { readonly url?: string; readonly redirected?: boolean }) {
  return Object.defineProperties(Response.json(body), { url: { value: url ?? "" }, redirected: { value: redirected } });
}

const layerFrom = (reply: () => Response) => {
  const fetch = vi.fn(async () => reply());
  const client = createHonua({ baseUrl, apiKey: "key", fetch });
  return { client, fetch, layer: client.layer("parks", 0) };
};

describe("a fetch function that follows a redirect by itself", () => {
  it.each([
    { url: "https://elsewhere.example.net/a", redirected: true },
    { url: `${baseUrl}/a`, redirected: true },
    { url: "https://elsewhere.example.net/a", redirected: undefined },
  ])("gets an error for the reply %j", async (reached) => {
    const { fetch, layer } = layerFrom(() => replyFrom({ features: [] }, reached));
    await expect(layer.query()).rejects.toMatchObject(FOLLOWED);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("leaves the outcome of a write unknown", async () => {
    const { client, layer } = layerFrom(() => replyFrom({ deleteResults: [] }, { redirected: true }));
    await expect(layer.applyEdits({ deletes: [1] })).rejects.toMatchObject({ code: "honua.edit.indeterminate" });
    const queue = createOfflineQueue(client, { user: "ana", storage: null });
    queue.enqueue(layer.id, { deletes: [1] });
    await expect(queue.flush(layer)).rejects.toThrow();
    expect(queue.pending()).toMatchObject([{ mayBeApplied: true }]);
  });
});

it.each([
  { url: "https://proxy.example.net/a", redirected: false },
  { url: undefined, redirected: undefined },
])("accepts the reply %j of a fetch function that follows none", async (reached) => {
  const { layer } = layerFrom(() => replyFrom({ features: [] }, reached));
  expect((await layer.query()).features).toEqual([]);
});
