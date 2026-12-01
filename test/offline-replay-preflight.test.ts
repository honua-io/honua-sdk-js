import { describe, expect, it } from "vitest";
import {
  type OfflineEditQueue,
  type OfflineEditReplayPreflight,
  type OfflineEditReplayRequest,
  type OfflineFeatureEdit,
  createMemoryOfflineEditQueue,
  inspectStoredOfflineEdit,
  replayOfflineEditPass,
} from "../src/offline/index.js";

const SCOPE = `sha256:${"a".repeat(64)}` as const;
const BROADER_SCOPE = `sha256:${"b".repeat(64)}` as const;
const SCHEMA = `sha256:${"c".repeat(64)}` as const;
const NEW_SCHEMA = `sha256:${"d".repeat(64)}` as const;
const PLAN = `sha256:${"e".repeat(64)}` as const;
const NEW_PLAN = `sha256:${"f".repeat(64)}` as const;
const PARTITION = { authorizationScopeDigest: SCOPE, sourceId: "incidents" } as const;
const UPDATE: OfflineFeatureEdit = { operation: "update", featureId: 7, attributes: { status: "closed" } };
const PINS = { schemaDigest: SCHEMA, planDigest: PLAN, baseVersion: "v1" } as const;
const CURRENT = { authorizationScopeDigest: SCOPE, schemaDigest: SCHEMA, planDigest: PLAN } as const;

function queue(): OfflineEditQueue {
  let lease = 0;
  return createMemoryOfflineEditQueue({
    now: () => new Date("2026-08-01T10:00:00.000Z"),
    createLeaseToken: () => `lease-${++lease}`,
  });
}

function observing(observation: unknown): OfflineEditReplayPreflight {
  return () => observation;
}

/** A transport that applies everything it is given and remembers what that was. */
function applyingTransport() {
  const delivered: OfflineEditReplayRequest[] = [];
  const transport = (request: OfflineEditReplayRequest) => {
    delivered.push(request);
    const { editId, requestFingerprint, idempotencyKey } = request;
    return { kind: "applied", editId, requestFingerprint, idempotencyKey, serverOperationId: "op-1" };
  };
  return { delivered, transport };
}

async function pinnedQueue(edit: OfflineFeatureEdit = UPDATE) {
  const store = queue();
  const { edit: queued } = await store.enqueue({ ...PARTITION, idempotencyKey: "close-7", edit, pins: PINS });
  return { store, queued };
}

function pass(preflight: OfflineEditReplayPreflight) {
  return {
    ...PARTITION,
    workerId: "w",
    limit: 10,
    leaseDurationMs: 60_000,
    conflictPolicy: "manual",
    preflight,
  } as const;
}

describe("durable enqueue pins", () => {
  it("persists pins on the record and binds them into the request fingerprint", async () => {
    const { store, queued } = await pinnedQueue();
    expect(queued.pins).toEqual(PINS);
    await expect(
      store.enqueue({ ...PARTITION, idempotencyKey: "close-7", edit: UPDATE, pins: { ...PINS, baseVersion: "v2" } }),
    ).rejects.toMatchObject({ reason: "idempotency-conflict" });
    const reread = inspectStoredOfflineEdit(JSON.parse(JSON.stringify(queued)));
    expect(reread.status).toBe("valid");
  });

  it("refuses malformed pins at enqueue and on read-back", async () => {
    const store = queue();
    await expect(
      store.enqueue({
        ...PARTITION,
        idempotencyKey: "k",
        edit: UPDATE,
        pins: { schemaDigest: "sha256:nope" } as never,
      }),
    ).rejects.toMatchObject({ reason: "invalid-edit", path: "pins" });
    const { queued } = await pinnedQueue();
    const tampered = { ...JSON.parse(JSON.stringify(queued)), pins: { ...PINS, extra: true } };
    expect(inspectStoredOfflineEdit(tampered)).toMatchObject({ status: "invalid", reason: "corrupt-record" });
  });

  it("hands the pins to the transport so it can send a conditional write", async () => {
    const { store } = await pinnedQueue();
    const { delivered, transport } = applyingTransport();
    const remote = { state: "present", version: "v1" };
    const receipt = await replayOfflineEditPass(store, transport, pass(observing({ ...CURRENT, remote })));
    expect(receipt.appliedCount).toBe(1);
    expect(delivered[0]?.pins).toEqual(PINS);
  });
});

