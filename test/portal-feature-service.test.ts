import { expect, test, vi } from "vitest";
import { HonuaPortalClient, PortalError, createHonuaPortalClient } from "../src/portal/index.js";

function createPortalMockFetch() {
  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith("/sharing/rest/generateToken")) {
      expect(init?.method).toBe("POST");
      return new Response(JSON.stringify({ token: "portal-tok-123", expires: 1_900_000_000_000, ssl: true }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (url.includes("/sharing/rest/content/items/item-1")) {
      return new Response(
        JSON.stringify({
          id: "item-1",
          title: "Parcels",
          type: "Feature Service",
          url: "https://portal.honua.test/rest/services/parcels/FeatureServer",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    return new Response(JSON.stringify({ layers: [{ id: 0, name: "Parcels" }] }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  });
}

test("HonuaPortalClient exchanges credentials and resolves Feature Service items into Sources", async () => {
  const portal = createHonuaPortalClient({
    portalUrl: "https://portal.honua.test",
    fetchFn: createPortalMockFetch(),
  });
  expect(portal).toBeInstanceOf(HonuaPortalClient);

  const cred = await portal.generateToken({ username: "alice", password: "secret" });
  expect(cred.token).toBe("portal-tok-123");
  expect(portal.getToken()).toBe("portal-tok-123");

  const fsHandle = await portal.openFeatureService("item-1");
  expect(fsHandle.serviceId).toBe("parcels");
  const source = fsHandle.layer(0);
  expect(source.descriptor.protocol).toBe("geoservices-feature-service");
  expect(source.descriptor.id).toBe("parcels/0");
  expect(() => fsHandle.layer(-1)).toThrow(PortalError);
});

test("HonuaPortalClient rejects items without URLs or non-FeatureService types with PortalError", async () => {
  const portal = new HonuaPortalClient({ portalUrl: "https://portal.honua.test", fetchFn: vi.fn() });

  await expect(
    portal.openFeatureService({ id: "no-url", title: "Missing URL", type: "Feature Service" } as never),
  ).rejects.toThrow(PortalError);

  await expect(
    portal.openFeatureService({
      id: "webmap-1",
      title: "Web Map",
      type: "Web Map",
      url: "https://portal.honua.test/webmap",
    } as never),
  ).rejects.toThrow(PortalError);
});
