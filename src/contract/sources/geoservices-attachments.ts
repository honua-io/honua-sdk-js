import { HonuaCapabilityNotSupportedError } from "../../core/errors.js";
import type { HonuaFeatureLayer } from "../../core/surfaces.js";
import type { HonuaAttachmentEditResult, HonuaAttachmentInfo } from "../../core/types.js";
import type {
  AttachmentApi,
  AttachmentEditOutcome,
  AttachmentGroup,
  AttachmentInfo,
  Capability,
  FeatureId,
  SourceDescriptor,
} from "../types.js";

interface AttachmentContext<T> {
  readonly descriptor: SourceDescriptor;
  readonly caps: ReadonlySet<Capability>;
  readonly layer: HonuaFeatureLayer<T>;
}

function ensureAttachments<T>(ctx: AttachmentContext<T>): void {
  if (!ctx.caps.has("attachments")) {
    throw new HonuaCapabilityNotSupportedError("attachments", ctx.descriptor.protocol, ctx.descriptor.id);
  }
}

async function queryLayerAttachments<T>(
  ctx: AttachmentContext<T>,
  request: Parameters<AttachmentApi["query"]>[0],
): Promise<ReadonlyArray<AttachmentGroup>> {
  ensureAttachments(ctx);
  const response = await ctx.layer.queryAttachments({
    ...(request?.parentIds
      ? { objectIds: request.parentIds.map(toAttachmentNumericId).filter(isFiniteNumberStrict) }
      : {}),
    ...(request?.where !== undefined ? { where: request.where } : {}),
    ...(request?.signal ? { signal: request.signal } : {}),
  });
  return (response.attachmentGroups ?? []).map((group) => ({
    parentId: group.parentObjectId,
    attachments: (group.attachmentInfos ?? []).map(toAttachmentInfo(group.parentObjectId)),
  }));
}

async function listLayerAttachments<T>(
  ctx: AttachmentContext<T>,
  parentId: FeatureId,
  options: Parameters<AttachmentApi["list"]>[1],
): Promise<ReadonlyArray<AttachmentInfo>> {
  ensureAttachments(ctx);
  const response = await ctx.layer.listAttachments({
    objectId: parentId,
    ...(options?.signal ? { signal: options.signal } : {}),
  });
  const numericParent = Number(parentId);
  return (response.attachmentInfos ?? []).map(
    toAttachmentInfo(Number.isFinite(numericParent) ? numericParent : parentId),
  );
}

async function addLayerAttachment<T>(
  ctx: AttachmentContext<T>,
  request: Parameters<AttachmentApi["add"]>[0],
): Promise<AttachmentEditOutcome> {
  ensureAttachments(ctx);
  const response = await ctx.layer.addAttachment({
    objectId: request.parentId,
    attachment: request.attachment,
    ...(request.name ? { name: request.name } : {}),
    ...(request.contentType ? { contentType: request.contentType } : {}),
    ...(request.signal ? { signal: request.signal } : {}),
  });
  return toAttachmentEditOutcome(response.addAttachmentResult, request.parentId);
}

async function updateLayerAttachment<T>(
  ctx: AttachmentContext<T>,
  request: Parameters<AttachmentApi["update"]>[0],
): Promise<AttachmentEditOutcome> {
  ensureAttachments(ctx);
  const response = await ctx.layer.updateAttachment({
    objectId: request.parentId,
    attachmentId: request.attachmentId,
    attachment: request.attachment,
    ...(request.name ? { name: request.name } : {}),
    ...(request.contentType ? { contentType: request.contentType } : {}),
    ...(request.signal ? { signal: request.signal } : {}),
  });
  return toAttachmentEditOutcome(response.updateAttachmentResult, request.parentId);
}

async function deleteLayerAttachments<T>(
  ctx: AttachmentContext<T>,
  request: Parameters<AttachmentApi["delete"]>[0],
): Promise<ReadonlyArray<AttachmentEditOutcome>> {
  ensureAttachments(ctx);
  const numericIds = request.attachmentIds.map(toAttachmentNumericId).filter(isFiniteNumberStrict);
  const response = await ctx.layer.deleteAttachments({
    objectId: request.parentId,
    attachmentIds:
      numericIds.length === request.attachmentIds.length ? numericIds : request.attachmentIds.map(String).join(","),
    ...(request.signal ? { signal: request.signal } : {}),
  });
  return (response.deleteAttachmentResults ?? []).map((r) => toAttachmentEditOutcome(r, request.parentId));
}

export function featureLayerAttachmentApi<T>(
  descriptor: SourceDescriptor,
  caps: ReadonlySet<Capability>,
  layer: HonuaFeatureLayer<T>,
): AttachmentApi {
  const ctx: AttachmentContext<T> = { descriptor, caps, layer };
  return {
    query: (request) => queryLayerAttachments(ctx, request),
    list: (parentId, options) => listLayerAttachments(ctx, parentId, options),
    add: (request) => addLayerAttachment(ctx, request),
    update: (request) => updateLayerAttachment(ctx, request),
    delete: (request) => deleteLayerAttachments(ctx, request),
  };
}

function toAttachmentInfo(parentId: FeatureId): (info: HonuaAttachmentInfo) => AttachmentInfo {
  return (info) => {
    const out: AttachmentInfo = {
      id: info.id,
      parentId: info.parentObjectId ?? parentId,
    };
    if (info.name !== undefined) out.name = info.name;
    if (info.contentType !== undefined) out.contentType = info.contentType;
    if (info.size !== undefined) out.size = info.size;
    return out;
  };
}

function toAttachmentEditOutcome(result: HonuaAttachmentEditResult, parentId?: FeatureId): AttachmentEditOutcome {
  const out: AttachmentEditOutcome = { success: result.success };
  if (parentId !== undefined) out.parentId = parentId;
  if (typeof result.objectId === "number" && Number.isFinite(result.objectId)) {
    out.attachmentId = result.objectId;
  }
  if (result.error) {
    out.error = { code: result.error.code, description: result.error.description };
  }
  return out;
}

function toAttachmentNumericId(id: FeatureId): number {
  const parsed = Number(id);
  return Number.isFinite(parsed) ? parsed : Number.NaN;
}

function isFiniteNumberStrict(n: number): n is number {
  return Number.isFinite(n);
}
