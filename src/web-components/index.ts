/**
 * Framework-neutral Honua custom elements.
 *
 * Importing this module registers the shipped custom elements when a browser
 * `customElements` registry is present. Node imports are safe; call
 * `defineHonuaWebComponents()` explicitly when using a scoped registry.
 *
 * The `<honua-measure-control>` and `<honua-sketch-control>` elements need a
 * drawing backend to be interactive. The SDK does not bundle one (no hard
 * dependency on maplibre-gl-draw or similar); instead, supply a
 * {@link HonuaMeasureProvider} via `measurementGeometry` and/or a
 * {@link HonuaSketchProvider} via `sketchGeometry` to
 * `createHonuaWebComponentController`. Without a provider both controls render
 * disabled by design with a "configure a provider" affordance.
 *
 * The survival-tier widget set (issue #493) — `<honua-legend>`,
 * `<honua-layer-list>` (visibility / opacity / reorder), `<honua-search>`
 * (geocoding-provider-aware), and `<honua-measurement>` (self-contained
 * distance/area drawing on the map's pointer events, computed with
 * `@honua/geometry` ops) — needs no external drawing provider.
 *
 * `<honua-legend>` and `<honua-layer-list>` are also each contested by the
 * `controls` kit's own framework-free implementation. This kit's classes are
 * both tags' canonical/default registrant: importing `./web-components` —
 * alone, or alongside `@honua/app-platform/controls` in either order — always
 * registers these tags with the classes exported here (issue #679; see
 * `./catalog.js` for the full ownership record and `./registry.js` for the
 * catalog-id-addressable registration APIs re-exported below).
 *
 * @experimental This entrypoint is not yet covered by the SDK's semver contract
 *   — the surface may change in any minor release prior to `1.0.0`.
 * @module
 */

import { defineHonuaWebComponents } from "./elements.js";

// The blanket auto-registration side effect lives here, not in `./elements.js`
// (issue #679 PR review): `./elements.js` must stay side-effect-free on
// import so `../controls/registry.js` can dynamically `import()` it to
// register one tag without also claiming every tag the kit owns. This is
// every existing `@honua/app-platform/web-components` consumer's actual entry
// point, so the observable behavior — importing this module registers the kit's
// tags when a `customElements` registry is present — is unchanged.
defineHonuaWebComponents();

// Supported application shell (issue #1297).
export {
  HONUA_APPLICATION_COMPONENT_CONVENTIONS,
  HONUA_APPLICATION_CONTEXT_VERSION,
  createHonuaApplicationContext,
  mountHonuaApplication,
  presentHonuaApplicationStatus,
  registerHonuaApplicationComponents,
} from "./application-context.js";
export type {
  CreateHonuaApplicationContextOptions,
  HonuaApplicationAuthorization,
  HonuaApplicationBinding,
  HonuaApplicationContext,
  HonuaApplicationContextChangeEvent,
  HonuaApplicationContextChangedKey,
  HonuaApplicationContextParticipant,
  HonuaApplicationContextSnapshot,
  HonuaApplicationContextUpdate,
  HonuaApplicationDiagnostic,
  HonuaApplicationDiagnosticSeverity,
  HonuaApplicationDirection,
  HonuaApplicationFreshness,
  HonuaApplicationLocalePack,
  HonuaApplicationRealtimeDelta,
  HonuaApplicationStatus,
  HonuaApplicationStatusPresentation,
  HonuaApplicationThemeTokens,
  HonuaApplicationTimeState,
  HonuaMountedApplication,
  MountHonuaApplicationOptions,
} from "./application-context.js";
export { adoptHonuaSdkSource } from "./sdk-source.js";
export type { HonuaSdkSource } from "./sdk-source.js";

