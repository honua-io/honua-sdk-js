import { describe, expect, it, vi } from "vitest";
import {
  type AttachmentTransferProgress,
  HonuaAttachmentTransferError,
  deleteAttachments,
  downloadAttachment,
  uploadAttachment,
} from "../src/contract/index.js";
import type { AttachmentApi, Source } from "../src/contract/types.js";
import { HonuaCapabilityNotSupportedError, HonuaHttpError } from "../src/core/errors.js";

const LIMITS = { maxBytes: 16, allowedContentTypes: ["image/png", "text/plain"] } as const;
const SIGNED = { url: "https://files.example.invalid/a/1", expiresAt: new Date(0) };

function sourceWith(attachments: Partial<AttachmentApi>): Source {
  return {
    descriptor: { id: "incidents", protocol: "geoservices-feature-service" },
    attachments: attachments as AttachmentApi,
  } as unknown as Source;
}

function recorder() {
  const events: AttachmentTransferProgress[] = [];
  return { events, onProgress: (event: AttachmentTransferProgress) => events.push(event) };
}

function streamingResponse(chunks: readonly string[], headers: Record<string, string> = {}): Response {
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
  return new Response(body, { status: 200, headers: { "content-type": "text/plain", ...headers } });
}

describe("attachment upload", () => {
  it("validates, forwards acknowledged byte progress, and completes only after acceptance", async () => {
    const add = vi.fn<AttachmentApi["add"]>(async (request) => {
      request.onProgress?.({ loadedBytes: 4, totalBytes: 8 });
      request.onProgress?.({ loadedBytes: 8, totalBytes: 8 });
      return { success: true, parentId: 7, attachmentId: 70 };
    });
    const { events, onProgress } = recorder();
    const blob = new Blob(["12345678"], { type: "image/png" });
    const outcome = await uploadAttachment(
      sourceWith({ add }),
      { parentId: 7, attachment: blob },
      { limits: LIMITS, onProgress },
    );
    expect(outcome.attachmentId).toBe(70);
    expect(events.map((event) => [event.phase, event.loadedBytes, event.determinate])).toEqual([
      ["validating", 0, false],
      ["transferring", 0, false],
      ["transferring", 4, true],
      ["transferring", 8, true],
      ["completed", 8, true],
    ]);
  });
});

describe("attachment upload limits", () => {
  it("refuses oversized and disallowed payloads before any request", async () => {
    const add = vi.fn<AttachmentApi["add"]>();
    const source = sourceWith({ add });
    const big = new Blob(["x".repeat(17)], { type: "image/png" });
    await expect(uploadAttachment(source, { parentId: 7, attachment: big }, { limits: LIMITS })).rejects.toMatchObject({
      reason: "limit-exceeded",
      sdkCode: "core.attachment.limit-exceeded",
    });
    const script = new Blob(["x"], { type: "application/javascript" });
    await expect(
      uploadAttachment(source, { parentId: 7, attachment: script }, { limits: LIMITS }),
    ).rejects.toMatchObject({
      reason: "content-type-refused",
    });
    expect(add).not.toHaveBeenCalled();
  });
});

describe("attachment upload failures", () => {
  it("names lost authorization, server rejection, and abort", async () => {
    const forbidden = sourceWith({ add: async () => Promise.reject(new HonuaHttpError(403, "Forbidden", {})) });
    const refused = sourceWith({ add: async () => ({ success: false, error: { code: 1006, description: "bad" } }) });
    const expired = sourceWith({ add: async () => ({ success: false, error: { code: 498, description: "expired" } }) });
    const request = { parentId: 7, attachment: "note", contentType: "text/plain" };
    await expect(uploadAttachment(forbidden, request, { limits: LIMITS })).rejects.toMatchObject({
      reason: "authorization-lost",
    });
    await expect(uploadAttachment(refused, request, { limits: LIMITS })).rejects.toMatchObject({ reason: "rejected" });
    await expect(uploadAttachment(expired, request, { limits: LIMITS })).rejects.toMatchObject({
      reason: "authorization-lost",
    });
    const controller = new AbortController();
    controller.abort();
    const attempt = uploadAttachment(refused, request, { limits: LIMITS, signal: controller.signal });
    await expect(attempt).rejects.toBeInstanceOf(HonuaAttachmentTransferError);
    await expect(attempt).rejects.toMatchObject({ reason: "aborted", sdkCode: "core.cancelled" });
  });

  it("replaces an attachment through update when the request names one", async () => {
    const update = vi.fn<AttachmentApi["update"]>(async () => ({ success: true, attachmentId: 70 }));
    const request = { parentId: 7, attachmentId: 70, attachment: "note", contentType: "text/plain" };
    await uploadAttachment(sourceWith({ update }), request, { limits: LIMITS });
    expect(update).toHaveBeenCalledOnce();
  });
});

