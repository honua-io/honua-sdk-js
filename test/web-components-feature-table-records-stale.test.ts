/**
 * Guards against late attachment delete and undo completions after the
 * selected feature changes to another feature sharing attachment IDs.
 */

import { expect, it, vi } from "vitest";

import type { AttachmentAdd, Source } from "../src/contract/types.js";
import { sourceFeatureSelectionTarget } from "../src/exploration/selection.js";
import { createHonuaFeatureRecords } from "../src/web-components/index.js";

const FEATURE_ONE = sourceFeatureSelectionTarget("parcels", 1);
const FEATURE_TWO = sourceFeatureSelectionTarget("parcels", 2);

function deferredDelete() {
  let finish: () => void = () => undefined;
  const remove = vi.fn(
    (request: { attachmentIds: readonly unknown[] }) =>
      new Promise((resolve) => {
        finish = () => resolve(request.attachmentIds.map((attachmentId) => ({ success: true, attachmentId })));
      }),
  );
  return { remove, finish: () => finish() };
}

function setupRecords() {
  const { remove, finish } = deferredDelete();
  const add = vi.fn(async (request: AttachmentAdd) => ({
    success: true,
    attachmentId: 42,
    parentId: request.parentId,
  }));
  const source = {
    descriptor: { id: "parcels", protocol: "geoservices-feature-service", locator: { url: "https://example.test" } },
    capabilities: new Set(["attachments"]),
    attachments: { add, delete: remove, update: vi.fn(), list: vi.fn(), query: vi.fn() },
  } as unknown as Source;
  const controller = createHonuaFeatureRecords({
    source,
    pageSize: 2,
    limits: { maxBytes: 100, allowedContentTypes: ["text/plain"] },
    loadAttachmentPage: async ({ target }) => ({
      items: [
        { id: 7, parentId: target.id, name: `site-${String(target.id)}.jpg`, size: 10 },
        ...(target.id === 2 ? [{ id: 42, parentId: 2, name: "other-42.txt", size: 5 }] : []),
      ],
      total: target.id === 2 ? 2 : 1,
    }),
  });
  return { controller, finish };
}

it("ignores a late attachment delete after selecting another feature with the same attachment id", async () => {
  const { controller, finish } = setupRecords();
  await controller.open(FEATURE_ONE);
  const deleting = controller.deleteAttachment(7);
  await controller.open(FEATURE_TWO);
  finish();
  await deleting;
  expect(controller.snapshot.target?.id).toBe(2);
  expect(controller.snapshot.attachments.items.map((item) => item.info.id)).toEqual([7, 42]);
  expect(controller.snapshot.notice).toBeUndefined();
});

it("ignores a late attachment undo after selecting another feature with the same attachment id", async () => {
  const { controller, finish } = setupRecords();
  await controller.open(FEATURE_ONE);
  await controller.addAttachment(new File(["note"], "note.txt", { type: "text/plain" }));
  const undoing = controller.undoAttachment(42);
  await controller.open(FEATURE_TWO);
  finish();
  await undoing;
  expect(controller.snapshot.target?.id).toBe(2);
  expect(controller.snapshot.attachments.items.map((item) => item.info.id)).toEqual([7, 42]);
  expect(controller.snapshot.notice).toBeUndefined();
});