// Supported feature inspection workflow (issue #1298).
export {
  HonuaFeatureInspectionElement,
  createHonuaFeatureInspection,
  createHonuaFeatureInspectionFromApplicationContext,
  defineHonuaFeatureInspection,
  formatHonuaInspectionValue,
  sanitizeHonuaInspectionHref,
  sanitizeHonuaInspectionRichText,
} from "./feature-inspection.js";
export type {
  CreateHonuaFeatureInspectionFromApplicationContextOptions,
  CreateHonuaFeatureInspectionOptions,
  HonuaFeatureInspectionAttachment,
  HonuaFeatureInspectionAttachmentPageRequest,
  HonuaFeatureInspectionBoundedPage,
  HonuaFeatureInspectionBudgets,
  HonuaFeatureInspectionCandidate,
  HonuaFeatureInspectionController,
  HonuaFeatureInspectionDiagnostic,
  HonuaFeatureInspectionDiagnosticCode,
  HonuaFeatureInspectionExternalLinkDefinition,
  HonuaFeatureInspectionFeature,
  HonuaFeatureInspectionField,
  HonuaFeatureInspectionLink,
  HonuaFeatureInspectionMessages,
  HonuaFeatureInspectionOrigin,
  HonuaFeatureInspectionPage,
  HonuaFeatureInspectionPresentation,
  HonuaFeatureInspectionRealtimeUpdate,
  HonuaFeatureInspectionRelationship,
  HonuaFeatureInspectionRelationshipDefinition,
  HonuaFeatureInspectionRelationshipPageRequest,
  HonuaFeatureInspectionRelationshipPageResult,
  HonuaFeatureInspectionSearchResult,
  HonuaFeatureInspectionSearchState,
  HonuaFeatureInspectionSelectionAdapter,
  HonuaFeatureInspectionSnapshot,
  HonuaFeatureInspectionStatus,
} from "./feature-inspection.js";

export {
  HonuaInMemoryWebComponentController,
  createHonuaWebComponentController,
  createHonuaWebComponentControllerFromRuntime,
  layersFromMapDocument,
  legendFromMapDocument,
} from "./controller.js";

export {
  HONUA_COMPONENT_CATALOG,
  describeDeprecatedComponentImport,
  getCanonicalComponentCatalogEntry,
  getComponentCatalogEntriesForTag,
  getComponentCatalogEntry,
  listComponentCatalogEntries,
  listDeprecatedComponentImports,
} from "../controls/catalog.js";
export type {
  HonuaComponentCatalogEntry,
  HonuaComponentSource,
  HonuaComponentSupportTier,
  HonuaDeprecatedComponentDiagnostic,
} from "../controls/catalog.js";
export {
  HonuaComponentCatalogError,
  createComponentRegistry,
  registerAllComponents,
  registerComponent,
  registerComponents,
} from "../controls/registry.js";
export type {
  HonuaComponentCatalogId,
  HonuaComponentRegistrationOptions,
  HonuaComponentRegistry,
} from "../controls/registry.js";

