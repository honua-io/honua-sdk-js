// @vitest-environment jsdom

import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { AttachmentAdd, RelatedQuery, Source } from "../src/contract/types.js";
import { sourceFeatureSelectionTarget } from "../src/exploration/selection.js";
import {
  type HonuaExplorationElement,
  type HonuaFeatureTableRecordsElement,
  createHonuaFeatureRecords,
  defineHonuaWebComponents,
} from "../src/web-components/index.js";

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const TARGET = sourceFeatureSelectionTarget("parcels", 1);
const RELATED_ROWS = 5;

function fakeSource(
  overrides: { related?: (request: RelatedQuery) => Promise<unknown>; capabilities?: string[] } = {},
) {
  const queryRelated = vi.fn(
    overrides.related ??
      (async (request: RelatedQuery) => {
        const offset = request.pagination?.offset ?? 0;
        const limit = request.pagination?.limit ?? RELATED_ROWS;
        const ids = Array.from({ length: Math.max(0, Math.min(limit, RELATED_ROWS - offset)) }, (_, i) => offset + i);
        const features = ids.map((id) => ({ attributes: { PERMIT: `P-${id}` } }));
        return { groups: [{ sourceId: 1, features }], exceededTransferLimit: offset + ids.length < RELATED_ROWS };
      }),
  );
  const add = vi.fn(async (request: AttachmentAdd) => {
    request.onProgress?.({ loadedBytes: 2, totalBytes: 4 });
    return { success: true, attachmentId: 42, parentId: request.parentId };
  });
  const remove = vi.fn(async (request: { attachmentIds: readonly unknown[] }) =>
    request.attachmentIds.map((attachmentId) => ({ success: true, attachmentId })),
  );
  const source = {
    descriptor: { id: "parcels", protocol: "geoservices-feature-service", locator: { url: "https://example.test" } },
    capabilities: new Set(overrides.capabilities ?? ["queryRelated", "attachments"]),
    queryRelated,
    attachments: { add, delete: remove, update: vi.fn(), list: vi.fn(), query: vi.fn() },
  } as unknown as Source;
  return { source, queryRelated, add, remove };
}

function records(source: Source, options: { limits?: boolean } = {}) {
  return createHonuaFeatureRecords({
    source,
    relationships: [{ id: 3, label: "Permits", outFields: ["PERMIT"] }],
    pageSize: 2,
    ...(options.limits === false ? {} : { limits: { maxBytes: 100, allowedContentTypes: ["text/plain"] } }),
    loadAttachmentPage: async () => ({ items: [{ id: 7, parentId: 1, name: "site.jpg", size: 10 }], total: 1 }),
  });
}

function mount(controller: ReturnType<typeof records>): HonuaFeatureTableRecordsElement {
  const element = document.createElement("honua-feature-table-records") as HonuaFeatureTableRecordsElement;
  element.records = controller;
  document.body.append(element);
  return element;
}

function button(element: HTMLElement, selector: string): HTMLButtonElement {
  const found = element.shadowRoot?.querySelector<HTMLButtonElement>(selector);
  if (!found) throw new Error(`missing ${selector}`);
  return found;
}

function text(element: HTMLElement): string {
  return element.shadowRoot?.textContent?.replace(/\s+/g, " ") ?? "";
}

let consoleError: ReturnType<typeof vi.spyOn>;
let consoleWarn: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  defineHonuaWebComponents();
  document.body.replaceChildren();
  consoleError = vi.spyOn(console, "error");
  consoleWarn = vi.spyOn(console, "warn");
});

afterEach(() => {
  expect(consoleError).not.toHaveBeenCalled();
  expect(consoleWarn).not.toHaveBeenCalled();
  vi.restoreAllMocks();
});

it("asks the server for one related page at a time", async () => {
  const { source, queryRelated } = fakeSource();
  const controller = records(source);
  await controller.open(TARGET);
  expect(queryRelated).toHaveBeenLastCalledWith(
    expect.objectContaining({
      relationshipId: 3,
      sourceIds: [1],
      outFields: ["PERMIT"],
      pagination: { offset: 0, limit: 2 },
    }),
  );
  expect(controller.snapshot.related[0]).toMatchObject({ status: "ready", page: 0, hasMore: true });
  await controller.showRelatedPage(3, 2);
  expect(queryRelated).toHaveBeenLastCalledWith(expect.objectContaining({ pagination: { offset: 4, limit: 2 } }));
  expect(controller.snapshot.related[0]).toMatchObject({ page: 2, hasMore: false });
  expect(controller.snapshot.related[0]?.items.map((item) => item.attributes)).toEqual([{ PERMIT: "P-4" }]);
});

