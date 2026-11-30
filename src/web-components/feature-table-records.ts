/**
 * The related records and attachments of the feature selected in a feature
 * table: related records paged by the server through
 * `RelatedQuery.pagination`, and attachment add, delete and undo through the
 * attachment transfer and edit compensation contracts, with progress, limits
 * and cancellation. Nothing here reimplements those lifecycles.
 *
 * @module
 */

import {
  type AttachmentTransferLimits,
  type AttachmentTransferProgress,
  deleteAttachments,
  isHonuaAttachmentTransferError,
  uploadAttachment,
} from "../contract/attachment-transfer.js";
import { planCompensatingEdit, undoCommittedEdit } from "../contract/edit-compensation.js";
import type { AttachmentInfo, FeatureId, Source, SourceId } from "../contract/types.js";
import type { HonuaFieldInfo, HonuaTypedFeature } from "../core/types.js";
import type { SourceQualifiedFeatureSelectionTarget } from "../exploration/types.js";
import { attachmentWindowLoader, loadRelatedRecordWindow } from "./feature-inspection-related.js";
import type { HonuaFeatureInspectionBoundedPage } from "./feature-inspection.js";

export interface HonuaFeatureRecordsRelationship {
  readonly id: number;
  readonly label?: string;
  readonly outFields?: readonly string[];
}

export type HonuaFeatureRecordsSectionStatus = "idle" | "loading" | "ready" | "error" | "unavailable";

export interface HonuaFeatureRecordsRelatedSection<T = Record<string, unknown>> {
  readonly id: number;
  readonly label: string;
  readonly status: HonuaFeatureRecordsSectionStatus;
  readonly page: number;
  readonly items: readonly HonuaTypedFeature<T>[];
  readonly fields: readonly HonuaFieldInfo[];
  readonly hasMore: boolean;
  readonly message?: string;
}

export interface HonuaFeatureRecordsAttachment {
  readonly info: AttachmentInfo;
  /** Added in this session, so it can be undone exactly. */
  readonly addedHere: boolean;
}

export interface HonuaFeatureRecordsAttachmentSection {
  readonly status: HonuaFeatureRecordsSectionStatus;
  readonly items: readonly HonuaFeatureRecordsAttachment[];
  readonly truncated: boolean;
  readonly message?: string;
  /** Why adding attachments is unavailable; absent when it is available. */
  readonly uploadUnavailable?: string;
}

export interface HonuaFeatureRecordsTransfer extends AttachmentTransferProgress {
  readonly name: string;
}

export interface HonuaFeatureRecordsSnapshot<T = Record<string, unknown>> {
  readonly target?: SourceQualifiedFeatureSelectionTarget;
  readonly related: readonly HonuaFeatureRecordsRelatedSection<T>[];
  readonly attachments: HonuaFeatureRecordsAttachmentSection;
  readonly transfer?: HonuaFeatureRecordsTransfer;
  readonly notice?: { readonly kind: "status" | "error"; readonly text: string };
}

export interface CreateHonuaFeatureRecordsOptions<T = Record<string, unknown>> {
  readonly source: Source<T>;
  readonly relationships?: readonly HonuaFeatureRecordsRelationship[];
  /** Records per related page, fetched from the server one page at a time. */
  readonly pageSize?: number;
  /** Required to add attachments: the size and type limits checked before anything is sent. */
  readonly limits?: AttachmentTransferLimits;
  /** A bounded attachment listing; defaults to `AttachmentApi.listPage` where the source has it. */
  readonly loadAttachmentPage?: (request: {
    readonly source: Source<T>;
    readonly target: SourceQualifiedFeatureSelectionTarget;
    readonly offset: number;
    readonly limit: number;
    readonly signal: AbortSignal;
  }) => Promise<HonuaFeatureInspectionBoundedPage<AttachmentInfo>>;
}