export {
  HonuaActionPanelElement,
  HonuaBasemapControlElement,
  HonuaBookmarksElement,
  HonuaBoxSelectElement,
  HonuaChartElement,
  HonuaEditorElement,
  HonuaFeatureTableElement,
  HonuaLayerListElement,
  HonuaLegendElement,
  HonuaLocateControlElement,
  HonuaMapElement,
  HonuaMapStatusElement,
  HonuaMeasureControlElement,
  HonuaOverviewMapElement,
  HonuaPrintExportElement,
  HonuaSearchElement,
  HonuaSketchControlElement,
  HonuaSplitMapElement,
  HonuaZoomSliderElement,
  defineHonuaWebComponent,
  defineHonuaWebComponents,
  honuaExportKindFromFormat,
  registerHonuaWebComponents,
} from "./elements.js";
export type {
  HonuaBoxCancelDetail,
  HonuaBoxSelectMessages,
  HonuaMapBounds,
  HonuaMapCameraTarget,
  HonuaMapContextMenuDetail,
  HonuaMapFitBoundsOptions,
  HonuaMapFlyToOptions,
  HonuaMapMoveDetail,
  HonuaOverviewMapMessages,
  HonuaOverviewMapTarget,
  HonuaOverviewNavigateDetail,
  HonuaOverviewToggleDetail,
  HonuaSplitMapMessages,
  HonuaSplitMapOrientation,
  HonuaSplitSyncChangeDetail,
  HonuaZoomChangeDetail,
  HonuaZoomSliderMap,
  HonuaZoomSliderMessages,
  HonuaZoomSliderOrientation,
  OverviewMapBounds,
  RegisterHonuaWebComponentsOptions,
} from "./elements.js";
export {
  HonuaAttributionElement,
  HonuaCompassElement,
  HonuaFullscreenElement,
  HonuaHomeElement,
  HonuaScaleBarElement,
  HonuaZoomElement,
} from "./map-chrome.js";
export {
  HonuaAttachmentsElement,
  HonuaDirectionsElement,
  HonuaFeaturePagerElement,
  HonuaScaleRangeElement,
} from "./widget-shell.js";
export { HonuaIndicatorElement, indicatorState, indicatorValue } from "./indicator.js";
export { POLITE_ANNOUNCEMENT_INTERVAL_MS } from "./polite-announcer.js";
export type {
  HonuaIndicatorArtifact,
  HonuaIndicatorMessages,
  HonuaIndicatorSnapshot,
  HonuaIndicatorState,
  HonuaIndicatorStatistic,
  HonuaIndicatorStatisticSource,
} from "./indicator.js";
export { bindHonuaChartToStatistic } from "./chart-statistic.js";
export type {
  HonuaChartStatisticOptions,
  HonuaChartStatisticSource,
  HonuaChartStatisticTarget,
} from "./chart-statistic.js";
export { PANEL_BATCH_ARTIFACT_ID, panelSelectionFilterId } from "./panel-statistics.js";
export type { HonuaPanelStatisticLease, HonuaPanelStatisticSource } from "./panel-statistics.js";
export { HonuaNearbyElement } from "./nearby.js";
export {
  HONUA_CHART_SELECT_EVENT,
  chartSelectionAt,
  chartSelectionFilterClause,
} from "./chart-selection.js";
export type { HonuaChartBin, HonuaChartSelectDetail, HonuaChartSelection } from "./chart-selection.js";
export { HonuaExplorationElement } from "./exploration-element.js";
export { HONUA_EXPLORATION_CONTROL_ADAPTERS, timeWindowFilterClause } from "./exploration-adapters.js";
export type {
  HonuaExplorationBindingScope,
  HonuaExplorationControlAdapter,
  HonuaExplorationRelease,
} from "./exploration-adapters.js";
export {
  HONUA_MAP_FILTER_GAPS_EVENT,
  type HonuaMapFilterGapsDetail,
  explorationLayerFilter,
  linkControllerToExploration,
} from "./exploration-controller-link.js";
export { originFromEvent } from "./nearby-origin.js";
export type {
  HonuaNearbyChangeDetail,
  HonuaNearbyDirectionsTarget,
  HonuaNearbyMessages,
  HonuaNearbyOriginEvent,
  HonuaNearbySelectDetail,
  HonuaNearbyStatus,
} from "./nearby.js";
export { findNearbyFeatures, isNearbyOrigin } from "./nearby-search.js";
export { HonuaSunStudyElement } from "./sun-study.js";
export type { HonuaSunChangeDetail, HonuaSunStudyMessages } from "./sun-study.js";
export { HonuaSceneBookmarksElement, sceneBookmarkId } from "./scene-bookmarks.js";
export type {
  HonuaSceneBookmarksAction,
  HonuaSceneBookmarksChangeDetail,
  HonuaSceneBookmarksMessages,
} from "./scene-bookmarks.js";
export { HonuaSceneMeasurementElement, pickSceneViewCentre } from "./scene-measurement.js";
export type {
  HonuaSceneMeasurementChangeDetail,
  HonuaSceneMeasurementMessages,
  SceneAreaProblem,
  SceneMeasurementMode,
  SceneMeasurementViewer,
} from "./scene-measurement.js";
export type {
  FindNearbyFeaturesOptions,
  HonuaNearbyLayer,
  HonuaNearbyLayerResult,
  HonuaNearbyOrigin,
  HonuaNearbyRanking,
  HonuaNearbyResult,
} from "./nearby-search.js";
export type { HonuaPanelOverlayMap } from "./panel-overlay.js";
export { HonuaAddDataElement } from "./add-data.js";
export type {
  HonuaAddDataChangeDetail,
  HonuaAddDataMessages,
  HonuaAddDataStatus,
  HonuaSessionLayer,
} from "./add-data.js";
export { readSessionDataFile, readSessionDataUrl, sessionDataFormat } from "./session-data.js";
export { DEFAULT_SESSION_DATA_LIMITS, HonuaSessionDataError } from "./session-data-types.js";
export type {
  HonuaGeoparquetSessionReader,
  HonuaSessionData,
  HonuaSessionDataErrorCode,
  HonuaSessionDataFormat,
  HonuaSessionDataLimits,
  HonuaSessionFeature,
  HonuaSessionFeatureCollection,
  HonuaSessionFile,
  ReadSessionDataOptions,
} from "./session-data-types.js";
export { parseCsvFeatures } from "./session-data-csv.js";
export { parseGeoJsonFeatures } from "./session-data-geojson.js";
export type { HonuaFeatureTableConflictDetail } from "./elements.js";

