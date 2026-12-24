import { createHonua } from "@honua/sdk";
import { afterEach, expect, it } from "vitest";
import { createHttpTransport } from "../src/http.js";
import { type ScriptedServer, startScriptedServer } from "./support/scripted-server.js";
import { OK } from "./support/scripted-steps.js";

let server: ScriptedServer;
afterEach(() => server.close());

/** Real connections and the real clock: nothing here depends on how long a step takes. */
const NO_TIMEOUT = { timeoutMs: 0 };

it.each(["reset", "half-reset"] as const)("asks again after a real connection drops: %s", async (step) => {
  server = await startScriptedServer([step, OK]);
  const transport = createHttpTransport({ baseUrl: server.origin, ...NO_TIMEOUT });
  expect(await transport.json("/answer")).toEqual({ answer: 42 });
  expect(server.requests).toHaveLength(2);
});

it.each(["reset", "half-reset"] as const)("sends an edit once when a real connection drops: %s", async (step) => {
  server = await startScriptedServer([step, { body: { addResults: [{ objectId: 1, success: true }] } }]);
  const layer = createHonua({ baseUrl: server.origin, retries: 5, ...NO_TIMEOUT }).layer("parks", 0);
  const adds = [{ type: "Feature" as const, geometry: null, properties: { name: "Park" } }];
  await expect(layer.applyEdits({ adds })).rejects.toMatchObject({ code: "honua.edit.indeterminate" });
  expect(server.requests).toHaveLength(1);
});
