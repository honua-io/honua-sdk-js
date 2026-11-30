/**
 * `@honua/app-platform/app-controller` — renderer-neutral application controller.
 *
 * HonuaController composes map document runtime, generated-app runtime, and
 * ExplorationContext primitives into one typed API for viewport, selection,
 * visibility, temporary overlays, annotations, snapshots, and events.
 * HonuaWorkbench adds the embedded-authoring surfaces over one controller:
 * tools, panels, actions, authored elements, comments, shared filters, and a
 * draft document saved and reopened through host persistence hooks.
 *
 * @experimental This entrypoint is not yet covered by the SDK's semver contract
 *   — the surface may change in any minor release prior to `1.0.0`.
 * @module
 */

export {
  HONUA_CONTROLLER_SNAPSHOT_VERSION,
  HonuaController,
  HonuaControllerError,
  createHonuaController,
} from "./controller.js";
export type {
  HonuaAnnotationStyle,
  HonuaBounds,
  HonuaControllerAdapter,
  HonuaControllerAdapterSubscription,
  HonuaControllerErrorCode,
  HonuaControllerEvent,
  HonuaControllerEventBase,
  HonuaControllerEventFor,
  HonuaControllerEventListener,
  HonuaControllerEventSource,
  HonuaControllerEventType,
  HonuaControllerIdleEvent,
  HonuaControllerLayerSourceChangeEvent,
  HonuaControllerOptions,
  HonuaControllerRuntime,
  HonuaControllerRuntimeLike,
  HonuaControllerSelectionChangeEvent,
  HonuaControllerSnapshot,
  HonuaControllerViewportEvent,
  HonuaControllerVisibilityChangeEvent,
  HonuaCoordinate,
  HonuaFitBoundsOptions,
  HonuaGeneratedAppRuntimeLike,
  HonuaGeoJson,
  HonuaGeoJsonFeature,
  HonuaGeoJsonFeatureCollection,
  HonuaGeoJsonGeometry,
  HonuaLayerSourceMutation,
  HonuaLayerSourceMutationAction,
  HonuaLayerSourcePersistenceHooks,
  HonuaLayerSourcePersistenceOptions,
  HonuaLayerSourcePersistenceOutcome,
  HonuaLayerSourcePersistencePayload,
  HonuaLayerSourcePersistenceResult,
  HonuaOverlayStyle,
  HonuaTemporaryAnnotation,
  HonuaTemporaryAnnotationInput,
  HonuaTemporaryOverlay,
  HonuaTemporaryOverlayInput,
  HonuaViewport,
  HonuaViewportOptions,
  HonuaVisibilityChangeSet,
  HonuaVisibilitySnapshot,
  HonuaVisibilityTarget,
  HonuaVisibilityTargetInput,
  HonuaVisibilityTargetKind,
  HonuaVisibilityUpdate,
} from "./controller.js";

export { createExplorationHostController } from "./exploration-host.js";
export type { HonuaExplorationHostControllerOptions, HonuaExplorationHostLike } from "./exploration-host.js";
export {
  HONUA_CONTROLLER_MUTATION_CLASSES,
  HONUA_WORKBENCH_MUTATION_CLASSES,
} from "./mutation-classes.js";
export type { HonuaControllerMutation, HonuaMutationClass, HonuaWorkbenchMutation } from "./mutation-classes.js";
export { HonuaWorkbench, createHonuaWorkbench } from "./workbench.js";
export type { HonuaWorkbenchOptions } from "./workbench.js";
export { HONUA_WORKBENCH_DOCUMENT_FORMAT_V1, HONUA_WORKBENCH_ELEMENT_SOURCE_ID } from "./workbench-types.js";
export type {
  HonuaWorkbenchActionContext,
  HonuaWorkbenchActionDefinition,
  HonuaWorkbenchActionOutcome,
  HonuaWorkbenchActionRunEvent,
  HonuaWorkbenchActionStatus,
  HonuaWorkbenchComment,
  HonuaWorkbenchCommentChangeEvent,
  HonuaWorkbenchCommentInput,
  HonuaWorkbenchDocument,
  HonuaWorkbenchDraftStyle,
  HonuaWorkbenchElement,
  HonuaWorkbenchElementChangeEvent,
  HonuaWorkbenchElementInput,
  HonuaWorkbenchEvent,
  HonuaWorkbenchEventFor,
  HonuaWorkbenchEventType,
  HonuaWorkbenchFilterChangeEvent,
  HonuaWorkbenchPanelChangeEvent,
  HonuaWorkbenchPanelDefinition,
  HonuaWorkbenchPanelPlacement,
  HonuaWorkbenchPanelState,
  HonuaWorkbenchPersistence,
  HonuaWorkbenchPersistenceEvent,
  HonuaWorkbenchPersistenceResult,
  HonuaWorkbenchPublicationResult,
  HonuaWorkbenchPublicationStatus,
  HonuaWorkbenchSaveOutcome,
  HonuaWorkbenchToolChangeEvent,
  HonuaWorkbenchToolDefinition,
  HonuaWorkbenchToolKind,
  HonuaWorkbenchVersion,
} from "./workbench-types.js";
