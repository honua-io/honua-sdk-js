import { describe, expect, it } from "vitest";
import {
  HONUA_OFFLINE_EDIT_ADJUDICATION_KIND,
  HonuaOfflineConflictAdjudicationError,
  type OfflineEditQueue,
  type OfflineEditReplayPreflightObservation,
  type OfflineEditReplayRequest,
  adjudicateOfflineEditConflict,
  createMemoryOfflineEditQueue,
  inspectStoredOfflineEdit,
  replayOfflineEditPass,
} from "../src/offline/index.js";

const SCOPE = `sha256:${"a".repeat(64)}` as const;
const SCHEMA = `sha256:${"c".repeat(64)}` as const;
const NEW_SCHEMA = `sha256:${"d".repeat(64)}` as const;
const PARTITION = { authorizationScopeDigest: SCOPE, sourceId: "incidents" } as const;
const PINS = { schemaDigest: SCHEMA, baseVersion: "v1" } as const;
const REVIEWER = "reviewer-42";

function remoteAt(version: string): OfflineEditReplayPreflightObservation {
  return { authorizationScopeDigest: SCOPE, schemaDigest: SCHEMA, remote: { state: "present", version } };
}

function applied(request: OfflineEditReplayRequest) {
  const { editId, requestFingerprint, idempotencyKey } = request;
  return { kind: "applied", editId, requestFingerprint, idempotencyKey, serverOperationId: "op-1" };
}

async function replay(store: OfflineEditQueue, observation: OfflineEditReplayPreflightObservation) {
  const delivered: string[] = [];
  const receipt = await replayOfflineEditPass(
    store,
    (request) => {
      delivered.push(request.editId);
      return applied(request);
    },
    {
      ...PARTITION,
      workerId: "w",
      limit: 10,
      leaseDurationMs: 60_000,
      conflictPolicy: "manual",
      preflight: () => observation,
    },
  );
  return { receipt, delivered };
}

/** A pinned update plus a pending dependent, with the update held back as a conflict. */
async function conflictedUpdate(observation: OfflineEditReplayPreflightObservation) {
  let lease = 0;
  const store = createMemoryOfflineEditQueue({
    now: () => new Date("2026-08-01T10:00:00.000Z"),
    createLeaseToken: () => `lease-${++lease}`,
  });
  const edit = { operation: "update", featureId: 7, attributes: { status: "closed" } } as const;
  const { edit: queued } = await store.enqueue({ ...PARTITION, idempotencyKey: "close-7", edit, pins: PINS });
  const dependentEdit = { operation: "update", featureId: 8, attributes: { parent: 7 } } as const;
  const { edit: dependent } = await store.enqueue({
    ...PARTITION,
    idempotencyKey: "link-8",
    edit: dependentEdit,
    dependencyIds: [queued.id],
  });
  await replay(store, observation);
  const conflicted = await store.get(queued.id, PARTITION);
  if (!conflicted?.conflict) throw new Error("expected a conflict");
  return { store, conflicted, dependent };
}

function decide(conflicted: { id: `sha256:${string}`; conflict?: { conflictId: string } }, decision: string) {
  return {
    ...PARTITION,
    editId: conflicted.id,
    conflictId: conflicted.conflict?.conflictId ?? "",
    decision: decision as "keep-local",
    decidedBy: REVIEWER,
    note: "checked on site",
  };
}

describe("explicit conflict adjudication", () => {
  it("keep-local accepts exactly the observed remote version and replays over it", async () => {
    const { store, conflicted } = await conflictedUpdate(remoteAt("v2"));
    const receipt = await adjudicateOfflineEditConflict(store, decide(conflicted, "keep-local"));
    expect(receipt).toMatchObject({
      kind: HONUA_OFFLINE_EDIT_ADJUDICATION_KIND,
      decision: "keep-local",
      choice: "accept-client",
      state: "pending",
      provenance: {
        decidedBy: REVIEWER,
        note: "checked on site",
        conflictClass: "remote-modified",
        observedRemoteVersion: "v2",
        pins: PINS,
        acknowledgement: "unacknowledged-by-server",
      },
      linkedEdits: { cancelled: [], scan: "complete" },
    });
    const stored = await store.get(conflicted.id, PARTITION);
    expect(stored?.conflictResolution?.acceptedRemoteVersion).toBe("v2");
    expect(inspectStoredOfflineEdit(JSON.parse(JSON.stringify(stored))).status).toBe("valid");

    const { delivered } = await replay(store, remoteAt("v2"));
    expect(delivered).toContain(conflicted.id);
    expect((await store.get(conflicted.id, PARTITION))?.state).toBe("applied");
  });
});

describe("keep-local adjudication", () => {
  it("keep-local does not license writing over a remote that moved again", async () => {
    const { store, conflicted } = await conflictedUpdate(remoteAt("v2"));
    await adjudicateOfflineEditConflict(store, decide(conflicted, "keep-local"));
    const { receipt, delivered } = await replay(store, remoteAt("v3"));
    expect(delivered).not.toContain(conflicted.id);
    expect(receipt.outcomes[0]).toMatchObject({ outcome: "conflicted", conflictClass: "remote-modified" });
  });
});