export interface HonuaFeatureRecordsController<T = Record<string, unknown>> {
  /** The source whose selected features the controller shows. */
  readonly sourceId: SourceId;
  readonly snapshot: HonuaFeatureRecordsSnapshot<T>;
  subscribe(listener: (snapshot: HonuaFeatureRecordsSnapshot<T>) => void): () => void;
  open(target: SourceQualifiedFeatureSelectionTarget | undefined): Promise<void>;
  showRelatedPage(relationshipId: number, page: number): Promise<void>;
  addAttachment(file: Blob & { readonly name?: string }): Promise<void>;
  cancelTransfer(): void;
  undoAttachment(attachmentId: FeatureId): Promise<void>;
  deleteAttachment(attachmentId: FeatureId): Promise<void>;
  dispose(): void;
}

const DEFAULT_PAGE_SIZE = 10;

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isAbort(error: unknown): boolean {
  return (
    (error instanceof Error && error.name === "AbortError") ||
    (isHonuaAttachmentTransferError(error) && error.reason === "aborted")
  );
}

function uploadUnavailable<T>(options: CreateHonuaFeatureRecordsOptions<T>): string | undefined {
  if (!options.source.capabilities.has("attachments")) return "This source does not support attachments.";
  if (!options.limits) return "Adding attachments needs size and type limits; none are configured.";
  return undefined;
}

class FeatureRecordsController<T> implements HonuaFeatureRecordsController<T> {
  readonly #options: CreateHonuaFeatureRecordsOptions<T>;
  readonly #pageSize: number;
  readonly #listeners = new Set<(snapshot: HonuaFeatureRecordsSnapshot<T>) => void>();
  #snapshot: HonuaFeatureRecordsSnapshot<T>;
  #selection: AbortController | undefined;
  #selectionGeneration = 0;
  /** The page request in flight per relationship; a newer page aborts the older one. */
  readonly #relatedRequests = new Map<number, AbortController>();
  #transfer: AbortController | undefined;

  public constructor(options: CreateHonuaFeatureRecordsOptions<T>) {
    this.#options = options;
    this.#pageSize = options.pageSize ?? DEFAULT_PAGE_SIZE;
    this.#snapshot = { related: [], attachments: this.#emptyAttachments("idle") };
  }

  public get sourceId(): SourceId {
    return this.#options.source.descriptor.id;
  }

  public get snapshot(): HonuaFeatureRecordsSnapshot<T> {
    return this.#snapshot;
  }