export { HonuaMeasurementElement, defineHonuaMeasurement } from "./measurement.js";
export {
  convertArea,
  convertDistance,
  formatAreaValue,
  formatDistanceValue,
  planarArea,
  planarLength,
} from "./measurement-units.js";

// ── locate control position helpers ───────────────────────────────────────
export {
  type HonuaDistanceRankedFeature,
  type HonuaLocateFailureReason,
  type HonuaLocatePosition,
  type HonuaLocatePositionDetail,
  sortFeaturesByDistance,
} from "./locate-position.js";
export type { HonuaOverlayMap } from "./map-overlay.js";

// ── time slider over the temporal playback controller (issue #959) ───────
export { HonuaTimeSliderElement, defineHonuaTimeSlider } from "./time-slider.js";
export type {
  HonuaTimeHistogramChangeDetail,
  HonuaTimeSliderHistogramBin,
  HonuaTimeSliderHistogramCounter,
} from "./time-slider-histogram.js";
export type { HonuaTimeSliderWindowPreset } from "./time-slider-presets.js";

// ── secure export contract (issue #683) ──────────────────────────────────
export {
  HONUA_EXPORT_KINDS,
  HonuaExportError,
  approximateHonuaScaleLabel,
  assertHonuaExportProvenanceComplete,
  assertHonuaExportReady,
  buildHonuaExportProvenance,
  createBrowserPrintExportAdapter,
  createHonuaExportAdapter,
  runHonuaExport,
} from "./export.js";
export type {
  BuildHonuaExportProvenanceOptions,
  CreateHonuaExportAdapterOptions,
  HonuaExportAdapter,
  HonuaExportCapabilities,
  HonuaExportContext,
  HonuaExportKind,
  HonuaExportOwnership,
  HonuaExportPayload,
  HonuaExportProvenance,
  HonuaExportRequest,
  HonuaExportResult,
  HonuaExportStatus,
  HonuaPrintWindowLike,
  HonuaSnapshotCanvasLike,
  HonuaSnapshotSource,
} from "./export.js";
export {
  HONUA_EXPORT_REDACTED,
  HONUA_EXPORT_STATE_SCHEMA,
  HonuaExportSafetyError,
  assertCredentialFreeExportBytes,
  assertCredentialFreeExportText,
  containsCredentialMaterial,
  extractPrintableRuns,
  isSensitiveExportKey,
  projectExportEndpoint,
  redactHonuaExportText,
  sanitizeHonuaExportFilename,
  sanitizeHonuaExportHeaders,
  sanitizeHonuaExportState,
} from "./export-redaction.js";
export type {
  HonuaExportEndpointProjection,
  HonuaExportRedaction,
  HonuaExportRedactionReason,
  HonuaExportStateSanitizationResult,
  HonuaSanitizedExportFilter,
  HonuaSanitizedExportLayer,
  HonuaSanitizedExportLegendItem,
  HonuaSanitizedExportSelection,
  HonuaSanitizedExportSource,
  HonuaSanitizedExportState,
  SanitizeHonuaExportFilenameOptions,
  SanitizeHonuaExportStateOptions,
} from "./export-redaction.js";

