// @honua/sdk — Lean v1.0 Public Surface (50 explicit named exports, 0 star-barrels, 0 cycles)

export { createHonua } from "./client.js";
export {
  HonuaAbortError,
  HonuaAuthError,
  HonuaCapabilityNotSupportedError,
  HonuaError,
  HonuaHttpError,
  HonuaNetworkError,
  HonuaRateLimitError,
  HonuaTimeoutError,
  HonuaValidationError,
  isHonuaError,
} from "./errors.js";
export { createEventBus, createSubscription } from "./events.js";
export { compileFilter, evaluateFilter, filter } from "./filter.js";
export { parseGeoParquetMetadata, parseParameterizedGeometryType } from "./geoparquet-meta.js";
export { REDACTED_HEADERS, escapeHtml, redactHeaders, redactUrl } from "./redaction.js";

export type {
  EditResult,
  ExecutionReceipt,
  FailureKind,
  FeatureDelta,
  FeatureEdits,
  FilterExpr,
  GeofenceEvent,
  GeoParquetMetadata,
  HonuaClient,
  HonuaEvent,
  HonuaEventMap,
  HonuaFailureReceipt,
  HonuaFieldFailure,
  HonuaOptions,
  HonuaQuery,
  HonuaSource,
  HonuaStream,
  HonuaSubscription,
  MountedMap,
  MountOptions,
  PopupConfig,
  QueryResult,
  SourceCapabilities,
  SourceField,
  SourceLocator,
  SourceMetadata,
  SubscribeOptions,
  VisualizationPreset,
} from "./types.js";
