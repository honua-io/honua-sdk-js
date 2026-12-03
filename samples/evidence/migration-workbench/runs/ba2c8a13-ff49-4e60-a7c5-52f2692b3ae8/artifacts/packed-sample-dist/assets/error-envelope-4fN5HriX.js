// .tmp/sample-runner/799998f0-e9b4-42a4-af5c-0769d0f8d13d/packed-sdk/extract/package/dist/src/core/error-classifications.js
var CATEGORY_BY_TAG = {
	a: "authentication",
	x: "cancellation",
	c: "capability",
	i: "internal",
	n: "network",
	p: "protocol",
	t: "timeout",
	v: "validation"
};
var COMPACT_CLASSIFICATIONS = {
	"core.http.transient": "P",
	"core.http.rejected": "p",
	"core.timeout": "T",
	"core.network": "N",
	"core.cancelled": "x",
	"core.grpc.transient": "P",
	"core.grpc.rejected": "p",
	"pmtiles.lifecycle.invalid-request": "v",
	"pmtiles.lifecycle.invalid-response": "v",
	"pmtiles.lifecycle.response-too-large": "v",
	"pmtiles.lifecycle.job-poll-timeout": "T",
	"pmtiles.lifecycle.job-failed": "p",
	"pmtiles.lifecycle.job-cancelled": "x",
	"pmtiles.lifecycle.access-url-expired": "v",
	"pmtiles.lifecycle.manual-cleanup-unsupported": "c",
	"core.geometry.unknown-geometry": "v",
	"core.geometry.malformed-geometry": "v",
	"core.auth.interaction-required": "a",
	"core.auth.refresh-failed": "A",
	"core.auth.invalid-grant": "a",
	"core.auth.unauthorized": "a",
	"core.auth.forbidden": "a",
	"core.capability-not-supported": "c",
	"core.attachment.limit-exceeded": "v",
	"core.attachment.authorization-lost": "a",
	"core.attachment.rejected": "p",
	"core.attachment.transport-failed": "n",
	"core.exploration-context": "v",
	"core.wfs-exception": "p",
	"core.job-failed": "p",
	"core.wms-capabilities-parse": "p",
	"core.wmts-capabilities-parse": "p",
	"core.coverage.invalid-request": "v",
	"core.coverage.invalid-response": "p",
	"core.coverage.response-too-large": "v",
	"core.coverage.unsupported-format": "c",
	"core.coverage.service-error": "p",
	"core.coverage.wcs-exception": "p",
	"core.publication.invalid-descriptor": "v",
	"core.publication.artifact-mismatch": "p",
	"core.publication.artifact-unavailable": "p",
	"core.publication.non-public-field": "v",
	"core.publication.query-budget-exceeded": "c",
	"core.zarr.invalid-request": "v",
	"core.zarr.invalid-response": "p",
	"core.zarr.response-too-large": "v",
	"core.zarr.metadata-pending": "c",
	"core.zarr.missing-spatial-extent": "c",
	"core.zarr.no-tileable-variable": "c",
	"core.zarr.missing-spatial-reference": "c",
	"core.zarr.spatial-reference-mismatch": "c",
	"core.zarr.unsupported-version": "c",
	"core.zarr.unsupported-codec": "c",
	"core.zarr.unsupported-dtype": "c",
	"core.zarr.ambiguous-dimensions": "v",
	"core.zarr.registration-not-served": "v",
	"core.zarr.service-error": "p",
	"discovery.ambiguous-protocol": "v",
	"discovery.ambiguous-source": "v",
	"discovery.invalid-cloud-native-input": "v",
	"discovery.invalid-cloud-native-manifest": "v",
	"discovery.invalid-endpoint": "v",
	"discovery.invalid-cache-identity": "v",
	"discovery.invalid-discovery-cache": "v",
	"discovery.invalid-capability": "v",
	"discovery.cloud-native-operation-unavailable": "c",
	"discovery.unsupported-protocol": "c",
	"discovery.protocol-mismatch": "v",
	"query.planning.invalid-query": "v",
	"query.planning.unsupported-compiler": "c",
	"query.planning.unsupported-query": "c",
	"query.planning.capability-not-supported": "c",
	"query.planning.fallback-disabled": "c",
	"query.planning.unsafe-materialization": "v",
	"query.execution.invalid-plan": "v",
	"query.execution.wfs-protocol": "p",
	"query.execution.plan-context-mismatch": "v",
	"query.execution.unsafe-materialization": "v",
	"query.execution.invalid-resource-handle": "v",
	"query.execution.resource-unavailable": "a",
	"query.execution.resource-expired": "a",
	"query.execution.resource-resolution-failed": "i",
	"query.execution.resource-execution-failed": "i",
	"map.source-adapter.disposed": "v",
	"map.source-adapter.source-conflict": "v",
	"map.source-adapter.layer-conflict": "v",
	"map.source-adapter.unsupported-plan": "c",
	"map.source-adapter.invalid-option": "v",
	"map.source-adapter.map-mutation-failed": "i",
	"map.data-bridge.invalid-option": "v",
	"map.data-bridge.disposed": "v",
	"map.data-bridge.source-conflict": "v",
	"map.data-bridge.layer-conflict": "v",
	"map.data-bridge.map-mutation-failed": "i",
	"map.data-bridge.interaction-unsupported": "c",
	"map.data-bridge.filter-unsupported": "c",
	"map.automatic-strategy.no-eligible-strategy": "c",
	"map.automatic-strategy.stale-plan": "v",
	"map.automatic-strategy.source-conflict": "v",
	"map.automatic-strategy.layer-conflict": "v",
	"map.automatic-strategy.map-mutation-failed": "i",
	"map.automatic-strategy.cancelled": "x",
	"map.automatic-strategy.disposed": "v",
	"map.raster-strategy.unsupported-strategy": "c",
	"map.raster-strategy.capability-mismatch": "c",
	"map.raster-strategy.missing-metadata": "v",
	"map.raster-strategy.invalid-option": "v",
	"map.raster-strategy.source-conflict": "v",
	"map.raster-strategy.layer-conflict": "v",
	"map.raster-strategy.map-mutation-failed": "i",
	"map.automatic-integration.disposed": "v",
	"map.automatic-integration.invalid-target": "v",
	"map.temporal-playback.invalid-option": "v",
	"runtime.map-package.fetch": "N",
	"runtime.map-package.load": "i",
	"runtime.map-package.validate": "v",
	"runtime.map-package.export": "v",
	"runtime.map-package.import": "v",
	"runtime.map-package.update": "i",
	"runtime.map-package.style-compose": "v",
	"runtime.map-package.source-bind": "i",
	"runtime.map-package.view": "i",
	"runtime.map-package.popup": "v",
	"runtime.map-package.dispose": "I",
	"runtime.diagnostic": "v",
	"runtime.query-tiles.transient": "P",
	"runtime.query-tiles.rejected": "p",
	"realtime.cancelled": "x",
	"realtime.transport.reconnectable": "N",
	"realtime.checkpoint.invalid": "v",
	"realtime.sequence.gap": "P",
	"realtime.protocol.terminal": "p",
	"realtime.reconciliation.disposed": "v",
	"realtime.reconciliation.invalid-option": "v",
	"offline.region.validation": "v",
	"offline.region.quota": "v",
	"offline.region.integrity": "p",
	"offline.region.miss": "v",
	"offline.cancelled": "x",
	"offline.transport.failure": "n",
	"offline.transport.transient": "N",
	"offline.storage.concurrent": "I",
	"offline.storage.failure": "i",
	"offline.replica-sync.capability": "c",
	"offline.replica-sync.validation": "v",
	"offline.replica-sync.permission-denied": "a",
	"plugin.registry.validation": "v",
	"plugin.compatibility": "c",
	"plugin.execution.policy-denied": "c",
	"plugin.capability-unavailable": "c",
	"plugin.lifecycle.activation": "i",
	"plugin.execution.validation": "v",
	"plugin.lifecycle.cleanup": "i",
	"plugin.cancelled": "x",
	"plugin.internal": "i",
	"agent.tool.unknown-tool": "v",
	"agent.tool.missing-runtime": "v",
	"agent.tool.unqualified-selection": "v",
	"agent.tool.missing-runtime-method": "c",
	"agent.tool.internal": "i",
	"agent.safety.aborted": "x",
	"agent.safety.invalid-input": "v",
	"agent.safety.policy-denied": "c",
	"agent.safety.integrity-failed": "p",
	"agent.safety.approval-expired": "a",
	"agent.safety.context-mismatch": "v",
	"agent.safety.signature-invalid": "v",
	"agent.safety.execution-failed": "i",
	"agent.safety.audit-failed": "i",
	"agent.safety.receipt-failed": "i",
	"app.unsupported-profile": "c",
	"app.unsupported-widget": "c",
	"app.missing-manifest": "v",
	"app.missing-manifest-artifact": "v",
	"app.missing-map-package": "v",
	"app.map-package-mismatch": "v",
	"app.missing-widget": "v",
	"app.missing-binding": "v",
	"app.map-load-failed": "i",
	"app.data-load-failed": "i",
	"app.render-failed": "i",
	"app.disposed": "v",
	"app.export-unsafe": "v",
	"app.export-failed": "i",
	"core.job-poll-timeout": "T",
	"core.job-poll-aborted": "x",
	"core.grpc.optional-peer": "c",
	"core.coordinate.invalid-text": "v",
	"core.pbf-decode": "p",
	"core.portal.error": "p",
	"core.admin.transient": "P",
	"core.admin.rejected": "p",
	"core.geoparquet.where-clause": "v",
	"core.geoparquet.decode": "p",
	"core.geoparquet.native-geometry": "v",
	"core.raster.budget-exceeded": "v",
	"core.raster.concurrency-exceeded": "P",
	"core.cog.cancelled": "x",
	"core.cog.validation": "v",
	"core.cog.capability": "c",
	"core.cog.limit": "v",
	"core.cog.protocol": "p",
	"core.cog.internal": "i",
	"query.columnar.geoarrow": "v",
	"query.columnar.patch": "v",
	"query.columnar.transfer": "v",
	"query.columnar.transfer-cancelled": "x",
	"query.columnar.worker": "i",
	"query.columnar.wkb": "v",
	"query.columnar.workflow": "v",
	"query.columnar.warehouse": "v",
	"map.deckgl-adapter": "v",
	"map.kepler-bridge": "v",
	"runtime.analytics": "v",
	"runtime.diagnostic-safety": "v",
	"runtime.scene.access-session": "a",
	"runtime.scene.quantized-mesh": "p",
	"runtime.scene.cesium-mount": "i",
	"runtime.scene.cesium-owner": "v",
	"runtime.scene.cesium-entity": "v",
	"runtime.scene.state-sync": "v",
	"offline.feature-editor": "v",
	"agent.nl-map-control": "v",
	"agent.nl-map-control.clarification": "v",
	"agent.chat.transport": "N",
	"agent.mcp.transport": "N",
	"agent.mcp.protocol": "p",
	"agent.mcp.tool": "p",
	"agent.operator.intent": "v",
	"agent.operator.plan": "v",
	"agent.operator.execution": "i",
	"agent.operator.approval": "a",
	"agent.operator.map": "i",
	"agent.operator.app": "i",
	"app.controller": "v",
	"app.collaboration": "p",
	"app.controls.legend-derive": "v",
	"app.controls.catalog": "v",
	"app.studio.lifecycle": "p",
	"app.studio.dashboard-package": "v",
	"app.studio.capability-manifest": "p",
	"app.session-data": "v"
};
function buildRuntimeClassifications() {
	const table = Object.create(null);
	for (const [code, tag] of Object.entries(COMPACT_CLASSIFICATIONS)) {
		const domain = code.slice(0, code.indexOf("."));
		const lower = tag.toLowerCase();
		const category = CATEGORY_BY_TAG[lower];
		table[code] = Object.freeze([
			domain,
			category,
			tag !== lower
		]);
	}
	return Object.freeze(table);
}
/** @internal */
var HONUA_ERROR_RUNTIME_CLASSIFICATIONS = buildRuntimeClassifications();
// .tmp/sample-runner/799998f0-e9b4-42a4-af5c-0769d0f8d13d/packed-sdk/extract/package/dist/src/core/error-envelope.js
/**
* Shared, serialization-safe error contract for public Honua SDK failures.
*
* Error instances retain their original `message`, `cause`, and legacy detail
* fields for local debugging. Use {@link serializeHonuaError} at telemetry or
* process boundaries: it emits only registered classifications and sanitized
* context, never messages, stacks, response bodies, or cause payloads.
*/
var HONUA_ERROR_KIND = "honua.sdk.error.v1";
/** Base class for every migrated public SDK error. */
var HonuaSdkError = class extends Error {
	kind = HONUA_ERROR_KIND;
	domain;
	/** Canonical globally unique registry code for this error. */
	code;
	category;
	retryable;
	operationId;
	requestId;
	receipt;
	context;
	constructor(code, message, options = {}) {
		const [domain, category, retryable] = errorCodeClassification(code);
		super(message, "cause" in options ? { cause: options.cause } : void 0);
		this.name = "HonuaSdkError";
		this.domain = domain;
		this.code = code;
		this.category = category;
		this.retryable = retryable;
		this.operationId = sanitizeIdentifier(options.operationId);
		this.requestId = sanitizeIdentifier(options.requestId);
		this.receipt = options.receipt;
		this.context = sanitizeHonuaErrorContext(options.context);
	}
	/** Safe JSON projection. Raw messages, stacks, details, bodies, and causes are intentionally omitted. */
	toJSON() {
		return serializeHonuaError(this);
	}
};
/** Cross-realm type guard backed by the public tag and registered code. */
function isHonuaSdkError(error) {
	try {
		if (!isRecord(error) || Array.isArray(error)) return false;
		const kind = ownDataProperty(error, "kind");
		const code = ownDataProperty(error, "code");
		if (kind !== "honua.sdk.error.v1" || typeof code !== "string" || !isHonuaErrorCode(code)) return false;
		const [domain, category, retryable] = HONUA_ERROR_RUNTIME_CLASSIFICATIONS[code];
		const context = ownDataProperty(error, "context");
		const name = ownDataProperty(error, "name");
		return ownDataProperty(error, "domain") === domain && ownDataProperty(error, "retryable") === retryable && ownDataProperty(error, "category") === category && typeof name === "string" && isRecord(context) && !Array.isArray(context);
	} catch {
		return false;
	}
}
/** Serialize a tagged SDK error without crossing its redaction boundary. */
function serializeHonuaError(error) {
	const code = ownDataProperty(error, "code");
	if (typeof code !== "string" || !isHonuaErrorCode(code)) throw new TypeError("Cannot serialize an SDK error with an unregistered code");
	const [domain, category, retryable] = HONUA_ERROR_RUNTIME_CLASSIFICATIONS[code];
	const cause = serializeCause(ownDataProperty(error, "cause"));
	const operationId = sanitizeIdentifier(asOptionalString(ownDataProperty(error, "operationId")));
	const requestId = sanitizeIdentifier(asOptionalString(ownDataProperty(error, "requestId")));
	const receipt = ownDataProperty(error, "receipt");
	const context = ownDataProperty(error, "context");
	return {
		kind: HONUA_ERROR_KIND,
		name: sanitizeErrorName(ownDataProperty(error, "name")),
		domain,
		code,
		category,
		retryable,
		...operationId ? { operationId } : {},
		...requestId ? { requestId } : {},
		...isTerminalFailureReceipt(receipt) ? { receipt } : {},
		context: isRecord(context) && !Array.isArray(context) ? sanitizeHonuaErrorContext(context) : emptyContext(),
		...cause ? { cause } : {}
	};
}
function isTerminalFailureReceipt(value) {
	return isRecord(value) && typeof ownDataProperty(value, "kind") === "string" && typeof ownDataProperty(value, "retryable") === "boolean" && Array.isArray(ownDataProperty(value, "fieldErrors")) && isRecord(ownDataProperty(value, "protocolMetadata"));
}
/** Redact structured context before it is stored on an SDK error. */
function sanitizeHonuaErrorContext(context) {
	if (!context) return emptyContext();
	try {
		const sanitized = sanitizeRecord(context, /* @__PURE__ */ new WeakSet(), 0);
		return Object.freeze(sanitized);
	} catch {
		return frozenRecord("value", "[UNSERIALIZABLE]");
	}
}
/** Merge context inputs without invoking enumerable accessors or honoring prototype-manipulation keys. */
function mergeHonuaErrorContext(...contexts) {
	const merged = Object.create(null);
	let unsafeKeyCount = 0;
	for (const context of contexts) {
		if (!context) continue;
		for (const [key, descriptor] of Object.entries(Object.getOwnPropertyDescriptors(context))) {
			if (!descriptor.enumerable) continue;
			if (UNSAFE_PROPERTY_KEY.test(key)) {
				unsafeKeyCount += 1;
				continue;
			}
			merged[key] = "value" in descriptor ? descriptor.value : "[ACCESSOR]";
		}
	}
	if (unsafeKeyCount > 0) merged.__redacted_keys__ = unsafeKeyCount;
	return merged;
}
function isHonuaErrorCode(code) {
	return Object.hasOwn(HONUA_ERROR_RUNTIME_CLASSIFICATIONS, code);
}
function errorCodeClassification(code) {
	if (!isHonuaErrorCode(code)) throw new TypeError(`Unregistered Honua SDK error code: ${code}`);
	return HONUA_ERROR_RUNTIME_CLASSIFICATIONS[code];
}
var REDACTED = "[REDACTED]";
var TRUNCATED = "[TRUNCATED]";
var MAX_DEPTH = 6;
var MAX_PROPERTIES = 100;
var MAX_ARRAY_ITEMS = 100;
var MAX_STRING_LENGTH = 2048;
var SENSITIVE_KEY = /(?:authorization|proxy-authorization|cookie|set-cookie|credential|password|passwd|secret|token|api[-_]?key|access[-_]?key|access[-_]?id|signature|cursor|resume[-_]?token|where|filter|query|sql|cql|body|payload|form|parameters?)/i;
var STORAGE_LOCATOR_KEY = /^(?:local[-_]?storage|storage|cache(?:[-_]?file)?|file|filesystem)[-_]?(?:path|directory|url|uri|location)$/i;
var URL_KEY = /(?:url|uri|href|endpoint|location)$/i;
function sanitizeRecord(value, seen, depth) {
	if (depth >= MAX_DEPTH) return frozenRecord("value", TRUNCATED);
	if (seen.has(value)) return frozenRecord("value", "[CIRCULAR]");
	seen.add(value);
	const output = Object.create(null);
	const descriptors = Object.entries(Object.getOwnPropertyDescriptors(value)).filter(([, descriptor]) => descriptor.enumerable).slice(0, MAX_PROPERTIES);
	let unsafeKeyCount = 0;
	for (const [key, descriptor] of descriptors) {
		if (UNSAFE_PROPERTY_KEY.test(key)) {
			unsafeKeyCount += 1;
			continue;
		}
		const item = "value" in descriptor ? descriptor.value : "[ACCESSOR]";
		output[key] = SENSITIVE_KEY.test(key) || STORAGE_LOCATOR_KEY.test(key) ? REDACTED : sanitizeValue(item, key, seen, depth + 1);
	}
	if (unsafeKeyCount > 0) output.__redacted_keys__ = unsafeKeyCount;
	if (Reflect.ownKeys(value).length > descriptors.length) output.__truncated__ = TRUNCATED;
	seen.delete(value);
	return Object.freeze(output);
}
function sanitizeValue(value, key, seen, depth) {
	if (value === null || typeof value === "boolean") return value;
	if (typeof value === "number") return Number.isFinite(value) ? value : String(value);
	if (typeof value === "string") return sanitizeString(value, URL_KEY.test(key));
	if (typeof value === "bigint") return value.toString();
	if (typeof value === "undefined") return "[UNDEFINED]";
	if (typeof value === "function" || typeof value === "symbol") return "[UNSERIALIZABLE]";
	if (value instanceof Error) return frozenRecord("name", errorNameWithoutGetters(value));
	if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer) return "[BINARY]";
	if (value instanceof Date) {
		const time = Date.prototype.getTime.call(value);
		return Number.isNaN(time) ? "[INVALID_DATE]" : Date.prototype.toISOString.call(value);
	}
	if (Array.isArray(value)) {
		if (depth >= MAX_DEPTH) return TRUNCATED;
		if (seen.has(value)) return "[CIRCULAR]";
		seen.add(value);
		const result = value.slice(0, MAX_ARRAY_ITEMS).map((item) => sanitizeValue(item, key, seen, depth + 1));
		if (value.length > result.length) result.push(TRUNCATED);
		seen.delete(value);
		return Object.freeze(result);
	}
	if (isRecord(value)) return sanitizeRecord(value, seen, depth);
	return "[UNSERIALIZABLE]";
}
function sanitizeString(value, urlExpected) {
	const bounded = value.length > MAX_STRING_LENGTH ? `${value.slice(0, MAX_STRING_LENGTH)}${TRUNCATED}` : value;
	if (urlExpected || /^https?:\/\//i.test(bounded)) try {
		const url = new URL(bounded);
		url.username = "";
		url.password = "";
		for (const key of [...url.searchParams.keys()]) if (isSensitiveQueryParameter(key)) url.searchParams.set(key, REDACTED);
		url.hash = "";
		return url.toString();
	} catch {
		if (urlExpected) return REDACTED;
	}
	return bounded.replace(/\bBearer\s+[^\s,;]+/gi, `Bearer ${REDACTED}`).replace(/\b(access_token|refresh_token|api[-_]?key|password|passwd|secret|token|cursor|resume[-_]?token)\s*[:=]\s*([^\s,;&]+)/gi, (_match, name) => `${name}=${REDACTED}`);
}
function sanitizeIdentifier(value) {
	if (value === void 0) return void 0;
	return /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,255}$/.test(value) ? value : REDACTED;
}
function asOptionalString(value) {
	return typeof value === "string" ? value : void 0;
}
function serializeHonuaSdkCause(cause) {
	const code = ownDataProperty(cause, "code");
	if (typeof code !== "string" || !isHonuaErrorCode(code)) return { name: "Error" };
	const [domain, category, retryable] = HONUA_ERROR_RUNTIME_CLASSIFICATIONS[code];
	return {
		name: sanitizeErrorName(ownDataProperty(cause, "name")),
		domain,
		code,
		category,
		retryable
	};
}
function serializeCause(cause) {
	if (cause === void 0) return void 0;
	try {
		if (isHonuaSdkError(cause)) return serializeHonuaSdkCause(cause);
		if (cause instanceof Error) return { name: errorNameWithoutGetters(cause) };
		return { name: typeof cause };
	} catch {
		return { name: "Error" };
	}
}
function isRecord(value) {
	return value !== null && typeof value === "object";
}
function ownDataProperty(value, key) {
	const descriptor = Object.getOwnPropertyDescriptor(value, key);
	return descriptor && "value" in descriptor ? descriptor.value : void 0;
}
function sanitizeErrorName(value) {
	return typeof value === "string" && SAFE_ERROR_NAMES.has(value) ? value : "Error";
}
function errorNameWithoutGetters(error) {
	try {
		const ownName = ownDataProperty(error, "name");
		if (typeof ownName === "string") return sanitizeErrorName(ownName);
		const prototype = Object.getPrototypeOf(error);
		return prototype ? sanitizeErrorName(ownDataProperty(prototype, "name")) : "Error";
	} catch {
		return "Error";
	}
}
function isSensitiveQueryParameter(key) {
	const normalized = key.toLocaleLowerCase("en-US").replace(/[^a-z0-9]+/g, "");
	return normalized === "key" || /(?:accesstoken|refreshtoken|securitytoken|accesskeyid|accessid|credential|authorization|apikey|signature|password|passwd|secret|cursor|resumetoken|continuationtoken|filter|where|query|sql|cql|auth|sig)$/.test(normalized);
}
var UNSAFE_PROPERTY_KEY = /^(?:__proto__|prototype|constructor)$/;
var SAFE_ERROR_NAMES = /* @__PURE__ */ new Set([
	..."Abort Aggregate ChatTransport ColumnarWorkflow Connect DatasetImportTaskApi DuckDbLosslessDecode Eval GeoParquetNativeGeometry GeoParquetWhereClause McpProtocol McpTool McpTransport Network PbfDecode Portal QueryTileServerResponse Range Reference Syntax Timeout Type URI".split(" ").map((prefix) => `${prefix}Error`),
	"DOMException",
	"Error",
	"HonuaAskMapClarification",
	..."Abort AdminApi AgentExecution AgentSafety AgentTool Analytics ArrowWkb Auth AutomaticMapLibreIntegration AutomaticMapLibreStrategy CapabilityManifestContract CapabilityNotSupported CesiumEntityAdapter CesiumSceneMount CesiumSceneOwner Cog CogMapLibre Collaboration ColumnarPatch ColumnarTransfer ColumnarWorker ComponentCatalog Controller Coverage CoverageService DataToMapBridge DeckGlAdapter DiagnosticSafety Discovery ExplorationContext FeatureEditorOffline GeneratedApp GeoArrow Geometry Grpc Http JobFailed JobPollTimeout KeplerBridge LegendDerive MapDocument MapLibreRasterStrategy MapLibreSourceAdapter Network NlMapControl OfflineEditQueue OfflineRegion OperatorApp OperatorApproval OperatorExecution OperatorIntent OperatorMap OperatorPlan OptionalGrpcPeer PluginRegistry PmtilesLifecycle QuantizedMesh QueryPlanExecution QueryPlanning RasterBudget RealtimeReconciliation RealtimeResume ReplicaSync RuntimeDiagnostic SceneAccessSession SceneStateSync Sdk SessionData StacConformance Studio TemporalPlayback Timeout Warehouse WcsException WfsException WfsProtocol WmsCapabilitiesParse WmtsCapabilitiesParse Zarr ZarrService".split(" ").map((stem) => `Honua${stem}Error`)
]);
function emptyContext() {
	return Object.freeze(Object.create(null));
}
function frozenRecord(key, value) {
	const record = Object.create(null);
	record[key] = value;
	return Object.freeze(record);
}
export { mergeHonuaErrorContext as n, HonuaSdkError as t };