// ── production qualification matrix (issue #683) ─────────────────────────
export {
  HONUA_COMPONENT_QUALIFICATION_DATA_VERSION,
  HONUA_COMPONENT_QUALIFICATION_GATES,
  HONUA_COMPONENT_QUALIFICATION_STATUSES,
  describeComponentQualificationGate,
  getComponentQualification,
  isComponentProductionQualified,
  listOpenQualificationGates,
  listComponentQualifications,
  summarizeComponentQualification,
} from "../controls/qualification.js";
export type {
  HonuaComponentQualification,
  HonuaComponentQualificationGate,
  HonuaComponentQualificationGateId,
  HonuaComponentQualificationRequirement,
  HonuaComponentQualificationStatus,
  HonuaComponentQualificationSummary,
  HonuaComponentQualificationCell,
} from "../controls/qualification.js";

// Bounded production feature table (issue #681).
export {
  DEFAULT_FEATURE_TABLE_BUDGETS,
  createHonuaFeatureTable,
  describeFeatureTableCount,
  explorationClauseToFilterClause,
  filterClauseToExplorationClause,
  featureTableAriaRowCount,
  featureTableAriaSort,
  featureTableColumnWindow,
  featureTablePageCacheKey,
  featureTableRowKey,
  featureTableWindow,
  featureTableWorkByTier,
  formatFeatureTableCell,
  linkFeatureTableToExploration,
} from "./feature-table-engine.js";
export type {
  CreateHonuaFeatureTableOptions,
  HonuaFeatureTable,
  HonuaFeatureTableBudgetKind,
  HonuaFeatureTableBudgetLedger,
  HonuaFeatureTableBudgets,
  HonuaFeatureTableColumn,
  HonuaFeatureTableColumnScrollMetrics,
  HonuaFeatureTableColumnWindow,
  HonuaFeatureTableColumnType,
  HonuaFeatureTableConflict,
  HonuaFeatureTableConflictCode,
  HonuaFeatureTableCount,
  HonuaFeatureTableCountEvidence,
  HonuaFeatureTableExport,
  HonuaFeatureTableExportAuthorization,
  HonuaFeatureTableExportAuthorizationContext,
  HonuaFeatureTableExportProvenance,
  HonuaFeatureTableExportRequest,
  HonuaFeatureTableFocus,
  HonuaFeatureTableFocusMove,
  HonuaFeatureTableReveal,
  HonuaFeatureTablePageIdentity,
  HonuaFeatureTablePaging,
  HonuaFeatureTablePagingMode,
  HonuaFeatureTablePlanner,
  HonuaFeatureTableQueryEvidence,
  HonuaFeatureTableQuerySource,
  HonuaFeatureTableRealtimeDiff,
  HonuaFeatureTableRealtimeOutcome,
  HonuaFeatureTableResolvedColumn,
  HonuaFeatureTableRow,
  HonuaFeatureTableRowKey,
  HonuaFeatureTableScrollMetrics,
  HonuaFeatureTableSnapshot,
  HonuaFeatureTableState,
  HonuaFeatureTableSecureExport,
  HonuaFeatureTableSecureExportAdapter,
  HonuaFeatureTableSecureExportRequest,
  HonuaFeatureTableAggregation,
  HonuaFeatureTableViewportMode,
  HonuaFeatureTableWindow,
  HonuaFeatureTableWorkConcern,
  HonuaFeatureTableWorkItem,
  HonuaFeatureTableWorkTier,
  LinkFeatureTableToExplorationOptions,
} from "./feature-table-engine.js";
export {
  describeFeatureTableState,
  featureTableFocusMoveForKey,
  featureTableGridHtml,
  featureTableGridStyles,
  featureTableWorkBadges,
  featureTableViewModel,
  legacyFeatureTableViewModel,
} from "./feature-table-view.js";
export type {
  HonuaFeatureTableMessages,
  HonuaFeatureTableColumnControl,
  HonuaFeatureTableViewModel,
  HonuaFeatureTableViewRow,
  HonuaFeatureTableWorkBadge,
} from "./feature-table-view.js";

