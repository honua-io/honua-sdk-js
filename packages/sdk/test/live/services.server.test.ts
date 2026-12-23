import { HonuaCapabilityNotSupportedError, type HonuaError, createHonua } from "@honua/sdk";
import { createGeocoder } from "@honua/sdk/geocoding";
import { createRouter } from "@honua/sdk/routing";
import { expect, it } from "vitest";
import { environment } from "./environment.js";

const client = createHonua({ baseUrl: environment.proxyUrl, apiKey: environment.apiKey, retries: 0 });
const geocoder = createGeocoder(client);

/** This server has no geocode provider, and says so on the addresses it does have. */
const NO_PROVIDER = /geocod|suggest service/i;

it.each<[string, () => Promise<unknown>]>([
  ["forward", () => geocoder.forward("Wailuku")],
  ["suggest", () => geocoder.suggest("Wail")],
  ["reverse", () => geocoder.reverse([-156.5, 20.89])],
  ["batch", () => geocoder.batch(["Wailuku"])],
])("reaches the server's geocode service for %s", async (_operation, call) => {
  await expect(call()).rejects.toMatchObject({ message: expect.stringMatching(NO_PROVIDER) });
});

it("reaches the server's routing service, which explains that it has no road network", async () => {
  const refusal: HonuaError = await createRouter(client)
    .travelAreas({ origin: [-156.5, 20.89], minutes: [5] })
    .then(
      () => expect.fail("The server computed an area"),
      (error) => error,
    );
  expect(refusal).toBeInstanceOf(HonuaCapabilityNotSupportedError);
  expect(refusal.message).toMatch(/no solvable road network/);
});
