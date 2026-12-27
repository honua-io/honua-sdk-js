import { HonuaCapabilityNotSupportedError, HonuaValidationError } from "../errors.js";
import { type HttpTransport, sourceAccess, trimTrailingSlashes } from "../http.js";
import { readReplyBytes, rejectFailure } from "../server-reply.js";
import type { HonuaSource } from "../types.js";

export interface AttachmentInfo {
  readonly id: number;
  readonly globalId?: string;
  readonly name: string;
  readonly contentType: string;
  readonly size: number;
  readonly url: string;
}

export interface AttachmentUpload {
  readonly objectId: string | number;
  readonly data: Blob | ArrayBuffer | Uint8Array;
  readonly name: string;
  readonly contentType?: string;
}

export interface AttachmentDownload {
  readonly data: ArrayBuffer;
  readonly contentType: string;
  readonly name?: string;
}

export interface AttachmentOperationResult {
  readonly objectId: number;
  readonly globalId?: string;
  readonly success: boolean;
  readonly error?: { readonly code?: number; readonly description?: string };
}

export interface AttachmentRequestOptions {
  readonly signal?: AbortSignal;
}

interface LayerAccess {
  readonly transport: HttpTransport;
  readonly url: string;
  readonly headers?: Readonly<Record<string, string>>;
}

function requireGeoservicesLayer(source: HonuaSource<any>): LayerAccess {
  const access = sourceAccess(source);
  if (source.protocol !== "geoservices" || !source.url || !access) {
    throw new HonuaCapabilityNotSupportedError("attachments", source.protocol, source.id);
  }
  return { transport: access.transport, url: trimTrailingSlashes(source.url), headers: access.headers };
}

function encodeObjectId(objectId: string | number): string {
  const text = `${objectId}`.trim();
  if (!text) throw new HonuaValidationError("Attachment objectId must not be empty");
  return encodeURIComponent(text);
}

function normalizeResult(raw: Record<string, unknown> | undefined): AttachmentOperationResult {
  const err = raw?.error as { readonly code?: unknown; readonly description?: unknown } | undefined;
  return {
    objectId: Number(raw?.objectId ?? 0),
    ...(typeof raw?.globalId === "string" ? { globalId: raw.globalId } : {}),
    success: raw?.success === true,
    ...(err
      ? {
          error: {
            ...(typeof err.code === "number" ? { code: err.code } : {}),
            ...(typeof err.description === "string" ? { description: err.description } : {}),
          },
        }
      : {}),
  };
}

function sanitizeFilename(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const cleaned = raw
    .replace(/[\r\n]/g, "")
    .replaceAll("\\", "/")
    .split("/")
    .pop()
    ?.trim();
  return !cleaned || cleaned === "." || cleaned === ".." ? undefined : cleaned;
}

function filenameFromHeader(header: string | null): string | undefined {
  if (!header) return undefined;
  const utf8 = /filename\*\s*=\s*UTF-8''([^;]+)/i.exec(header);
  if (utf8?.[1]) {
    try {
      return sanitizeFilename(decodeURIComponent(utf8[1].trim()));
    } catch {
      return sanitizeFilename(utf8[1].trim());
    }
  }
  const plain = /filename\s*=\s*(?:"([^"]+)"|([^;\s]+))/i.exec(header);
  return sanitizeFilename(plain?.[1] ?? plain?.[2]);
}

function toBlob({ data, contentType }: AttachmentUpload): Blob {
  if (data instanceof Blob) return data;
  const type = contentType ?? "application/octet-stream";
  if (data instanceof Uint8Array) {
    const copy = new Uint8Array(data.byteLength);
    copy.set(data);
    return new Blob([copy], { type });
  }
  return new Blob([data], { type });
}