  public subscribe(listener: (snapshot: HonuaFeatureRecordsSnapshot<T>) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  public async open(target: SourceQualifiedFeatureSelectionTarget | undefined): Promise<void> {
    this.#selectionGeneration += 1;
    this.#selection?.abort();
    this.#transfer?.abort();
    if (!target || target.sourceId !== this.sourceId) {
      this.#publish({ related: [], attachments: this.#emptyAttachments("idle") });
      return;
    }
    const selection = new AbortController();
    this.#selection = selection;
    const definitions = this.#options.relationships ?? [];
    this.#publish({
      target,
      related: definitions.map((definition) => this.#relatedSection(definition, { status: "loading", page: 0 })),
      attachments: this.#emptyAttachments(this.#listsAttachments() ? "loading" : "unavailable"),
    });
    await Promise.all([
      ...definitions.map((definition) => this.#loadRelated(definition, 0, selection.signal)),
      this.#loadAttachments(target, selection.signal),
    ]);
  }

  public async showRelatedPage(relationshipId: number, page: number): Promise<void> {
    const definition = this.#options.relationships?.find((candidate) => candidate.id === relationshipId);
    if (!definition || !this.#snapshot.target || page < 0) return;
    await this.#loadRelated(definition, page, this.#selection?.signal ?? new AbortController().signal);
  }

  public async addAttachment(file: Blob & { readonly name?: string }): Promise<void> {
    const { target } = this.#snapshot;
    const limits = this.#options.limits;
    const refusal = uploadUnavailable(this.#options);
    if (!target || !limits || refusal) return this.#notice("error", refusal ?? "Select a feature first.");
    const name = file.name ?? "attachment";
    const transfer = this.#beginTransfer();
    try {
      const outcome = await uploadAttachment(
        this.#options.source,
        { parentId: target.id, attachment: file, name, ...(file.type ? { contentType: file.type } : {}) },
        { limits, signal: transfer.signal, onProgress: (progress) => this.#progress(name, progress) },
      );
      this.#added(outcome.attachmentId, { parentId: target.id, name, size: file.size });
    } catch (error) {
      this.#failTransfer(error, `${name} was not added`);
    }
  }

  public cancelTransfer(): void {
    this.#transfer?.abort();
  }

  public async undoAttachment(attachmentId: FeatureId): Promise<void> {
    const target = this.#snapshot.target;
    const entry = this.#findAttachment(attachmentId);
    if (!target || !entry?.addedHere) return this.#notice("error", "Only an attachment added here can be undone.");
    const generation = this.#selectionGeneration;
    const plan = planCompensatingEdit({ operation: "attachment-add", parentId: target.id, attachmentId });
    const receipt = await undoCommittedEdit(this.#options.source, plan);
    if (generation !== this.#selectionGeneration) return;
    if (receipt.status !== "undone") {
      return this.#notice(
        "error",
        `Undo of ${entry.info.name ?? attachmentId} ${receipt.status}; the attachment remains.`,
      );
    }
    this.#withoutAttachment(attachmentId, `Removed ${entry.info.name ?? attachmentId}; the add is undone.`);
  }

  public async deleteAttachment(attachmentId: FeatureId): Promise<void> {
    const target = this.#snapshot.target;
    const entry = this.#findAttachment(attachmentId);
    if (!target || !entry) return;
    const generation = this.#selectionGeneration;
    const name = entry.info.name ?? String(attachmentId);
    const transfer = this.#beginTransfer();
    const onProgress = (progress: AttachmentTransferProgress) => {
      if (generation === this.#selectionGeneration) this.#progress(name, progress);
    };
    try {
      const result = await deleteAttachments(
        this.#options.source,
        { parentId: target.id, attachmentIds: [attachmentId] },
        { signal: transfer.signal, onProgress },
      );
      if (generation !== this.#selectionGeneration) return;
      if (result.status !== "deleted") throw new Error("the server did not confirm the delete");
      this.#withoutAttachment(attachmentId, `Deleted ${name}.`);
    } catch (error) {
      if (generation !== this.#selectionGeneration) return;
      this.#failTransfer(error, `${name} was not deleted`);
    }
  }

  public dispose(): void {
    this.#selectionGeneration += 1;
    this.#selection?.abort();
    this.#transfer?.abort();
    this.#listeners.clear();
  }

  #listsAttachments(): boolean {
    return this.#options.loadAttachmentPage !== undefined || attachmentWindowLoader(this.#options.source) !== undefined;
  }

  #emptyAttachments(status: HonuaFeatureRecordsSectionStatus): HonuaFeatureRecordsAttachmentSection {
    const unavailable = uploadUnavailable(this.#options);
    return {
      status,
      items: [],
      truncated: false,
      ...(status === "unavailable"
        ? { message: "Existing attachments are not listed: no bounded attachment listing is configured." }
        : {}),
      ...(unavailable ? { uploadUnavailable: unavailable } : {}),
    };
  }

  #relatedSection(
    definition: HonuaFeatureRecordsRelationship,
    state: Partial<HonuaFeatureRecordsRelatedSection<T>> & { status: HonuaFeatureRecordsSectionStatus; page: number },
  ): HonuaFeatureRecordsRelatedSection<T> {
    return {
      id: definition.id,
      label: definition.label ?? `Related records ${definition.id}`,
      items: [],
      fields: [],
      hasMore: false,
      ...state,
    };
  }

  async #loadRelated(
    definition: HonuaFeatureRecordsRelationship,
    page: number,
    selectionSignal: AbortSignal,
  ): Promise<void> {
    const target = this.#snapshot.target;
    if (!target) return;
    this.#relatedRequests.get(definition.id)?.abort();
    const request = new AbortController();
    this.#relatedRequests.set(definition.id, request);
    const signal = AbortSignal.any([selectionSignal, request.signal]);
    this.#replaceRelated(this.#relatedSection(definition, { status: "loading", page }));
    try {
      const window = await loadRelatedRecordWindow({
        source: this.#options.source,
        target,
        relationship: definition,
        offset: page * this.#pageSize,
        limit: this.#pageSize,
        signal,
      });
      if (signal.aborted) return;
      this.#replaceRelated(
        this.#relatedSection(definition, {
          status: "ready",
          page,
          items: window.items,
          fields: window.fields ?? [],
          hasMore: window.truncated,
        }),
      );
    } catch (error) {
      if (signal.aborted || isAbort(error)) return;
      this.#replaceRelated(this.#relatedSection(definition, { status: "error", page, message: messageOf(error) }));
    }
  }

  async #loadAttachments(target: SourceQualifiedFeatureSelectionTarget, signal: AbortSignal): Promise<void> {
    const load = this.#options.loadAttachmentPage ?? attachmentWindowLoader(this.#options.source);
    if (!load) return;
    try {
      const page = await load({ source: this.#options.source, target, offset: 0, limit: this.#pageSize, signal });
      if (signal.aborted) return;
      const items = page.items.slice(0, this.#pageSize).map((info) => ({ info, addedHere: false }));
      const truncated = page.truncated === true || page.total > items.length;
      this.#publish({ ...this.#snapshot, attachments: { ...this.#emptyAttachments("ready"), items, truncated } });
    } catch (error) {
      if (signal.aborted || isAbort(error)) return;
      this.#publish({
        ...this.#snapshot,
        attachments: { ...this.#emptyAttachments("error"), message: messageOf(error) },
      });
    }
  }

  #replaceRelated(section: HonuaFeatureRecordsRelatedSection<T>): void {
    const related = this.#snapshot.related.map((candidate) => (candidate.id === section.id ? section : candidate));
    this.#publish({ ...this.#snapshot, related });
  }

  #findAttachment(attachmentId: FeatureId): HonuaFeatureRecordsAttachment | undefined {
    return this.#snapshot.attachments.items.find((item) => String(item.info.id) === String(attachmentId));
  }

  #withoutAttachment(attachmentId: FeatureId, text: string): void {
    const { transfer: _finished, ...rest } = this.#snapshot;
    const items = rest.attachments.items.filter((item) => String(item.info.id) !== String(attachmentId));
    this.#publish({ ...rest, attachments: { ...rest.attachments, items }, notice: { kind: "status", text } });
  }