it("shows a related-record failure in its own section", async () => {
  const { source } = fakeSource({ related: async () => Promise.reject(new Error("Permits are unavailable.")) });
  const controller = records(source);
  await controller.open(TARGET);
  expect(controller.snapshot.related[0]).toMatchObject({ status: "error", message: "Permits are unavailable." });
  expect(controller.snapshot.attachments.status).toBe("ready");
});

it("clears for a feature of another source", async () => {
  const { source, queryRelated } = fakeSource();
  const controller = records(source);
  await controller.open(sourceFeatureSelectionTarget("roads", 1));
  expect(controller.snapshot.target).toBeUndefined();
  expect(queryRelated).not.toHaveBeenCalled();
});

it("adds an attachment within limits with progress, and undoes it by deleting exactly what was added", async () => {
  const { source, add, remove } = fakeSource();
  const controller = records(source);
  await controller.open(TARGET);
  const seen: unknown[] = [];
  controller.subscribe((snapshot) => seen.push(snapshot.transfer));
  await controller.addAttachment(new File(["note"], "note.txt", { type: "text/plain" }));
  expect(add).toHaveBeenCalledWith(
    expect.objectContaining({ parentId: 1, name: "note.txt", contentType: "text/plain" }),
  );
  expect(seen).toContainEqual(
    expect.objectContaining({ name: "note.txt", loadedBytes: 2, totalBytes: 4, determinate: true }),
  );
  expect(controller.snapshot.attachments.items[0]).toMatchObject({
    info: { id: 42, name: "note.txt" },
    addedHere: true,
  });
  await controller.undoAttachment(42);
  expect(remove).toHaveBeenCalledWith(expect.objectContaining({ parentId: 1, attachmentIds: [42] }));
  expect(controller.snapshot.attachments.items.map((item) => item.info.id)).toEqual([7]);
  expect(controller.snapshot.notice).toEqual({ kind: "status", text: "Removed note.txt; the add is undone." });
});

it("refuses a file over the limit before sending it, and an attachment it did not add is not undone", async () => {
  const { source, add, remove } = fakeSource();
  const controller = records(source);
  await controller.open(TARGET);
  await controller.addAttachment(new File(["x".repeat(200)], "big.txt", { type: "text/plain" }));
  expect(add).not.toHaveBeenCalled();
  expect(controller.snapshot.notice?.kind).toBe("error");
  expect(controller.snapshot.notice?.text).toMatch(/^big\.txt was not added: /);
  await controller.undoAttachment(7);
  expect(remove).not.toHaveBeenCalled();
  expect(controller.snapshot.notice?.text).toBe("Only an attachment added here can be undone.");
});

it("says why adding is unavailable without limits, and reports an upload the server gave no id", async () => {
  const { source, add } = fakeSource();
  const withoutLimits = records(source, { limits: false });
  await withoutLimits.open(TARGET);
  expect(withoutLimits.snapshot.attachments.uploadUnavailable).toBe(
    "Adding attachments needs size and type limits; none are configured.",
  );
  add.mockResolvedValueOnce({ success: true } as never);
  const controller = records(source);
  await controller.open(TARGET);
  await controller.addAttachment(new File(["a"], "a.txt", { type: "text/plain" }));
  expect(controller.snapshot.notice?.text).toBe("Added a.txt; the server returned no id to undo it by.");
  expect(controller.snapshot.attachments.items.map((item) => item.info.id)).toEqual([7]);
});

it("cancels an upload in flight and reports it as cancelled", async () => {
  const { source, add } = fakeSource();
  add.mockImplementationOnce(
    (request: AttachmentAdd) =>
      new Promise((_resolve, reject) =>
        request.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError"))),
      ),
  );
  const controller = records(source);
  await controller.open(TARGET);
  const upload = controller.addAttachment(new File(["a"], "a.txt", { type: "text/plain" }));
  controller.cancelTransfer();
  await upload;
  expect(controller.snapshot.transfer).toBeUndefined();
  expect(controller.snapshot.notice).toEqual({ kind: "error", text: "a.txt was not added: cancelled." });
});

