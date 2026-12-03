import type { HonuaErrorCategory, HonuaErrorCodeDescriptor, HonuaErrorDomain } from "./error-code-registry.js";

function nonRetryable(
  domain: HonuaErrorDomain,
  category: HonuaErrorCategory,
  summary: string,
): HonuaErrorCodeDescriptor {
  return Object.freeze({ domain, category, retryable: false, summary });
}

function retryable(domain: HonuaErrorDomain, category: HonuaErrorCategory, summary: string): HonuaErrorCodeDescriptor {
  return Object.freeze({ domain, category, retryable: true, summary });
}

/** @internal Additional error codes merged into {@link HONUA_ERROR_CODE_REGISTRY}. */
export const HONUA_EXTENSION_ERROR_CODES = Object.freeze({
  "core.job-poll-timeout": retryable("core", "timeout", "Remote job polling exceeded its deadline or attempt budget"),
  "core.job-poll-aborted": nonRetryable("core", "cancellation", "Remote job polling was aborted by caller"),
  "core.grpc.optional-peer": nonRetryable("core", "capability", "Optional gRPC-Web peer package is unavailable"),
  "core.coordinate.invalid-text": nonRetryable(
    "core",
    "validation",
    "Coordinate text could not be read in the named system",
  ),
  "core.pbf-decode": nonRetryable("core", "protocol", "FeaturePBuffer payload could not be decoded"),
  "core.portal.error": nonRetryable("core", "protocol", "Portal facade returned an error envelope"),
  "core.spec.transient": retryable("core", "protocol", "Retryable spec endpoint response failure"),
  "core.spec.rejected": nonRetryable("core", "protocol", "Spec request was rejected by the server"),
  "core.spec.invalid-request": nonRetryable("core", "validation", "Spec request payload or argument is invalid"),
  "core.capabilities-xml.parse": nonRetryable(
    "core",
    "protocol",
    "OGC XML capabilities document is malformed or invalid",
  ),
  "core.wfs-capabilities-parse": nonRetryable("core", "protocol", "WFS capabilities document is invalid"),
  "core.tile-contract.invalid": nonRetryable(
    "core",
    "validation",
    "Tile contract request, descriptor, or template is invalid",
  ),
  "core.admin.transient": retryable("core", "protocol", "Retryable admin API response failure"),
  "core.admin.rejected": nonRetryable("core", "protocol", "Non-retryable admin API response failure"),
  "core.geoparquet.where-clause": nonRetryable("core", "validation", "GeoParquet WHERE filter expression is invalid"),
  "core.geoparquet.decode": nonRetryable("core", "protocol", "GeoParquet lossless result value could not be decoded"),
  "core.geoparquet.native-geometry": nonRetryable(
    "core",
    "validation",
    "GeoParquet native geometry column could not be decoded",
  ),
  "core.raster.budget-exceeded": nonRetryable(
    "core",
    "validation",
    "Raster request exceeded a synchronous budget limit",
  ),
  "core.raster.concurrency-exceeded": retryable("core", "protocol", "Raster concurrency limit was reached"),
  "core.cog.cancelled": nonRetryable("core", "cancellation", "Direct COG operation was aborted or disposed"),
  "core.cog.validation": nonRetryable("core", "validation", "Direct COG input, metadata, or state is invalid"),
  "core.cog.capability": nonRetryable(
    "core",
    "capability",
    "Direct COG asset or environment lacks a required capability",
  ),
  "core.cog.limit": nonRetryable("core", "validation", "Direct COG request exceeded a transfer or render limit"),
  "core.cog.protocol": nonRetryable("core", "protocol", "Direct COG HTTP range response failed"),
  "core.cog.internal": nonRetryable("core", "internal", "Direct COG decoder or renderer operation failed"),
  "query.columnar.geoarrow": nonRetryable(
    "query",
    "validation",
    "GeoArrow batch layout, bounds, or peer operation failed",
  ),
  "query.columnar.patch": nonRetryable(
    "query",
    "validation",
    "Columnar batch patch validation or state parsing failed",
  ),
  "query.columnar.transfer": nonRetryable("query", "validation", "Columnar batch ownership or transfer failed"),
  "query.columnar.transfer-cancelled": nonRetryable("query", "cancellation", "Columnar batch transfer was aborted"),
  "query.columnar.worker": nonRetryable("query", "internal", "Columnar worker execution or transport failed"),
  "query.columnar.wkb": nonRetryable("query", "validation", "Arrow WKB geometry column decoding failed"),
  "query.columnar.workflow": nonRetryable("query", "validation", "Columnar workflow request or execution failed"),
  "query.columnar.warehouse": nonRetryable(
    "query",
    "validation",
    "Governed warehouse configuration or security validation failed",
  ),
  "map.deckgl-adapter": nonRetryable("map", "validation", "deck.gl adapter input, peer, or lifecycle operation failed"),
  "map.kepler-bridge": nonRetryable("map", "validation", "Kepler.gl bridge input, peer, or lifecycle operation failed"),
  "runtime.analytics": nonRetryable(
    "runtime",
    "validation",
    "Analytics query, binding, or visualization operation failed",
  ),
  "runtime.diagnostic-safety": nonRetryable(
    "runtime",
    "validation",
    "Diagnostic payload failed credential or safety sanitization",
  ),
  "runtime.scene.access-session": nonRetryable(
    "runtime",
    "authentication",
    "Protected scene asset access session failed",
  ),
  "runtime.scene.quantized-mesh": nonRetryable(
    "runtime",
    "protocol",
    "Quantized-mesh manifest or tile decoding failed",
  ),
  "runtime.scene.cesium-mount": nonRetryable("runtime", "internal", "Cesium scene primitive mount failed"),
  "runtime.scene.cesium-owner": nonRetryable(
    "runtime",
    "validation",
    "Cesium scene owner lifecycle or ceiling check failed",
  ),
  "runtime.scene.cesium-entity": nonRetryable("runtime", "validation", "Cesium entity projection or adapter failed"),
  "runtime.scene.state-sync": nonRetryable(
    "runtime",
    "validation",
    "Scene state synchronizer port or lifecycle operation failed",
  ),
  "offline.feature-editor": nonRetryable(
    "offline",
    "validation",
    "Feature editor draft could not be queued losslessly offline",
  ),
  "agent.nl-map-control": nonRetryable(
    "agent",
    "validation",
    "Natural-language map control planning or execution failed",
  ),
  "agent.nl-map-control.clarification": nonRetryable(
    "agent",
    "validation",
    "Natural-language map request requires user clarification",
  ),
  "agent.chat.transport": retryable("agent", "network", "Studio chat transport failed"),
  "agent.mcp.transport": retryable("agent", "network", "MCP transport request failed"),
  "agent.mcp.protocol": nonRetryable("agent", "protocol", "MCP JSON-RPC protocol error returned"),
  "agent.mcp.tool": nonRetryable("agent", "protocol", "MCP tool call reported an error"),
  "agent.operator.intent": nonRetryable("agent", "validation", "Operator intent validation failed"),
  "agent.operator.plan": nonRetryable("agent", "validation", "Operator plan construction or validation failed"),
  "agent.operator.execution": nonRetryable("agent", "internal", "Operator execution failed"),
  "agent.operator.approval": nonRetryable("agent", "authentication", "Operator approval verification failed"),
  "agent.operator.map": nonRetryable("agent", "internal", "Operator map binding failed"),
  "agent.operator.app": nonRetryable("agent", "internal", "Operator application binding failed"),
  "app.controller": nonRetryable("app", "validation", "Application controller operation failed"),
  "app.collaboration": nonRetryable("app", "protocol", "Map collaboration session or sync operation failed"),
  "app.controls.legend-derive": nonRetryable(
    "app",
    "validation",
    "Legend entries could not be derived from layer style",
  ),
  "app.controls.catalog": nonRetryable("app", "validation", "Unknown component catalog identifier"),
  "app.studio.lifecycle": nonRetryable("app", "protocol", "Studio lifecycle API request failed"),
  "app.studio.dashboard-package": nonRetryable("app", "validation", "Dashboard package was refused by its v1 schema"),
  "app.studio.capability-manifest": nonRetryable(
    "app",
    "protocol",
    "Studio capability manifest failed contract validation",
  ),
  "app.session-data": nonRetryable("app", "validation", "Session data ingestion or map binding failed"),
} as const satisfies Record<string, HonuaErrorCodeDescriptor>);