describe("keep-remote and discard adjudication", () => {
  it("keep-remote abandons the edit and cancels the edits that depended on it", async () => {
    const { store, conflicted, dependent } = await conflictedUpdate(remoteAt("v2"));
    const receipt = await adjudicateOfflineEditConflict(store, decide(conflicted, "keep-remote"));
    expect(receipt).toMatchObject({ choice: "accept-server", state: "cancelled" });
    expect(receipt.linkedEdits).toEqual({ cancelled: [dependent.id], scan: "complete" });
    expect(await store.get(dependent.id, PARTITION)).toMatchObject({
      state: "cancelled",
      cancellation: { reasonCode: "dependency-abandoned" },
    });
    expect(Object.isFrozen(receipt.provenance)).toBe(true);
  });

  it("discard is recorded as its own decision", async () => {
    const { store, conflicted } = await conflictedUpdate(remoteAt("v2"));
    const receipt = await adjudicateOfflineEditConflict(store, decide(conflicted, "discard"));
    expect(receipt).toMatchObject({ decision: "discard", choice: "discard", state: "cancelled" });
  });
});

describe("adjudication refusals", () => {
  it("refuses keep-local where it cannot be shown safe", async () => {
    const drift = { authorizationScopeDigest: SCOPE, schemaDigest: NEW_SCHEMA } as const;
    const deleted = { ...remoteAt("v1"), remote: { state: "absent" } } as const;
    for (const observation of [drift, deleted]) {
      const { store, conflicted } = await conflictedUpdate(observation);
      const attempt = adjudicateOfflineEditConflict(store, decide(conflicted, "keep-local"));
      await expect(attempt).rejects.toBeInstanceOf(HonuaOfflineConflictAdjudicationError);
      await expect(attempt).rejects.toMatchObject({ reason: "unsafe-local-decision" });
      expect((await store.get(conflicted.id, PARTITION))?.state).toBe("conflicted");
    }
  });

  it("refuses a stale review and an unknown decision", async () => {
    const { store, conflicted } = await conflictedUpdate(remoteAt("v2"));
    await expect(
      adjudicateOfflineEditConflict(store, { ...decide(conflicted, "keep-remote"), conflictId: "older-conflict" }),
    ).rejects.toMatchObject({ reason: "invalid-edit", path: "resolution.conflictId" });
    await expect(adjudicateOfflineEditConflict(store, decide(conflicted, "merge"))).rejects.toMatchObject({
      reason: "invalid-edit",
      path: "options.decision",
    });
  });
});

describe("adjudication follow-through", () => {
  it("replays a kept local edit conditional on the accepted remote version", async () => {
    const { store, conflicted } = await conflictedUpdate(remoteAt("v2"));
    await adjudicateOfflineEditConflict(store, decide(conflicted, "keep-local"));
    const pins: (string | undefined)[] = [];
    await replayOfflineEditPass(
      store,
      (request) => {
        pins.push(request.pins?.baseVersion);
        return applied(request);
      },
      {
        ...PARTITION,
        workerId: "w",
        limit: 10,
        leaseDurationMs: 60_000,
        conflictPolicy: "manual",
        preflight: () => remoteAt("v2"),
      },
    );
    expect(pins).toContain("v2");
  });

  it("refuses an accepted version the open conflict did not observe", async () => {
    const { store, conflicted } = await conflictedUpdate(remoteAt("v2"));
    await expect(
      store.resolveConflict(conflicted.id, PARTITION, {
        conflictId: conflicted.conflict?.conflictId ?? "",
        choice: "accept-client",
        acceptedRemoteVersion: "v9",
      }),
    ).rejects.toMatchObject({ reason: "invalid-edit", path: "resolution.acceptedRemoteVersion" });
  });
});

describe("adjudication retry", () => {
  it("finishes linked cancellations when the same decision is repeated", async () => {
    const { store, conflicted, dependent } = await conflictedUpdate(remoteAt("v2"));
    const cancel = store.cancel.bind(store);
    store.cancel = async () => Promise.reject(new Error("storage hiccup"));
    await expect(adjudicateOfflineEditConflict(store, decide(conflicted, "discard"))).rejects.toThrow("storage hiccup");
    store.cancel = cancel;
    const receipt = await adjudicateOfflineEditConflict(store, decide(conflicted, "discard"));
    expect(receipt.linkedEdits.cancelled).toEqual([dependent.id]);
  });
});