describe("attachment download", () => {
  it("streams with determinate progress and refuses to read past maxBytes", async () => {
    const downloadUrl = async () => ({ ...SIGNED, attachment: { id: 1, parentId: 7, contentType: "text/plain" } });
    const source = sourceWith({ downloadUrl });
    const { events, onProgress } = recorder();
    const fetchOk = async () => streamingResponse(["abc", "def"], { "content-length": "6" });
    const result = await downloadAttachment(
      source,
      { parentId: 7, attachmentId: 1 },
      { limits: LIMITS, onProgress, fetch: fetchOk },
    );
    expect(await result.content.text()).toBe("abcdef");
    expect(events.filter((event) => event.phase === "transferring").map((event) => event.loadedBytes)).toEqual([3, 6]);

    const endless = async () => streamingResponse(["0123456789", "0123456789"]);
    await expect(
      downloadAttachment(source, { parentId: 7, attachmentId: 1 }, { limits: LIMITS, fetch: endless }),
    ).rejects.toMatchObject({ reason: "limit-exceeded", operation: "download" });
    const declaredTooLarge = async () => streamingResponse(["a"], { "content-length": "999" });
    await expect(
      downloadAttachment(source, { parentId: 7, attachmentId: 1 }, { limits: LIMITS, fetch: declaredTooLarge }),
    ).rejects.toMatchObject({ reason: "limit-exceeded" });
  });
});

describe("attachment download refusals", () => {
  it("refuses a source without signed download URLs as a capability gap", async () => {
    await expect(
      downloadAttachment(sourceWith({}), { parentId: 7, attachmentId: 1 }, { limits: LIMITS }),
    ).rejects.toBeInstanceOf(HonuaCapabilityNotSupportedError);
  });

  it("reports an expired signed URL as lost authorization", async () => {
    const downloadUrl = async () => ({ ...SIGNED, attachment: { id: 1, parentId: 7 } });
    const forbidden = async () => new Response("no", { status: 403 });
    await expect(
      downloadAttachment(
        sourceWith({ downloadUrl }),
        { parentId: 7, attachmentId: 1 },
        { limits: LIMITS, fetch: forbidden },
      ),
    ).rejects.toMatchObject({ reason: "authorization-lost" });
  });
});

describe("attachment delete", () => {
  it("reports partial deletes as partial and throws when nothing was deleted", async () => {
    const mixed = sourceWith({
      delete: async () => [
        { success: true, attachmentId: 1 },
        { success: false, attachmentId: 2, error: { code: 1000, description: "busy" } },
      ],
    });
    const result = await deleteAttachments(mixed, { parentId: 7, attachmentIds: [1, 2] });
    expect(result.status).toBe("partial");
    const denied = sourceWith({
      delete: async () => [{ success: false, attachmentId: 1, error: { code: 403, description: "no" } }],
    });
    await expect(deleteAttachments(denied, { parentId: 7, attachmentIds: [1] })).rejects.toMatchObject({
      reason: "authorization-lost",
    });
    const silent = sourceWith({ delete: async () => [] });
    await expect(deleteAttachments(silent, { parentId: 7, attachmentIds: [1] })).rejects.toMatchObject({
      reason: "rejected",
    });
  });
});

describe("attachment review hardening", () => {
  it("refuses an untyped string payload under a media-type allow-list", async () => {
    const add = vi.fn<AttachmentApi["add"]>();
    await expect(
      uploadAttachment(sourceWith({ add }), { parentId: 7, attachment: "note" }, { limits: LIMITS }),
    ).rejects.toMatchObject({ reason: "content-type-refused" });
    expect(add).not.toHaveBeenCalled();
  });

  it("reports a delete whose outcomes do not cover every requested id as partial", async () => {
    const short = sourceWith({ delete: async () => [{ success: true, attachmentId: 1 }] });
    const result = await deleteAttachments(short, { parentId: 7, attachmentIds: [1, 2] });
    expect(result.status).toBe("partial");
  });
});

describe("download header refusal", () => {
  it("cancels the response body when the declared size is refused", async () => {
    const downloadUrl = async () => ({ ...SIGNED, attachment: { id: 1, parentId: 7 } });
    const cancelled = vi.fn();
    const body = new ReadableStream<Uint8Array>({ cancel: cancelled });
    const oversized = async () =>
      new Response(body, { status: 200, headers: { "content-type": "text/plain", "content-length": "999" } });
    await expect(
      downloadAttachment(
        sourceWith({ downloadUrl }),
        { parentId: 7, attachmentId: 1 },
        { limits: LIMITS, fetch: oversized },
      ),
    ).rejects.toMatchObject({ reason: "limit-exceeded" });
    expect(cancelled).toHaveBeenCalled();
  });
});