// ── production-tier feature editor (issue #680) ──────────────────────────
export { HonuaFeatureEditorElement, defineHonuaFeatureEditor } from "./feature-editor.js";
export type {
  HonuaFeatureEditorFieldPresentation,
  HonuaFeatureEditChangeDetail,
  HonuaFeatureEditCommitDetail,
  HonuaFeatureEditOfflineConflictDetail,
} from "./feature-editor.js";
export { HonuaFeatureEditorWorkflow, createFeatureEditorWorkflow } from "./feature-editor-workflow.js";
export type {
  HonuaFeatureEditorCommit,
  HonuaFeatureEditorConflict,
  HonuaFeatureEditorConflictChoice,
  HonuaFeatureEditorDraftSummary,
  HonuaFeatureEditorExternalChangeOutcome,
  HonuaFeatureEditorFailure,
  HonuaFeatureEditorIdentity,
  HonuaFeatureEditorOfflineState,
  HonuaFeatureEditorOptions,
  HonuaFeatureEditorPreflight,
  HonuaFeatureEditorPreflightBlocker,
  HonuaFeatureEditorPreflightIssue,
  HonuaFeatureEditorSketchState,
  HonuaFeatureEditorSnapshot,
  HonuaFeatureEditorStatus,
} from "./feature-editor-workflow.js";
export {
  HonuaFeatureEditorOfflineError,
  offlineStateFromQueuedEdit,
  queueHonuaFeatureEditorDraft,
  reconcileHonuaFeatureEditorOfflineEdit,
  resolveHonuaFeatureEditorOfflineConflict,
} from "./feature-editor-offline.js";
export type {
  HonuaFeatureEditorOfflineErrorCode,
  QueueHonuaFeatureEditorDraftOptions,
  QueueHonuaFeatureEditorDraftResult,
} from "./feature-editor-offline.js";
export {
  HONUA_FEATURE_MUTATION_RECEIPT_KIND,
  HONUA_FEATURE_MUTATION_RECEIPT_VERSION,
  createHonuaFeatureMutationEchoLedger,
  createHonuaFeatureMutationReceipt,
  createHonuaFeatureMutationReconciler,
} from "./feature-mutation.js";
export type {
  CreateHonuaFeatureMutationReceiptInput,
  HonuaFeatureMutationEcho,
  HonuaFeatureMutationEchoIdentity,
  HonuaFeatureMutationEchoLedger,
  HonuaFeatureMutationEchoMatch,
  HonuaFeatureMutationInvalidationTarget,
  HonuaFeatureMutationOperation,
  HonuaFeatureMutationParticipant,
  HonuaFeatureMutationReceipt,
  HonuaFeatureMutationReconciler,
  HonuaFeatureMutationReconciliationFailure,
  HonuaFeatureMutationReconciliationResult,
} from "./feature-mutation.js";
export {
  buildEditorFormModel,
  coerceEditorFieldValue,
  editorControlKind,
  editorDomainFromSchema,
  editorFieldInputValue,
  editorFieldsFromSchema,
  editorOperationAvailability,
  hiddenEditorFieldNames,
  redactEditorAttachment,
  resolveActiveEditorSubtype,
  resolveEditorFields,
  resolveEditorOperations,
} from "./feature-editor-model.js";
export type {
  BuildEditorFormModelInput,
  HonuaEditorAttachmentDraft,
  HonuaEditorAttachmentMutationLike,
  HonuaEditorCapabilityDecisionLike,
  HonuaEditorChoice,
  HonuaEditorControlKind,
  HonuaEditorFieldControl,
  HonuaEditorFormModel,
  HonuaEditorOperation,
  HonuaEditorOperationAvailability,
  HonuaEditorOperationOverride,
  HonuaEditorOperationOverrides,
  HonuaEditorSchemaDomainLike,
  HonuaEditorSchemaFieldLike,
  HonuaEditorSubtype,
  HonuaEditorSubtypeConfig,
  HonuaEditorSubtypeFieldOverride,
  HonuaEditorUnavailableCode,
  ResolveEditorOperationsInput,
} from "./feature-editor-model.js";
export { bindEditorSketch, createTerraDrawEditorSketch, editorSnappingOptions } from "./feature-editor-sketch.js";
export type {
  CreateTerraDrawEditorSketchOptions,
  HonuaEditorSketchAdapter,
  HonuaEditorSketchOptions,
  HonuaEditorSnappingOptions,
} from "./feature-editor-sketch.js";

