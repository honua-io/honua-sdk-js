import { describe, expect, it, vi } from "vitest";
import { type CommittedEdit, planCompensatingEdit, undoCommittedEdit } from "../src/contract/index.js";
import type { AttachmentApi, EditEnvelope, EditResult, Source } from "../src/contract/types.js";
import { HonuaHttpError } from "../src/core/errors.js";

const EMPTY: EditResult = { added: [], updated: [], deleted: [] };

function sourceWith(parts: {
  readonly applyEdits?: (envelope: EditEnvelope) => Promise<EditResult>;
  readonly attachments?: Partial<AttachmentApi>;
}): Source {
  return {
    descriptor: { id: "incidents", protocol: "geoservices-feature-service" },
    applyEdits: parts.applyEdits ?? (async () => EMPTY),
    attachments: (parts.attachments ?? {}) as AttachmentApi,
  } as unknown as Source;
}

describe("compensation planning", () => {
  it("inverts a create, an update, and an attachment add deterministically", () => {
    expect(planCompensatingEdit({ operation: "create", featureId: 5 })).toMatchObject({
      kind: "reversible",
      compensation: { target: "features", envelope: { deletes: [5] } },
    });
    const update: CommittedEdit = {
      operation: "update",
      before: { id: 5, attributes: { status: "open", owner: "a" }, geometry: { type: "Point", coordinates: [0, 0] } },
      after: { id: 5, attributes: { status: "closed" } },
    };
    expect(planCompensatingEdit(update)).toMatchObject({
      kind: "reversible",
      compensation: {
        target: "features",
        envelope: {
          updates: [
            { id: 5, attributes: { status: "open", owner: "a" }, geometry: { type: "Point", coordinates: [0, 0] } },
          ],
        },
      },
    });
    expect(planCompensatingEdit({ operation: "attachment-add", parentId: 5, attachmentId: 50 })).toMatchObject({
      compensation: { target: "attachments", request: { parentId: 5, attachmentIds: [50] } },
    });
  });
});

describe("compensation refusals", () => {
  it("refuses what has no deterministic inverse", () => {
    const refusals: [CommittedEdit, string][] = [
      [{ operation: "delete", featureId: 5 }, "delete-not-reversible"],
      [{ operation: "attachment-delete", parentId: 5, attachmentIds: [50] }, "attachment-content-not-retained"],
      [{ operation: "attachment-update", parentId: 5, attachmentId: 50 }, "attachment-content-not-retained"],
      [{ operation: "create" }, "missing-committed-id"],
      [
        { operation: "update", before: { id: 5, attributes: {} }, after: { id: 5, attributes: { status: "x" } } },
        "missing-prior-value",
      ],
      [
        {
          operation: "update",
          before: { id: 5, attributes: {} },
          after: { id: 5, attributes: {}, geometry: { type: "Point", coordinates: [1, 1] } },
        },
        "missing-prior-value",
      ],
    ];
    for (const [edit, reason] of refusals) {
      expect(planCompensatingEdit(edit)).toMatchObject({ kind: "refused", reason });
    }
  });
});

describe("committed undo", () => {
  it("reports undone only after the server accepted the compensating edit", async () => {
    const applyEdits = vi.fn(async () => ({ ...EMPTY, deleted: [{ id: 5, success: true }] }));
    const receipt = await undoCommittedEdit(
      sourceWith({ applyEdits }),
      planCompensatingEdit({ operation: "create", featureId: 5 }),
    );
    expect(receipt).toMatchObject({ status: "undone", rejected: [] });
    expect(applyEdits).toHaveBeenCalledWith({ deletes: [5] });
  });

  it("sends nothing for a refused plan", async () => {
    const applyEdits = vi.fn(async () => EMPTY);
    const receipt = await undoCommittedEdit(
      sourceWith({ applyEdits }),
      planCompensatingEdit({ operation: "delete", featureId: 5 }),
    );
    expect(receipt.status).toBe("refused");
    expect(applyEdits).not.toHaveBeenCalled();
  });
});

describe("committed undo failures", () => {
  it("separates partial failure, lost authorization, and transport failure", async () => {
    const plan = planCompensatingEdit({ operation: "create", featureId: 5 });
    const rejectedRow = { id: 5, success: false, error: { code: 1004, description: "conflict" } };
    const partial = await undoCommittedEdit(
      sourceWith({ applyEdits: async () => ({ ...EMPTY, deleted: [rejectedRow] }) }),
      plan,
    );
    expect(partial).toMatchObject({ status: "partial-failure", rejected: [rejectedRow] });
    const forbidden = await undoCommittedEdit(
      sourceWith({ applyEdits: async () => Promise.reject(new HonuaHttpError(401, "Unauthorized", {})) }),
      plan,
    );
    expect(forbidden.status).toBe("authorization-lost");
    const silent = await undoCommittedEdit(sourceWith({ applyEdits: async () => EMPTY }), plan);
    expect(silent.status).toBe("failed");
  });

  it("deletes an added attachment as its compensation", async () => {
    const remove = vi.fn<AttachmentApi["delete"]>(async () => [{ success: true, attachmentId: 50 }]);
    const plan = planCompensatingEdit({ operation: "attachment-add", parentId: 5, attachmentId: 50 });
    const receipt = await undoCommittedEdit(sourceWith({ attachments: { delete: remove } }), plan);
    expect(receipt.status).toBe("undone");
    expect(remove).toHaveBeenCalledWith({ parentId: 5, attachmentIds: [50] });
  });
});

describe("token loss on undo", () => {
  it("reports a GeoServices invalid-token failure as lost authorization", async () => {
    const plan = planCompensatingEdit({ operation: "create", featureId: 5 });
    const expired = await undoCommittedEdit(
      sourceWith({ applyEdits: async () => Promise.reject(new HonuaHttpError(498, "Invalid token", {})) }),
      plan,
    );
    expect(expired.status).toBe("authorization-lost");
  });
});

describe("compensation snapshots", () => {
  it("is not changed by later edits to the retained feature", () => {
    const before = { id: 5, attributes: { meta: { value: 1 } }, geometry: { type: "Point", coordinates: [0, 0] } };
    const plan = planCompensatingEdit({
      operation: "update",
      before,
      after: { id: 5, attributes: { meta: { value: 2 } } },
    });
    before.attributes.meta.value = 9;
    before.geometry.coordinates[0] = 9;
    expect(plan).toMatchObject({
      compensation: {
        envelope: { updates: [{ attributes: { meta: { value: 1 } }, geometry: { coordinates: [0, 0] } }] },
      },
    });
  });
});

describe("un-snapshottable prior state", () => {
  it("refuses instead of throwing when the prior state cannot be cloned", () => {
    const edit: CommittedEdit = {
      operation: "update",
      before: { id: 5, attributes: { status: "open", format: () => "open" } },
      after: { id: 5, attributes: { status: "closed" } },
    };
    const plan = planCompensatingEdit(edit);
    expect(plan).toMatchObject({ kind: "refused", reason: "prior-state-not-cloneable" });
  });
});