describe("adjudication retry provenance and chains", () => {
  it("reports the recorded reviewer, not the retrying caller", async () => {
    const { store, conflicted } = await conflictedUpdate(remoteAt("v2"));
    await adjudicateOfflineEditConflict(store, decide(conflicted, "discard"));
    const retried = await adjudicateOfflineEditConflict(store, {
      ...decide(conflicted, "discard"),
      decidedBy: "someone-else",
      note: "different note",
    });
    expect(retried.provenance).toMatchObject({ decidedBy: REVIEWER, note: "checked on site" });
  });

  it("finishes a transitive chain when a retry follows a partial cancellation", async () => {
    const { store, conflicted, dependent } = await conflictedUpdate(remoteAt("v2"));
    const leaf = await store.enqueue({
      ...PARTITION,
      idempotencyKey: "leaf-9",
      edit: { operation: "update", featureId: 9, attributes: { parent: 8 } },
      dependencyIds: [dependent.id],
    });
    const cancel = store.cancel.bind(store);
    let calls = 0;
    store.cancel = async (...args) => {
      calls += 1;
      if (calls > 1) throw new Error("storage hiccup");
      return cancel(...args);
    };
    await expect(adjudicateOfflineEditConflict(store, decide(conflicted, "discard"))).rejects.toThrow("storage hiccup");
    store.cancel = cancel;
    await adjudicateOfflineEditConflict(store, decide(conflicted, "discard"));
    expect((await store.get(leaf.edit.id, PARTITION))?.state).toBe("cancelled");
  });
});

describe("adjudication scope", () => {
  it("leaves dependents of an unrelated cancelled edit alone", async () => {
    const { store, conflicted } = await conflictedUpdate(remoteAt("v2"));
    const other = await store.enqueue({
      ...PARTITION,
      idempotencyKey: "other-20",
      edit: { operation: "update", featureId: 20, attributes: { a: 1 } },
    });
    const otherDependent = await store.enqueue({
      ...PARTITION,
      idempotencyKey: "other-21",
      edit: { operation: "update", featureId: 21, attributes: { a: 2 } },
      dependencyIds: [other.edit.id],
    });
    await store.cancel(other.edit.id, PARTITION, { reasonCode: "user-cancelled" });
    const receipt = await adjudicateOfflineEditConflict(store, decide(conflicted, "discard"));
    expect(receipt.linkedEdits.cancelled).not.toContain(otherDependent.edit.id);
    expect((await store.get(otherDependent.edit.id, PARTITION))?.state).toBe("pending");
  });

  it("refuses a keep-local retry once the edit has been replayed", async () => {
    const { store, conflicted } = await conflictedUpdate(remoteAt("v2"));
    await adjudicateOfflineEditConflict(store, decide(conflicted, "keep-local"));
    await replay(store, remoteAt("v2"));
    await expect(adjudicateOfflineEditConflict(store, decide(conflicted, "keep-local"))).rejects.toMatchObject({
      reason: "invalid-transition",
    });
  });
});

describe("cancelled dependencies in the linked walk", () => {
  it("retires pending edits behind an already-cancelled dependent of the abandoned edit", async () => {
    const { store, conflicted, dependent } = await conflictedUpdate(remoteAt("v2"));
    const behind = await store.enqueue({
      ...PARTITION,
      idempotencyKey: "behind-30",
      edit: { operation: "update", featureId: 30, attributes: { a: 1 } },
      dependencyIds: [dependent.id],
    });
    await store.cancel(dependent.id, PARTITION, { reasonCode: "user-cancelled" });
    const receipt = await adjudicateOfflineEditConflict(store, decide(conflicted, "keep-remote"));
    expect(receipt.linkedEdits.cancelled).toEqual([behind.edit.id]);
  });
});

describe("queue-level keep-local guard", () => {
  it("refuses accept-client where the next preflight would only conflict again", async () => {
    const drift = { authorizationScopeDigest: SCOPE, schemaDigest: NEW_SCHEMA } as const;
    for (const [observation, acceptedRemoteVersion] of [
      [drift, undefined],
      [remoteAt("v2"), undefined],
    ] as const) {
      const { store, conflicted } = await conflictedUpdate(observation);
      await expect(
        store.resolveConflict(conflicted.id, PARTITION, {
          conflictId: conflicted.conflict?.conflictId ?? "",
          choice: "accept-client",
          ...(acceptedRemoteVersion === undefined ? {} : { acceptedRemoteVersion }),
        }),
      ).rejects.toMatchObject({ reason: "invalid-edit", path: "resolution.choice" });
    }
  });
});

describe("mixed-state dependency chains", () => {
  it("walks through a cancelled middle edit to the pending edit behind it", async () => {
    const { store, conflicted, dependent } = await conflictedUpdate(remoteAt("v2"));
    const middle = await store.enqueue({
      ...PARTITION,
      idempotencyKey: "middle-40",
      edit: { operation: "update", featureId: 40, attributes: { a: 1 } },
      dependencyIds: [dependent.id],
    });
    const tail = await store.enqueue({
      ...PARTITION,
      idempotencyKey: "tail-41",
      edit: { operation: "update", featureId: 41, attributes: { a: 2 } },
      dependencyIds: [middle.edit.id],
    });
    await store.cancel(middle.edit.id, PARTITION, { reasonCode: "user-cancelled" });
    const receipt = await adjudicateOfflineEditConflict(store, decide(conflicted, "keep-remote"));
    expect(receipt.linkedEdits.cancelled).toEqual([dependent.id, tail.edit.id]);
  });
});