it("renders labelled sections, a captioned table and the empty state", async () => {
  const { source } = fakeSource();
  const controller = records(source);
  const element = mount(controller);
  expect(text(element)).toContain("Select a feature in the table to see its related records and attachments.");
  await controller.open(TARGET);
  const shadow = element.shadowRoot!;
  expect(shadow.querySelector("section")?.getAttribute("aria-label")).toBe("Related records and attachments");
  expect(shadow.querySelector("section[aria-labelledby='related-3'] caption")?.textContent).toBe("Permits");
  expect([...shadow.querySelectorAll("th[scope='col']")].map((th) => th.textContent)).toEqual(["PERMIT"]);
  expect(shadow.querySelector("label[for='attachment-file']")?.textContent).toBe("Add attachment");
  expect(shadow.querySelector("[data-notice]")?.getAttribute("role")).toBe("status");
});

it("requests exactly one page per Next click after repeated re-renders", async () => {
  const { source, queryRelated } = fakeSource();
  const controller = records(source);
  const element = mount(controller);
  await controller.open(TARGET);
  for (const label of ["a", "b", "c"]) element.setAttribute("label", label);
  queryRelated.mockClear();
  button(element, "[data-focus='next-3']").click();
  await flush();
  expect(queryRelated).toHaveBeenCalledTimes(1);
});

it("returns focus to Next once its page has loaded", async () => {
  const { source } = fakeSource();
  const controller = records(source);
  const element = mount(controller);
  await controller.open(TARGET);
  button(element, "[data-focus='next-3']").focus();
  button(element, "[data-focus='next-3']").click();
  await flush();
  expect((element.shadowRoot?.activeElement as HTMLElement | null)?.dataset.focus).toBe("next-3");
});

it("asks before deleting, keeps on Keep, and deletes on confirm", async () => {
  const { source, remove } = fakeSource();
  const controller = records(source);
  const element = mount(controller);
  await controller.open(TARGET);
  button(element, "[data-delete='7']").click();
  expect(button(element, "[data-confirm-delete='7']").textContent).toBe("Delete site.jpg; this cannot be undone");
  expect((element.shadowRoot?.activeElement as HTMLElement | null)?.dataset.focus).toBe("keep-7");
  button(element, "[data-keep='7']").click();
  expect(remove).not.toHaveBeenCalled();
  button(element, "[data-delete='7']").click();
  button(element, "[data-confirm-delete='7']").click();
  await flush();
  expect(remove).toHaveBeenCalledWith(expect.objectContaining({ parentId: 1, attachmentIds: [7] }));
  expect(text(element)).toContain("Deleted site.jpg.");
});

it("follows the shared selection through an exploration binding", async () => {
  const { source, queryRelated } = fakeSource();
  document.body.innerHTML = `<honua-exploration id="view" sources="parcels"></honua-exploration>`;
  const element = document.createElement("honua-feature-table-records") as HonuaFeatureTableRecordsElement;
  element.records = records(source);
  element.setAttribute("exploration", "view");
  document.body.append(element);
  const exploration = document.querySelector("honua-exploration") as HonuaExplorationElement;
  await flush();
  const table = exploration.context.connectView({ id: "table", role: "grid" });
  table.select([TARGET], { replace: true });
  await flush();
  await flush();
  expect(queryRelated).toHaveBeenCalledWith(expect.objectContaining({ sourceIds: [1] }));
  table.deselect();
  await flush();
  expect(element.records?.snapshot.target).toBeUndefined();
});

it("drops its subscription and cancels an upload when disconnected", async () => {
  const { source, add } = fakeSource();
  add.mockImplementationOnce(
    (request: AttachmentAdd) =>
      new Promise((_resolve, reject) =>
        request.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError"))),
      ),
  );
  const controller = records(source);
  const element = mount(controller);
  await controller.open(TARGET);
  const upload = controller.addAttachment(new File(["a"], "a.txt", { type: "text/plain" }));
  element.remove();
  await upload;
  expect(controller.snapshot.notice?.text).toBe("a.txt was not added: cancelled.");
  const html = element.shadowRoot?.innerHTML;
  await controller.showRelatedPage(3, 1);
  expect(element.shadowRoot?.innerHTML).toBe(html);
});

it("renders every string through its messages", async () => {
  const { source } = fakeSource();
  const controller = records(source);
  const element = mount(controller);
  element.messages = { label: "Datensätze", empty: "Bitte ein Objekt wählen." };
  expect(text(element)).toContain("Bitte ein Objekt wählen.");
  await controller.open(TARGET);
  element.messages = {
    label: "Datensätze",
    next: "Weiter",
    previous: "Zurück",
    page: (page) => `Seite ${page}`,
    attachments: "Anhänge",
    addAttachment: "Anhang hinzufügen",
    upload: "Hochladen",
    deleteLabel: (name) => `${name} löschen`,
  };
  for (const expected of [
    "Datensätze",
    "Weiter",
    "Zurück",
    "Seite 1",
    "Anhänge",
    "Anhang hinzufügen",
    "Hochladen",
    "site.jpg löschen",
  ]) {
    expect(text(element)).toContain(expected);
  }
});