  /** List an accepted upload; one the server gave no id for is reported, since it cannot be undone. */
  #added(
    attachmentId: FeatureId | undefined,
    file: { readonly parentId: FeatureId; readonly name: string; readonly size: number },
  ): void {
    const { transfer: _finished, ...rest } = this.#snapshot;
    const unlisted =
      attachmentId === undefined
        ? `Added ${file.name}; the server returned no id to undo it by.`
        : String(rest.target?.id) !== String(file.parentId)
          ? `Added ${file.name} to feature ${String(file.parentId)}, which is no longer selected.`
          : undefined;
    if (attachmentId === undefined || unlisted) {
      this.#publish({ ...rest, notice: { kind: "status", text: unlisted ?? "" } });
      return;
    }
    const info = { id: attachmentId, ...file };
    const items = [{ info, addedHere: true }, ...rest.attachments.items];
    this.#publish({
      ...rest,
      attachments: { ...rest.attachments, items },
      notice: { kind: "status", text: `Added ${file.name}.` },
    });
  }

  #beginTransfer(): AbortController {
    this.#transfer?.abort();
    const transfer = new AbortController();
    this.#transfer = transfer;
    return transfer;
  }

  #progress(name: string, progress: AttachmentTransferProgress): void {
    this.#publish({ ...this.#snapshot, transfer: { ...progress, name } });
  }

  #failTransfer(error: unknown, what: string): void {
    const reason = isAbort(error) ? "cancelled" : messageOf(error);
    const { transfer: _finished, ...rest } = this.#snapshot;
    this.#publish({ ...rest, notice: { kind: "error", text: `${what}: ${reason}.` } });
  }

  #notice(kind: "status" | "error", text: string): void {
    this.#publish({ ...this.#snapshot, notice: { kind, text } });
  }

  #publish(snapshot: HonuaFeatureRecordsSnapshot<T>): void {
    this.#snapshot = snapshot;
    for (const listener of this.#listeners) listener(snapshot);
  }
}

/** Related records and attachment editing for one source's selected feature. */
export function createHonuaFeatureRecords<T = Record<string, unknown>>(
  options: CreateHonuaFeatureRecordsOptions<T>,
): HonuaFeatureRecordsController<T> {
  return new FeatureRecordsController(options);
}
