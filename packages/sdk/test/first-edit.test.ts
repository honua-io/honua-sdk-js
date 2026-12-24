import { createHonua } from "@honua/sdk";
import { createOfflineQueue } from "@honua/sdk/offline";
import { expect, it } from "vitest";

const layerUrl = "https://gis.example.org/rest/services/a/FeatureServer/0";
const update = { type: "Feature" as const, id: 7, geometry: null, properties: { name: "Mill" } };

/** A layer whose rows are identified by `id`, as only its description says. */
function openLayer(describe: () => Response = () => Response.json({ objectIdField: "id" })) {
  const sent: URLSearchParams[] = [];
  const client = createHonua({
    retries: 0,
    fetch: async (_input, init) => {
      if (!init?.body) return describe();
      const form = new URLSearchParams(String(init.body));
      sent.push(form);
      const answer = (key: string, objectId: number) => (form.has(key) ? [{ objectId, success: true }] : []);
      return Response.json({ addResults: answer("adds", 9), updateResults: answer("updates", 7) });
    },
  });
  return { client, sent, open: () => client.open(layerUrl) };
}

it("names the row of the first edit by the id field of the layer", async () => {
  const { sent, open } = openLayer();
  expect((await (await open()).applyEdits({ updates: [update] })).committed).toBe(true);
  expect(JSON.parse(sent[0].get("updates")!)).toEqual([{ attributes: { id: 7, name: "Mill" } }]);
});

it("names the row of the first replayed edit by the id field of the layer", async () => {
  const { client, sent, open } = openLayer();
  const queue = createOfflineQueue(client, { user: "ana", storage: null });
  const source = await open();
  queue.enqueue(source.id, { updates: [update] });
  await queue.replay(source);
  expect(JSON.parse(sent[0].get("updates")!)).toEqual([{ attributes: { id: 7, name: "Mill" } }]);
});

it("sends no edit while the layer does not say which field identifies its rows", async () => {
  const { sent, open } = openLayer(() => new Response("", { status: 503 }));
  await expect((await open()).applyEdits({ updates: [update] })).rejects.toMatchObject({ status: 503 });
  expect(sent).toEqual([]);
});

it("asks for no description when an edit only creates rows", async () => {
  const { sent, open } = openLayer(() => new Response("", { status: 503 }));
  await (await open()).applyEdits({ adds: [{ type: "Feature", geometry: null, properties: { name: "Mill" } }] });
  expect(sent).toHaveLength(1);
});
