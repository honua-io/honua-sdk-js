import { HonuaValidationError } from "@honua/sdk";
import { resolveReplicaConflict, reviewReplicaConflicts } from "@honua/sdk/offline";
import { expect, it } from "vitest";

const RAW_CONFLICT = {
  layerId: 0,
  objectId: 12,
  globalId: "{abc}",
  reason: "modified on server",
  serverFeature: { attributes: { OBJECTID: 12, zone: "AG", owner: "Alice" } },
  clientFeature: { attributes: { OBJECTID: 12, zone: "R-1", owner: "Alice" } },
};

it("reviews raw replica conflicts and lists differing fields", () => {
  const [conflict] = reviewReplicaConflicts([RAW_CONFLICT]);
  expect(conflict.layerId).toBe(0);
  expect(conflict.objectId).toBe(12);
  expect(conflict.globalId).toBe("{abc}");
  expect(conflict.reason).toBe("modified on server");
  expect(conflict.differingFields).toEqual(["zone"]);
});

it("resolves conflicts with keepServer, keepClient, and merge strategies", () => {
  const [conflict] = reviewReplicaConflicts([RAW_CONFLICT]);
  const keptServer = resolveReplicaConflict(conflict, { strategy: "keepServer" });
  expect(keptServer.kept).toBe("server");
  expect(keptServer.edits).toBeUndefined();

  const keptClient = resolveReplicaConflict(conflict, { strategy: "keepClient" });
  expect(keptClient.kept).toBe("client");
  expect(keptClient.edits).toEqual({ id: 0, updates: [RAW_CONFLICT.clientFeature] });

  const merged = resolveReplicaConflict(conflict, {
    strategy: "merge",
    attributes: { zone: "MIX", note: "reviewed" },
  });
  expect(merged.kept).toBe("merged");
  expect(merged.edits?.updates).toEqual([
    { attributes: { OBJECTID: 12, zone: "MIX", owner: "Alice", note: "reviewed" } },
  ]);
});

it("rejects malformed conflicts and keepClient without a clientFeature", () => {
  expect(() => reviewReplicaConflicts([{ objectId: 1 }])).toThrow(HonuaValidationError);
  expect(() => reviewReplicaConflicts([{ layerId: 0 }])).toThrow(HonuaValidationError);
  const [serverOnly] = reviewReplicaConflicts([{ layerId: 0, objectId: 5, serverFeature: { attributes: {} } }]);
  expect(() => resolveReplicaConflict(serverOnly, { strategy: "keepClient" })).toThrow(HonuaValidationError);
});
