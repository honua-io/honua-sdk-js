import { describe, expect, it, vi } from "vitest";

import {
  createHonuaFeatureMutationEchoLedger,
  createHonuaFeatureMutationReceipt,
  createHonuaFeatureMutationReconciler,
} from "../src/web-components/feature-mutation.js";

function receipt(mutationId: string, featureId = 7) {
  return createHonuaFeatureMutationReceipt<Record<string, unknown>>({
    mutationId,
    acceptedAt: "2026-08-14T12:00:00.000Z",
    sourceId: "permits",
    protocol: "geoservices-feature-service",
    operation: "update",
    status: "accepted",
    featureId,
  });
}

describe("realtime echo deduplication", () => {
  it("feeds a correlated echo back as a duplicate of the local mutation", async () => {
    const apply = vi.fn();
    const reconciler = createHonuaFeatureMutationReconciler([{ target: "map", apply }]);
    const ledger = createHonuaFeatureMutationEchoLedger();
    const local = receipt("edit-1");
    ledger.remember(local, { correlationId: "req-1", version: 4 });
    await reconciler.reconcile(local);

    const echo = ledger.match({ correlationId: "req-1", sourceId: "permits", featureId: 7, version: 4 });
    expect(echo?.matchedBy).toBe("correlation-id");
    expect((await reconciler.reconcile(echo?.receipt ?? receipt("missing"))).status).toBe("duplicate");
    expect(apply).toHaveBeenCalledOnce();
  });

  it("matches by exact feature version and never by feature id alone", () => {
    const ledger = createHonuaFeatureMutationEchoLedger();
    ledger.remember(receipt("edit-1"), { version: 4 });
    expect(ledger.match({ sourceId: "permits", featureId: 7, version: 4 })?.matchedBy).toBe("feature-version");
    expect(ledger.match({ sourceId: "permits", featureId: 7, version: 5 })).toBeUndefined();
    expect(ledger.match({ sourceId: "permits", featureId: 7 })).toBeUndefined();
    expect(ledger.match({ sourceId: "other", featureId: 7, version: 4 })).toBeUndefined();
  });

  it("stays bounded and forgets on request", () => {
    const ledger = createHonuaFeatureMutationEchoLedger({ maxEntries: 2 });
    ledger.remember(receipt("edit-1", 1), { correlationId: "a" });
    ledger.remember(receipt("edit-2", 2), { correlationId: "b" });
    ledger.remember(receipt("edit-3", 3), { correlationId: "c" });
    expect(ledger.match({ correlationId: "a", sourceId: "permits", featureId: 1 })).toBeUndefined();
    expect(ledger.match({ correlationId: "c", sourceId: "permits", featureId: 3 })?.receipt.mutationId).toBe("edit-3");
    ledger.forget("edit-3");
    expect(ledger.match({ correlationId: "c", sourceId: "permits", featureId: 3 })).toBeUndefined();
    expect(() => createHonuaFeatureMutationEchoLedger({ maxEntries: 0 })).toThrow(TypeError);
  });
});

describe("batch echo identity", () => {
  it("keeps receipts that share a request correlation id apart by feature", () => {
    const ledger = createHonuaFeatureMutationEchoLedger();
    ledger.remember(receipt("edit-1", 1), { correlationId: "req" });
    ledger.remember(receipt("edit-2", 2), { correlationId: "req" });
    expect(ledger.match({ correlationId: "req", sourceId: "permits", featureId: 1 })?.receipt.mutationId).toBe(
      "edit-1",
    );
    ledger.forget("edit-1");
    expect(ledger.match({ correlationId: "req", sourceId: "permits", featureId: 2 })?.receipt.mutationId).toBe(
      "edit-2",
    );
  });
});
