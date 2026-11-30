/**
 * Types for {@link HonuaWorkbench}: tools, panels, actions, authored
 * elements, comments, filters, the draft document and its persistence hooks,
 * and the typed events.
 *
 * @module
 */
import type { FilterClause } from "../exploration/index.js";
import type { RuntimeLayerSpecification } from "../runtime/index.js";
import type {
  HonuaControllerSnapshot,
  HonuaCoordinate,
  HonuaGeoJsonGeometry,
  HonuaOverlayStyle,
} from "./controller.js";
import type { HonuaMutationClass } from "./mutation-classes.js";

export const HONUA_WORKBENCH_DOCUMENT_FORMAT_V1 = "honua_workbench_document.v1" as const;

/** The exploration source id authored elements are selected under, so selection stays in the one shared state. */
export const HONUA_WORKBENCH_ELEMENT_SOURCE_ID = "honua-workbench-elements" as const;

export type HonuaWorkbenchToolKind =
  | "select"
  | "draw-point"
  | "draw-line"
  | "draw-polygon"
  | "comment"
  | "measure"
  | "custom";

export interface HonuaWorkbenchToolDefinition {
  readonly id: string;
  readonly label: string;
  readonly kind: HonuaWorkbenchToolKind;
  readonly description?: string;
}

export type HonuaWorkbenchPanelPlacement = "start" | "end" | "bottom" | "floating";

export interface HonuaWorkbenchPanelDefinition {
  readonly id: string;
  readonly title: string;
  readonly placement: HonuaWorkbenchPanelPlacement;
  /** @default false */
  readonly initiallyOpen?: boolean;
}

export interface HonuaWorkbenchPanelState extends HonuaWorkbenchPanelDefinition {
  readonly open: boolean;
}

/** What an action handler may use: the workbench itself and the caller's input. */
export interface HonuaWorkbenchActionContext<TInput = unknown> {
  readonly input: TInput;
  readonly workbench: HonuaWorkbenchLike;
}

export interface HonuaWorkbenchActionDefinition<TInput = unknown, TResult = unknown> {
  readonly id: string;
  readonly label: string;
  /** How long the action's effect lasts. A `published` action needs the publish hook. */
  readonly mutationClass: HonuaMutationClass;
  run(context: HonuaWorkbenchActionContext<TInput>): TResult | Promise<TResult>;
}

export type HonuaWorkbenchActionStatus = "completed" | "failed" | "refused";

export interface HonuaWorkbenchActionOutcome<TResult = unknown> {
  readonly actionId: string;
  readonly mutationClass: HonuaMutationClass;
  readonly status: HonuaWorkbenchActionStatus;
  readonly result?: TResult;
  readonly errorMessage?: string;
}

/** An authored map element: a geometry the user drew, with its own style. Part of the draft. */
export interface HonuaWorkbenchElement {
  readonly id: string;
  readonly geometry: HonuaGeoJsonGeometry;
  readonly properties?: Readonly<Record<string, unknown>>;
  readonly style?: HonuaOverlayStyle;
}

export type HonuaWorkbenchElementInput = Omit<HonuaWorkbenchElement, "id"> & { readonly id?: string };

/** A comment on an element or a feature. Stored in the draft until a collaboration server carries it. */
export interface HonuaWorkbenchComment {
  readonly id: string;
  readonly targetId: string;
  readonly text: string;
  readonly coordinate?: HonuaCoordinate;
}

export type HonuaWorkbenchCommentInput = Omit<HonuaWorkbenchComment, "id"> & { readonly id?: string };

/** The draft a workbench saves and reopens. It carries no actor, tenant or authorization: those are the server's. */
export interface HonuaWorkbenchDocument {
  readonly format: typeof HONUA_WORKBENCH_DOCUMENT_FORMAT_V1;
  readonly controller: HonuaControllerSnapshot;
  readonly elements: ReadonlyArray<HonuaWorkbenchElement>;
  readonly comments: ReadonlyArray<HonuaWorkbenchComment>;
  /** Layers the draft changed, as they stand at save time. */
  readonly layers: ReadonlyArray<RuntimeLayerSpecification>;
  readonly activeToolId?: string;
  readonly openPanelIds: ReadonlyArray<string>;
}

export interface HonuaWorkbenchVersion {
  readonly version?: string;
  readonly concurrencyToken?: string;
}