it("shows the page asked for last when two pages are in flight", async () => {
  const resolvers: Array<() => void> = [];
  const { source, queryRelated } = fakeSource();
  const base = queryRelated.getMockImplementation();
  queryRelated.mockImplementation(
    (request: RelatedQuery) => new Promise((resolve) => resolvers.push(() => resolve(base?.(request) as never))),
  );
  const controller = records(source);
  const opened = controller.open(TARGET);
  resolvers.shift()?.();
  await opened;
  const first = controller.showRelatedPage(3, 1);
  const second = controller.showRelatedPage(3, 2);
  resolvers.pop()?.();
  await second;
  resolvers.pop()?.();
  await first;
  expect(controller.snapshot.related[0]).toMatchObject({ page: 2, status: "ready" });
  expect(controller.snapshot.related[0]?.items.map((item) => item.attributes)).toEqual([{ PERMIT: "P-4" }]);
});

it("does not list an upload under a feature selected while it was sending", async () => {
  const { source, add } = fakeSource();
  let finish: () => void = () => undefined;
  add.mockImplementationOnce(
    (request: AttachmentAdd) =>
      new Promise((resolve) => {
        finish = () => resolve({ success: true, attachmentId: 42, parentId: request.parentId } as never);
      }),
  );
  const controller = records(source);
  await controller.open(TARGET);
  const upload = controller.addAttachment(new File(["a"], "a.txt", { type: "text/plain" }));
  const reopened = controller.open(sourceFeatureSelectionTarget("parcels", 2));
  finish();
  await Promise.all([upload, reopened]);
  expect(controller.snapshot.attachments.items.map((item) => item.info.id)).not.toContain(42);
});

it("does not remove the new feature's attachment when a delete or undo from the previous feature finishes late", async () => {
  const { source, remove } = fakeSource();
  let finishDelete: () => void = () => undefined;
  remove.mockImplementationOnce(
    (request: { attachmentIds: readonly unknown[] }) =>
      new Promise((resolve) => {
        finishDelete = () => resolve(request.attachmentIds.map((attachmentId) => ({ success: true, attachmentId })));
      }),
  );
  const controller = createHonuaFeatureRecords({
    source,
    relationships: [{ id: 3, label: "Permits", outFields: ["PERMIT"] }],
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
  await controller.open(TARGET);
  const deleting = controller.deleteAttachment(7);
  await controller.open(sourceFeatureSelectionTarget("parcels", 2));
  finishDelete();
  await deleting;
  expect(controller.snapshot.target?.id).toBe(2);
  expect(controller.snapshot.attachments.items.map((item) => item.info.id)).toEqual([7, 42]);
  expect(controller.snapshot.notice).toBeUndefined();

  await controller.open(TARGET);
  await controller.addAttachment(new File(["note"], "note.txt", { type: "text/plain" }));
  let finishUndo: () => void = () => undefined;
  remove.mockImplementationOnce(
    (request: { attachmentIds: readonly unknown[] }) =>
      new Promise((resolve) => {
        finishUndo = () => resolve(request.attachmentIds.map((attachmentId) => ({ success: true, attachmentId })));
      }),
  );
  const undoing = controller.undoAttachment(42);
  await controller.open(sourceFeatureSelectionTarget("parcels", 2));
  finishUndo();
  await undoing;
  expect(controller.snapshot.target?.id).toBe(2);
  expect(controller.snapshot.attachments.items.map((item) => item.info.id)).toEqual([7, 42]);
  expect(controller.snapshot.notice).toBeUndefined();
});

it("keeps the chosen file across re-renders and uploads it", async () => {
  const { source, add } = fakeSource();
  const controller = records(source);
  const element = mount(controller);
  await controller.open(TARGET);
  const input = element.shadowRoot?.querySelector<HTMLInputElement>("[data-file]");
  const file = new File(["note"], "note.txt", { type: "text/plain" });
  Object.defineProperty(input, "files", { value: [file] });
  input?.dispatchEvent(new Event("change", { bubbles: true }));
  element.setAttribute("label", "Re-rendered");
  expect(text(element)).toContain("Ready to upload: note.txt");
  button(element, "[data-upload]").click();
  await flush();
  expect(add).toHaveBeenCalledWith(expect.objectContaining({ name: "note.txt" }));
});
