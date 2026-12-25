import { createHonua } from "@honua/sdk";
import { createOfflineQueue } from "@honua/sdk/offline";
import { expect, it } from "vitest";

const layerUrl = "https://gis.example.org/rest/services/a/FeatureServer/0";
const created = { type: "Feature" as const, id: 5, geometry: null, properties: { name: "Mill" } };
const update = { type: "Feature" as const, id: 7, geometry: null, properties: { name: "Mill" } };

/** A layer whose rows are identified by `id`, as only its description says. */
function openLayer(describe: () => Response | Promise<Response> = () => Response.json({ objectIdField: "id" })) {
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
  return { client, sent, open: (options = {}) => client.open(layerUrl, options) };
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

it.each([
  ["the layer describes", {}, "id"],
  ["the application names", { objectIdField: "RowKey" }, "RowKey"],
])("writes the id of a created row to the field that %s", async (_name, options, field) => {
  const { sent, open } = openLayer();
  await (await open(options)).applyEdits({ adds: [created] });
  expect(JSON.parse(sent[0].get("adds")!)).toEqual([{ attributes: { [field]: 5, name: "Mill" } }]);
});

it.each([401, 403, 404])("saves with the usual id field when the description of a layer answers %i", async (status) => {
  const { sent, open } = openLayer(() => new Response("", { status }));
  await (await open()).applyEdits({ updates: [update] });
  expect(JSON.parse(sent[0].get("updates")!)).toEqual([{ attributes: { OBJECTID: 7, name: "Mill" } }]);
});

it("ends a cancelled edit while the layer still has to describe itself", async () => {
  const answerLate = async () => {
    await new Promise((done) => setTimeout(done, 300));
    return new Response("", { status: 503 });
  };
  const { sent, open } = openLayer(answerLate);
  const cancelled = (await open()).applyEdits({ updates: [update] }, { signal: AbortSignal.timeout(10) });
  await expect(cancelled).rejects.toMatchObject({ kind: "aborted" });
  expect(sent).toEqual([]);
});

it("keeps a queued edit as unsent when the layer cannot describe itself", async () => {
  const { client, sent, open } = openLayer(() => new Response("", { status: 503 }));
  const queue = createOfflineQueue(client, { user: "ana", storage: null });
  const source = await open();
  queue.enqueue(source.id, { updates: [update] });
  await expect(queue.replay(source)).rejects.toThrow();
  expect(sent).toEqual([]);
  expect(queue.pending()).toMatchObject([{ sourceId: source.id }]);
  expect(queue.pending()[0].mayBeApplied).toBeFalsy();
});