/** What a persistence hook answers. `conflict: true` means another writer saved first. */
export interface HonuaWorkbenchPersistenceResult extends HonuaWorkbenchVersion {
  readonly conflict?: boolean;
  readonly detail?: unknown;
}

export type HonuaWorkbenchPublicationStatus = "proposed" | "conflict" | "refused";

export interface HonuaWorkbenchPublicationResult extends HonuaWorkbenchVersion {
  readonly status: HonuaWorkbenchPublicationStatus;
  readonly detail?: unknown;
}

/**
 * The host's boundary to storage. `saveDraft` keeps a draft; `proposePublication`
 * hands the server a proposal, which the server authorizes and a person approves.
 */
export interface HonuaWorkbenchPersistence {
  saveDraft?(
    document: HonuaWorkbenchDocument,
    base: HonuaWorkbenchVersion,
  ): HonuaWorkbenchPersistenceResult | Promise<HonuaWorkbenchPersistenceResult>;
  proposePublication?(
    document: HonuaWorkbenchDocument,
    base: HonuaWorkbenchVersion,
  ): HonuaWorkbenchPublicationResult | Promise<HonuaWorkbenchPublicationResult>;
}

export interface HonuaWorkbenchSaveOutcome extends HonuaWorkbenchVersion {
  readonly saved: boolean;
  readonly conflict: boolean;
  readonly detail?: unknown;
}

interface HonuaWorkbenchEventBase {
  readonly mutationClass: HonuaMutationClass;
}

export interface HonuaWorkbenchToolChangeEvent extends HonuaWorkbenchEventBase {
  readonly type: "tool-change";
  readonly activeToolId: string | undefined;
  readonly previousToolId: string | undefined;
}

export interface HonuaWorkbenchPanelChangeEvent extends HonuaWorkbenchEventBase {
  readonly type: "panel-change";
  readonly panelId: string;
  readonly open: boolean;
}

export interface HonuaWorkbenchActionRunEvent extends HonuaWorkbenchEventBase {
  readonly type: "action-run";
  readonly outcome: HonuaWorkbenchActionOutcome;
}

export interface HonuaWorkbenchElementChangeEvent extends HonuaWorkbenchEventBase {
  readonly type: "element-change";
  readonly action: "added" | "updated" | "removed" | "restored";
  readonly elementId?: string;
  readonly elements: ReadonlyArray<HonuaWorkbenchElement>;
}

export interface HonuaWorkbenchCommentChangeEvent extends HonuaWorkbenchEventBase {
  readonly type: "comment-change";
  readonly action: "added" | "removed" | "restored";
  readonly commentId?: string;
  readonly comments: ReadonlyArray<HonuaWorkbenchComment>;
}

export interface HonuaWorkbenchFilterChangeEvent extends HonuaWorkbenchEventBase {
  readonly type: "filter-change";
  readonly filters: Readonly<Record<string, FilterClause>>;
  /** Ids of the clauses that carry a filter expression rather than one field comparison. */
  readonly expressionClauseIds: ReadonlyArray<string>;
}

export interface HonuaWorkbenchPersistenceEvent extends HonuaWorkbenchEventBase {
  readonly type: "draft-saved" | "draft-conflict" | "draft-opened" | "publication-proposed";
  readonly version?: string;
  readonly detail?: unknown;
}

export type HonuaWorkbenchEvent =
  | HonuaWorkbenchToolChangeEvent
  | HonuaWorkbenchPanelChangeEvent
  | HonuaWorkbenchActionRunEvent
  | HonuaWorkbenchElementChangeEvent
  | HonuaWorkbenchCommentChangeEvent
  | HonuaWorkbenchFilterChangeEvent
  | HonuaWorkbenchPersistenceEvent;

export type HonuaWorkbenchEventType = HonuaWorkbenchEvent["type"];

export type HonuaWorkbenchEventFor<TType extends HonuaWorkbenchEventType> = HonuaWorkbenchEvent extends infer TEvent
  ? TEvent extends { readonly type: infer TEventType }
    ? TType extends TEventType
      ? TEvent
      : never
    : never
  : never;

/** The workbench surface an action handler sees. */
export interface HonuaWorkbenchLike {
  getElements(): ReadonlyArray<HonuaWorkbenchElement>;
  getComments(): ReadonlyArray<HonuaWorkbenchComment>;
  getFilters(): Readonly<Record<string, FilterClause>>;
  getActiveTool(): HonuaWorkbenchToolDefinition | undefined;
}