describe("limit refusal progress and ordering", () => {
  it("ends a refused upload with a failed phase", async () => {
    const { events, onProgress } = recorder();
    const big = new Blob(["x".repeat(17)], { type: "image/png" });
    await expect(
      uploadAttachment(sourceWith({ add: vi.fn() }), { parentId: 7, attachment: big }, { limits: LIMITS, onProgress }),
    ).rejects.toMatchObject({ reason: "limit-exceeded" });
    expect(events.at(-1)?.phase).toBe("failed");
  });

  it("rejects invalid limits before resolving or fetching anything", async () => {
    const downloadUrl = vi.fn(async () => ({ ...SIGNED, attachment: { id: 1, parentId: 7 } }));
    const fetchSpy = vi.fn();
    await expect(
      downloadAttachment(
        sourceWith({ downloadUrl }),
        { parentId: 7, attachmentId: 1 },
        { limits: { maxBytes: 0 }, fetch: fetchSpy },
      ),
    ).rejects.toBeInstanceOf(TypeError);
    expect(downloadUrl).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe("body-less download bound", () => {
  it("never reads a response that has no body stream", async () => {
    const downloadUrl = async () => ({ ...SIGNED, attachment: { id: 1, parentId: 7, contentType: "text/plain" } });
    const arrayBuffer = vi.fn(async () => new TextEncoder().encode("x".repeat(40)).buffer);
    const bodiless = async () =>
      ({
        ok: true,
        status: 200,
        body: null,
        headers: new Headers({ "content-type": "text/plain" }),
        arrayBuffer,
      }) as unknown as Response;
    const result = await downloadAttachment(
      sourceWith({ downloadUrl }),
      { parentId: 7, attachmentId: 1 },
      { limits: LIMITS, fetch: bodiless },
    );
    expect(result.content.size).toBe(0);
    expect(arrayBuffer).not.toHaveBeenCalled();
  });

  it("reports a mid-stream read failure as a transport failure and releases the reader", async () => {
    const downloadUrl = async () => ({ ...SIGNED, attachment: { id: 1, parentId: 7, contentType: "text/plain" } });
    const cancelled = vi.fn();
    const failing = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.error(new Error("connection reset"));
      },
      cancel: cancelled,
    });
    const reset = async () => new Response(failing, { status: 200, headers: { "content-type": "text/plain" } });
    await expect(
      downloadAttachment(
        sourceWith({ downloadUrl }),
        { parentId: 7, attachmentId: 1 },
        { limits: LIMITS, fetch: reset },
      ),
    ).rejects.toMatchObject({ reason: "transport-failed" });
  });
});

describe("download refusal cleanup and progress chaining", () => {
  it("cancels the response body when the download is refused by status", async () => {
    const downloadUrl = async () => ({ ...SIGNED, attachment: { id: 1, parentId: 7 } });
    const cancelled = vi.fn();
    const denied = async () => new Response(new ReadableStream<Uint8Array>({ cancel: cancelled }), { status: 403 });
    await expect(
      downloadAttachment(
        sourceWith({ downloadUrl }),
        { parentId: 7, attachmentId: 1 },
        { limits: LIMITS, fetch: denied },
      ),
    ).rejects.toMatchObject({ reason: "authorization-lost" });
    expect(cancelled).toHaveBeenCalled();
  });

  it("still calls an onProgress the caller put on the request", async () => {
    const add = vi.fn<AttachmentApi["add"]>(async (request) => {
      request.onProgress?.({ loadedBytes: 2, totalBytes: 2 });
      return { success: true, attachmentId: 70 };
    });
    const own = vi.fn();
    const blob = new Blob(["ab"], { type: "image/png" });
    await uploadAttachment(sourceWith({ add }), { parentId: 7, attachment: blob, onProgress: own }, { limits: LIMITS });
    expect(own).toHaveBeenCalledWith({ loadedBytes: 2, totalBytes: 2 });
  });
});

describe("token loss on transfer", () => {
  it("reports a token-required failure as lost authorization", async () => {
    const tokenRequired = sourceWith({
      add: async () => Promise.reject(new HonuaHttpError(499, "Token required", {})),
    });
    await expect(
      uploadAttachment(
        tokenRequired,
        { parentId: 7, attachment: "note", contentType: "text/plain" },
        { limits: LIMITS },
      ),
    ).rejects.toMatchObject({ reason: "authorization-lost" });
  });
});

describe("terminal progress byte counts", () => {
  it("carries the bytes already read into a mid-stream failure", async () => {
    const downloadUrl = async () => ({ ...SIGNED, attachment: { id: 1, parentId: 7, contentType: "text/plain" } });
    const { events, onProgress } = recorder();
    const endless = async () => streamingResponse(["0123456789", "0123456789"]);
    await expect(
      downloadAttachment(
        sourceWith({ downloadUrl }),
        { parentId: 7, attachmentId: 1 },
        { limits: LIMITS, onProgress, fetch: endless },
      ),
    ).rejects.toMatchObject({ reason: "limit-exceeded" });
    expect(events.at(-1)).toMatchObject({ phase: "failed", loadedBytes: 10 });
  });
});

describe("batch delete authorization evidence", () => {
  it("reports lost authorization when any rejected row lost access", async () => {
    const mixed = sourceWith({
      delete: async () => [
        { success: false, attachmentId: 1, error: { code: 1004, description: "conflict" } },
        { success: false, attachmentId: 2, error: { code: 401, description: "expired" } },
      ],
    });
    await expect(deleteAttachments(mixed, { parentId: 7, attachmentIds: [1, 2] })).rejects.toMatchObject({
      reason: "authorization-lost",
    });
  });
});