describe("re-authorization before replay", () => {
  it("never delivers under a scope other than the one the edit was queued under", async () => {
    const { store, queued } = await pinnedQueue();
    const { delivered, transport } = applyingTransport();
    const broader = {
      ...CURRENT,
      authorizationScopeDigest: BROADER_SCOPE,
      remote: { state: "present", version: "v1" },
    };
    const receipt = await replayOfflineEditPass(store, transport, pass(observing(broader)));
    expect(delivered).toHaveLength(0);
    expect(receipt).toMatchObject({ invokedCount: 0, unacknowledgedCount: 1 });
    expect(receipt.outcomes[0]).toMatchObject({ outcome: "unacknowledged", reasonCode: "authorization-changed" });
    expect((await store.get(queued.id, PARTITION))?.state).toBe("leased");
  });

  it("stops without delivering when the preflight throws or answers malformed", async () => {
    for (const [preflight, reasonCode] of [
      [
        () => {
          throw new Error("token refresh failed");
        },
        "preflight-failed",
      ],
      [observing({ authorizationScopeDigest: SCOPE }), "invalid-preflight"],
      [observing({ ...CURRENT, remote: { state: "present" } }), "invalid-preflight"],
    ] as const) {
      const { store } = await pinnedQueue();
      const { delivered, transport } = applyingTransport();
      const receipt = await replayOfflineEditPass(store, transport, pass(preflight));
      expect(delivered).toHaveLength(0);
      expect(receipt.outcomes[0]?.reasonCode).toBe(reasonCode);
    }
  });
});

describe("preflight requirement", () => {
  it("requires a preflight on every pass", async () => {
    const { store } = await pinnedQueue();
    const { preflight: _omitted, ...withoutPreflight } = pass(observing(CURRENT));
    await expect(
      replayOfflineEditPass(store, () => undefined, withoutPreflight as unknown as ReturnType<typeof pass>),
    ).rejects.toMatchObject({ reason: "invalid-edit", path: "options.preflight" });
  });
});

describe("conflict classes detected before replay", () => {
  const cases = [
    ["schema-drift", { ...CURRENT, schemaDigest: NEW_SCHEMA, remote: { state: "present", version: "v1" } }],
    ["plan-drift", { ...CURRENT, planDigest: NEW_PLAN, remote: { state: "present", version: "v1" } }],
    ["remote-deleted", { ...CURRENT, remote: { state: "absent" } }],
    ["remote-modified", { ...CURRENT, remote: { state: "present", version: "v2" } }],
  ] as const;

  for (const [conflictClass, observation] of cases) {
    it(`holds the edit back as a durable ${conflictClass} conflict without calling the transport`, async () => {
      const { store, queued } = await pinnedQueue();
      const { delivered, transport } = applyingTransport();
      const receipt = await replayOfflineEditPass(store, transport, pass(observing(observation)));
      expect(delivered).toHaveLength(0);
      expect(receipt).toMatchObject({ invokedCount: 0, conflictedCount: 1 });
      expect(receipt.outcomes[0]).toMatchObject({
        conflictClass,
        conflictPolicy: { policy: "manual", outcome: "retained-for-review" },
      });
      const stored = await store.get(queued.id, PARTITION);
      expect(stored).toMatchObject({ state: "conflicted", conflict: { conflictClass } });
      expect(inspectStoredOfflineEdit(JSON.parse(JSON.stringify(stored))).status).toBe("valid");
    });
  }
});

describe("preflight conflict details", () => {
  it("records the observed remote version on a remote-modified conflict", async () => {
    const { store, queued } = await pinnedQueue();
    const remote = { state: "present", version: "v2" };
    await replayOfflineEditPass(store, applyingTransport().transport, pass(observing({ ...CURRENT, remote })));
    expect((await store.get(queued.id, PARTITION))?.conflict?.serverGeneration).toBe("v2");
  });

  it("replays an unpinned add with only the authorization check", async () => {
    const store = queue();
    await store.enqueue({ ...PARTITION, idempotencyKey: "add-1", edit: { operation: "add", attributes: { a: 1 } } });
    const { delivered, transport } = applyingTransport();
    const receipt = await replayOfflineEditPass(store, transport, pass(observing({ authorizationScopeDigest: SCOPE })));
    expect(receipt.appliedCount).toBe(1);
    expect(delivered[0]).not.toHaveProperty("pins");
  });
});

describe("lease deadline", () => {
  it("does not deliver when the preflight outlived the lease", async () => {
    const { store } = await pinnedQueue();
    const { delivered, transport } = applyingTransport();
    const slow: OfflineEditReplayPreflight = async () => {
      await new Promise((resolve) => setTimeout(resolve, 30));
      return { ...CURRENT, remote: { state: "present", version: "v1" } };
    };
    const receipt = await replayOfflineEditPass(store, transport, { ...pass(slow), leaseDurationMs: 10 });
    expect(delivered).toHaveLength(0);
    expect(receipt.outcomes[0]?.reasonCode).toBe("lease-expired");
  });
});

describe("lease deadline includes the claim", () => {
  it("counts a slow claim against the lease before delivering", async () => {
    const { store } = await pinnedQueue();
    const claimReady = store.claimReady.bind(store);
    store.claimReady = async (options) => {
      await new Promise((resolve) => setTimeout(resolve, 30));
      return claimReady(options);
    };
    const { delivered, transport } = applyingTransport();
    const preflight: OfflineEditReplayPreflight = async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      return { ...CURRENT, remote: { state: "present", version: "v1" } };
    };
    const receipt = await replayOfflineEditPass(store, transport, { ...pass(preflight), leaseDurationMs: 40 });
    expect(delivered).toHaveLength(0);
    expect(receipt.outcomes[0]?.reasonCode).toBe("lease-expired");
  });
});