/** List every attachment stored on one GeoServices REST feature. */
export async function listAttachments(
  source: HonuaSource<any>,
  objectId: string | number,
  options?: AttachmentRequestOptions,
): Promise<readonly AttachmentInfo[]> {
  const { transport, url, headers } = requireGeoservicesLayer(source);
  const oid = encodeObjectId(objectId);
  const body = await transport.json<{ readonly attachmentInfos?: readonly Record<string, unknown>[] }>(
    `${url}/${oid}/attachments?f=json`,
    { headers, signal: options?.signal },
  );
  const infos = Array.isArray(body.attachmentInfos) ? body.attachmentInfos : [];
  return infos.map((item) => {
    const id = Number(item.id);
    return {
      id,
      ...(typeof item.globalId === "string" ? { globalId: item.globalId } : {}),
      name: typeof item.name === "string" ? item.name : String(id),
      contentType: typeof item.contentType === "string" ? item.contentType : "application/octet-stream",
      size: typeof item.size === "number" ? item.size : 0,
      url: `${url}/${oid}/attachments/${encodeURIComponent(String(id))}`,
    };
  });
}

/** Upload an attachment to a GeoServices REST feature without automatic retry. */
export async function addAttachment(
  source: HonuaSource<any>,
  upload: AttachmentUpload,
  options?: AttachmentRequestOptions,
): Promise<AttachmentOperationResult> {
  const { transport, url, headers } = requireGeoservicesLayer(source);
  if (!upload.name.trim()) throw new HonuaValidationError("Attachment name must not be empty");
  const form = new FormData();
  form.set("f", "json");
  form.set("attachment", toBlob(upload), upload.name);
  const body = await transport.json<{ readonly addAttachmentResult?: Record<string, unknown> }>(
    `${url}/${encodeObjectId(upload.objectId)}/addAttachment`,
    { method: "POST", retries: 0, headers, body: form, signal: options?.signal },
  );
  const result = normalizeResult(body.addAttachmentResult);
  if (!result.success) {
    throw new HonuaValidationError(result.error?.description ?? "The server refused the attachment upload", {
      code: "honua.attachment.rejected",
    });
  }
  return result;
}

/** Download one attachment's bytes while enforcing the client's reply size limit. */
export async function downloadAttachment(
  source: HonuaSource<any>,
  target: { readonly objectId: string | number; readonly attachmentId: string | number },
  options?: AttachmentRequestOptions,
): Promise<AttachmentDownload> {
  const { transport, url, headers } = requireGeoservicesLayer(source);
  const address = `${url}/${encodeObjectId(target.objectId)}/attachments/${encodeObjectId(target.attachmentId)}`;
  return transport.request<AttachmentDownload>(
    address,
    { headers, signal: options?.signal },
    async (response, request) => {
      const contentType = response.headers.get("content-type") ?? "application/octet-stream";
      const data = await readReplyBytes(response, request);
      if (contentType.includes("json")) {
        const text = new TextDecoder().decode(data);
        try {
          await rejectFailure(JSON.parse(text), request);
        } catch (error) {
          if (error instanceof SyntaxError) return { data, contentType };
          throw error;
        }
      }
      const name = filenameFromHeader(response.headers.get("content-disposition"));
      return { data, contentType, ...(name ? { name } : {}) };
    },
  );
}

/** Delete one or more attachments from a GeoServices REST feature without automatic retry. */
export async function deleteAttachments(
  source: HonuaSource<any>,
  target: { readonly objectId: string | number; readonly attachmentIds: readonly (string | number)[] },
  options?: AttachmentRequestOptions,
): Promise<readonly AttachmentOperationResult[]> {
  const { transport, url, headers } = requireGeoservicesLayer(source);
  if (!target.attachmentIds.length) throw new HonuaValidationError("Provide at least one attachmentId to delete");
  const params = new URLSearchParams({ f: "json", attachmentIds: target.attachmentIds.map(String).join(",") });
  const body = await transport.json<{ readonly deleteAttachmentResults?: readonly Record<string, unknown>[] }>(
    `${url}/${encodeObjectId(target.objectId)}/deleteAttachments`,
    { method: "POST", retries: 0, headers, body: params, signal: options?.signal },
  );
  const rows = Array.isArray(body.deleteAttachmentResults) ? body.deleteAttachmentResults : [];
  return rows.map(normalizeResult);
}