export type {
  HonuaActionDetail,
  HonuaActionPanelAction,
  HonuaActionPanelMessages,
  HonuaBasemapChangeDetail,
  HonuaBasemapControlMessages,
  HonuaBookmark,
  HonuaBookmarkChangeDetail,
  HonuaBookmarksMessages,
  CreateHonuaWebComponentControllerOptions,
  HonuaChartDatum,
  HonuaChartModel,
  HonuaChartMessages,
  HonuaComponentStatus,
  HonuaControllerReadyDetail,
  HonuaControllerStateListener,
  HonuaControllerSubscription,
  HonuaEditCapabilities,
  HonuaEditChangeDetail,
  HonuaEditRequest,
  HonuaEditorMessages,
  HonuaEditorModel,
  HonuaExportDetail,
  HonuaFeatureRecord,
  HonuaFeatureEditorMessages,
  HonuaFeatureStateEntry,
  HonuaFeatureStateTarget,
  HonuaFeatureTableModel,
  HonuaFilterChangeDetail,
  HonuaFilterState,
  HonuaFullscreenChangeDetail,
  HonuaGeocodeSelectDetail,
  HonuaLayerListMessages,
  HonuaLayerModel,
  HonuaLayerOpacityChangeDetail,
  HonuaLayerOrderChangeDetail,
  HonuaLayerVisibilityChangeDetail,
  HonuaLegendItem,
  HonuaLegendMessages,
  HonuaLocateControlMessages,
  HonuaLocateChangeDetail,
  HonuaMapMessages,
  HonuaMapStatusMessages,
  HonuaMapClickDetail,
  HonuaMapErrorDetail,
  HonuaMapHoverDetail,
  HonuaMapInteractionDetail,
  HonuaMapInteractionPoint,
  HonuaMapReadyDetail,
  HonuaMeasureAreaUnit,
  HonuaMeasureChangeDetail,
  HonuaMeasureControlMessages,
  HonuaMeasureDistanceUnit,
  HonuaMeasureFidelity,
  HonuaMeasureInvalidReason,
  HonuaMeasureMode,
  HonuaMeasurePlanarCrs,
  HonuaMeasurementMessages,
  HonuaPrintExportMessages,
  HonuaMeasureProvider,
  HonuaMeasureResult,
  HonuaMeasurementMap,
  HonuaQueryFeaturesOptions,
  HonuaSearchDetail,
  HonuaSearchMessages,
  HonuaSearchGeocodeCandidate,
  HonuaSearchGeocodeSuggestion,
  HonuaSearchGeocoderLike,
  HonuaSearchOptions,
  HonuaSearchResult,
  HonuaSelectionChangeDetail,
  HonuaSelectionState,
  HonuaSelectionTarget,
  HonuaSketchChangeDetail,
  HonuaSketchControlMessages,
  HonuaSketchMode,
  HonuaSketchProvider,
  HonuaSketchResult,
  HonuaTimeChangeDetail,
  HonuaTimePlaybackChangeDetail,
  HonuaTimeSliderMessages,
  HonuaTimeSliderPlayback,
  HonuaTimeSliderWindow,
  HonuaViewportChangeDetail,
  HonuaViewportState,
  HonuaWebComponentController,
  HonuaWebComponentRuntimeLike,
  HonuaWebComponentState,
} from "./types.js";
export {
  HONUA_COORDINATE_CHANGE_EVENT,
  HonuaCoordinateConversionElement,
  defineHonuaCoordinateConversion,
} from "./coordinate-conversion.js";
export type {
  HonuaCoordinateChangeDetail,
  HonuaCoordinateConversionMessages,
  HonuaCoordinateInput,
  HonuaCoordinateOrigin,
} from "./coordinate-conversion.js";
export {
  CRS84,
  EPSG_3857,
  EPSG_4326,
  HONUA_BUILT_IN_COORDINATE_SYSTEMS,
  HonuaCoordinateTextError,
  convertCoordinate,
  createHonuaCoordinateSystems,
} from "../coordinates/index.js";
export type {
  CreateHonuaCoordinateSystemsOptions,
  HonuaCoordinateAxisOrder,
  HonuaCoordinateBounds,
  HonuaCoordinateConversion,
  HonuaCoordinateConversionRequest,
  HonuaCoordinateConversionResult,
  HonuaCoordinatePosition,
  HonuaCoordinateReferenceSystem,
  HonuaCoordinateRefusal,
  HonuaCoordinateRefusalCode,
  HonuaCoordinateSystems,
  HonuaCoordinateTextFormat,
  HonuaCoordinateTransform,
} from "../coordinates/index.js";
export { loadRelatedRecordWindow } from "./feature-inspection-related.js";
export type { HonuaRelatedRecordWindow, HonuaRelatedRecordWindowRequest } from "./feature-inspection-related.js";
export { createHonuaFeatureRecords } from "./feature-table-records.js";
export type {
  CreateHonuaFeatureRecordsOptions,
  HonuaFeatureRecordsAttachment,
  HonuaFeatureRecordsAttachmentSection,
  HonuaFeatureRecordsController,
  HonuaFeatureRecordsRelatedSection,
  HonuaFeatureRecordsRelationship,
  HonuaFeatureRecordsSectionStatus,
  HonuaFeatureRecordsSnapshot,
  HonuaFeatureRecordsTransfer,
} from "./feature-table-records.js";
export { HonuaFeatureTableRecordsElement, defineHonuaFeatureTableRecords } from "./feature-table-records-element.js";
export type { HonuaFeatureTableRecordsMessages } from "./feature-table-records-element.js";
export {
  HONUA_PRINT_COMPLETE_EVENT,
  HONUA_PRINT_ERROR_EVENT,
  HonuaPrintElement,
  createPrintingExportAdapter,
  defineHonuaPrintElement,
} from "./print.js";
export type {
  CreatePrintingExportAdapterOptions,
  HonuaPrintCompleteDetail,
  HonuaPrintErrorDetail,
  HonuaPrintMessages,
  HonuaPrintOverrides,
  HonuaPrintStatus,
} from "./print.js";
export { bindTemporalHistoryToTimeSlider } from "./time-slider-temporal.js";
export type {
  TemporalHistoryReader,
  TemporalHistorySliderBinding,
  TemporalHistorySliderBindingOptions,
  TemporalHistorySliderHost,
} from "./time-slider-temporal.js";
