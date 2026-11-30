/**
 * `AttachmentApi.listPage` on gRPC-Web: the limit is the server page size, the
 * token walk stops once the window is full, and a window past the last page
 * reports no more.
 */

import { expect, it, vi } from "vitest";

import { nativeAttachmentApi } from "../../src/contract/native-attachments.js";
import type { SourceDescriptor } from "../../src/contract/types.js";
import type { HonuaClient } from "../../src/core/client.js";

function pagedServer() {
  const pages: Record<string, { ids: number[]; next: string }> = {
    "": { ids: [1, 2], next: "p2" },
    p2: { ids: [3, 4], next: "p3" },
    p3: { ids: [5], next: "" },
  };
  const list = vi.fn(async (request: { pageSize: number; pageToken: string }) => {
    const page = pages[request.pageToken] ?? { ids: [], next: "" };
    const attachments = page.ids.map((id) => ({ attachmentId: BigInt(id), name: `a${id}`, sizeBytes: 1n }));
    return { attachments, nextPageToken: page.next };
  });
  const api = nativeAttachmentApi({
    client: { attachments: { list } } as unknown as HonuaClient,
    descriptor: { id: "photos", protocol: "grpc" } as SourceDescriptor,
    caps: new Set(["attachments"]),
    serviceId: "map",
    layerId: 7,
  });
  return { api, list };
}

it("reads only the pages the window needs and reports the rest", async () => {
  const { api, list } = pagedServer();
  const page = await api.listPage?.(1, { offset: 2, limit: 2 });
  expect(page?.items.map((item) => item.name)).toEqual(["a3", "a4"]);
  expect(page?.truncated).toBe(true);
  expect(list.mock.calls.map(([request]) => [request.pageSize, request.pageToken])).toEqual([
    [2, ""],
    [2, "p2"],
  ]);
});

it("reports the last window as complete", async () => {
  const { api } = pagedServer();
  const page = await api.listPage?.(1, { offset: 4, limit: 2 });
  expect(page).toEqual({ items: [expect.objectContaining({ name: "a5" })], truncated: false });
});

it("refuses a malformed window before any request", async () => {
  const { api, list } = pagedServer();
  await expect(api.listPage?.(1, { offset: -1, limit: 2 })).rejects.toThrow(RangeError);
  await expect(api.listPage?.(1, { offset: 0, limit: 0 })).rejects.toThrow(RangeError);
  expect(list).not.toHaveBeenCalled();
});

it("refuses a repeated continuation token across both list and listPage", async () => {
  const list = vi.fn(async () => ({
    attachments: [{ attachmentId: 1n, name: "a1", sizeBytes: 1n }],
    nextPageToken: "stuck",
  }));
  const api = nativeAttachmentApi({
    client: { attachments: { list } } as unknown as HonuaClient,
    descriptor: { id: "photos", protocol: "grpc" } as SourceDescriptor,
    caps: new Set(["attachments"]),
    serviceId: "map",
    layerId: 7,
  });
  await expect(api.list(1)).rejects.toThrow("Attachment pagination did not advance.");
  await expect(api.listPage?.(1, { offset: 0, limit: 5 })).rejects.toThrow("Attachment pagination did not advance.");
});
