import { t as __vitePreload } from "./preload-helper-CpbbYwza.js";
// .tmp/sample-runner/4e0b2f93-26cc-493d-8012-e4fc4c62b30e/packed-sdk/extract/package/dist/src/core/error-classifications.js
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
	"core.spec.transient": "P",
	"core.spec.rejected": "p",
	"core.spec.invalid-request": "v",
	"core.capabilities-xml.parse": "p",
	"core.wfs-capabilities-parse": "p",
	"core.tile-contract.invalid": "v",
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
// .tmp/sample-runner/4e0b2f93-26cc-493d-8012-e4fc4c62b30e/packed-sdk/extract/package/dist/src/core/error-envelope.js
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
		if (!isRecord$7(error) || Array.isArray(error)) return false;
		const kind = ownDataProperty(error, "kind");
		const code = ownDataProperty(error, "code");
		if (kind !== "honua.sdk.error.v1" || typeof code !== "string" || !isHonuaErrorCode(code)) return false;
		const [domain, category, retryable] = HONUA_ERROR_RUNTIME_CLASSIFICATIONS[code];
		const context = ownDataProperty(error, "context");
		const name = ownDataProperty(error, "name");
		return ownDataProperty(error, "domain") === domain && ownDataProperty(error, "retryable") === retryable && ownDataProperty(error, "category") === category && typeof name === "string" && isRecord$7(context) && !Array.isArray(context);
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
		context: isRecord$7(context) && !Array.isArray(context) ? sanitizeHonuaErrorContext(context) : emptyContext(),
		...cause ? { cause } : {}
	};
}
function isTerminalFailureReceipt(value) {
	return isRecord$7(value) && typeof ownDataProperty(value, "kind") === "string" && typeof ownDataProperty(value, "retryable") === "boolean" && Array.isArray(ownDataProperty(value, "fieldErrors")) && isRecord$7(ownDataProperty(value, "protocolMetadata"));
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
	if (isRecord$7(value)) return sanitizeRecord(value, seen, depth);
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
function isRecord$7(value) {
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
	..."Abort AdminApi AgentExecution AgentSafety AgentTool Analytics ArrowWkb Auth AutomaticMapLibreIntegration AutomaticMapLibreStrategy CapabilitiesXml CapabilityManifestContract CapabilityNotSupported CesiumEntityAdapter CesiumSceneMount CesiumSceneOwner Cog CogMapLibre Collaboration ColumnarPatch ColumnarTransfer ColumnarWorker ComponentCatalog Controller Coverage CoverageService DataToMapBridge DeckGlAdapter DiagnosticSafety Discovery ExplorationContext FeatureEditorOffline GeneratedApp GeoArrow Geometry Grpc Http JobFailed JobPollTimeout KeplerBridge LegendDerive MapDocument MapLibreRasterStrategy MapLibreSourceAdapter Network NlMapControl OfflineEditQueue OfflineRegion OperatorApp OperatorApproval OperatorExecution OperatorIntent OperatorMap OperatorPlan OptionalGrpcPeer PluginRegistry PmtilesLifecycle QuantizedMesh QueryPlanExecution QueryPlanning RasterBudget RateLimit RealtimeReconciliation RealtimeResume ReplicaSync RuntimeDiagnostic SceneAccessSession SceneStateSync Sdk SessionData Spec StacConformance Studio TemporalPlayback TileContract Timeout Warehouse WcsException WfsCapabilitiesParse WfsException WfsProtocol WmsCapabilitiesParse WmtsCapabilitiesParse Zarr ZarrService".split(" ").map((stem) => `Honua${stem}Error`)
]);
function emptyContext() {
	return Object.freeze(Object.create(null));
}
function frozenRecord(key, value) {
	const record = Object.create(null);
	record[key] = value;
	return Object.freeze(record);
}
// .tmp/sample-runner/4e0b2f93-26cc-493d-8012-e4fc4c62b30e/packed-sdk/extract/package/dist/src/core/errors.js
/**
* Tagged hierarchy for the migrated Honua SDK error domains. The common
* `isHonuaError(error)` guard also recognizes migrated query, map, runtime,
* realtime, offline, and plugin subclasses. See
* [`docs/errors.md`](../../docs/errors.md) for exact coverage, residual domains,
* recovery hints, and the retryability classification.
*
* @example
* ```ts
* import {
*   HonuaHttpError,
*   HonuaTimeoutError,
*   HonuaCapabilityNotSupportedError,
*   isHonuaError,
* } from "@honua/sdk-js";
*
* try {
*   await dataset.source("parcels")!.queryAll({ pagination: { limit: 100 } });
* } catch (error) {
*   if (!isHonuaError(error)) throw error;
*   if (error instanceof HonuaCapabilityNotSupportedError) return fallback();
*   if (error instanceof HonuaAuthError && error.statusCode === 401) {
*     await refreshCredentials();
*     return retry();
*   }
*   if (error instanceof HonuaTimeoutError) return notifyUser("Server slow");
*   throw error;
* }
* ```
*
* @packageDocumentation
*/
/**
* Thrown when a geometry cannot be classified without guessing. The structured
* `reason` and `detail` fields let callers distinguish an unsupported shape from
* a recognized-but-malformed geometry without parsing the message.
*/
var HonuaGeometryError = class extends HonuaSdkError {
	reason;
	detail;
	constructor(reason, message, detail, options = {}) {
		super(`core.geometry.${reason}`, message, {
			...options,
			context: mergeHonuaErrorContext(detail, options.context)
		});
		this.reason = reason;
		this.detail = detail;
		this.name = "HonuaGeometryError";
	}
};
/**
* Thrown when the server returns a non-2xx HTTP status (except 401/403, which
* throw {@link HonuaAuthError}). Branch on `.statusCode` and `.receipt` to
* decide recovery.
*
* @see [`docs/errors.md`](../../docs/errors.md)
*/
var HonuaHttpError = class extends HonuaSdkError {
	statusCode;
	body;
	receipt;
	constructor(statusCode, message, body, options = {}) {
		const receipt = httpFailureReceipt(statusCode, body, options);
		super(receipt.retryable ? "core.http.transient" : "core.http.rejected", `HTTP ${statusCode}: ${message}`, {
			...options,
			requestId: options.requestId ?? receipt.correlationId,
			receipt,
			context: mergeHonuaErrorContext(options.context, { statusCode })
		});
		this.name = "HonuaHttpError";
		this.statusCode = statusCode;
		this.body = body;
		this.receipt = receipt;
	}
};
/**
* Thrown when the server throttles a request (HTTP `429 Too Many Requests` or a
* GeoServices 429 error envelope). Subclasses {@link HonuaHttpError} so existing
* `catch (e) { if (e instanceof HonuaHttpError) ... }` handlers continue to match,
* while exposing normalized `retryAfterMs` and `retryAfterSeconds` hints.
*/
var HonuaRateLimitError = class extends HonuaHttpError {
	retryAfterMs;
	retryAfterSeconds;
	constructor(message, body, options = {}) {
		super(429, message, body, options);
		this.name = "HonuaRateLimitError";
		const resolvedMs = options.retryAfterMs !== void 0 && Number.isFinite(options.retryAfterMs) ? Math.max(0, options.retryAfterMs) : options.retryAfterSeconds !== void 0 && Number.isFinite(options.retryAfterSeconds) ? Math.max(0, options.retryAfterSeconds * 1e3) : this.receipt.retryAfterMs;
		this.retryAfterMs = resolvedMs;
		this.retryAfterSeconds = options.retryAfterSeconds !== void 0 && Number.isFinite(options.retryAfterSeconds) ? Math.max(0, options.retryAfterSeconds) : resolvedMs !== void 0 ? resolvedMs / 1e3 : void 0;
	}
};
/** Thrown when a request exceeds the configured timeout. */
var HonuaTimeoutError = class extends HonuaSdkError {
	timeoutMs;
	constructor(timeoutMs, options = {}) {
		super("core.timeout", `Request timed out after ${timeoutMs}ms`, {
			...options,
			context: mergeHonuaErrorContext(options.context, { timeoutMs })
		});
		this.name = "HonuaTimeoutError";
		this.timeoutMs = timeoutMs;
	}
};
/** Thrown when a network-level failure occurs (DNS, connection refused, etc.). */
var HonuaNetworkError = class extends HonuaSdkError {
	cause;
	constructor(message, cause, metadata = {}) {
		super("core.network", message, {
			...metadata,
			cause
		});
		this.name = "HonuaNetworkError";
		this.cause = cause;
	}
};
/** Thrown when a request is aborted via a caller-provided AbortSignal. */
var HonuaAbortError = class extends HonuaSdkError {
	constructor(message = "Request was aborted", options = {}) {
		super("core.cancelled", message, options);
		this.name = "HonuaAbortError";
	}
};
/**
* Thrown when a `Source` is asked to perform an operation that the underlying
* protocol or server does not support and the active capability policy is
* `strict`. The `capability` field names the missing capability so callers can
* decide whether to swap protocols, fall back to a degraded strategy, or
* surface the limitation to the user.
*/
var HonuaCapabilityNotSupportedError = class extends HonuaSdkError {
	capability;
	protocol;
	sourceId;
	constructor(capability, protocol, sourceId, options = {}) {
		const message = sourceId ? `Capability "${capability}" is not supported by protocol "${protocol}" on source "${sourceId}"` : `Capability "${capability}" is not supported by protocol "${protocol}"`;
		super("core.capability-not-supported", message, {
			...options,
			context: mergeHonuaErrorContext(options.context, {
				capability,
				protocol,
				sourceId
			})
		});
		this.name = "HonuaCapabilityNotSupportedError";
		this.capability = capability;
		this.protocol = protocol;
		this.sourceId = sourceId;
	}
};
/**
* Thrown on authentication or authorization failures — both OAuth/credential
* provider failures (`interaction_required`, `refresh_failed`, `invalid_grant`)
* and HTTP `401` / `403` server rejections (`unauthorized`, `forbidden`,
* carrying `statusCode`, `receipt`, and `responseBody`). Branch on `.reason`
* (see {@link HonuaAuthErrorCode}) or `.code`.
*
* @see [`docs/errors.md`](../../docs/errors.md)
*/
var HonuaAuthError = class extends HonuaSdkError {
	reason;
	cause;
	statusCode;
	responseBody;
	constructor(reason, message, options = {}) {
		super(AUTH_ERROR_CODES[reason], message, {
			...options,
			...options.statusCode !== void 0 ? { context: mergeHonuaErrorContext(options.context, { statusCode: options.statusCode }) } : {}
		});
		this.reason = reason;
		this.name = "HonuaAuthError";
		this.cause = options.cause;
		this.statusCode = options.statusCode;
		this.responseBody = options.responseBody;
	}
};
/** Build a {@link HonuaAuthError} from an HTTP 401 or 403 response with a terminal receipt. */
function createHttpAuthError(statusCode, message, options = {}) {
	const { body, ...httpOptions } = options;
	const receipt = httpFailureReceipt(statusCode, body, httpOptions);
	return new HonuaAuthError(statusCode === 401 ? "unauthorized" : "forbidden", `HTTP ${statusCode}: ${message}`, {
		...httpOptions,
		statusCode,
		responseBody: body,
		receipt,
		requestId: httpOptions.requestId ?? receipt.correlationId
	});
}
var HTTP_RETRYABLE_STATUSES = /* @__PURE__ */ new Set([
	408,
	429,
	502,
	503,
	504
]);
var AUTH_ERROR_CODES = {
	interaction_required: "core.auth.interaction-required",
	refresh_failed: "core.auth.refresh-failed",
	invalid_grant: "core.auth.invalid-grant",
	unauthorized: "core.auth.unauthorized",
	forbidden: "core.auth.forbidden"
};
/**
* Parse an explicit server retryability override from a parsed HTTP response
* body (`error.retryable` or root `retryable`) or normalized response headers
* (`honua-retryable` / `honua-error-retryable`). Returns `undefined` when no
* explicit directive is present so callers can apply status-based defaults.
*/
function parseExplicitHttpRetryable(body, headers) {
	const root = isObject$1(body) ? body : void 0;
	const bodyRetryable = booleanValue((root && isObject$1(root.error) ? root.error : void 0)?.retryable) ?? booleanValue(root?.retryable);
	if (bodyRetryable !== void 0) return bodyRetryable;
	return parseBoolean(firstMetadata(headers, "honua-retryable", "honua-error-retryable"));
}
function httpFailureReceipt(statusCode, body, options) {
	const root = isObject$1(body) ? body : void 0;
	const protocolError = root && isObject$1(root.error) ? root.error : void 0;
	const source = protocolError ?? root;
	const protocolCode = options.protocolCode ?? scalarCode(protocolError?.code);
	const classificationCode = typeof protocolCode === "number" ? protocolCode : statusCode;
	const metadata = metadataRecord(options.responseHeaders);
	const bodyKind = stringValue(source?.kind);
	const kind = isFailureKind(bodyKind) ? bodyKind : failureKindForHttp(classificationCode, statusCode);
	const code = stringValue(source?.machineCode) ?? stringValue(source?.code) ?? stringValue(root?.code) ?? defaultCode(kind);
	const explicitRetryable = parseExplicitHttpRetryable(body, metadata);
	const retryAfterSeconds = numberValue(source?.retryAfterSeconds) ?? numberValue(root?.retryAfterSeconds);
	const headerDelay = parseRetryAfter(metadataGetter(options.responseHeaders));
	const correlationId = stringValue(source?.correlationId) ?? stringValue(root?.correlationId) ?? firstMetadata(metadata, "x-correlation-id", "honua-request-id", "x-request-id", "honua-correlation-id");
	const fieldErrors = parseFieldFailures(source?.errors ?? root?.errors);
	return freezeReceipt({
		transportStatus: options.transportStatus ?? statusCode,
		...protocolCode !== void 0 ? { protocolCode } : {},
		kind,
		...code ? { code } : {},
		retryable: explicitRetryable ?? (HTTP_RETRYABLE_STATUSES.has(classificationCode) || HTTP_RETRYABLE_STATUSES.has(options.transportStatus ?? statusCode)),
		...retryAfterSeconds !== void 0 ? { retryAfterMs: Math.max(0, retryAfterSeconds * 1e3) } : headerDelay !== void 0 ? { retryAfterMs: headerDelay } : {},
		...correlationId ? { correlationId } : {},
		fieldErrors,
		protocolMetadata: {
			initial: metadata,
			trailing: emptyMetadata()
		}
	});
}
function failureKindForHttp(code, transportStatus) {
	if (code === 401 || code === 498 || code === 499) return "authentication";
	if (code === 403) return "authorization";
	if (code === 404) return "not-found";
	if (code === 400 || code === 422) return "validation";
	if (code === 409 || code === 412 || code === 428) return "conflict";
	if (code === 429) return "throttled";
	if (HTTP_RETRYABLE_STATUSES.has(code) || transportStatus >= 500) return "unavailable";
	return "unknown";
}
function defaultCode(kind) {
	return {
		authentication: "authentication_required",
		authorization: "permission_denied",
		"not-found": "resource_not_found",
		validation: "validation_failed",
		conflict: "resource_conflict",
		throttled: "rate_limit_exceeded",
		unavailable: "service_unavailable",
		unknown: "unknown_failure"
	}[kind];
}
function metadataRecord(value) {
	const result = Object.create(null);
	const add = (key, item) => {
		const normalized = key.toLowerCase();
		if (SENSITIVE_METADATA_KEYS.has(normalized)) return;
		const values = Array.isArray(item) ? item.filter((entry) => typeof entry === "string") : [String(item)];
		if (values.length > 0) result[normalized] = Object.freeze(values.slice(0, 20));
	};
	if (value && typeof value.entries === "function") for (const [key, item] of value.entries()) add(key, item);
	else if (isObject$1(value)) for (const [key, item] of Object.entries(value)) add(key, item);
	return Object.freeze(result);
}
function metadataGetter(value) {
	if (value && typeof value.get === "function") return value;
	return metadataGetterFromRecords(metadataRecord(value));
}
function metadataGetterFromRecords(...records) {
	return { get(name) {
		for (const record of records) {
			const value = firstMetadata(record, name);
			if (value) return value;
		}
		return null;
	} };
}
function firstMetadata(record, ...keys) {
	for (const key of keys) {
		const value = record[key.toLowerCase()]?.[0];
		if (value) return value;
	}
}
function parseRetryAfter(headers) {
	const value = headers.get("retry-after")?.trim();
	if (!value) return void 0;
	const seconds = Number(value);
	if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1e3;
	const target = Date.parse(value);
	return Number.isFinite(target) ? Math.max(0, target - Date.now()) : void 0;
}
function parseFieldFailures(value) {
	if (!Array.isArray(value)) return Object.freeze([]);
	return Object.freeze(value.filter(isObject$1).map((item) => {
		const code = stringValue(item.code);
		const severity = stringValue(item.severity);
		const path = stringValue(item.path);
		const fieldId = stringValue(item.fieldId);
		const itemIndex = numberValue(item.itemIndex);
		const message = stringValue(item.message);
		return Object.freeze({
			...code ? { code } : {},
			...severity ? { severity } : {},
			...path ? { path } : {},
			...fieldId ? { fieldId } : {},
			...itemIndex !== void 0 ? { itemIndex } : {},
			...message ? { message } : {}
		});
	}));
}
function freezeReceipt(receipt) {
	return Object.freeze({
		...receipt,
		fieldErrors: Object.freeze([...receipt.fieldErrors]),
		protocolMetadata: Object.freeze({
			initial: receipt.protocolMetadata.initial,
			trailing: receipt.protocolMetadata.trailing
		})
	});
}
function emptyMetadata() {
	return Object.freeze(Object.create(null));
}
function scalarCode(value) {
	return typeof value === "number" || typeof value === "string" ? value : void 0;
}
function stringValue(value) {
	return typeof value === "string" && value.length > 0 ? value : void 0;
}
function booleanValue(value) {
	return typeof value === "boolean" ? value : void 0;
}
function parseBoolean(value) {
	const normalized = value?.trim().toLowerCase();
	if (normalized === "true") return true;
	if (normalized === "false") return false;
}
function numberValue(value) {
	return typeof value === "number" && Number.isFinite(value) ? value : void 0;
}
function isFailureKind(value) {
	return value !== void 0 && FAILURE_KINDS.has(value);
}
function isObject$1(value) {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
var FAILURE_KINDS = /* @__PURE__ */ new Set([
	"authentication",
	"authorization",
	"not-found",
	"validation",
	"conflict",
	"throttled",
	"unavailable",
	"unknown"
]);
var SENSITIVE_METADATA_KEYS = /* @__PURE__ */ new Set([
	"authorization",
	"cookie",
	"proxy-authorization",
	"set-cookie",
	"x-api-key",
	"x-honua-token"
]);
function createHonuaCacheState(init) {
	return {
		scope: init.scope,
		status: init.status,
		keyFingerprint: init.keyFingerprint,
		...init.ageMs !== void 0 ? { ageMs: Math.max(0, Math.trunc(init.ageMs)) } : {},
		...init.ttlMs !== void 0 ? { ttlMs: Math.max(0, Math.trunc(init.ttlMs)) } : {},
		...init.staleIfErrorMs !== void 0 ? { staleIfErrorMs: Math.max(0, Math.trunc(init.staleIfErrorMs)) } : {},
		...init.revalidatedAt ? { revalidatedAt: init.revalidatedAt } : {},
		...init.sourceUpdatedAt ? { sourceUpdatedAt: init.sourceUpdatedAt } : {},
		...hasHonuaCacheValidator(init.validator) ? { validator: init.validator } : {},
		...init.invalidationReason ? { invalidationReason: init.invalidationReason } : {},
		...init.refreshErrorId ? { refreshErrorId: init.refreshErrorId } : {}
	};
}
function normalizeHonuaMetadataRequestOptions(options = {}) {
	const ttlMs = normalizeNonNegativeInteger(options.ttlMs) ?? 3e5;
	const staleIfErrorMs = normalizeNonNegativeInteger(options.staleIfErrorMs) ?? 36e5;
	const maxResponseBytes = normalizeMaximumResponseBytes(options.maxResponseBytes);
	return {
		...options.signal ? { signal: options.signal } : {},
		refresh: options.refresh === true,
		cache: options.cache === "bypass" ? "bypass" : "default",
		staleIfError: options.staleIfError !== false,
		ttlMs,
		staleIfErrorMs,
		...maxResponseBytes !== void 0 ? { maxResponseBytes } : {}
	};
}
function isHonuaCacheEntryFresh(cachedAtMs, now, ttlMs) {
	return ttlMs === void 0 || Math.max(0, now - cachedAtMs) < ttlMs;
}
function honuaCacheValidatorFromHeaders(headers) {
	const etag = headers.get("etag") ?? void 0;
	const lastModified = headers.get("last-modified") ?? void 0;
	return hasHonuaCacheValidator({
		etag,
		lastModified
	}) ? {
		...etag ? { etag } : {},
		...lastModified ? { lastModified } : {}
	} : void 0;
}
function honuaMetadataRequestHeaders(options) {
	const headers = { Accept: options.accept ?? "application/json" };
	if (options.bypass) {
		headers["Cache-Control"] = "no-store";
		headers.Pragma = "no-cache";
		return headers;
	}
	if (options.refresh) {
		headers["Cache-Control"] = "no-cache";
		if (options.validator?.etag) headers["If-None-Match"] = options.validator.etag;
		if (options.validator?.lastModified) headers["If-Modified-Since"] = options.validator.lastModified;
	}
	return headers;
}
function withHonuaCacheState(value, cache) {
	if (typeof value !== "object" || value === null || Array.isArray(value)) return value;
	return {
		...value,
		cache
	};
}
function withoutHonuaCacheState(value) {
	if (typeof value !== "object" || value === null || Array.isArray(value)) return value;
	const { cache: _cache, ...rest } = value;
	return rest;
}
function hasHonuaCacheValidator(value) {
	return Boolean(value?.etag || value?.lastModified);
}
function normalizeNonNegativeInteger(value) {
	if (typeof value !== "number" || !Number.isFinite(value)) return;
	return Math.max(0, Math.trunc(value));
}
function normalizeMaximumResponseBytes(value) {
	if (value === void 0) return void 0;
	if (!Number.isSafeInteger(value) || value <= 0) throw new TypeError("maxResponseBytes must be a positive safe integer.");
	return value;
}
// .tmp/sample-runner/4e0b2f93-26cc-493d-8012-e4fc4c62b30e/packed-sdk/extract/package/dist/src/core/path-utils.js
/**
* Linear-time string trimming helpers used for URL and path normalization.
*
* These intentionally avoid regular expressions such as `\/+$` or `^\/+`.
* Anchored quantifier regexes over repeated characters can exhibit
* super-linear (polynomial) matching on adversarial input, so the helpers
* below scan from the relevant end with simple index arithmetic, which is
* always O(n) regardless of input shape.
*/
/** Remove every trailing `/` character from `value`. */
function trimTrailingSlashes(value) {
	let end = value.length;
	while (end > 0 && value.charCodeAt(end - 1) === 47) end -= 1;
	return end === value.length ? value : value.slice(0, end);
}
/**
* Return `value` with any `?query` suffix removed (the fragment, if present,
* is preserved). Equivalent to `value.replace(/\?.*$/, "")`.
*/
function stripQuery(value) {
	const index = value.indexOf("?");
	return index < 0 ? value : value.slice(0, index);
}
/**
* Percent-encode a single URL path segment, rejecting dot segments (`.` and
* `..`) that `encodeURIComponent` leaves unescaped and that URL resolvers treat
* as path traversal.
*/
function encodePathSegment(segment) {
	if (segment === "." || segment === "..") throw new Error(`Invalid path segment "${segment}": path traversal segments are not allowed.`);
	return encodeURIComponent(segment);
}
/**
* Encode an Esri-style `serviceId` for use as a URL path segment, preserving
* folder structure.
*
* Esri/GeoServices services may be folder-organized, e.g.
* `MyFolder/MyService`. Naively passing the whole id through
* `encodeURIComponent` percent-encodes the `/` separator (`%2F`), collapsing
* the folder and service into a single path segment that the server cannot
* route. This helper splits on `/`, encodes each non-empty segment
* individually, and rejoins with `/` so the folder path is preserved while
* special characters within a segment (spaces, `&`, etc.) are still encoded.
*
* A plain `serviceId` without slashes behaves exactly like
* `encodeURIComponent(serviceId)` (while rejecting `.` and `..` traversal
* segments). Empty segments produced by leading, trailing, or doubled slashes
* are dropped so the result never contains stray `/` runs. Use
* {@link encodePathSegments} instead when empty segments must be preserved
* verbatim.
*/
function encodeServiceIdPath(serviceId) {
	const segments = serviceId.split("/").filter((segment) => segment.length > 0);
	if (segments.some(isDotSegment)) throw new TypeError(`Service id "${serviceId}" must not contain "." or ".." path segments.`);
	if (!serviceId.includes("/")) return encodePathSegment(serviceId);
	return segments.map((segment) => encodePathSegment(segment)).join("/");
}
function isDotSegment(segment) {
	return segment === "." || segment === "..";
}
/**
* Render a layer or object id as a single URL path segment.
*
* GeoServices layer and object ids are non-negative integers. A value that is
* not (for example a string carrying `/` or `..` from an untrusted item) would
* otherwise be interpolated verbatim and address a different path on the same
* host, so it is refused. Digit-only strings are accepted for object ids that
* arrive as text.
*/
function numericPathSegment(value, label) {
	if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) return String(value);
	if (typeof value === "string" && /^\d{1,16}$/.test(value) && Number.isSafeInteger(Number(value))) return value;
	throw new TypeError(`${label} must be a non-negative integer.`);
}
/**
* `/rest/services/{serviceId}/{server}/{layerId}` with the service id encoded
* by {@link encodeServiceIdPath} and the layer id checked by
* {@link numericPathSegment}.
*/
function restLayerPath(serviceId, server, layerId) {
	return `/rest/services/${encodeServiceIdPath(serviceId)}/${server}/${numericPathSegment(layerId, "layerId")}`;
}
// .tmp/sample-runner/4e0b2f93-26cc-493d-8012-e4fc4c62b30e/packed-sdk/extract/package/dist/src/core/protocol-transport.js
/** Extract a {@link HonuaProtocolTransport} from either a direct transport or a carrier. */
function resolveProtocolTransport(target) {
	if ("protocolTransport" in target && target.protocolTransport !== void 0) return target.protocolTransport;
	return target;
}
/**
* Invoke a protocol wire function over either a bare {@link HonuaProtocolTransport}
* or a carrier (such as `HonuaClient`), honoring any matching method on the carrier
* when present so existing `HonuaClient` spies and test stubs keep working.
*/
function dispatchProtocolCall(target, methodName, ...invocation) {
	const [wireFn, ...args] = invocation;
	const candidate = target[methodName];
	if (typeof candidate === "function") return candidate.apply(target, args);
	return wireFn(resolveProtocolTransport(target), ...args);
}
// .tmp/sample-runner/4e0b2f93-26cc-493d-8012-e4fc4c62b30e/packed-sdk/extract/package/dist/src/core/wire-shared.js
/**
* Helpers shared across the per-protocol wire modules and the client's
* transport core: header merging and the common OGC metadata query-param
* builder plus CSV normalizers. Kept transport-agnostic so both
* `HonuaClient` and the protocol modules can import them without a cycle.
*
* @module
*/
function appendHeaderEntries(headers, setEntry) {
	if (headers instanceof Headers) {
		for (const [key, value] of headers.entries()) setEntry(key, value);
		return;
	}
	if (Array.isArray(headers)) {
		for (const [key, value] of headers) setEntry(key, value);
		return;
	}
	for (const [key, value] of Object.entries(headers)) {
		if (value === void 0 || value === null) continue;
		setEntry(key, String(value));
	}
}
/**
* Merge any number of `HeadersInit` values into a plain `Record<string,string>`,
* with later entries overriding earlier ones case-insensitively while preserving
* the latest casing. Accepts `Headers`, tuple arrays, and plain objects;
* `undefined`/`null` object values are skipped.
*/
function mergeHeaders(...headersList) {
	const merged = {};
	const keysByLower = /* @__PURE__ */ new Map();
	const setEntry = (key, value) => {
		const lower = key.toLowerCase();
		const existing = keysByLower.get(lower);
		if (existing !== void 0 && existing !== key) delete merged[existing];
		keysByLower.set(lower, key);
		merged[key] = value;
	};
	for (const headers of headersList) if (headers) appendHeaderEntries(headers, setEntry);
	return merged;
}
/**
* True when a GeoServices/FeatureServer response advertises more pages via
* `exceededTransferLimit`. GeoServices servers clamp `resultRecordCount` to
* their `maxRecordCount` and set this flag when more rows remain, so
* offset-paginated fetch-all loops must keep paging while it is set — advancing
* by the actual returned row count, never a fixed `page * pageSize` stride that
* would skip the rows the server capped off — rather than stopping on the first
* page that comes back shorter than the requested `pageSize`.
*/
function responseExceededTransferLimit(response) {
	return typeof response === "object" && response !== null && response.exceededTransferLimit === true;
}
function nonEmptyString(value) {
	return typeof value === "string" && value.length > 0 ? value : void 0;
}
/** Normalize a credential provider result into a canonical credential bag. */
function normalizeAuthCredentials(value) {
	if (typeof value === "string") return value.length > 0 ? { bearerToken: value } : void 0;
	if (!value) return void 0;
	const apiKey = nonEmptyString(value.apiKey);
	const bearerToken = nonEmptyString(value.bearerToken);
	const authorization = nonEmptyString(value.authorization);
	if (!apiKey && !bearerToken && !authorization) return void 0;
	return {
		...apiKey ? { apiKey } : {},
		...bearerToken ? { bearerToken } : {},
		...authorization ? { authorization } : {},
		...value.expiresAt !== void 0 ? { expiresAt: value.expiresAt } : {}
	};
}
/** Project normalized auth credentials onto outgoing request headers. */
function authHeadersFromCredentials(credentials) {
	const authorization = credentials.authorization ?? (credentials.bearerToken ? `Bearer ${credentials.bearerToken}` : void 0);
	if (!credentials.apiKey && !authorization) return void 0;
	return {
		...credentials.apiKey ? { "X-API-Key": credentials.apiKey } : {},
		...authorization ? { Authorization: authorization } : {}
	};
}
/** Race a promise against an optional AbortSignal, rejecting with HonuaAbortError on abort. */
function awaitAbortable(value, signal) {
	const pending = Promise.resolve(value);
	if (!signal) return pending;
	if (signal.aborted) {
		pending.catch(() => void 0);
		return Promise.reject(new HonuaAbortError());
	}
	return new Promise((resolve, reject) => {
		let settled = false;
		const finish = (callback) => {
			if (settled) return;
			settled = true;
			signal.removeEventListener("abort", abort);
			callback();
		};
		const abort = () => finish(() => reject(new HonuaAbortError()));
		signal.addEventListener("abort", abort, { once: true });
		pending.then((result) => finish(() => resolve(result)), (error) => finish(() => reject(error)));
	});
}
// .tmp/sample-runner/4e0b2f93-26cc-493d-8012-e4fc4c62b30e/packed-sdk/extract/package/dist/src/widget-capabilities.js
async function applyToFeatures(features, change, applyEdits) {
	const applied = [];
	const rejected = [];
	for (const feature of features) {
		const update = { attributes: {
			...feature.attributes ?? {},
			...change
		} };
		const result = await applyEdits({ update });
		if (result.error || result.reason) rejected.push({
			feature,
			reason: result.reason ?? result.error ?? "rejected"
		});
		else applied.push(update);
	}
	return {
		applied,
		rejected
	};
}
// .tmp/sample-runner/4e0b2f93-26cc-493d-8012-e4fc4c62b30e/packed-sdk/extract/package/dist/src/client-compat/event-bus.js
var CompatEventBus = class {
	listenersByType;
	anyListeners;
	constructor() {
		this.listenersByType = /* @__PURE__ */ new Map();
		this.anyListeners = /* @__PURE__ */ new Set();
	}
	on(type, listener) {
		let listeners = this.listenersByType.get(type);
		if (!listeners) {
			listeners = /* @__PURE__ */ new Set();
			this.listenersByType.set(type, listeners);
		}
		const untypedListener = listener;
		listeners.add(untypedListener);
		return { remove: () => {
			listeners?.delete(untypedListener);
		} };
	}
	onAny(listener) {
		const untypedListener = listener;
		this.anyListeners.add(untypedListener);
		return { remove: () => {
			this.anyListeners.delete(untypedListener);
		} };
	}
	emit(type, payload, source = void 0) {
		const event = {
			type,
			payload,
			source,
			timestamp: Date.now()
		};
		this.dispatchToTypeListeners(type, event);
		this.dispatchToAnyListeners(event);
		return event;
	}
	clear() {
		this.listenersByType.clear();
		this.anyListeners.clear();
	}
	dispatchToTypeListeners(type, event) {
		const listeners = this.listenersByType.get(type);
		if (!listeners) return;
		for (const listener of listeners) this.safeInvoke(listener, event);
	}
	dispatchToAnyListeners(event) {
		for (const listener of this.anyListeners) this.safeInvoke(listener, event);
	}
	safeInvoke(listener, event) {
		try {
			listener(event);
		} catch {}
	}
};
function resolveCompatEventBus(...candidates) {
	for (const candidate of candidates) {
		if (!isRecord$6(candidate)) continue;
		if (candidate.eventBus instanceof CompatEventBus) return candidate.eventBus;
	}
}
function safeInvokeCompatListener(listener, value) {
	try {
		listener(value);
	} catch {}
}
function isRecord$6(value) {
	return typeof value === "object" && value !== null;
}
// .tmp/sample-runner/4e0b2f93-26cc-493d-8012-e4fc4c62b30e/packed-sdk/extract/package/dist/src/core/geometry-input-sr.js
/** GeoServices query geometry defaults to WGS84, never the target layer CRS. */
function geometryInputSpatialReference(geometry) {
	if (typeof geometry === "string") try {
		geometry = JSON.parse(geometry);
	} catch {
		return 4326;
	}
	if (typeof geometry !== "object" || geometry === null || !("spatialReference" in geometry)) return 4326;
	const sr = geometry.spatialReference;
	if (typeof sr === "object" && sr !== null) {
		if ("wkt" in sr && typeof sr.wkt === "string" && sr.wkt.trim()) return JSON.stringify(sr);
		if ("latestWkid" in sr && typeof sr.latestWkid === "number" && Number.isInteger(sr.latestWkid) && sr.latestWkid > 0) return sr.latestWkid;
		if ("wkid" in sr && typeof sr.wkid === "number" && Number.isInteger(sr.wkid) && sr.wkid > 0) return sr.wkid;
	}
	throw new HonuaGeometryError("malformed-geometry", "Query geometry has an invalid spatialReference", {
		operation: "query-input-spatial-reference",
		reason: "invalid-spatial-reference"
	});
}
// .tmp/sample-runner/4e0b2f93-26cc-493d-8012-e4fc4c62b30e/packed-sdk/extract/package/dist/src/core/geoservices.js
/**
* Esri GeoServices wire methods: service/layer metadata plus the
* FeatureServer / MapServer operation endpoints (query, applyEdits,
* related-records, export, legend, identify, find). Concrete URL-building
* and param serialization invoked against an injected
* {@link HonuaProtocolTransport}. The `HonuaClient` facade delegates here;
* the gRPC-web fast path for `queryFeatures` is orchestrated by the client.
*
* @module
*/
async function getLayerMetadata(transport, serviceId, layerId, options = {}) {
	const query = new URLSearchParams({ f: "json" });
	const path = `${restLayerPath(serviceId, "FeatureServer", layerId)}?${query.toString()}`;
	return transport.requestCachedMetadataJson(`geoservices-feature:${serviceId}:${layerId}`, path, options);
}
function queryMethod(method, path, params, baseUrl) {
	if (method !== void 0) return method;
	const url = new URL(`${baseUrl}${path}?${params.toString()}`, globalThis.location?.href ?? "https://honua.invalid");
	return url.pathname.length + url.search.length > 2e3 ? "POST" : "GET";
}
/**
* REST portion of `client.queryFeatures` (the gRPC-web fast path is
* orchestrated by the client). Maps directly to the FeatureServer `query`
* endpoint, optionally negotiating a PBF response on `GET` when
* `preferBinary` is set.
*/
async function queryFeaturesRest(transport, request, preferBinary) {
	const params = new URLSearchParams();
	params.set("f", preferBinary && (request.method === void 0 || request.method === "GET") ? "pbf" : "json");
	params.set("where", request.where ?? "1=1");
	applyOutFields(params, request);
	params.set("returnGeometry", String(request.returnGeometry ?? true));
	serializeQueryParams(params, request);
	appendQueryExtraParams(params, request);
	const path = `${restLayerPath(request.serviceId, "FeatureServer", request.layerId)}/query`;
	const method = queryMethod(request.method, path, params, transport.baseUrl);
	const usePbf = preferBinary && method === "GET";
	if (request.method === void 0 && method === "POST" && params.get("f") === "pbf") params.set("f", "json");
	if (usePbf) return transport.requestBinaryWithJsonFallback("GET", `${path}?${params.toString()}`, params, request.signal);
	if (method === "GET") return transport.requestJson("GET", `${path}?${params.toString()}`, void 0, request.signal);
	return transport.requestJson("POST", path, {
		headers: { "Content-Type": "application/x-www-form-urlencoded" },
		body: params.toString()
	}, request.signal, request.method === void 0 ? { readOnlyQuery: true } : void 0);
}
async function applyEdits(transport, request) {
	const path = `${restLayerPath(request.serviceId, "FeatureServer", request.layerId)}/applyEdits`;
	const params = new URLSearchParams();
	params.set("f", "json");
	params.set("rollbackOnFailure", String(request.rollbackOnFailure ?? true));
	if (request.adds !== void 0) params.set("adds", encodeFormValue(request.adds));
	if (request.updates !== void 0) params.set("updates", encodeFormValue(request.updates));
	refuseFeatureGlobalIds(request, request.serviceId);
	if (request.useGlobalIds === true) params.set("useGlobalIds", "true");
	if (request.deletes !== void 0) params.set("deletes", request.useGlobalIds === true ? encodeGlobalIdDeletes(request.deletes) : encodeDeletesValue(request.deletes));
	return transport.requestJson("POST", path, {
		headers: { "Content-Type": "application/x-www-form-urlencoded" },
		body: params.toString()
	}, request.signal);
}
async function queryRelatedRecords(transport, request) {
	return requestRelatedRecords(transport, request, "FeatureServer");
}
function relatedRecordsParams(request) {
	const params = new URLSearchParams();
	params.set("f", "json");
	params.set("relationshipId", String(request.relationshipId));
	if (request.objectIds !== void 0) params.set("objectIds", Array.isArray(request.objectIds) ? request.objectIds.join(",") : String(request.objectIds));
	params.set("where", request.where ?? "1=1");
	params.set("outFields", normalizeOutFields(request.outFields));
	params.set("returnGeometry", String(request.returnGeometry ?? true));
	if (request.resultOffset !== void 0) params.set("resultOffset", String(request.resultOffset));
	if (request.resultRecordCount !== void 0) params.set("resultRecordCount", String(request.resultRecordCount));
	for (const [key, value] of Object.entries(request.extraParams ?? {})) params.set(key, String(value));
	return params;
}
async function requestRelatedRecords(transport, request, serviceKind) {
	const params = relatedRecordsParams(request);
	const path = `${restLayerPath(request.serviceId, serviceKind, request.layerId)}/queryRelatedRecords`;
	if ((request.method ?? "GET") === "GET") return transport.requestJson("GET", `${path}?${params.toString()}`, void 0, request.signal);
	return transport.requestJson("POST", path, {
		headers: { "Content-Type": "application/x-www-form-urlencoded" },
		body: params.toString()
	}, request.signal);
}
function normalizeOutFields(outFields) {
	if (outFields === void 0) return "*";
	if (Array.isArray(outFields)) return outFields.length > 0 ? outFields.join(",") : "";
	return outFields;
}
/**
* Count-only and IDs-only queries must not send `outFields`. Some servers
* reject the combination. Flag values follow `parseExtraBoolean` in
* `grpc-adapter.ts`: boolean, non-zero numbers, and the strings
* `true` / `1` / `yes` (trimmed, case-insensitive).
*/
function querySuppressesOutFields(extraParams) {
	return extraParamIsTrue(extraParams, "returnCountOnly") || extraParamIsTrue(extraParams, "returnIdsOnly");
}
function extraParamIsTrue(params, key) {
	if (params === void 0) return false;
	const value = params[key];
	if (typeof value === "boolean") return value;
	if (typeof value === "number") return value !== 0;
	if (typeof value !== "string") return false;
	const normalized = value.trim().toLowerCase();
	return normalized === "true" || normalized === "1" || normalized === "yes";
}
function applyOutFields(params, request) {
	if (querySuppressesOutFields(request.extraParams)) return;
	params.set("outFields", normalizeOutFields(request.outFields));
}
function encodeFormValue(value) {
	if (typeof value === "string") return value;
	if (typeof value === "number" || typeof value === "boolean") return String(value);
	return JSON.stringify(value);
}
/** Feature-level `globalId` is gRPC only; REST keeps the GlobalID in the server's attribute. */
function refuseFeatureGlobalIds(edits, serviceId) {
	if ([...edits.adds ?? [], ...edits.updates ?? []].some((feature) => feature.globalId !== void 0)) throw new HonuaCapabilityNotSupportedError("globalId", "geoservices-feature-service", serviceId);
}
/** Service-level `edits` JSON lists global-ID deletes as GUID strings. */
function serviceGlobalIdDeletes(value) {
	return deleteTokens(value).map(String);
}
/** Empty tokens (for example `"".split(",")`) are not IDs; never turn them into object ID 0. */
function deleteTokens(value) {
	return (typeof value === "string" ? value.split(",").map((id) => id.trim()) : [...value]).filter((id) => id !== "");
}
function encodeDeletesValue(value) {
	return typeof value === "string" ? value : value.join(",");
}
/** GeoServices takes global-ID deletes as a JSON array of GUID strings. */
function encodeGlobalIdDeletes(value) {
	return JSON.stringify(serviceGlobalIdDeletes(value));
}
function serializeQueryParams(params, request) {
	if ("globalIds" in request && request.globalIds !== void 0) throw new HonuaCapabilityNotSupportedError("globalIds", "geoservices-feature-service", request.serviceId);
	if (request.outSr !== void 0) params.set("outSR", typeof request.outSr === "object" && request.outSr !== null ? JSON.stringify(request.outSr) : String(request.outSr));
	if (request.orderByFields !== void 0) params.set("orderByFields", request.orderByFields);
	if (request.objectIds !== void 0) params.set("objectIds", Array.isArray(request.objectIds) ? request.objectIds.join(",") : String(request.objectIds));
	if (request.geometry !== void 0) {
		params.set("inSR", String(request.extraParams?.inSR ?? geometryInputSpatialReference(request.geometry)));
		params.set("geometry", typeof request.geometry === "object" && request.geometry !== null ? JSON.stringify(request.geometry) : String(request.geometry));
	}
	if (request.geometryType !== void 0) params.set("geometryType", request.geometryType);
	if (request.spatialRel !== void 0) params.set("spatialRel", request.spatialRel);
	if (request.distance !== void 0) params.set("distance", String(request.distance));
	if (request.units !== void 0) params.set("units", request.units);
	if (request.nearestCount !== void 0) params.set("nearestCount", String(request.nearestCount));
	if (request.returnDistance !== void 0) params.set("returnDistance", String(request.returnDistance));
	if (request.returnDistinctValues !== void 0) params.set("returnDistinctValues", String(request.returnDistinctValues));
	if (request.returnCentroid !== void 0) params.set("returnCentroid", String(request.returnCentroid));
	if (request.returnGeometry !== false) {
		if (request.returnZ !== void 0) params.set("returnZ", String(request.returnZ));
		if (request.returnM !== void 0) params.set("returnM", String(request.returnM));
	}
	if (request.groupByFieldsForStatistics !== void 0) params.set("groupByFieldsForStatistics", request.groupByFieldsForStatistics);
	if (request.outStatistics !== void 0) params.set("outStatistics", Array.isArray(request.outStatistics) ? JSON.stringify(request.outStatistics) : String(request.outStatistics));
	if (request.resultOffset !== void 0) params.set("resultOffset", String(request.resultOffset));
	if (request.resultRecordCount !== void 0) params.set("resultRecordCount", String(request.resultRecordCount));
}
function appendQueryExtraParams(params, request) {
	if (!request.extraParams) return;
	const suppressOutFields = querySuppressesOutFields(request.extraParams);
	for (const [key, value] of Object.entries(request.extraParams)) {
		if (request.outSr !== void 0 && (key === "outSr" || key === "outSR")) continue;
		if (suppressOutFields && key === "outFields") continue;
		params.set(key, String(value));
	}
}
// .tmp/sample-runner/4e0b2f93-26cc-493d-8012-e4fc4c62b30e/packed-sdk/extract/package/dist/src/core/request-pipeline.js
var DEFAULT_TIMEOUT_MS = 3e4;
var DEFAULT_RETRY_STATUSES = /* @__PURE__ */ new Set([
	429,
	502,
	503,
	504
]);
var DEFAULT_RETRY_METHODS = /* @__PURE__ */ new Set([
	"GET",
	"HEAD",
	"PUT",
	"DELETE"
]);
function normalizeTimeoutMs(timeoutMs) {
	if (timeoutMs === void 0) return DEFAULT_TIMEOUT_MS;
	if (typeof timeoutMs !== "number" || !Number.isFinite(timeoutMs) || timeoutMs <= 0) return;
	return Math.max(1, Math.trunc(timeoutMs));
}
function resolveMaxRetries(options) {
	if (options === void 0) return 2;
	if (typeof options.maxRetries === "number" && Number.isFinite(options.maxRetries)) return Math.max(0, Math.trunc(options.maxRetries));
	return 0;
}
function normalizeRetryOptions(options) {
	if (options === false) return void 0;
	const maxRetries = resolveMaxRetries(options);
	if (maxRetries < 1) return void 0;
	const resolved = options ?? { maxRetries };
	const baseDelayMs = typeof resolved.baseDelayMs === "number" && Number.isFinite(resolved.baseDelayMs) ? Math.max(1, Math.trunc(resolved.baseDelayMs)) : 100;
	const maxDelayMs = typeof resolved.maxDelayMs === "number" && Number.isFinite(resolved.maxDelayMs) ? Math.max(baseDelayMs, Math.trunc(resolved.maxDelayMs)) : 2e3;
	const retryStatuses = new Set((resolved.retryStatuses ?? Array.from(DEFAULT_RETRY_STATUSES)).map((status) => Math.trunc(status)).filter((status) => Number.isFinite(status) && status >= 100 && status <= 599));
	if (retryStatuses.size === 0) for (const status of DEFAULT_RETRY_STATUSES) retryStatuses.add(status);
	return {
		maxRetries,
		baseDelayMs,
		maxDelayMs,
		retryStatuses
	};
}
/**
* Parse a `Retry-After` header value (delta-seconds or HTTP-date) into a delay
* in milliseconds. Shared by the REST {@link parseRetryAfterMs} response helper
* and the gRPC-web path, which reads the same header off the Connect error
* metadata (a `Headers`-shaped object) rather than a `Response`.
*/
function parseRetryAfterHeaderMs(headers) {
	const value = headers.get("retry-after");
	if (!value) return;
	const seconds = Number.parseInt(value, 10);
	if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1e3;
	const targetTime = Date.parse(value);
	if (!Number.isFinite(targetTime)) return;
	return Math.max(0, targetTime - Date.now());
}
function parseRetryAfterMs(response) {
	return parseRetryAfterHeaderMs(response.headers);
}
/**
* Decide whether a failed attempt should be retried. Idempotent/replay-safe
* methods (GET/PUT/DELETE) are retried on the configured retry statuses or on
* transient network/timeout errors; aborts are never retried. A protocol may
* explicitly identify an immutable read-query POST as replay-safe too.
* Explicit `Honua-Retryable` response headers or body `retryable` flags
* override the default status list so non-retryable 503s are never retried.
*/
function shouldRetryRequest(retryOptions, method, attempt, statusCode, error, readOnlyQuery = false) {
	if (!retryOptions || attempt >= retryOptions.maxRetries) return false;
	if (!DEFAULT_RETRY_METHODS.has(method) && !readOnlyQuery) return false;
	if (error instanceof HonuaAbortError) return false;
	if (statusCode !== void 0) return (error instanceof HonuaHttpError ? parseExplicitHttpRetryable(error.body, error.receipt.protocolMetadata.initial) : void 0) ?? retryOptions.retryStatuses.has(statusCode);
	return error instanceof HonuaNetworkError || error instanceof HonuaTimeoutError;
}
/**
* Resolve the backoff delay before the next attempt. A server `Retry-After`
* header (capped by `maxDelayMs`) wins; otherwise an exponential backoff with
* full jitter in the [0.5x, 1x] band is used.
*/
function resolveRetryDelayMs(retryOptions, attempt, response) {
	const retryAfterMs = response ? parseRetryAfterMs(response) : void 0;
	if (retryAfterMs !== void 0) return Math.min(retryOptions?.maxDelayMs ?? retryAfterMs, retryAfterMs);
	if (!retryOptions) return 0;
	const exponentialDelay = retryOptions.baseDelayMs * 2 ** attempt;
	return Math.min(retryOptions.maxDelayMs, exponentialDelay) * (.5 + Math.random() * .5);
}
async function sleep(ms, signal) {
	if (signal?.aborted) throw new HonuaAbortError();
	if (ms <= 0) return;
	await new Promise((resolve, reject) => {
		const timer = setTimeout(() => {
			signal?.removeEventListener("abort", abort);
			resolve();
		}, ms);
		const abort = () => {
			clearTimeout(timer);
			reject(new HonuaAbortError());
		};
		signal?.addEventListener("abort", abort, { once: true });
	});
}
function normalizeNetworkError(error) {
	if (error instanceof Error && error.name === "AbortError") return new HonuaAbortError();
	if (error instanceof Error) return new HonuaNetworkError(error.message, error);
	return new HonuaNetworkError(String(error), error);
}
function createTimeoutSignal(existingSignal, timeoutMs) {
	if (timeoutMs === void 0) return {
		signal: existingSignal ?? void 0,
		didTimeout: false,
		dispose: () => void 0
	};
	const controller = new AbortController();
	let didTimeout = false;
	let timer;
	let onAbort;
	timer = setTimeout(() => {
		didTimeout = true;
		controller.abort();
	}, timeoutMs);
	if (existingSignal) {
		if (existingSignal.aborted) controller.abort();
		else {
			onAbort = () => {
				controller.abort();
			};
			existingSignal.addEventListener("abort", onAbort, { once: true });
		}
	}
	return {
		signal: controller.signal,
		get didTimeout() {
			return didTimeout;
		},
		dispose: () => {
			if (timer) {
				clearTimeout(timer);
				timer = void 0;
			}
			if (existingSignal && onAbort) {
				existingSignal.removeEventListener("abort", onAbort);
				onAbort = void 0;
			}
		}
	};
}
var AUTH_REFRESH_STATUSES = /* @__PURE__ */ new Set([
	401,
	403,
	498,
	499
]);
/** Status codes that trigger reactive credential refresh on replay-safe requests. */
function isAuthRefreshStatus(statusCode) {
	return AUTH_REFRESH_STATUSES.has(statusCode);
}
/**
* Map a non-OK HTTP response body into a {@link HonuaHttpError}, preferring the
* server's structured error message (`error.message`, `message`, `detail`, or
* RFC 7807 `title`) and falling back to a generic message while preserving the
* raw body.
*/
function toHttpError(statusCode, body, responseHeaders) {
	const options = responseHeaders ? { responseHeaders } : void 0;
	const message = extractHttpErrorMessage(body) ?? "Request failed";
	if (statusCode === 401 || statusCode === 403) return createHttpAuthError(statusCode, message, {
		...options,
		body
	});
	if (statusCode === 429) return new HonuaRateLimitError(message, body, options);
	return new HonuaHttpError(statusCode, message, body, options);
}
function extractHttpErrorMessage(body) {
	if (!isObject(body)) return void 0;
	return [
		(isObject(body.error) ? body.error : void 0)?.message,
		body.message,
		body.detail,
		body.title
	].find((value) => typeof value === "string" && value.trim().length > 0);
}
/** Preserve an HTTP-200 GeoServices error envelope without conflating its code with HTTP status. */
function toGeoServicesError(transportStatus, body, responseHeaders) {
	if (!isObject(body) || !isObject(body.error)) return void 0;
	const error = body.error;
	const protocolCode = typeof error.code === "number" ? error.code : void 0;
	const message = typeof error.message === "string" ? error.message : "Request failed";
	if (protocolCode === void 0 && typeof error.message !== "string") return void 0;
	const effectiveStatus = protocolCode ?? transportStatus;
	if (effectiveStatus === 429) return new HonuaRateLimitError(message, body, {
		protocolCode,
		transportStatus,
		responseHeaders
	});
	return new HonuaHttpError(effectiveStatus, message, body, {
		protocolCode,
		transportStatus,
		responseHeaders
	});
}
function isObject(value) {
	return typeof value === "object" && value !== null;
}
// .tmp/sample-runner/4e0b2f93-26cc-493d-8012-e4fc4c62b30e/packed-sdk/extract/package/dist/src/core/http-failure-recovery.js
/** Internal signal thrown from a JSON finalizer when an HTTP 200 carries a GeoServices error envelope. */
var GeoServicesEnvelopeFailure = class {
	error;
	constructor(error) {
		this.error = error;
	}
};
/** Decide whether a failed HTTP or GeoServices envelope response should refresh auth, retry, or terminate. */
async function recoverHttpFailure(context) {
	const { request, response, httpError, attempt, refreshedAuth, readOnlyQuery, beforeReplay } = context;
	const statusCode = httpError.statusCode ?? response.status;
	const canReplay = DEFAULT_RETRY_METHODS.has(request.method) || readOnlyQuery;
	if (!refreshedAuth && isAuthRefreshStatus(statusCode) && context.hasAuthProvider && canReplay) {
		await beforeReplay?.(context.cloneRequest(request), statusCode, "authentication");
		const refreshed = await context.refreshAuth(request, statusCode, readOnlyQuery);
		if (refreshed) return {
			action: "auth-refresh",
			request: refreshed
		};
	}
	if (shouldRetryRequest(context.retryOptions, request.method, attempt, statusCode, httpError, readOnlyQuery)) {
		await beforeReplay?.(context.cloneRequest(request), statusCode, "retry");
		await context.sleepBeforeRetry(attempt, response, context.retrySignal);
		return { action: "retry" };
	}
	return { action: "terminal" };
}
// .tmp/sample-runner/4e0b2f93-26cc-493d-8012-e4fc4c62b30e/packed-sdk/extract/package/dist/src/core/response-body.js
var ResponseBodyLimitError = class extends HonuaNetworkError {
	receivedBytes;
	constructor(maximum, receivedBytes) {
		super(`Response body exceeds the configured ${maximum}-byte limit.`, void 0);
		this.receivedBytes = receivedBytes;
	}
};
function checkResponseLength(response, maximum, signal) {
	if (signal?.aborted) {
		response.body?.cancel().catch(() => void 0);
		throw new HonuaAbortError();
	}
	const advertised = response.headers.get("content-length");
	const length = advertised === null ? 0 : Number(advertised);
	if (Number.isFinite(length) && length > maximum) {
		response.body?.cancel().catch(() => void 0);
		throw new ResponseBodyLimitError(maximum, length);
	}
}
async function readBoundedResponseBytes(response, maximum, signal) {
	checkResponseLength(response, maximum, signal);
	if (!response.body) return /* @__PURE__ */ new Uint8Array();
	const reader = response.body.getReader();
	const chunks = [];
	let total = 0;
	const abort = () => void reader.cancel().catch(() => void 0);
	signal?.addEventListener("abort", abort, { once: true });
	try {
		for (;;) {
			if (signal?.aborted) throw new HonuaAbortError();
			const { done, value } = await reader.read();
			if (signal?.aborted) throw new HonuaAbortError();
			if (done) break;
			total += value.byteLength;
			if (total > maximum) {
				reader.cancel().catch(() => void 0);
				throw new ResponseBodyLimitError(maximum, total);
			}
			chunks.push(value);
		}
	} catch (error) {
		if (signal?.aborted) throw new HonuaAbortError();
		throw error;
	} finally {
		signal?.removeEventListener("abort", abort);
		reader.releaseLock();
	}
	return concatenateChunks(chunks, total);
}
function concatenateChunks(chunks, total) {
	const bytes = new Uint8Array(total);
	let offset = 0;
	for (const chunk of chunks) {
		bytes.set(chunk, offset);
		offset += chunk.byteLength;
	}
	return bytes;
}
// .tmp/sample-runner/4e0b2f93-26cc-493d-8012-e4fc4c62b30e/packed-sdk/extract/package/dist/src/core/http-transport-helpers.js
var REDIRECT_STATUSES = /* @__PURE__ */ new Set([
	301,
	302,
	303,
	307,
	308
]);
var DEFAULT_AUTH_REFRESH_SKEW_MS = 6e4;
function normalizeBaseUrl(baseUrl) {
	return trimTrailingSlashes(baseUrl);
}
function normalizePath(path) {
	if (path.startsWith("http://") || path.startsWith("https://")) return path;
	return path.startsWith("/") ? path : `/${path}`;
}
function isAbsoluteHttpUrl(value) {
	return /^https?:\/\//i.test(value);
}
function isProtocolRelativeUrl(value) {
	return value.startsWith("//") || value.startsWith("/\\");
}
function resolveRequestUrl(baseUrl, path) {
	if (isAbsoluteHttpUrl(path)) {
		if (!isAbsoluteHttpUrl(baseUrl)) throw new Error("Absolute request URLs are not allowed when baseUrl is relative.");
		const baseOrigin = new URL(baseUrl).origin;
		const requestUrl = new URL(path);
		if (requestUrl.origin !== baseOrigin) throw new Error(`Cross-origin request URL is not allowed: ${path}`);
		return requestUrl.toString();
	}
	if (!isAbsoluteHttpUrl(baseUrl) && isProtocolRelativeUrl(path)) throw new Error(`Protocol-relative request URL is not allowed: ${path}`);
	return `${baseUrl}${path}`;
}
/** Resolve a redirect `Location` against the source URL and enforce base-origin containment. */
function resolveRedirectUrl(baseUrl, fromUrl, location) {
	if (!location) throw new Error("Redirect response is missing a Location header.");
	let target;
	try {
		target = new URL(location, fromUrl);
	} catch {
		throw new Error(`Redirect response has an invalid Location header: ${location}`);
	}
	return resolveRequestUrl(baseUrl, target.toString());
}
function normalizeInterceptorRequestUrl(baseUrl, url) {
	if (isAbsoluteHttpUrl(url)) return resolveRequestUrl(baseUrl, url);
	if (!isAbsoluteHttpUrl(baseUrl)) {
		if (isProtocolRelativeUrl(url)) throw new Error(`Protocol-relative request URL is not allowed: ${url}`);
		return url;
	}
	return resolveRequestUrl(baseUrl, normalizePath(url));
}
async function parseResponseBody(response, options = {}) {
	const text = options.maxResponseBytes === void 0 ? await response.text() : new TextDecoder().decode(await readBoundedResponseBytes(response, options.maxResponseBytes));
	if (!text) return {};
	try {
		return JSON.parse(text);
	} catch {
		if (options.mode === "strict-json") throw new HonuaHttpError(response.status, "Expected a JSON response", { raw: text }, { responseHeaders: response.headers });
		return { raw: text };
	}
}
async function parseSuccessfulJsonBody(response, options = {}) {
	return parseResponseBody(options.signal ? bufferedResponse(response, await readBoundedResponseBytes(response, options.maxResponseBytes ?? Number.MAX_SAFE_INTEGER, options.signal)) : response, {
		maxResponseBytes: options.maxResponseBytes,
		mode: "strict-json"
	});
}
function bufferedResponse(source, bytes) {
	const body = source.status === 204 || source.status === 205 || source.status === 304 ? null : bytes.slice();
	return new Response(body, {
		status: source.status,
		statusText: source.statusText,
		headers: source.headers
	});
}
function applyRequestMutation(request, mutation) {
	const nextInit = mutation.init === void 0 ? request.init : {
		...request.init,
		...mutation.init,
		headers: mergeHeaders(request.init.headers, mutation.init.headers)
	};
	return {
		url: mutation.url ?? request.url,
		path: request.path,
		method: mutation.method ?? request.method,
		init: {
			...nextInit,
			method: mutation.method ?? request.method
		}
	};
}
function cloneRequestContext(request) {
	return {
		...request,
		init: {
			...request.init,
			headers: mergeHeaders(request.init.headers)
		}
	};
}
function preserveResponseSemantics(response, source) {
	return decorateResponseSemantics(response, Object.freeze({
		url: source.url,
		type: source.type,
		redirected: source.redirected
	}));
}
function decorateResponseSemantics(response, semantics) {
	const nativeClone = response.clone.bind(response);
	Object.defineProperties(response, {
		url: {
			configurable: true,
			value: semantics.url
		},
		type: {
			configurable: true,
			value: semantics.type
		},
		redirected: {
			configurable: true,
			value: semantics.redirected
		},
		clone: {
			configurable: true,
			value: () => decorateResponseSemantics(nativeClone(), semantics)
		}
	});
	return response;
}
function normalizeAuthProvider(auth) {
	if (!auth) return void 0;
	if (typeof auth === "function") return { getCredentials: auth };
	return {
		getCredentials: (context) => auth.getCredentials(context),
		...auth.revokeCredentials ? { revokeCredentials: auth.revokeCredentials.bind(auth) } : {}
	};
}
function normalizeAuthRefreshSkewMs(value) {
	if (typeof value !== "number" || !Number.isFinite(value)) return DEFAULT_AUTH_REFRESH_SKEW_MS;
	return Math.max(0, Math.trunc(value));
}
function normalizeAuthExpiresAtMs(expiresAt) {
	if (expiresAt === void 0) return void 0;
	if (expiresAt instanceof Date) return Number.isFinite(expiresAt.getTime()) ? expiresAt.getTime() : void 0;
	if (typeof expiresAt === "number") return Number.isFinite(expiresAt) ? expiresAt : void 0;
	const parsed = Date.parse(expiresAt);
	return Number.isFinite(parsed) ? parsed : void 0;
}
function isAuthCredentialsExpiring(cached, skewMs) {
	if (cached.expiresAtMs === void 0) return false;
	return cached.expiresAtMs - Date.now() <= skewMs;
}
function resolveAuthRefreshReason(cached) {
	return cached ? "expired" : "initial";
}
function createMetadataCacheState(entry, status, options) {
	return createHonuaCacheState({
		scope: "metadata",
		status,
		keyFingerprint: entry.keyFingerprint,
		ageMs: Math.max(0, options.now - entry.cachedAtMs),
		...options.ttlMs !== void 0 ? { ttlMs: options.ttlMs } : {},
		...options.staleIfErrorMs !== void 0 ? { staleIfErrorMs: options.staleIfErrorMs } : {},
		...options.revalidatedAt ? { revalidatedAt: options.revalidatedAt } : {},
		...entry.sourceUpdatedAt ? { sourceUpdatedAt: entry.sourceUpdatedAt } : {},
		...entry.validator ? { validator: entry.validator } : {},
		...options.refreshErrorId ? { refreshErrorId: options.refreshErrorId } : {}
	});
}
function metadataRefreshErrorId(error) {
	if (error instanceof HonuaHttpError) return `http-${error.statusCode}`;
	if (error instanceof HonuaAuthError && error.statusCode !== void 0) return `http-${error.statusCode}`;
	if (error instanceof HonuaTimeoutError) return "timeout";
	if (error instanceof HonuaNetworkError) return "network";
	if (error instanceof Error && error.name) return error.name;
	return "unknown";
}
function mergePathWithQueryParams(path, additionalParams) {
	if (additionalParams.size === 0) return path;
	const hashIndex = path.indexOf("#");
	const hash = hashIndex >= 0 ? path.slice(hashIndex) : "";
	const withoutHash = hashIndex >= 0 ? path.slice(0, hashIndex) : path;
	const queryIndex = withoutHash.indexOf("?");
	const basePath = queryIndex >= 0 ? withoutHash.slice(0, queryIndex) : withoutHash;
	const existingQuery = queryIndex >= 0 ? withoutHash.slice(queryIndex + 1) : "";
	const merged = new URLSearchParams(existingQuery);
	for (const [key, value] of additionalParams.entries()) merged.set(key, value);
	const nextQuery = merged.toString();
	return `${nextQuery.length > 0 ? `${basePath}?${nextQuery}` : basePath}${hash}`;
}
/** Keep raw response consumption inside the original request deadline without buffering. */
function responseWithDeadline(input) {
	const { response, signal, dispose, abortError } = input;
	if (!response.body) return {
		response,
		cancel: dispose
	};
	const reader = response.body.getReader();
	let finished = false;
	let controller;
	const cleanup = () => {
		if (finished) return;
		finished = true;
		signal?.removeEventListener("abort", abort);
		dispose();
	};
	const abort = () => {
		if (finished) return;
		cleanup();
		controller.error(abortError());
		reader.cancel().catch(() => void 0);
	};
	const body = createDeadlineStream(reader, signal, {
		cleanup,
		abort,
		onController: (c) => {
			controller = c;
		}
	});
	return {
		response: preserveResponseSemantics(new Response(body, {
			status: response.status,
			statusText: response.statusText,
			headers: response.headers
		}), response),
		cancel: abort
	};
}
function createDeadlineStream(reader, signal, hooks) {
	let done = false;
	return new ReadableStream({
		start(controller) {
			hooks.onController(controller);
			signal?.addEventListener("abort", hooks.abort, { once: true });
			if (signal?.aborted) hooks.abort();
		},
		async pull(controller) {
			try {
				const next = await reader.read();
				if (next.done) {
					done = true;
					hooks.cleanup();
					controller.close();
				} else controller.enqueue(next.value);
			} catch (error) {
				if (!done) {
					hooks.cleanup();
					controller.error(error);
				}
			}
		},
		async cancel(reason) {
			done = true;
			hooks.cleanup();
			await reader.cancel(reason);
		}
	});
}
// .tmp/sample-runner/4e0b2f93-26cc-493d-8012-e4fc4c62b30e/packed-sdk/extract/package/dist/src/core/http-transport-auth.js
/** Manages default headers, cached auth credentials, deduplicated refresh, and revocation. */
var AuthCredentialStore = class {
	defaultHeaders;
	authProvider;
	authRefreshSkewMs;
	cache;
	refreshPromise;
	constructor(options) {
		const headers = {};
		if (options.apiKey) headers["X-API-Key"] = options.apiKey;
		if (options.bearerToken) headers.Authorization = `Bearer ${options.bearerToken}`;
		this.defaultHeaders = headers;
		this.authProvider = normalizeAuthProvider(options.auth);
		this.authRefreshSkewMs = normalizeAuthRefreshSkewMs(options.authRefreshSkewMs);
	}
	get hasProvider() {
		return Boolean(this.authProvider);
	}
	async composeHeaders(...headersList) {
		const cached = await this.resolve({ forceRefresh: false });
		const authHeaders = cached ? authHeadersFromCredentials(cached.credentials) : void 0;
		return mergeHeaders(this.defaultHeaders, authHeaders, ...headersList);
	}
	async getAuthToken() {
		const headers = await this.composeHeaders();
		const authorization = headers.Authorization ?? headers.authorization;
		if (authorization) return authorization.startsWith("Bearer ") ? authorization.slice(7) : authorization;
		return headers["X-API-Key"] ?? headers["x-api-key"];
	}
	async refresh(reason = "manual") {
		return (await this.resolve({
			forceRefresh: true,
			reason
		}))?.credentials;
	}
	clear() {
		this.cache = void 0;
	}
	async revoke(context = { reason: "manual" }) {
		const cached = this.cache;
		this.cache = void 0;
		if (cached && this.authProvider?.revokeCredentials) await this.authProvider.revokeCredentials(cached.credentials, context);
	}
	async resolve(options) {
		if (!this.authProvider) return void 0;
		const cached = this.cache;
		if (!options.forceRefresh && cached && !isAuthCredentialsExpiring(cached, this.authRefreshSkewMs)) return cached;
		if (this.refreshPromise) return this.refreshPromise;
		const reason = options.reason ?? resolveAuthRefreshReason(cached);
		this.refreshPromise = this.load({
			reason,
			forceRefresh: options.forceRefresh,
			previousCredentials: cached?.credentials
		});
		try {
			return await this.refreshPromise;
		} finally {
			this.refreshPromise = void 0;
		}
	}
	async load(input) {
		const credentials = normalizeAuthCredentials(await this.authProvider?.getCredentials({
			reason: input.reason,
			forceRefresh: input.forceRefresh,
			...input.previousCredentials ? { previousCredentials: input.previousCredentials } : {}
		}));
		if (!credentials) {
			this.cache = void 0;
			return;
		}
		const cached = {
			credentials,
			expiresAtMs: normalizeAuthExpiresAtMs(credentials.expiresAt)
		};
		this.cache = cached;
		return cached;
	}
};
// .tmp/sample-runner/4e0b2f93-26cc-493d-8012-e4fc4c62b30e/packed-sdk/extract/package/dist/src/core/pbf-decoder.js
/**
* Minimal protobuf wire-format reader and Esri PBF query response decoder.
*
* Decodes `FeatureCollectionPBuffer` responses (from `f=pbf`) into the same
* JSON-compatible shape as `f=json`, making the binary format transparent
* to callers.
*
* No external protobuf library dependency. Implements only the subset of
* the wire format needed for the Esri PBF query schema.
*
* @module
*/
var WIRE_VARINT = 0;
var WIRE_64BIT = 1;
var WIRE_LENGTH_DELIMITED = 2;
var WIRE_32BIT = 5;
/**
* Thrown when a PBF feature response cannot be decoded losslessly into the
* `f=json` shape — either because it carries Z/M geometry (which the flat
* 2D fast-path decoder would silently garble) or because the coordinate
* stream is malformed (odd length / non-finite values from a truncated or
* hostile payload). `HonuaClient` treats this as a signal to fall back to a
* fresh `f=json` request, which decodes the same data correctly.
*/
var PbfDecodeError = class extends HonuaSdkError {
	constructor(message) {
		super("core.pbf-decode", message);
		this.name = "PbfDecodeError";
	}
};
/** Reads protobuf wire-format primitives from a byte buffer. */
var PbfReader = class PbfReader {
	view;
	bytes;
	pos;
	end;
	constructor(buffer, offset = 0, length) {
		this.bytes = buffer;
		this.view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
		this.pos = offset;
		this.end = length !== void 0 ? offset + length : buffer.length;
	}
	/** Read an unsigned 32-bit varint. */
	readVarint() {
		let result = 0;
		let shift = 0;
		while (this.pos < this.end) {
			const byte = this.bytes[this.pos++];
			result |= (byte & 127) << shift;
			if ((byte & 128) === 0) return result >>> 0;
			shift += 7;
			if (shift > 35) throw new Error("Varint too long");
		}
		throw new Error("Unexpected end of buffer reading varint");
	}
	/** Read a 64-bit varint as a JavaScript number (safe for values < 2^53). */
	readVarint64() {
		let lo = 0;
		let hi = 0;
		let shift = 0;
		while (shift < 28 && this.pos < this.end) {
			const byte = this.bytes[this.pos++];
			lo |= (byte & 127) << shift;
			shift += 7;
			if ((byte & 128) === 0) return lo >>> 0;
		}
		while (this.pos < this.end) {
			const byte = this.bytes[this.pos++];
			hi |= (byte & 127) << shift - 28;
			shift += 7;
			if ((byte & 128) === 0) break;
			if (shift > 63) throw new Error("Varint too long");
		}
		return (hi >>> 0) * 268435456 + (lo >>> 0);
	}
	/**
	* Read a 64-bit varint as a raw {@link bigint} with no precision loss. Used
	* for attribute decoding where values may exceed `Number.MAX_SAFE_INTEGER`
	* (e.g. BigInteger / 64-bit OID fields), so the caller can preserve exact
	* values as a string instead of silently rounding.
	*/
	readVarint64Bigint() {
		let result = 0n;
		let shift = 0n;
		while (this.pos < this.end) {
			const byte = this.bytes[this.pos++];
			result |= BigInt(byte & 127) << shift;
			if ((byte & 128) === 0) return result;
			shift += 7n;
			if (shift > 63n) throw new Error("Varint too long");
		}
		throw new Error("Unexpected end of buffer reading varint");
	}
	/** Read a signed 64-bit varint (zigzag-decoded) as a JavaScript number. */
	readSVarint64() {
		const n = this.readVarint64();
		const half = Math.floor(n / 2);
		return n % 2 === 0 ? half : -(half + 1);
	}
	/** Read a signed 32-bit varint (zigzag-decoded). */
	readSVarint32() {
		const n = this.readVarint();
		return n >>> 1 ^ -(n & 1);
	}
	/** Read a little-endian 64-bit float. */
	readDouble() {
		const val = this.view.getFloat64(this.pos, true);
		this.pos += 8;
		return val;
	}
	/** Read a little-endian 32-bit float. */
	readFloat() {
		const val = this.view.getFloat32(this.pos, true);
		this.pos += 4;
		return val;
	}
	/** Read a UTF-8 string of the given byte length. */
	readString(byteLength) {
		const slice = this.bytes.subarray(this.pos, this.pos + byteLength);
		this.pos += byteLength;
		return textDecoder.decode(slice);
	}
	/** Read a boolean from a varint. */
	readBool() {
		return this.readVarint() !== 0;
	}
	/** Read a field tag, returning [fieldNumber, wireType]. */
	readTag() {
		const tag = this.readVarint();
		return [tag >>> 3, tag & 7];
	}
	/** Skip a field value based on wire type. */
	skip(wireType) {
		switch (wireType) {
			case WIRE_VARINT:
				this.readVarint64();
				break;
			case WIRE_64BIT:
				this.pos += 8;
				break;
			case WIRE_LENGTH_DELIMITED: {
				const len = this.readVarint();
				this.pos += len;
				break;
			}
			case WIRE_32BIT:
				this.pos += 4;
				break;
			default: throw new Error(`Unknown wire type: ${wireType}`);
		}
	}
	/** Create a sub-reader for a length-delimited field. */
	subReader(byteLength) {
		const sub = new PbfReader(this.bytes, this.pos, byteLength);
		this.pos += byteLength;
		return sub;
	}
	/** Read packed repeated sint64 values. */
	readPackedSInt64(byteLength) {
		const result = [];
		const end = this.pos + byteLength;
		while (this.pos < end) result.push(this.readSVarint64());
		return result;
	}
	/** Read packed repeated uint32 values. */
	readPackedUInt32(byteLength) {
		const result = [];
		const end = this.pos + byteLength;
		while (this.pos < end) result.push(this.readVarint());
		return result;
	}
};
var textDecoder = new TextDecoder();
var PBF_GEOMETRY_TYPE_NAMES = {
	0: "esriGeometryPoint",
	1: "esriGeometryMultipoint",
	2: "esriGeometryPolyline",
	3: "esriGeometryPolygon",
	4: "esriGeometryEnvelope",
	127: "esriGeometryNull"
};
function decodeScale(reader) {
	let xScale = 0;
	let yScale = 0;
	while (reader.pos < reader.end) {
		const [field, wire] = reader.readTag();
		if (field === 1 && wire === WIRE_64BIT) xScale = reader.readDouble();
		else if (field === 2 && wire === WIRE_64BIT) yScale = reader.readDouble();
		else reader.skip(wire);
	}
	return {
		xScale,
		yScale
	};
}
function decodeTranslate(reader) {
	let xTranslate = 0;
	let yTranslate = 0;
	while (reader.pos < reader.end) {
		const [field, wire] = reader.readTag();
		if (field === 1 && wire === WIRE_64BIT) xTranslate = reader.readDouble();
		else if (field === 2 && wire === WIRE_64BIT) yTranslate = reader.readDouble();
		else reader.skip(wire);
	}
	return {
		xTranslate,
		yTranslate
	};
}
function decodeTransform(reader) {
	let xScale = 1;
	let yScale = 1;
	let xTranslate = 0;
	let yTranslate = 0;
	while (reader.pos < reader.end) {
		const [field, wire] = reader.readTag();
		if (field === 2 && wire === WIRE_LENGTH_DELIMITED) {
			const len = reader.readVarint();
			const s = decodeScale(reader.subReader(len));
			xScale = s.xScale;
			yScale = s.yScale;
		} else if (field === 3 && wire === WIRE_LENGTH_DELIMITED) {
			const len = reader.readVarint();
			const t = decodeTranslate(reader.subReader(len));
			xTranslate = t.xTranslate;
			yTranslate = t.yTranslate;
		} else reader.skip(wire);
	}
	return {
		xScale,
		yScale,
		xTranslate,
		yTranslate
	};
}
function decodeField(reader) {
	let name = "";
	let fieldType = 0;
	let alias = "";
	while (reader.pos < reader.end) {
		const [field, wire] = reader.readTag();
		if (field === 1 && wire === WIRE_LENGTH_DELIMITED) {
			const len = reader.readVarint();
			name = reader.readString(len);
		} else if (field === 2 && wire === WIRE_VARINT) fieldType = reader.readVarint();
		else if (field === 3 && wire === WIRE_LENGTH_DELIMITED) {
			const len = reader.readVarint();
			alias = reader.readString(len);
		} else reader.skip(wire);
	}
	return {
		name,
		fieldType,
		alias: alias || name
	};
}
function decodeSpatialReference(reader) {
	let wkid = 0;
	let latestWkid = 0;
	while (reader.pos < reader.end) {
		const [field, wire] = reader.readTag();
		if (field === 1 && wire === WIRE_VARINT) wkid = reader.readVarint();
		else if (field === 2 && wire === WIRE_VARINT) latestWkid = reader.readVarint();
		else reader.skip(wire);
	}
	return {
		wkid,
		latestWkid: latestWkid || wkid
	};
}
var MAX_SAFE = BigInt(Number.MAX_SAFE_INTEGER);
var MIN_SAFE = BigInt(Number.MIN_SAFE_INTEGER);
var TWO_POW_64 = 1n << 64n;
/**
* Reinterpret an unsigned 64-bit value as signed two's-complement, matching how
* GeoServices PBF encodes `int64` attributes.
*/
function asInt64(unsigned) {
	return unsigned >= 1n << 63n ? unsigned - TWO_POW_64 : unsigned;
}
/**
* Preserve 64-bit integer precision: return a JS `number` when the value fits
* within the safe-integer range, otherwise a decimal string. Mirrors the gRPC
* transport's `toSafeNumberOrString` so PBF, gRPC, and `f=json` agree on large
* 64-bit ids instead of the PBF fast path silently rounding above 2^53.
*/
function safeNumberOrString(value) {
	return value <= MAX_SAFE && value >= MIN_SAFE ? Number(value) : value.toString();
}
function decodeValue(reader) {
	let value = null;
	let fieldIndex = -1;
	while (reader.pos < reader.end) {
		const [field, wire] = reader.readTag();
		switch (field) {
			case 1:
				if (wire === WIRE_LENGTH_DELIMITED) {
					const len = reader.readVarint();
					value = reader.readString(len);
				} else reader.skip(wire);
				break;
			case 2:
				if (wire === WIRE_32BIT) value = reader.readFloat();
				else reader.skip(wire);
				break;
			case 3:
				if (wire === WIRE_64BIT) value = reader.readDouble();
				else reader.skip(wire);
				break;
			case 4:
				if (wire === WIRE_VARINT) value = reader.readSVarint32();
				else reader.skip(wire);
				break;
			case 5:
				if (wire === WIRE_VARINT) value = reader.readVarint();
				else reader.skip(wire);
				break;
			case 6:
				if (wire === WIRE_VARINT) value = safeNumberOrString(asInt64(reader.readVarint64Bigint()));
				else reader.skip(wire);
				break;
			case 7:
				if (wire === WIRE_VARINT) value = safeNumberOrString(reader.readVarint64Bigint());
				else reader.skip(wire);
				break;
			case 8:
				if (wire === WIRE_VARINT) {
					const encoded = reader.readVarint64Bigint();
					value = safeNumberOrString(encoded >> 1n ^ -(encoded & 1n));
				} else reader.skip(wire);
				break;
			case 9:
				if (wire === WIRE_VARINT) value = reader.readBool();
				else reader.skip(wire);
				break;
			case 10:
				if (wire === WIRE_VARINT) {
					reader.readVarint();
					value = null;
				} else reader.skip(wire);
				break;
			case 11:
				if (wire === WIRE_VARINT) fieldIndex = reader.readVarint();
				else reader.skip(wire);
				break;
			default: reader.skip(wire);
		}
	}
	return {
		value,
		fieldIndex
	};
}
function decodeGeometry(reader, transform, layerGeometryType) {
	let lengths = [];
	let coords = [];
	while (reader.pos < reader.end) {
		const [field, wire] = reader.readTag();
		if (field === 1 && wire === WIRE_VARINT) reader.readVarint();
		else if (field === 2 && wire === WIRE_LENGTH_DELIMITED) {
			const len = reader.readVarint();
			lengths = reader.readPackedUInt32(len);
		} else if (field === 3 && wire === WIRE_LENGTH_DELIMITED) {
			const len = reader.readVarint();
			coords = reader.readPackedSInt64(len);
		} else reader.skip(wire);
	}
	if (coords.length === 0) return null;
	if (coords.length % 2 !== 0) throw new PbfDecodeError(`PBF geometry coordinate stream has an odd length (${coords.length})`);
	const xScale = transform?.xScale ?? 1;
	const yScale = transform?.yScale ?? 1;
	const xTranslate = transform?.xTranslate ?? 0;
	const yTranslate = transform?.yTranslate ?? 0;
	let prevX = 0;
	let prevY = 0;
	const worldCoords = [];
	for (let i = 0; i < coords.length; i += 2) {
		prevX += coords[i];
		prevY += coords[i + 1];
		const x = prevX * xScale + xTranslate;
		const y = prevY * yScale + yTranslate;
		if (!Number.isFinite(x) || !Number.isFinite(y)) throw new PbfDecodeError("PBF geometry produced a non-finite coordinate");
		worldCoords.push([x, y]);
	}
	return buildGeoServicesGeometry(layerGeometryType, worldCoords, lengths);
}
function buildGeoServicesGeometry(geometryType, worldCoords, lengths) {
	switch (geometryType) {
		case "esriGeometryPoint": return worldCoords.length > 0 ? {
			x: worldCoords[0][0],
			y: worldCoords[0][1]
		} : {
			x: null,
			y: null
		};
		case "esriGeometryMultipoint": return { points: worldCoords };
		case "esriGeometryPolyline": {
			const paths = [];
			let offset = 0;
			for (const len of lengths) {
				paths.push(worldCoords.slice(offset, offset + len));
				offset += len;
			}
			return { paths: paths.length > 0 ? paths : [worldCoords] };
		}
		case "esriGeometryPolygon": {
			const rings = [];
			let offset = 0;
			for (const len of lengths) {
				rings.push(worldCoords.slice(offset, offset + len));
				offset += len;
			}
			return { rings: rings.length > 0 ? rings : [worldCoords] };
		}
		default: return {
			x: worldCoords[0]?.[0] ?? null,
			y: worldCoords[0]?.[1] ?? null
		};
	}
}
function decodeFeature(reader, fields, transform, geometryType) {
	const attributes = {};
	let geometry = null;
	const valueEntries = [];
	while (reader.pos < reader.end) {
		const [field, wire] = reader.readTag();
		if (field === 1 && wire === WIRE_LENGTH_DELIMITED) {
			const len = reader.readVarint();
			const sub = reader.subReader(len);
			valueEntries.push(decodeValue(sub));
		} else if (field === 2 && wire === WIRE_LENGTH_DELIMITED) {
			const len = reader.readVarint();
			geometry = decodeGeometry(reader.subReader(len), transform, geometryType);
		} else reader.skip(wire);
	}
	for (const [position, entry] of valueEntries.entries()) {
		const fieldIndex = entry.fieldIndex >= 0 ? entry.fieldIndex : position;
		if (fieldIndex < fields.length) attributes[fields[fieldIndex].name] = entry.value;
	}
	const result = { attributes };
	if (geometry !== null) result.geometry = geometry;
	return result;
}
function decodeFeatureResult(reader) {
	let objectIdFieldName = "";
	let geometryType = "";
	let spatialReference = null;
	let exceededTransferLimit = false;
	let hasZ = false;
	let hasM = false;
	let transform = null;
	const fields = [];
	const featureReaders = [];
	while (reader.pos < reader.end) {
		const [field, wire] = reader.readTag();
		switch (field) {
			case 1:
				if (wire === WIRE_LENGTH_DELIMITED) {
					const len = reader.readVarint();
					objectIdFieldName = reader.readString(len);
				} else reader.skip(wire);
				break;
			case 7:
				if (wire === WIRE_VARINT) geometryType = PBF_GEOMETRY_TYPE_NAMES[reader.readVarint()] ?? "esriGeometryNull";
				else reader.skip(wire);
				break;
			case 8:
				if (wire === WIRE_LENGTH_DELIMITED) {
					const len = reader.readVarint();
					spatialReference = decodeSpatialReference(reader.subReader(len));
				} else reader.skip(wire);
				break;
			case 9:
				if (wire === WIRE_VARINT) exceededTransferLimit = reader.readBool();
				else reader.skip(wire);
				break;
			case 10:
				if (wire === WIRE_VARINT) hasZ = reader.readBool();
				else reader.skip(wire);
				break;
			case 11:
				if (wire === WIRE_VARINT) hasM = reader.readBool();
				else reader.skip(wire);
				break;
			case 12:
				if (wire === WIRE_LENGTH_DELIMITED) {
					const len = reader.readVarint();
					transform = decodeTransform(reader.subReader(len));
				} else reader.skip(wire);
				break;
			case 13:
				if (wire === WIRE_LENGTH_DELIMITED) {
					const len = reader.readVarint();
					fields.push(decodeField(reader.subReader(len)));
				} else reader.skip(wire);
				break;
			case 15:
				if (wire === WIRE_LENGTH_DELIMITED) {
					const len = reader.readVarint();
					featureReaders.push(reader.subReader(len));
				} else reader.skip(wire);
				break;
			default: reader.skip(wire);
		}
	}
	if (hasZ || hasM) throw new PbfDecodeError(`PBF response carries ${hasZ ? "Z" : ""}${hasZ && hasM ? "/" : ""}${hasM ? "M" : ""} geometry; falling back to f=json`);
	if (!geometryType && spatialReference) geometryType = "esriGeometryPoint";
	const features = featureReaders.map((fr) => decodeFeature(fr, fields, transform, geometryType));
	const result = {
		objectIdFieldName,
		fields: fields.map((f) => ({
			name: f.name,
			type: mapPbfFieldTypeToGeoServices(f.fieldType),
			alias: f.alias
		})),
		features
	};
	if (geometryType && geometryType !== "esriGeometryNull") result.geometryType = geometryType;
	if (spatialReference) result.spatialReference = spatialReference;
	if (hasZ) result.hasZ = true;
	if (hasM) result.hasM = true;
	if (exceededTransferLimit) result.exceededTransferLimit = true;
	return result;
}
function mapPbfFieldTypeToGeoServices(fieldType) {
	switch (fieldType) {
		case 0: return "esriFieldTypeSmallInteger";
		case 1: return "esriFieldTypeInteger";
		case 2: return "esriFieldTypeSingle";
		case 3: return "esriFieldTypeDouble";
		case 4: return "esriFieldTypeString";
		case 5: return "esriFieldTypeDate";
		case 6: return "esriFieldTypeOID";
		case 7: return "esriFieldTypeGeometry";
		case 8: return "esriFieldTypeBlob";
		case 10: return "esriFieldTypeGUID";
		case 11: return "esriFieldTypeGlobalID";
		case 12: return "esriFieldTypeXML";
		case 13: return "esriFieldTypeBigInteger";
		case 14: return "esriFieldTypeDateOnly";
		default: return "esriFieldTypeString";
	}
}
/**
* Decode an Esri FeatureCollectionPBuffer response into a JSON-compatible
* query response object.
*
* The returned object has the same shape as an `f=json` response:
* `{ objectIdFieldName, geometryType, spatialReference, fields, features, ... }`
*
* @param buffer - The raw PBF bytes from a `f=pbf` response.
* @returns A JSON-compatible query response object.
*/
function decodePbfQueryResponse(buffer) {
	const reader = new PbfReader(buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer));
	let queryResult = {};
	while (reader.pos < reader.end) {
		const [field, wire] = reader.readTag();
		if (field === 1 && wire === WIRE_LENGTH_DELIMITED) {
			const len = reader.readVarint();
			reader.pos += len;
		} else if (field === 2 && wire === WIRE_LENGTH_DELIMITED) {
			const len = reader.readVarint();
			const qrReader = reader.subReader(len);
			while (qrReader.pos < qrReader.end) {
				const [qrField, qrWire] = qrReader.readTag();
				if (qrField === 1 && qrWire === WIRE_LENGTH_DELIMITED) {
					const frLen = qrReader.readVarint();
					queryResult = decodeFeatureResult(qrReader.subReader(frLen));
				} else qrReader.skip(qrWire);
			}
		} else reader.skip(wire);
	}
	return queryResult;
}
// .tmp/sample-runner/4e0b2f93-26cc-493d-8012-e4fc4c62b30e/packed-sdk/extract/package/dist/src/core/pbf-content-type.js
/**
* Lightweight protobuf response content-type detector and decoder helper
* shared by `HonuaClient` and the Esri PBF decoder.
*
* @module
*/
/**
* Check whether a Response has a protobuf content type.
*/
function isPbfResponse(response) {
	const ct = response.headers.get("content-type") ?? "";
	return ct.includes("application/x-protobuf") || ct.includes("application/protobuf");
}
/** Return the PBF decoder synchronously without triggering extra I/O. */
function getCachedPbfDecoder() {
	return decodePbfQueryResponse;
}
/** Return `decodePbfQueryResponse` from `./pbf-decoder.js`. */
function loadPbfDecoder() {
	return Promise.resolve(decodePbfQueryResponse);
}
// .tmp/sample-runner/4e0b2f93-26cc-493d-8012-e4fc4c62b30e/packed-sdk/extract/package/dist/src/core/http-transport-interceptors.js
function validateMaxResponseBytes(value) {
	if (value !== void 0 && (!Number.isSafeInteger(value) || value <= 0)) throw new TypeError("maxResponseBytes must be a positive safe integer.");
	return value;
}
function isReplayableReadOnlyQuery(initial, current, flag) {
	return flag === true && current.method === "POST" && current.method === initial.method && current.url === initial.url && typeof current.init.body === "string";
}
function resolvePipelineErrorBody(options) {
	if (options.errorBody) return { errorBody: options.errorBody };
	if (!options.discardErrorBody) return {};
	return { errorBody: (response) => {
		response.body?.cancel().catch(() => void 0);
		return Promise.resolve({});
	} };
}
async function readAttemptErrorBody(input) {
	const { response, deadlineSignal, deadlineThroughFinalize, errorBody } = input;
	const read = errorBody ? errorBody(response, deadlineThroughFinalize ? deadlineSignal : void 0) : parseResponseBody(response.clone());
	return deadlineThroughFinalize ? awaitAbortable(read, deadlineSignal) : read;
}
async function readTextErrorBody(input) {
	const { response, acceptHeader, maxBytes, deadlineSignal } = input;
	const limit = maxBytes ?? Number.MAX_SAFE_INTEGER;
	const text = new TextDecoder().decode(await readBoundedResponseBytes(response.clone(), limit, deadlineSignal));
	const contentType = response.headers.get("content-type") ?? acceptHeader;
	return text ? {
		raw: text,
		contentType
	} : {};
}
async function finalizeTextResponse(input) {
	const { response, runAfter, deadlineSignal, acceptHeader, maxBytes } = input;
	if (maxBytes === void 0) {
		await runAfter();
		return {
			text: new TextDecoder().decode(await readBoundedResponseBytes(response, Number.MAX_SAFE_INTEGER, deadlineSignal)),
			contentType: response.headers.get("content-type") ?? acceptHeader,
			status: response.status
		};
	}
	const bytes = await readBoundedResponseBytes(response, maxBytes, deadlineSignal);
	await runAfter(preserveResponseSemantics(bufferedResponse(response, bytes), response));
	return {
		text: new TextDecoder().decode(bytes),
		contentType: response.headers.get("content-type") ?? acceptHeader,
		status: response.status
	};
}
async function evaluateRedirectStep(input) {
	const { baseUrl, currentUrl, currentInit, response, redirectPolicy, redirects } = input;
	if (redirectPolicy === "error") return checkDisallowedRedirect(response, currentUrl);
	if (response.type === "opaqueredirect") throw new HonuaNetworkError("Refusing to follow an opaque cross-origin redirect; the request's API key would be leaked to the redirect target.", void 0);
	if (!REDIRECT_STATUSES.has(response.status) || redirectPolicy === "manual") return {
		done: true,
		response
	};
	if (redirects >= 20) throw new HonuaNetworkError(`Exceeded the maximum of 20 redirects.`, void 0);
	const nextUrl = resolveRedirectUrl(baseUrl, currentUrl, response.headers.get("location"));
	const method = (currentInit.method ?? "GET").toUpperCase();
	const downgradeToGet = response.status === 303 || (response.status === 301 || response.status === 302) && method !== "GET" && method !== "HEAD";
	if (redirectPolicy === "preserve-method" && downgradeToGet && method !== "GET" && method !== "HEAD") return {
		done: true,
		response
	};
	await response.body?.cancel().catch(() => void 0);
	return {
		done: false,
		nextUrl,
		nextInit: downgradeToGet ? {
			...currentInit,
			method: "GET",
			body: null
		} : currentInit
	};
}
async function checkDisallowedRedirect(response, currentUrl) {
	if (response.type === "opaqueredirect" || response.redirected || REDIRECT_STATUSES.has(response.status) || response.url !== "" && response.url !== currentUrl) {
		await response.body?.cancel().catch(() => void 0);
		throw new HonuaNetworkError("Redirects are not allowed for this bounded request.", void 0);
	}
	return {
		done: true,
		response
	};
}
async function runBeforeInterceptors(baseUrl, interceptors, request) {
	let next = {
		...cloneRequestContext(request),
		url: normalizeInterceptorRequestUrl(baseUrl, request.url)
	};
	for (const interceptor of interceptors) {
		const mutation = await interceptor.before?.(cloneRequestContext(next));
		if (!mutation) continue;
		next = applyRequestMutation(next, mutation);
		next = {
			...next,
			url: normalizeInterceptorRequestUrl(baseUrl, next.url)
		};
	}
	return next;
}
async function runAfterInterceptors(interceptors, input) {
	for (const interceptor of interceptors) {
		if (!interceptor.after) continue;
		if (input.deadlineSignal?.aborted) throw new HonuaAbortError();
		const context = {
			request: cloneRequestContext(input.request),
			response: input.response.clone(),
			durationMs: input.durationMs
		};
		await interceptor.after(context);
		if (input.deadlineSignal?.aborted) throw new HonuaAbortError();
	}
}
async function runErrorInterceptors(interceptors, context) {
	for (const interceptor of interceptors) try {
		await interceptor.error?.(context);
	} catch {}
}
async function runErrorInterceptorsConcurrently(interceptors, context) {
	await Promise.all(interceptors.map(async (interceptor) => {
		try {
			await interceptor.error?.(context);
		} catch {}
	}));
}
async function decodePbfOrFallbackJson(spec) {
	try {
		const buffer = await readBoundedResponseBytes(spec.response, Number.MAX_SAFE_INTEGER, spec.deadlineSignal);
		return (getCachedPbfDecoder() ?? await loadPbfDecoder())(buffer);
	} catch (error) {
		if (spec.deadlineSignal?.aborted) throw error;
		spec.params.set("f", "json");
		return spec.requestFallbackJson(`${stripQuery(spec.path)}?${spec.params.toString()}`, spec.fallbackSignal);
	}
}
async function refreshReplaySafeAuth(input) {
	if (!isAuthRefreshStatus(input.statusCode) || !input.hasAuthProvider || !DEFAULT_RETRY_METHODS.has(input.request.method) && !input.readOnlyQuery) return;
	const credentials = await input.resolveFresh();
	if (!credentials) return void 0;
	return {
		...input.request,
		init: {
			...input.request.init,
			headers: mergeHeaders(input.request.init.headers, authHeadersFromCredentials(credentials))
		}
	};
}
// .tmp/sample-runner/4e0b2f93-26cc-493d-8012-e4fc4c62b30e/packed-sdk/extract/package/dist/src/core/http-transport-metadata.js
function metadataKeyFingerprint(cacheKey, maxResponseBytes) {
	return `metadata:${cacheKey}${maxResponseBytes === void 0 ? "" : `:max-response-bytes:${maxResponseBytes}`}`;
}
/** Bounded in-memory HTTP validator cache for metadata JSON endpoints. */
var MetadataCacheStore = class {
	entries = /* @__PURE__ */ new Map();
	clear(keyPrefix) {
		if (!keyPrefix) {
			this.entries.clear();
			return;
		}
		const prefix = `metadata:${keyPrefix}`;
		for (const key of this.entries.keys()) if (key.startsWith(prefix)) this.entries.delete(key);
	}
	lookupFresh(keyFingerprint, options) {
		const cached = this.entries.get(keyFingerprint);
		const bypass = options.cache === "bypass";
		const now = Date.now();
		if (bypass || options.refresh || !cached || !isHonuaCacheEntryFresh(cached.cachedAtMs, now, options.ttlMs)) return {
			cached,
			freshValue: void 0
		};
		return {
			cached,
			freshValue: withHonuaCacheState(cached.body, createMetadataCacheState(cached, "hit", {
				now,
				ttlMs: options.ttlMs,
				staleIfErrorMs: options.staleIfErrorMs
			}))
		};
	}
	async revalidateNotModified(input) {
		const { response, runAfter, cached, keyFingerprint, metadataOptions } = input;
		if (response.status !== 304 || !cached || metadataOptions.cache === "bypass") return void 0;
		await runAfter();
		const validator = honuaCacheValidatorFromHeaders(response.headers) ?? cached.validator;
		const updatedEntry = {
			...cached,
			cachedAtMs: Date.now(),
			...validator ? { validator } : {}
		};
		this.setEntry(keyFingerprint, updatedEntry);
		return { value: withHonuaCacheState(updatedEntry.body, createMetadataCacheState(updatedEntry, "refreshed", {
			now: Date.now(),
			ttlMs: metadataOptions.ttlMs,
			staleIfErrorMs: metadataOptions.staleIfErrorMs,
			revalidatedAt: (/* @__PURE__ */ new Date()).toISOString()
		})) };
	}
	async storeResponse(input) {
		const { cloneForInterceptors, response, runAfter, deadlineSignal, cached, keyFingerprint, metadataOptions } = input;
		const body = await parseSuccessfulJsonBody(cloneForInterceptors ? response.clone() : response, {
			maxResponseBytes: metadataOptions.maxResponseBytes,
			signal: deadlineSignal
		});
		const envelopeError = toGeoServicesError(response.status, body, response.headers);
		if (envelopeError) throw new GeoServicesEnvelopeFailure(envelopeError);
		await runAfter();
		const cleanBody = withoutHonuaCacheState(body);
		const validator = honuaCacheValidatorFromHeaders(response.headers);
		const sourceUpdatedAt = response.headers.get("last-modified") ?? void 0;
		const entry = {
			body: cleanBody,
			cachedAtMs: Date.now(),
			keyFingerprint,
			...validator ? { validator } : {},
			...sourceUpdatedAt ? { sourceUpdatedAt } : {}
		};
		const bypass = metadataOptions.cache === "bypass";
		const status = bypass ? "bypass" : cached ? "refreshed" : "miss";
		if (!bypass) this.setEntry(keyFingerprint, entry);
		return withHonuaCacheState(cleanBody, createMetadataCacheState(entry, status, {
			now: Date.now(),
			ttlMs: metadataOptions.ttlMs,
			staleIfErrorMs: metadataOptions.staleIfErrorMs,
			...status === "refreshed" ? { revalidatedAt: (/* @__PURE__ */ new Date()).toISOString() } : {}
		}));
	}
	setEntry(key, entry) {
		this.entries.set(key, entry);
		while (this.entries.size > 256) {
			const oldest = [...this.entries.entries()].sort((a, b) => a[1].cachedAtMs - b[1].cachedAtMs)[0];
			if (!oldest) return;
			this.entries.delete(oldest[0]);
		}
	}
};
async function buildMetadataRequestContext(input) {
	const bypass = input.metadataOptions.cache === "bypass";
	return {
		url: resolveRequestUrl(input.baseUrl, input.path),
		path: input.path,
		method: "GET",
		init: {
			method: "GET",
			headers: await input.composeHeaders(honuaMetadataRequestHeaders({
				accept: "application/json",
				refresh: input.metadataOptions.refresh || Boolean(input.cached),
				bypass,
				validator: input.cached?.validator
			}))
		}
	};
}
function staleMetadataFallback(cached, options, error) {
	if (!cached || options.cache === "bypass" || !options.staleIfError) return void 0;
	const staleIfErrorMs = options.staleIfErrorMs ?? 36e5;
	if (Date.now() - cached.cachedAtMs > staleIfErrorMs) return void 0;
	return withHonuaCacheState(cached.body, createMetadataCacheState(cached, "stale", {
		now: Date.now(),
		ttlMs: options.ttlMs,
		staleIfErrorMs: options.staleIfErrorMs,
		refreshErrorId: metadataRefreshErrorId(error)
	}));
}
/** Histogram instrument name recording outbound SDK request duration in seconds. */
var HONUA_TELEMETRY_REQUEST_DURATION_METRIC = "honua.client.request.duration";
/** Counter instrument name recording failed outbound SDK requests. */
var HONUA_TELEMETRY_REQUEST_ERRORS_METRIC = "honua.client.request.errors";
/** Semantic attribute recording the SDK protocol family (e.g. `featureserver`, `ogc-features`, `spec`). */
var HONUA_TELEMETRY_PROTOCOL_ATTRIBUTE = "honua.sdk.protocol";
/** Semantic attribute recording the HTTP or transport status code. */
var HONUA_TELEMETRY_STATUS_CODE_ATTRIBUTE = "honua.sdk.status_code";
/** Semantic attribute recording the classified error type on failed spans/metrics. */
var HONUA_TELEMETRY_ERROR_TYPE_ATTRIBUTE = "error.type";
// .tmp/sample-runner/4e0b2f93-26cc-493d-8012-e4fc4c62b30e/packed-sdk/extract/package/dist/src/core/telemetry.js
var OTEL_SPAN_KIND_CLIENT = 2;
var OTEL_SPAN_STATUS_OK = 1;
var OTEL_SPAN_STATUS_ERROR = 2;
var W3C_TRACE_ID_REGEX = /^[0-9a-f]{32}$/i;
var W3C_SPAN_ID_REGEX = /^[0-9a-f]{16}$/i;
var ZERO_TRACE_ID = "00000000000000000000000000000000";
var ZERO_SPAN_ID = "0000000000000000";
var EMPTY_TRACE_HEADERS = Object.freeze({});
/** Format an {@link OtelSpanContext} as a W3C `traceparent` header (`00-<traceId>-<spanId>-<flags>`). */
function formatW3cTraceparent(spanContext) {
	if (!spanContext) return void 0;
	const traceId = spanContext.traceId.toLowerCase();
	const spanId = spanContext.spanId.toLowerCase();
	if (!W3C_TRACE_ID_REGEX.test(traceId) || traceId === ZERO_TRACE_ID) return void 0;
	if (!W3C_SPAN_ID_REGEX.test(spanId) || spanId === ZERO_SPAN_ID) return void 0;
	return `00-${traceId}-${spanId}-${(Number.isFinite(spanContext.traceFlags) ? Math.trunc(spanContext.traceFlags) & 255 : 0).toString(16).padStart(2, "0")}`;
}
var PROTOCOL_SUBSTRINGS = [
	["/vectortileserver", "vector-tiles"],
	["/versionmanagementserver", "version-management"],
	["/gpserver", "geoprocessing"],
	["/imageserver", "imageserver"],
	["/mapserver", "mapserver"],
	["/featureserver", "featureserver"],
	["/geometryserver", "geometry"]
];
var PROTOCOL_PREFIXES = [
	["/ogc/features", "ogc-features"],
	["/ogc/tiles", "ogc-tiles"],
	["/ogc/maps", "ogc-maps"],
	["/ogc/records", "ogc-records"],
	["/ogc/processes", "ogc-processes"],
	["/stac", "stac"],
	["/wfs", "wfs"],
	["/wms", "wms"],
	["/wmts", "wmts"],
	["/odata", "odata"],
	["/v1/spec", "spec"],
	["/terrain", "terrain"],
	["/api/v1/temporal", "temporal"],
	["/static/", "static-map"],
	["/api/scenes", "scenes"],
	["/api/v1/admin", "admin"]
];
/** Infer the canonical `honua.sdk.protocol` tag from an outbound request path. */
function inferTelemetryProtocol(pathOrUrl) {
	const pathname = stripQueryAndOrigin(pathOrUrl).toLowerCase();
	for (const [needle, label] of PROTOCOL_SUBSTRINGS) if (pathname.includes(needle)) return label;
	for (const [prefix, label] of PROTOCOL_PREFIXES) if (pathname.startsWith(prefix)) return label;
	return "http";
}
/** Create a zero-dependency OpenTelemetry recorder aligned with `.NET` `HonuaTelemetry`. */
function createHonuaTelemetryRecorder(options) {
	if (!options) return void 0;
	const scopeName = options.instrumentationName ?? "Honua.Sdk";
	const api = options.openTelemetryApi;
	const tracer = options.tracer ?? api?.trace?.getTracer(scopeName);
	const meter = options.meter ?? api?.metrics?.getMeter(options.instrumentationName ?? "Honua.Sdk");
	const propagator = options.propagator ?? api?.propagation;
	if (!tracer && !meter && !propagator) return void 0;
	const durationHistogram = meter?.createHistogram(HONUA_TELEMETRY_REQUEST_DURATION_METRIC, {
		unit: "s",
		description: "Duration of outbound Honua SDK client requests."
	});
	const errorCounter = meter?.createCounter(HONUA_TELEMETRY_REQUEST_ERRORS_METRIC, {
		unit: "{error}",
		description: "Number of failed outbound Honua SDK client requests."
	});
	const propagateTraceContext = options.propagateTraceContext !== false;
	return { startRequest(request) {
		const protocol = options.protocol ?? inferTelemetryProtocol(request.path);
		const span = tracer?.startSpan(`honua.${protocol}.${request.method.toLowerCase()}`, {
			kind: OTEL_SPAN_KIND_CLIENT,
			attributes: {
				[HONUA_TELEMETRY_PROTOCOL_ATTRIBUTE]: protocol,
				"http.request.method": request.method
			}
		});
		return buildTelemetrySpanHandle({
			protocol,
			span,
			traceHeaders: propagateTraceContext ? collectTraceHeaders(span, propagator, api) : EMPTY_TRACE_HEADERS,
			durationHistogram,
			errorCounter
		});
	} };
}
function buildTelemetrySpanHandle(deps) {
	let finished = false;
	const finish = () => {
		if (finished) return;
		finished = true;
		deps.span?.end();
	};
	return {
		traceHeaders: deps.traceHeaders,
		recordSuccess(statusCode, durationMs) {
			recordTelemetrySuccess(deps, statusCode, durationMs);
			finish();
		},
		recordError(error, durationMs, explicitStatusCode) {
			recordTelemetryFailure(deps, {
				error,
				durationMs,
				explicitStatusCode
			});
			finish();
		},
		end: finish
	};
}
function recordTelemetrySuccess(deps, statusCode, durationMs) {
	const statusText = String(statusCode);
	deps.span?.setAttribute(HONUA_TELEMETRY_STATUS_CODE_ATTRIBUTE, statusText);
	deps.span?.setStatus({ code: OTEL_SPAN_STATUS_OK });
	deps.durationHistogram?.record(toDurationSeconds(durationMs), {
		[HONUA_TELEMETRY_PROTOCOL_ATTRIBUTE]: deps.protocol,
		[HONUA_TELEMETRY_STATUS_CODE_ATTRIBUTE]: statusText
	});
}
function recordTelemetryFailure(deps, failure) {
	const errorType = classifyTelemetryErrorType(failure.error);
	const statusCode = failure.explicitStatusCode ?? extractTelemetryStatusCode(failure.error);
	const statusText = statusCode !== void 0 ? String(statusCode) : void 0;
	deps.span?.setAttribute(HONUA_TELEMETRY_ERROR_TYPE_ATTRIBUTE, errorType);
	if (statusText !== void 0) deps.span?.setAttribute(HONUA_TELEMETRY_STATUS_CODE_ATTRIBUTE, statusText);
	deps.span?.recordException?.(failure.error);
	deps.span?.setStatus({
		code: OTEL_SPAN_STATUS_ERROR,
		message: failure.error instanceof Error ? failure.error.message : String(failure.error)
	});
	const baseAttributes = {
		[HONUA_TELEMETRY_PROTOCOL_ATTRIBUTE]: deps.protocol,
		...statusText !== void 0 ? { [HONUA_TELEMETRY_STATUS_CODE_ATTRIBUTE]: statusText } : {}
	};
	deps.durationHistogram?.record(toDurationSeconds(failure.durationMs), baseAttributes);
	deps.errorCounter?.add(1, {
		...baseAttributes,
		[HONUA_TELEMETRY_ERROR_TYPE_ATTRIBUTE]: errorType
	});
}
/** Merge trace headers into a `HeadersInit` without overwriting caller-provided `traceparent`/`tracestate`. */
function applyTraceHeaders(existing, traceHeaders) {
	const entries = Object.entries(traceHeaders);
	if (entries.length === 0) return void 0;
	const merged = normalizeHeaderRecord(existing);
	const existingKeys = new Set(Object.keys(merged).map((key) => key.toLowerCase()));
	let changed = false;
	for (const [key, value] of entries) {
		if (!value || existingKeys.has(key.toLowerCase())) continue;
		merged[key] = value;
		changed = true;
	}
	return changed ? merged : void 0;
}
function collectTraceHeaders(span, propagator, api) {
	const carrier = {};
	if (propagator) {
		const activeContext = api?.context?.active?.();
		const spanContext = span && api?.trace?.setSpan ? api.trace.setSpan(activeContext, span) : activeContext;
		try {
			propagator.inject(spanContext, carrier, { set(_unusedCarrier, key, value) {
				carrier[key.toLowerCase()] = value;
			} });
		} catch {}
	}
	if (!carrier.traceparent && span?.spanContext) Object.assign(carrier, buildSpanContextTraceHeaders(span.spanContext(), carrier.tracestate));
	return Object.keys(carrier).length > 0 ? Object.freeze(carrier) : EMPTY_TRACE_HEADERS;
}
function buildSpanContextTraceHeaders(ctx, existingTracestate) {
	const result = {};
	const traceparent = formatW3cTraceparent(ctx);
	if (traceparent) result.traceparent = traceparent;
	if (!existingTracestate && ctx?.traceState) {
		const serialized = typeof ctx.traceState === "string" ? ctx.traceState : ctx.traceState.serialize();
		if (serialized) result.tracestate = serialized;
	}
	return result;
}
function normalizeHeaderRecord(headers) {
	const result = {};
	if (!headers) return result;
	if (headers instanceof Headers) headers.forEach((value, key) => {
		result[key] = value;
	});
	else if (Array.isArray(headers)) for (const [key, value] of headers) result[key] = value;
	else for (const [key, value] of Object.entries(headers)) result[key] = value;
	return result;
}
function classifyTelemetryErrorType(error) {
	if (isHonuaSdkError(error)) return error.code;
	if (error instanceof Error && error.name) return error.name;
	return "unknown";
}
function extractTelemetryStatusCode(error) {
	if (error instanceof HonuaHttpError) return error.statusCode;
	if (error instanceof HonuaAuthError && error.statusCode !== void 0) return error.statusCode;
	if (isHonuaSdkError(error) && error.receipt?.transportStatus !== void 0) return error.receipt.transportStatus;
}
function toDurationSeconds(durationMs) {
	if (!Number.isFinite(durationMs) || durationMs < 0) return 0;
	return durationMs / 1e3;
}
function stripQueryAndOrigin(pathOrUrl) {
	if (/^https?:\/\//i.test(pathOrUrl)) try {
		return new URL(pathOrUrl).pathname;
	} catch {}
	const queryIndex = pathOrUrl.indexOf("?");
	return queryIndex >= 0 ? pathOrUrl.slice(0, queryIndex) : pathOrUrl;
}
// .tmp/sample-runner/4e0b2f93-26cc-493d-8012-e4fc4c62b30e/packed-sdk/extract/package/dist/src/core/http-transport-pipeline.js
var HttpRequestExecutor = class {
	runtime;
	constructor(runtime) {
		this.runtime = runtime;
	}
	async execute(initialRequest, options) {
		let request = await runBeforeInterceptors(this.runtime.baseUrl, this.runtime.interceptors, initialRequest);
		const telemetrySpan = this.runtime.telemetry?.startRequest(request);
		const opStartTime = telemetrySpan ? performance.now() : 0;
		if (telemetrySpan) {
			const nextHeaders = applyTraceHeaders(request.init.headers, telemetrySpan.traceHeaders);
			if (nextHeaders) request = {
				...request,
				init: {
					...request.init,
					headers: nextHeaders
				}
			};
		}
		let terminalStatusCode;
		try {
			return await this.runRetryLoop({
				initialRequest,
				startRequest: request,
				options,
				telemetrySpan,
				opStartTime,
				onAttemptStatus: (status) => {
					terminalStatusCode = status;
				}
			});
		} catch (error) {
			telemetrySpan?.recordError(error, performance.now() - opStartTime, terminalStatusCode);
			throw error;
		} finally {
			telemetrySpan?.end();
		}
	}
	async runRetryLoop(input) {
		const { initialRequest, options, telemetrySpan, opStartTime, onAttemptStatus } = input;
		let request = input.startRequest;
		const readOnlyQuery = isReplayableReadOnlyQuery(initialRequest, request, options.readOnlyQuery);
		const retrySignal = options.callerSignal ?? request.init.signal ?? void 0;
		let refreshedAuth = false;
		const started = opStartTime ?? 0;
		for (let attempt = 0;; attempt += 1) {
			const step = await this.executeSingleAttempt({
				request,
				attempt,
				readOnlyQuery,
				retrySignal,
				refreshedAuth,
				options,
				onAttemptStatus
			});
			if (step.kind === "done") {
				telemetrySpan?.recordSuccess(step.status ?? 200, performance.now() - started);
				return step.value;
			}
			if (step.nextRequest) request = step.nextRequest;
			if (step.refreshedAuth) refreshedAuth = true;
		}
	}
	async executeSingleAttempt(input) {
		const { request, attempt, readOnlyQuery, retrySignal, refreshedAuth, options } = input;
		await options.beforeAttempt?.(cloneRequestContext(request), attempt);
		input.onAttemptStatus?.(void 0);
		const timeout = createTimeoutSignal(options.callerSignal ?? request.init.signal, this.runtime.timeoutMs);
		const startTime = performance.now();
		const fetched = await this.performFetchAttempt({
			request,
			attempt,
			readOnlyQuery,
			retrySignal,
			timeout,
			startTime,
			options
		});
		if (fetched.replay) return { kind: "replay" };
		if ("value" in fetched) return {
			kind: "done",
			value: fetched.value
		};
		const status = fetched.response.status;
		input.onAttemptStatus?.(status);
		const durationMs = performance.now() - startTime;
		const outcome = await this.processResponseAttempt({
			request,
			response: fetched.response,
			attempt,
			startTime,
			durationMs,
			refreshedAuth,
			readOnlyQuery,
			retrySignal,
			timeout,
			options
		});
		if (!outcome.replay) return {
			kind: "done",
			value: outcome.value,
			status
		};
		return {
			kind: "replay",
			nextRequest: outcome.nextRequest,
			refreshedAuth: outcome.refreshedAuth
		};
	}
	async performFetchAttempt(input) {
		const { request, timeout, options } = input;
		let fetchCompleted = false;
		try {
			const init = {
				...request.init,
				method: request.method,
				signal: timeout.signal
			};
			const response = await this.runtime.fetchWithSafeRedirects(request.url, init, options.redirect);
			fetchCompleted = true;
			return {
				replay: false,
				response
			};
		} catch (error) {
			return this.handleFetchAttemptError(input, error);
		} finally {
			if (!fetchCompleted || !options.deadlineThroughFinalize) timeout.dispose();
		}
	}
	async handleFetchAttemptError(input, error) {
		const { request, attempt, readOnlyQuery, retrySignal, timeout, startTime, options } = input;
		const normalizedError = timeout.didTimeout ? new HonuaTimeoutError(this.runtime.timeoutMs ?? 0) : normalizeNetworkError(error);
		if (shouldRetryRequest(this.runtime.retryOptions, request.method, attempt, void 0, normalizedError, readOnlyQuery)) {
			await options.beforeReplay?.(cloneRequestContext(request), void 0, "retry");
			await this.sleepBeforeRetry(attempt, void 0, retrySignal);
			return { replay: true };
		}
		const fallback = options.onTerminalError?.(normalizedError);
		if (fallback !== void 0) return {
			replay: false,
			value: fallback
		};
		await runErrorInterceptors(this.runtime.interceptors, {
			request: cloneRequestContext(request),
			error: normalizedError,
			durationMs: performance.now() - startTime
		});
		throw normalizedError;
	}
	createDeadlineTracker(state) {
		let terminalNotification;
		const beginTerminalNotification = (error, errorDurationMs) => {
			if (terminalNotification) return {
				claimed: false,
				completion: terminalNotification.completion
			};
			const completion = runErrorInterceptorsConcurrently(this.runtime.interceptors, {
				request: cloneRequestContext(state.request),
				error,
				durationMs: errorDurationMs
			});
			terminalNotification = { completion };
			return {
				claimed: true,
				completion
			};
		};
		const awaitDeadlineOwned = async (operation) => {
			return awaitAbortable(operation.catch(async (error) => {
				if (state.timeout.signal?.aborted || error instanceof GeoServicesEnvelopeFailure) throw error;
				const note = beginTerminalNotification(error, performance.now() - state.startTime);
				if (note.claimed) await note.completion;
				throw error;
			}), state.timeout.signal);
		};
		return {
			beginTerminalNotification,
			awaitDeadlineOwned
		};
	}
	async processResponseAttempt(state) {
		const { request, response, durationMs, timeout, options } = state;
		const tracker = this.createDeadlineTracker(state);
		let bodyOwnsDeadline = false;
		let cancelDeadlineResponse;
		const runAfter = (preparedResponse = response) => this.invokeAfterInterceptors(state, preparedResponse);
		try {
			const shortPending = options.shortCircuit?.({
				response,
				durationMs,
				request,
				runAfter
			});
			const shorted = shortPending ? await (options.deadlineThroughFinalize ? tracker.awaitDeadlineOwned(shortPending) : shortPending) : void 0;
			if (shorted) return {
				replay: false,
				value: shorted.value
			};
			if (!response.ok && !options.okStatuses?.includes(response.status)) return await this.settleNotOkResponse(state, tracker);
			const finalized = await this.finalizeOkResponse({
				state,
				runAfter,
				awaitDeadlineOwned: tracker.awaitDeadlineOwned,
				registerCancel: (cancel) => {
					cancelDeadlineResponse = cancel;
				}
			});
			bodyOwnsDeadline = options.streamResponse === true && response.body !== null;
			return {
				replay: false,
				value: finalized
			};
		} catch (error) {
			if (error instanceof GeoServicesEnvelopeFailure && !timeout.signal?.aborted) return await this.settleHttpFailure(state, error.error, tracker.awaitDeadlineOwned);
			return await this.handleFinalizeDeadlineError(state, error, tracker.beginTerminalNotification);
		} finally {
			if (options.deadlineThroughFinalize && !bodyOwnsDeadline) {
				timeout.dispose();
				cancelDeadlineResponse?.();
			}
		}
	}
	async settleNotOkResponse(state, tracker) {
		const { response, timeout, options } = state;
		const errorBody = await readAttemptErrorBody({
			response,
			deadlineSignal: timeout.signal,
			deadlineThroughFinalize: options.deadlineThroughFinalize === true,
			errorBody: options.errorBody
		});
		const httpError = toHttpError(response.status, errorBody, response.headers);
		return this.settleHttpFailure(state, httpError, tracker.awaitDeadlineOwned);
	}
	async invokeAfterInterceptors(state, preparedResponse) {
		try {
			await runAfterInterceptors(this.runtime.interceptors, {
				request: cloneRequestContext(state.request),
				response: preparedResponse,
				durationMs: state.durationMs,
				deadlineSignal: state.options.deadlineThroughFinalize ? state.timeout.signal : void 0
			});
		} catch (error) {
			if (state.options.deadlineThroughFinalize) throw error;
			await runErrorInterceptors(this.runtime.interceptors, {
				request: cloneRequestContext(state.request),
				error,
				durationMs: state.durationMs
			});
			throw error;
		}
	}
	async finalizeOkResponse(input) {
		const { state, runAfter, awaitDeadlineOwned, registerCancel } = input;
		const { response, durationMs, request, timeout, options } = state;
		const owned = options.streamResponse ? responseWithDeadline({
			response,
			signal: timeout.signal,
			dispose: () => timeout.dispose(),
			abortError: () => timeout.didTimeout ? new HonuaTimeoutError(this.runtime.timeoutMs ?? 0) : new HonuaAbortError()
		}) : void 0;
		registerCancel(owned?.cancel);
		const finalized = options.finalize({
			response: owned?.response ?? response,
			durationMs,
			request,
			runAfter,
			deadlineSignal: timeout.signal
		});
		return options.deadlineThroughFinalize ? awaitDeadlineOwned(finalized) : finalized;
	}
	async settleHttpFailure(state, httpError, awaitDeadlineOwned) {
		const recovery = await recoverHttpFailure({
			request: state.request,
			response: state.response,
			httpError,
			attempt: state.attempt,
			refreshedAuth: state.refreshedAuth,
			readOnlyQuery: state.readOnlyQuery,
			retryOptions: this.runtime.retryOptions,
			hasAuthProvider: this.runtime.hasAuthProvider,
			retrySignal: state.retrySignal,
			cloneRequest: cloneRequestContext,
			refreshAuth: (request, statusCode, readOnlyQuery) => refreshReplaySafeAuth({
				request,
				statusCode,
				readOnlyQuery,
				hasAuthProvider: this.runtime.hasAuthProvider,
				resolveFresh: () => this.runtime.refreshUnauthorizedAuth()
			}),
			sleepBeforeRetry: (att, res, sig) => this.sleepBeforeRetry(att, res, sig),
			beforeReplay: state.options.beforeReplay
		});
		if (recovery.action === "auth-refresh") return {
			replay: true,
			nextRequest: recovery.request,
			refreshedAuth: true
		};
		if (recovery.action === "retry") return { replay: true };
		const fallback = state.options.onTerminalError?.(httpError);
		if (fallback !== void 0) return {
			replay: false,
			value: fallback
		};
		if (state.options.deadlineThroughFinalize) return {
			replay: false,
			value: await awaitDeadlineOwned(Promise.reject(httpError))
		};
		const ctx = {
			request: cloneRequestContext(state.request),
			error: httpError,
			durationMs: state.durationMs
		};
		await runErrorInterceptors(this.runtime.interceptors, ctx);
		throw httpError;
	}
	async handleFinalizeDeadlineError(state, error, beginTerminalNotification) {
		const { request, attempt, readOnlyQuery, retrySignal, timeout, startTime, options } = state;
		if (!options.deadlineThroughFinalize || !timeout.signal?.aborted) throw error;
		const terminalError = timeout.didTimeout ? new HonuaTimeoutError(this.runtime.timeoutMs ?? 0) : new HonuaAbortError();
		if (timeout.didTimeout && shouldRetryRequest(this.runtime.retryOptions, request.method, attempt, void 0, terminalError, readOnlyQuery)) {
			await options.beforeReplay?.(cloneRequestContext(request), void 0, "retry");
			await this.sleepBeforeRetry(attempt, void 0, retrySignal);
			return { replay: true };
		}
		const fallback = timeout.didTimeout ? options.onTerminalError?.(terminalError) : void 0;
		if (fallback !== void 0) return {
			replay: false,
			value: fallback
		};
		beginTerminalNotification(terminalError, performance.now() - startTime);
		throw terminalError;
	}
	async sleepBeforeRetry(attempt, response, signal) {
		await sleep(resolveRetryDelayMs(this.runtime.retryOptions, attempt, response), signal);
	}
};
// .tmp/sample-runner/4e0b2f93-26cc-493d-8012-e4fc4c62b30e/packed-sdk/extract/package/dist/src/core/transport-security.js
/**
* Transport-security guards for credentialed Honua endpoints.
*
* The SDK attaches static credentials (`X-API-Key`, `Authorization: Bearer`)
* and credential-provider output to every request it sends to `baseUrl`. Over
* plain `http://` those secrets travel in cleartext, so a credentialed client
* is refused unless the endpoint is a loopback development host or the caller
* opts in explicitly.
*/
/**
* `true` when `hostname` (as produced by the WHATWG `URL` parser) names the
* local machine: `localhost`, any IPv4 address in `127.0.0.0/8`, or the IPv6
* loopback `::1` (with or without brackets).
*/
function isLoopbackHostname(hostname) {
	const normalized = hostname.toLowerCase();
	if (normalized === "localhost" || normalized === "::1" || normalized === "[::1]") return true;
	const octets = normalized.split(".");
	if (octets.length !== 4 || octets[0] !== "127") return false;
	return octets.every((octet) => /^\d{1,3}$/.test(octet) && Number(octet) <= 255);
}
/**
* `true` when `url` is an absolute `http:` URL whose host is not loopback,
* i.e. a cleartext endpoint on which credentials must not be sent. Relative
* and unparsable values return `false`: a relative `baseUrl` inherits the
* embedding page's origin, which the SDK does not control.
*/
function isInsecureRemoteHttpUrl(url) {
	let parsed;
	try {
		parsed = new URL(url);
	} catch {
		return false;
	}
	return parsed.protocol === "http:" && !isLoopbackHostname(parsed.hostname);
}
/**
* Throw when credentials are configured for a non-loopback `http://` base URL
* and the caller has not opted in with `allowInsecureHttp`.
*
* @param baseUrl - The configured base URL.
* @param credentialSources - Human-readable names of the configured credential
*   options (for example `["apiKey", "auth"]`); empty means no credentials.
* @param allowInsecureHttp - Explicit opt-in to send credentials in cleartext.
*/
function assertSecureCredentialedBaseUrl(baseUrl, credentialSources, allowInsecureHttp) {
	if (allowInsecureHttp || credentialSources.length === 0 || !isInsecureRemoteHttpUrl(baseUrl)) return;
	throw new Error(`HonuaClient refuses to send credentials (${credentialSources.join(", ")}) over plain HTTP to a non-loopback host: ${baseUrl}. Use an https:// baseUrl, use localhost / 127.0.0.0/8 / [::1] for local development, or pass allowInsecureHttp: true to opt in explicitly.`);
}
// .tmp/sample-runner/4e0b2f93-26cc-493d-8012-e4fc4c62b30e/packed-sdk/extract/package/dist/src/core/http-transport.js
/** Standalone HTTP/auth/retry/cache transport implementing {@link HonuaProtocolTransport}. */
var HonuaHttpTransport = class {
	baseUrl;
	retryOptions;
	timeoutMs;
	preferBinary;
	fetchFn;
	authStore;
	interceptors;
	metadataCache = new MetadataCacheStore();
	executor;
	constructor(options) {
		this.baseUrl = normalizeBaseUrl(options.baseUrl);
		assertSecureCredentialedBaseUrl(this.baseUrl, [
			...options.apiKey ? ["apiKey"] : [],
			...options.bearerToken ? ["bearerToken"] : [],
			...options.auth ? ["auth"] : []
		], options.allowInsecureHttp === true);
		this.fetchFn = (options.fetchFn ?? fetch).bind(globalThis);
		this.authStore = new AuthCredentialStore(options);
		this.interceptors = options.interceptors ?? [];
		this.timeoutMs = normalizeTimeoutMs(options.timeoutMs);
		this.retryOptions = normalizeRetryOptions(options.retry);
		this.preferBinary = options.preferBinary === true;
		if (this.preferBinary) loadPbfDecoder().catch(() => void 0);
		this.executor = new HttpRequestExecutor({
			baseUrl: this.baseUrl,
			timeoutMs: this.timeoutMs,
			retryOptions: this.retryOptions,
			interceptors: this.interceptors,
			hasAuthProvider: this.authStore.hasProvider,
			fetchWithSafeRedirects: (url, init, policy) => this.fetchWithSafeRedirects(url, init, policy),
			refreshUnauthorizedAuth: () => this.authStore.refresh("unauthorized"),
			telemetry: createHonuaTelemetryRecorder(options.telemetry)
		});
	}
	get serverBaseUrl() {
		return this.baseUrl;
	}
	refreshAuthCredentials(reason = "manual") {
		return this.authStore.refresh(reason);
	}
	getAuthHeaders() {
		return this.authStore.composeHeaders();
	}
	getAuthToken() {
		return this.authStore.getAuthToken();
	}
	clearAuthCredentials() {
		this.authStore.clear();
	}
	revokeAuthCredentials(context = { reason: "manual" }) {
		return this.authStore.revoke(context);
	}
	clearMetadataCache(options = {}) {
		this.metadataCache.clear(options.keyPrefix);
	}
	composeHeaders(...headersList) {
		return this.authStore.composeHeaders(...headersList);
	}
	pipelineRequestJson(method, path, ...rest) {
		return this.requestJson(method, path, rest[0], rest[1]);
	}
	async requestJson(method, path, ...rest) {
		const [init, callerSignal, policy] = rest;
		const request = {
			url: resolveRequestUrl(this.baseUrl, path),
			path,
			method,
			init: {
				method,
				headers: await this.composeHeaders({ Accept: "application/json" }, init?.headers),
				body: init?.body
			}
		};
		return this.executor.execute(request, {
			callerSignal,
			deadlineThroughFinalize: true,
			readOnlyQuery: policy?.readOnlyQuery,
			redirect: policy?.readOnlyQuery ? "preserve-method" : void 0,
			finalize: async ({ response, runAfter }) => {
				const body = await parseSuccessfulJsonBody(this.hasAfterInterceptors() ? response.clone() : response);
				const envelopeError = toGeoServicesError(response.status, body, response.headers);
				if (envelopeError) throw new GeoServicesEnvelopeFailure(envelopeError);
				await runAfter();
				return body;
			}
		});
	}
	async requestBinaryWithJsonFallback(method, path, ...rest) {
		const [params, callerSignal] = rest;
		const request = {
			url: resolveRequestUrl(this.baseUrl, path),
			path,
			method,
			init: {
				method,
				headers: await this.composeHeaders({ Accept: "application/x-protobuf, application/json;q=0.9" })
			}
		};
		return this.executor.execute(request, {
			callerSignal,
			deadlineThroughFinalize: true,
			finalize: async ({ response, request: currentRequest, runAfter, deadlineSignal }) => {
				if (isPbfResponse(response)) {
					await runAfter();
					return await decodePbfOrFallbackJson({
						response,
						path,
						params,
						deadlineSignal,
						fallbackSignal: deadlineSignal ?? callerSignal ?? currentRequest.init.signal ?? void 0,
						requestFallbackJson: (fallbackPath, signal) => this.requestJson("GET", fallbackPath, void 0, signal)
					});
				}
				const body = await parseSuccessfulJsonBody(this.hasAfterInterceptors() ? response.clone() : response, { signal: deadlineSignal });
				const envelopeError = toGeoServicesError(response.status, body, response.headers);
				if (envelopeError) throw new GeoServicesEnvelopeFailure(envelopeError);
				await runAfter();
				return body;
			}
		});
	}
	async requestText(method, path, options) {
		const maxBytes = validateMaxResponseBytes(options?.maxResponseBytes);
		const acceptHeader = options?.accept ?? "*/*";
		const headers = { Accept: acceptHeader };
		if (options?.contentType) headers["Content-Type"] = options.contentType;
		const request = {
			url: resolveRequestUrl(this.baseUrl, path),
			path,
			method,
			init: {
				method,
				headers: await this.composeHeaders(headers),
				...options?.body !== void 0 ? { body: options.body } : {}
			}
		};
		return this.executor.execute(request, {
			callerSignal: options?.signal,
			deadlineThroughFinalize: true,
			errorBody: (response, deadlineSignal) => readTextErrorBody({
				response,
				acceptHeader,
				maxBytes,
				deadlineSignal
			}),
			finalize: ({ response, runAfter, deadlineSignal }) => finalizeTextResponse({
				response,
				runAfter,
				deadlineSignal,
				acceptHeader,
				maxBytes
			})
		});
	}
	async requestBytes(method, path, ...rest) {
		const [accept, init, callerSignal] = rest;
		const acceptHeader = accept ?? "application/octet-stream";
		const request = {
			url: resolveRequestUrl(this.baseUrl, path),
			path,
			method,
			init: {
				method,
				headers: await this.composeHeaders({ Accept: acceptHeader }, init?.headers),
				body: init?.body
			}
		};
		return this.executor.execute(request, {
			callerSignal,
			deadlineThroughFinalize: true,
			finalize: async ({ response, runAfter, deadlineSignal }) => {
				await runAfter();
				const bytes = await readBoundedResponseBytes(response, Number.MAX_SAFE_INTEGER, deadlineSignal);
				return {
					bytes,
					contentType: response.headers.get("content-type") ?? acceptHeader,
					empty: response.status === 204 || bytes.byteLength === 0
				};
			}
		});
	}
	async pipelineFetch(method, path, ...rest) {
		const [init, callerSignal, options = {}] = rest;
		const request = {
			url: resolveRequestUrl(this.baseUrl, path),
			path,
			method,
			init: {
				...init,
				method,
				headers: await this.composeHeaders(init?.headers),
				body: init?.body ?? null,
				...init?.signal ? { signal: init.signal } : {}
			}
		};
		return this.executor.execute(request, {
			callerSignal,
			...options.okStatuses ? { okStatuses: options.okStatuses } : {},
			...options.redirect ? { redirect: options.redirect } : {},
			...options.beforeAttempt ? { beforeAttempt: options.beforeAttempt } : {},
			...options.beforeReplay ? { beforeReplay: options.beforeReplay } : {},
			deadlineThroughFinalize: true,
			streamResponse: options.prepareResponse === void 0,
			...resolvePipelineErrorBody(options),
			finalize: async ({ response, runAfter, deadlineSignal }) => {
				const candidate = options.prepareResponse ? await options.prepareResponse(response, deadlineSignal) : response;
				const prepared = candidate === response ? response : preserveResponseSemantics(candidate, response);
				await runAfter(prepared);
				return prepared;
			}
		});
	}
	async requestCachedMetadataJson(cacheKey, path, options = {}) {
		const metadataOptions = normalizeHonuaMetadataRequestOptions(options);
		const keyFingerprint = metadataKeyFingerprint(cacheKey, metadataOptions.maxResponseBytes);
		const { cached, freshValue } = this.metadataCache.lookupFresh(keyFingerprint, metadataOptions);
		if (freshValue !== void 0) return freshValue;
		const request = await buildMetadataRequestContext({
			baseUrl: this.baseUrl,
			path,
			metadataOptions,
			cached,
			composeHeaders: (...headersList) => this.composeHeaders(...headersList)
		});
		const shared = {
			cached,
			keyFingerprint,
			metadataOptions
		};
		return this.executor.execute(request, {
			callerSignal: metadataOptions.signal,
			deadlineThroughFinalize: true,
			onTerminalError: (error) => staleMetadataFallback(cached, metadataOptions, error),
			shortCircuit: ({ response, runAfter }) => this.metadataCache.revalidateNotModified({
				...shared,
				response,
				runAfter
			}),
			finalize: ({ response, runAfter, deadlineSignal }) => this.metadataCache.storeResponse({
				...shared,
				cloneForInterceptors: this.hasAfterInterceptors(),
				response,
				runAfter,
				deadlineSignal
			})
		});
	}
	async fetchWithSafeRedirects(url, init, redirectPolicy = "safe-follow") {
		let currentUrl = url;
		let currentInit = init;
		for (let redirects = 0;; redirects += 1) {
			const response = await this.fetchFn(currentUrl, {
				...currentInit,
				redirect: redirectPolicy === "error" ? "error" : "manual"
			});
			const step = await evaluateRedirectStep({
				baseUrl: this.baseUrl,
				currentUrl,
				currentInit,
				response,
				redirectPolicy,
				redirects
			});
			if (step.done) return step.response;
			currentUrl = step.nextUrl;
			currentInit = step.nextInit;
		}
	}
	hasAfterInterceptors() {
		return this.interceptors.some((interceptor) => interceptor.after !== void 0);
	}
};
// .tmp/sample-runner/4e0b2f93-26cc-493d-8012-e4fc4c62b30e/packed-sdk/extract/package/dist/src/core/surfaces/helpers.js
function rawRequestOverTransport(transport, request) {
	const method = request.method ?? "GET";
	const params = new URLSearchParams();
	params.set("f", request.responseFormat ?? "json");
	if (request.query) for (const [key, value] of Object.entries(request.query)) params.set(key, String(value));
	const pathWithQuery = mergePathWithQueryParams(normalizePath(request.path), params);
	return transport.requestJson(method, pathWithQuery, {
		...request.headers ? { headers: request.headers } : {},
		...request.body !== void 0 ? { body: request.body } : {}
	}, request.signal);
}
function sendSurfaceRawRequest(target, request) {
	return dispatchProtocolCall(target, "request", rawRequestOverTransport, request);
}
// .tmp/sample-runner/4e0b2f93-26cc-493d-8012-e4fc4c62b30e/packed-sdk/extract/package/dist/src/client-compat/feature-layer-transport.js
/** Create a lightweight GeoServices transport without pulling in full {@link HonuaClient}. */
function createFeatureLayerTransportClient(baseUrl) {
	const transport = new HonuaHttpTransport({ baseUrl });
	return {
		getLayerMetadata: (serviceId, layerId) => getLayerMetadata(transport, serviceId, layerId),
		queryFeatures: (request) => queryFeaturesRest(transport, request, false),
		applyEdits: (request) => applyEdits(transport, request),
		queryRelatedRecords: (request) => queryRelatedRecords(transport, request),
		request: (request) => sendSurfaceRawRequest(transport, request)
	};
}
// .tmp/sample-runner/4e0b2f93-26cc-493d-8012-e4fc4c62b30e/packed-sdk/extract/package/dist/src/core/service-url.js
var ABSOLUTE_URL_RE = /^[A-Za-z][A-Za-z\d+.-]*:\/\//;
var PROTOCOL_RELATIVE_URL_RE = /^\/\//;
var RELATIVE_URL_BASE = "https://honua.invalid";
var FEATURE_LAYER_PATH_RE = /^(?<prefix>.*)\/rest\/services\/(?<serviceId>[^/]+(?:\/[^/]+)*)\/FeatureServer\/(?<layerId>\d+)\/?$/;
function formatBaseUrl(target, prefix) {
	return target.absolute ? `${target.parsed.protocol}//${target.parsed.host}${prefix}`.replace(/\/+$/, "") : prefix.replace(/\/+$/, "");
}
function parseServiceUrl(url) {
	if (ABSOLUTE_URL_RE.test(url)) return {
		parsed: new URL(url),
		absolute: true
	};
	if (PROTOCOL_RELATIVE_URL_RE.test(url)) return {
		parsed: new URL(`https:${url}`),
		absolute: true
	};
	const normalized = url.startsWith("/") ? url : `/${url}`;
	return {
		parsed: new URL(normalized, RELATIVE_URL_BASE),
		absolute: false
	};
}
function parseFeatureLayerUrl(url) {
	const target = parseServiceUrl(url);
	const match = target.parsed.pathname.match(FEATURE_LAYER_PATH_RE);
	if (!match?.groups) throw new Error("Invalid FeatureLayer URL. Expected .../rest/services/{serviceId}/FeatureServer/{layerId}");
	const serviceId = decodeURIComponent(match.groups.serviceId);
	const layerId = Number.parseInt(match.groups.layerId, 10);
	if (Number.isNaN(layerId)) throw new Error("FeatureLayer URL contains an invalid numeric layerId.");
	return {
		baseUrl: formatBaseUrl(target, match.groups.prefix || ""),
		serviceId,
		layerId
	};
}
// .tmp/sample-runner/4e0b2f93-26cc-493d-8012-e4fc4c62b30e/packed-sdk/extract/package/dist/src/client-compat/feature-layer.js
var DEFAULT_MAX_ATTACHMENT_BYTES = 26214400;
var FeatureLayerCompat = class {
	url;
	source;
	fields;
	objectIdField;
	geometryType;
	id;
	title;
	serviceId;
	layerId;
	outFields;
	definitionExpression;
	renderer;
	popupTemplate;
	featureEffectValue;
	labelingInfo;
	labelsVisible;
	opacity;
	visible;
	minScale;
	maxScale;
	legendEnabled;
	listMode;
	/** Populated from layer metadata `extent` when {@link load} succeeds. */
	fullExtent;
	loaded;
	loadStatus;
	metadata;
	timeExtent;
	eventBus;
	client;
	watchListeners;
	eventListeners;
	maxAttachmentBytes;
	constructor(options) {
		const parsed = options.source !== void 0 && options.url === void 0 ? void 0 : parseFeatureLayerUrl(options.url ?? "");
		this.url = options.url;
		this.source = normalizeFeatureSource(options.source);
		this.fields = options.fields === void 0 ? void 0 : [...options.fields];
		this.objectIdField = options.objectIdField;
		this.geometryType = options.geometryType;
		this.serviceId = parsed?.serviceId ?? "memory";
		this.layerId = parsed?.layerId ?? 0;
		this.id = options.id ?? (parsed ? `${this.serviceId}-${this.layerId}` : "memory-feature-layer");
		this.title = options.title;
		this.outFields = options.outFields === void 0 ? void 0 : Array.isArray(options.outFields) ? [...options.outFields] : [options.outFields];
		this.definitionExpression = options.definitionExpression;
		this.renderer = options.renderer;
		this.featureEffectValue = options.featureEffect;
		this.popupTemplate = options.popupTemplate;
		this.labelingInfo = Array.isArray(options.labelingInfo) ? [...options.labelingInfo] : options.labelingInfo === void 0 ? [] : [options.labelingInfo];
		this.labelsVisible = options.labelsVisible ?? true;
		this.opacity = normalizeOpacity$1(options.opacity ?? 1);
		this.visible = options.visible ?? true;
		this.minScale = normalizeScale(options.minScale);
		this.maxScale = normalizeScale(options.maxScale);
		this.legendEnabled = options.legendEnabled ?? true;
		this.fullExtent = void 0;
		this.listMode = options.listMode ?? "show";
		this.loaded = false;
		this.loadStatus = "not-loaded";
		this.metadata = void 0;
		this.timeExtent = void 0;
		this.eventBus = options.eventBus ?? resolveCompatEventBus(options.client) ?? new CompatEventBus();
		this.client = options.client ?? createFeatureLayerTransportClient(parsed?.baseUrl ?? "https://memory.invalid");
		this.watchListeners = /* @__PURE__ */ new Map();
		this.eventListeners = /* @__PURE__ */ new Map();
		this.maxAttachmentBytes = normalizeAttachmentSizeLimit(options.maxAttachmentBytes);
	}
	get featureEffect() {
		return this.featureEffectValue;
	}
	set featureEffect(value) {
		this.featureEffectValue = value;
		this.notifyWatchers("featureEffect", value);
		this.eventBus.emit("feature-layer.feature-effect-changed", { featureEffect: value }, this);
	}
	/**
	* Symbol the view should paint for one feature. A feature's own symbol wins.
	* Otherwise the renderer supplies it, and an excluded feature effect replaces
	* the color.
	*/
	symbolForFeature(feature) {
		if (feature && typeof feature === "object" && feature.symbol) return feature.symbol;
		const base = symbolFromRenderer(this.renderer, feature);
		const where = effectWhere(this.featureEffectValue);
		const excludedEffect = effectString(this.featureEffectValue, "excludedEffect");
		if (where && !featureMatchesWhere(feature, where) && excludedEffect) return excludedSymbol(base, excludedEffect);
		return base;
	}
	async load() {
		if (!this.loaded) {
			this.loadStatus = "loading";
			this.notifyWatchers("loadStatus", this.loadStatus);
			this.eventBus.emit("feature-layer.loading", {
				serviceId: this.serviceId,
				layerId: this.layerId,
				id: this.id
			}, this);
			try {
				this.metadata = this.isInMemory ? { fields: this.fields ?? [] } : await this.client.getLayerMetadata(this.serviceId, this.layerId);
				this.notifyWatchers("metadata", this.metadata);
				this.fullExtent = extentFromMetadata(this.metadata);
				this.notifyWatchers("fullExtent", this.fullExtent);
				this.loaded = true;
				this.notifyWatchers("loaded", this.loaded);
				this.loadStatus = "loaded";
				this.notifyWatchers("loadStatus", this.loadStatus);
				this.eventBus.emit("feature-layer.loaded", {
					serviceId: this.serviceId,
					layerId: this.layerId,
					id: this.id
				}, this);
			} catch (error) {
				this.metadata = void 0;
				this.notifyWatchers("metadata", this.metadata);
				this.fullExtent = void 0;
				this.notifyWatchers("fullExtent", this.fullExtent);
				this.loaded = false;
				this.notifyWatchers("loaded", this.loaded);
				this.loadStatus = "failed";
				this.notifyWatchers("loadStatus", this.loadStatus);
				this.eventBus.emit("feature-layer.failed", {
					serviceId: this.serviceId,
					layerId: this.layerId,
					id: this.id,
					error
				}, this);
				throw error;
			}
		}
		return this;
	}
	async when(callback) {
		const layer = await this.load();
		if (callback) callback(layer);
		return layer;
	}
	refresh() {
		this.loaded = false;
		this.notifyWatchers("loaded", this.loaded);
		this.loadStatus = "not-loaded";
		this.notifyWatchers("loadStatus", this.loadStatus);
		this.metadata = void 0;
		this.notifyWatchers("metadata", this.metadata);
		this.fullExtent = void 0;
		this.notifyWatchers("fullExtent", this.fullExtent);
		this.eventBus.emit("feature-layer.refreshed", {
			serviceId: this.serviceId,
			layerId: this.layerId,
			id: this.id
		}, this);
	}
	watch(propertyName, listener) {
		let listeners = this.watchListeners.get(propertyName);
		if (!listeners) {
			listeners = /* @__PURE__ */ new Set();
			this.watchListeners.set(propertyName, listeners);
		}
		listeners.add(listener);
		return { remove: () => {
			listeners?.delete(listener);
		} };
	}
	setVisibility(visible) {
		this.visible = visible;
		this.notifyWatchers("visible", this.visible);
		this.eventBus.emit("layer.visibility-changed", {
			layerId: this.id,
			serviceId: this.serviceId,
			sublayerId: this.layerId,
			visible
		}, this);
	}
	setOpacity(opacity) {
		this.opacity = normalizeOpacity$1(opacity);
		this.notifyWatchers("opacity", this.opacity);
		this.eventBus.emit("layer.opacity-changed", {
			layerId: this.id,
			serviceId: this.serviceId,
			sublayerId: this.layerId,
			opacity: this.opacity
		}, this);
	}
	setRenderer(renderer) {
		this.renderer = renderer;
		this.notifyWatchers("renderer", this.renderer);
		this.eventBus.emit("feature-layer.renderer-changed", { layerId: this.id }, this);
	}
	setPopupTemplate(popupTemplate) {
		this.popupTemplate = popupTemplate;
		this.notifyWatchers("popupTemplate", this.popupTemplate);
		this.eventBus.emit("feature-layer.popup-template-changed", { layerId: this.id }, this);
	}
	setLabelingInfo(labelingInfo) {
		this.labelingInfo = [...labelingInfo];
		this.notifyWatchers("labelingInfo", this.labelingInfo);
		this.eventBus.emit("feature-layer.labeling-changed", { layerId: this.id }, this);
	}
	setDefinitionExpression(definitionExpression) {
		this.definitionExpression = definitionExpression;
		this.notifyWatchers("definitionExpression", this.definitionExpression);
		this.eventBus.emit("feature-layer.definition-expression-changed", {
			layerId: this.id,
			definitionExpression
		}, this);
	}
	setOutFields(outFields) {
		this.outFields = outFields === void 0 ? void 0 : Array.isArray(outFields) ? [...outFields] : [outFields];
		this.notifyWatchers("outFields", this.outFields);
		this.eventBus.emit("feature-layer.out-fields-changed", {
			layerId: this.id,
			outFields: this.outFields
		}, this);
	}
	setLabelsVisible(labelsVisible) {
		this.labelsVisible = labelsVisible;
		this.notifyWatchers("labelsVisible", this.labelsVisible);
		this.eventBus.emit("feature-layer.labels-visible-changed", {
			layerId: this.id,
			labelsVisible
		}, this);
	}
	setScaleRange(minScale, maxScale) {
		this.minScale = normalizeScale(minScale);
		this.maxScale = normalizeScale(maxScale);
		this.notifyWatchers("minScale", this.minScale);
		this.notifyWatchers("maxScale", this.maxScale);
		this.eventBus.emit("feature-layer.scale-range-changed", {
			layerId: this.id,
			minScale: this.minScale,
			maxScale: this.maxScale
		}, this);
	}
	setLegendEnabled(legendEnabled) {
		this.legendEnabled = legendEnabled;
		this.notifyWatchers("legendEnabled", this.legendEnabled);
		this.eventBus.emit("feature-layer.legend-enabled-changed", {
			layerId: this.id,
			legendEnabled
		}, this);
	}
	setTimeExtent(extent) {
		this.timeExtent = extent ? {
			start: new Date(extent.start.getTime()),
			end: new Date(extent.end.getTime())
		} : void 0;
		this.notifyWatchers("timeExtent", this.timeExtent);
		this.eventBus.emit("feature-layer.time-extent-change", {
			layerId: this.id,
			timeExtent: this.timeExtent
		}, this);
	}
	destroy() {
		this.watchListeners.clear();
		this.eventListeners.clear();
		this.eventBus.emit("feature-layer.destroyed", { id: this.id }, this);
	}
	on(eventName, listener) {
		const namespacedEvent = `feature-layer.${eventName}`;
		let listeners = this.eventListeners.get(eventName);
		if (!listeners) {
			listeners = /* @__PURE__ */ new Set();
			this.eventListeners.set(eventName, listeners);
		}
		listeners.add(listener);
		const subscription = this.eventBus.on(namespacedEvent, (event) => {
			safeInvokeCompatListener(listener, event.payload);
		});
		return { remove: () => {
			listeners?.delete(listener);
			subscription.remove();
		} };
	}
	listFields() {
		return extractFieldDefinitions(this.isInMemory ? { fields: this.fields } : this.metadata);
	}
	getField(fieldName) {
		const normalizedFieldName = fieldName.trim();
		if (normalizedFieldName.length === 0) return;
		return this.listFields().find((field) => {
			return field.name.trim() === normalizedFieldName;
		});
	}
	hasField(fieldName) {
		return this.getField(fieldName) !== void 0;
	}
	createQuery() {
		return {
			where: this.definitionExpression ?? "1=1",
			outFields: this.outFields ? [...this.outFields] : ["*"],
			returnGeometry: true
		};
	}
	get isInMemory() {
		return this.source !== void 0 && this.url === void 0;
	}
	assertSupportedMemoryWhere(where) {
		if (where === void 0) return;
		const clause = where.trim();
		if (clause.length === 0 || /^\s*1\s*=\s*1\s*$/.test(clause)) return;
		for (const part of splitWhereAnd(clause)) if (!isSupportedWhereComparison(part)) throw new HonuaCapabilityNotSupportedError("where", "in-memory", this.id);
	}
	async queryMemory(options) {
		options.signal?.throwIfAborted();
		this.assertSupportedMemoryWhere(this.definitionExpression);
		this.assertSupportedMemoryWhere(options.where);
		if (this.timeExtent) throw new HonuaCapabilityNotSupportedError("time", "in-memory", this.id);
		for (const key of Object.keys(options.extraParams ?? {})) if (key !== "resultOffset" && key !== "resultRecordCount") throw new HonuaCapabilityNotSupportedError(key, "in-memory", this.id);
		const source = (this.source ?? []).filter((feature) => featureMatchesWhere(feature, this.definitionExpression) && featureMatchesWhere(feature, options.where));
		const offset = Number(options.extraParams?.resultOffset ?? 0);
		const count = Number(options.extraParams?.resultRecordCount ?? source.length);
		if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(count) || count < 0) throw new RangeError("In-memory pagination requires nonnegative safe integers");
		const requestedFields = options.outFields ?? this.outFields ?? ["*"];
		const fields = (Array.isArray(requestedFields) ? requestedFields : requestedFields.split(",")).map((f) => f.trim());
		return {
			objectIdFieldName: this.objectIdField,
			features: source.slice(offset, offset + count).map((feature) => ({
				attributes: Object.fromEntries(Object.entries(feature.attributes).filter(([key]) => fields.includes("*") || fields.includes(key))),
				...options.returnGeometry === false ? {} : { geometry: feature.geometry }
			})),
			exceededTransferLimit: offset + count < source.length
		};
	}
	queryFeatures(options = {}) {
		if (this.isInMemory) return this.queryMemory(options);
		const timeParam = buildTimeParam(this.timeExtent, options.extraParams);
		return this.client.queryFeatures({
			serviceId: this.serviceId,
			layerId: this.layerId,
			where: options.where ?? this.definitionExpression,
			outFields: options.outFields ?? this.outFields,
			returnGeometry: options.returnGeometry,
			method: options.method,
			signal: options.signal,
			extraParams: timeParam ? {
				...options.extraParams ?? {},
				time: timeParam
			} : options.extraParams
		});
	}
	async queryFeaturesAll(options = {}) {
		const { pageSize: requestedPageSize, maxPages: requestedMaxPages, ...queryOptions } = options;
		const pageSize = typeof requestedPageSize === "number" && Number.isFinite(requestedPageSize) ? Math.max(1, Math.trunc(requestedPageSize)) : 2e3;
		const maxPages = typeof requestedMaxPages === "number" && Number.isFinite(requestedMaxPages) ? Math.max(1, Math.trunc(requestedMaxPages)) : 100;
		const features = [];
		let offset = 0;
		for (let page = 0; page < maxPages; page += 1) {
			const response = await this.queryFeatures({
				...queryOptions,
				extraParams: {
					...queryOptions.extraParams ?? {},
					resultOffset: offset,
					resultRecordCount: pageSize
				}
			});
			const pageFeatures = response.features ?? [];
			if (pageFeatures.length === 0) break;
			features.push(...pageFeatures);
			offset += pageFeatures.length;
			if (!responseExceededTransferLimit(response) && pageFeatures.length < pageSize) break;
		}
		return features;
	}
	async *queryFeaturesStream(options = {}) {
		const { pageSize: requestedPageSize, maxPages: requestedMaxPages, ...queryOptions } = options;
		const pageSize = typeof requestedPageSize === "number" && Number.isFinite(requestedPageSize) ? Math.max(1, Math.trunc(requestedPageSize)) : 2e3;
		const maxPages = typeof requestedMaxPages === "number" && Number.isFinite(requestedMaxPages) ? Math.max(1, Math.trunc(requestedMaxPages)) : 100;
		let offset = 0;
		for (let page = 0; page < maxPages; page += 1) {
			const response = await this.queryFeatures({
				...queryOptions,
				extraParams: {
					...queryOptions.extraParams ?? {},
					resultOffset: offset,
					resultRecordCount: pageSize
				}
			});
			const pageFeatures = response.features ?? [];
			if (pageFeatures.length === 0) break;
			yield pageFeatures;
			offset += pageFeatures.length;
			if (!responseExceededTransferLimit(response) && pageFeatures.length < pageSize) break;
		}
	}
	async queryObjectIds(options = {}) {
		if (this.isInMemory) {
			const { features = [] } = await this.queryMemory({
				...options,
				outFields: ["*"],
				returnGeometry: false
			});
			return features.map((feature) => this.objectIdField ? Number(feature.attributes[this.objectIdField]) : extractObjectId$2(feature)).filter((id) => typeof id === "number" && Number.isFinite(id));
		}
		const response = await this.client.queryFeatures({
			serviceId: this.serviceId,
			layerId: this.layerId,
			where: options.where ?? this.definitionExpression,
			returnGeometry: false,
			method: options.method,
			extraParams: {
				...options.extraParams,
				returnIdsOnly: true
			}
		});
		if (Array.isArray(response.objectIds)) return response.objectIds.map((value) => Number(value)).filter((value) => Number.isFinite(value));
		const features = response.features;
		if (!features) return [];
		return features.map((feature) => extractObjectId$2(feature)).filter((value) => value !== void 0);
	}
	async queryFeatureCount(options = {}) {
		if (this.isInMemory) return (await this.queryMemory(options)).features?.length ?? 0;
		const response = await this.client.queryFeatures({
			serviceId: this.serviceId,
			layerId: this.layerId,
			where: options.where ?? this.definitionExpression,
			returnGeometry: false,
			method: options.method,
			extraParams: {
				...options.extraParams,
				returnCountOnly: true
			}
		});
		if (typeof response.count === "number" && Number.isFinite(response.count)) return response.count;
		return response.features?.length ?? 0;
	}
	async queryExtent(options = {}) {
		if (this.isInMemory) {
			const { features = [] } = await this.queryMemory(options);
			let extent = null;
			for (const { geometry } of features) {
				if (!geometry) continue;
				const g = geometry;
				const coordinates = typeof g.x === "number" ? [[g.x, g.y]] : typeof g.xmin === "number" ? [[g.xmin, g.ymin], [g.xmax, g.ymax]] : Array.isArray(g.points) ? g.points : Array.isArray(g.paths) ? g.paths.flat() : Array.isArray(g.rings) ? g.rings.flat() : void 0;
				if (!coordinates) throw new HonuaCapabilityNotSupportedError("geometry extent", "in-memory", this.id);
				for (const [x, y] of coordinates) {
					if (!Number.isFinite(x) || !Number.isFinite(y)) throw new TypeError("Invalid in-memory coordinates");
					if (!extent) extent = {
						xmin: x,
						ymin: y,
						xmax: x,
						ymax: y,
						spatialReference: geometry.spatialReference
					};
					extent.xmin = Math.min(extent.xmin, x);
					extent.ymin = Math.min(extent.ymin, y);
					extent.xmax = Math.max(extent.xmax, x);
					extent.ymax = Math.max(extent.ymax, y);
				}
			}
			return {
				extent,
				count: features.length
			};
		}
		const response = await this.client.queryFeatures({
			serviceId: this.serviceId,
			layerId: this.layerId,
			where: options.where ?? this.definitionExpression,
			returnGeometry: false,
			method: options.method,
			extraParams: {
				...options.extraParams,
				returnExtentOnly: true
			}
		});
		const count = typeof response.count === "number" && Number.isFinite(response.count) ? response.count : void 0;
		return {
			extent: response.extent ?? null,
			count
		};
	}
	async applyEdits(options) {
		const adds = options.adds ?? options.addFeatures;
		const updates = options.updates ?? options.updateFeatures;
		const deletes = normalizeEditDeletes(options.deletes ?? options.deleteFeatures, this.objectIdField);
		if (this.isInMemory) {
			const result = withEsriEditNames(applyMemoryEdits(this.source, this.objectIdField, adds, updates, deletes));
			this.eventBus.emit("feature-layer.edits", {
				result,
				layerId: this.id
			}, this);
			return result;
		}
		const result = withEsriEditNames(await this.client.applyEdits({
			serviceId: this.serviceId,
			layerId: this.layerId,
			objectIdField: this.objectIdField,
			adds,
			updates,
			deletes,
			rollbackOnFailure: options.rollbackOnFailure
		}));
		this.eventBus.emit("feature-layer.edits", {
			result,
			layerId: this.id
		}, this);
		return result;
	}
	/** Applies one attribute change to each feature through {@link applyEdits}. A named edit error rejects that feature only. */
	applyToFeatures(features, change) {
		return applyToFeatures(features, change, async (edit) => {
			const result = await this.applyEdits({ updates: [edit.update] });
			const failed = (result.updateFeatureResults ?? result.updateResults ?? []).find((item) => item.success === false || item.error);
			if (!failed) return {};
			const reason = failed.error?.description ?? "rejected";
			return {
				error: reason,
				reason
			};
		});
	}
	queryRelatedFeatures(options) {
		return this.client.queryRelatedRecords({
			serviceId: this.serviceId,
			layerId: this.layerId,
			relationshipId: options.relationshipId,
			objectIds: options.objectIds,
			where: options.where ?? this.definitionExpression,
			outFields: options.outFields ?? this.outFields,
			returnGeometry: options.returnGeometry,
			method: options.method,
			extraParams: options.extraParams
		});
	}
	queryRelatedRecords(options) {
		return this.queryRelatedFeatures(options);
	}
	queryAttachments(options = {}) {
		return this.client.request({
			method: options.method ?? "GET",
			path: `${restLayerPath(this.serviceId, "FeatureServer", this.layerId)}/queryAttachments`,
			responseFormat: options.responseFormat ?? "json",
			query: {
				...options.objectIds === void 0 ? {} : { objectIds: Array.isArray(options.objectIds) ? options.objectIds.join(",") : options.objectIds },
				...options.where === void 0 ? {} : { where: options.where },
				...options.extraParams ?? {}
			}
		});
	}
	listAttachments(options) {
		return this.client.request({
			method: "GET",
			path: `${restLayerPath(this.serviceId, "FeatureServer", this.layerId)}/${numericPathSegment(options.objectId, "objectId")}/attachments`,
			responseFormat: options.responseFormat ?? "json",
			query: options.extraParams
		});
	}
	deleteAttachments(options) {
		const params = new URLSearchParams();
		params.set("f", options.responseFormat ?? "json");
		params.set("attachmentIds", Array.isArray(options.attachmentIds) ? options.attachmentIds.join(",") : String(options.attachmentIds));
		if (options.extraParams) for (const [key, value] of Object.entries(options.extraParams)) params.set(key, String(value));
		return this.client.request({
			method: "POST",
			path: `${restLayerPath(this.serviceId, "FeatureServer", this.layerId)}/${numericPathSegment(options.objectId, "objectId")}/deleteAttachments`,
			headers: { "Content-Type": "application/x-www-form-urlencoded" },
			body: params.toString()
		});
	}
	addAttachment(options) {
		const maxAttachmentBytes = options.maxAttachmentBytes ?? this.maxAttachmentBytes;
		enforceAttachmentSizeLimit(options.attachment, maxAttachmentBytes);
		const formOrPromise = buildAttachmentFormData({
			...options,
			maxAttachmentBytes
		});
		const sendForm = (form) => this.client.request({
			method: "POST",
			path: `${restLayerPath(this.serviceId, "FeatureServer", this.layerId)}/${numericPathSegment(options.objectId, "objectId")}/addAttachment`,
			responseFormat: options.responseFormat ?? "json",
			query: options.extraParams,
			body: form
		});
		if (formOrPromise instanceof Promise) return formOrPromise.then(sendForm);
		return sendForm(formOrPromise);
	}
	updateAttachment(options) {
		const maxAttachmentBytes = options.maxAttachmentBytes ?? this.maxAttachmentBytes;
		enforceAttachmentSizeLimit(options.attachment, maxAttachmentBytes);
		const formOrPromise = buildAttachmentFormData({
			...options,
			maxAttachmentBytes
		});
		const sendForm = (form) => {
			form.set("attachmentId", String(options.attachmentId));
			return this.client.request({
				method: "POST",
				path: `${restLayerPath(this.serviceId, "FeatureServer", this.layerId)}/${numericPathSegment(options.objectId, "objectId")}/updateAttachment`,
				responseFormat: options.responseFormat ?? "json",
				query: options.extraParams,
				body: form
			});
		};
		if (formOrPromise instanceof Promise) return formOrPromise.then(sendForm);
		return sendForm(formOrPromise);
	}
	notifyWatchers(propertyName, value) {
		const listeners = this.watchListeners.get(propertyName);
		if (!listeners) return;
		for (const listener of listeners) safeInvokeCompatListener(listener, value);
	}
};
function finiteNumber(value) {
	return typeof value === "number" && Number.isFinite(value) ? value : void 0;
}
function extentFromMetadata(metadata) {
	if (!isRecord$5(metadata) || !isRecord$5(metadata.extent)) return;
	const xmin = finiteNumber(metadata.extent.xmin);
	const ymin = finiteNumber(metadata.extent.ymin);
	const xmax = finiteNumber(metadata.extent.xmax);
	const ymax = finiteNumber(metadata.extent.ymax);
	if (xmin === void 0 || ymin === void 0 || xmax === void 0 || ymax === void 0) return;
	const spatialReference = isRecord$5(metadata.extent.spatialReference) ? metadata.extent.spatialReference : void 0;
	const wkid = spatialReference ? finiteNumber(spatialReference.wkid) : void 0;
	return {
		xmin,
		ymin,
		xmax,
		ymax,
		...wkid === void 0 ? {} : { spatialReference: { wkid } }
	};
}
function isRecord$5(value) {
	return typeof value === "object" && value !== null;
}
function normalizeOpacity$1(opacity) {
	if (!Number.isFinite(opacity)) return 1;
	return Math.min(Math.max(opacity, 0), 1);
}
function normalizeScale(scale) {
	if (scale === void 0 || !Number.isFinite(scale)) return 0;
	return Math.max(0, Math.trunc(scale));
}
function extractObjectId$2(feature) {
	if (!isRecord$5(feature)) return;
	const attributes = feature.attributes;
	if (!isRecord$5(attributes)) return;
	for (const key of [
		"objectid",
		"OBJECTID",
		"id"
	]) {
		const raw = attributes[key];
		const parsed = Number(raw);
		if (Number.isFinite(parsed)) return parsed;
	}
}
function extractFieldDefinitions(metadata) {
	if (!isRecord$5(metadata)) return [];
	const fields = metadata.fields;
	if (!Array.isArray(fields)) return [];
	const records = [];
	for (const field of fields) {
		if (!isRecord$5(field) || typeof field.name !== "string" || typeof field.type !== "string") continue;
		records.push(field);
	}
	return records;
}
function buildAttachmentFormData(options) {
	const attachmentName = resolveAttachmentName(options.attachment, options.name);
	const blobOrPromise = normalizeAttachmentData(options.attachment, options.contentType, options.maxAttachmentBytes);
	const buildForm = (blob) => {
		const form = new FormData();
		if (options.name) form.set("name", options.name);
		form.set("attachment", blob, attachmentName);
		return form;
	};
	if (blobOrPromise instanceof Promise) return blobOrPromise.then(buildForm);
	return buildForm(blobOrPromise);
}
function normalizeAttachmentSizeLimit(maxAttachmentBytes) {
	if (typeof maxAttachmentBytes !== "number" || !Number.isFinite(maxAttachmentBytes)) return DEFAULT_MAX_ATTACHMENT_BYTES;
	return Math.max(1, Math.trunc(maxAttachmentBytes));
}
function enforceAttachmentSizeLimit(attachment, maxAttachmentBytes) {
	const sizeBytes = estimateAttachmentSizeBytes(attachment);
	if (sizeBytes === void 0 || sizeBytes <= maxAttachmentBytes) return;
	throw new Error(`Attachment payload exceeds maxAttachmentBytes (${sizeBytes} > ${maxAttachmentBytes}).`);
}
function estimateAttachmentSizeBytes(attachment) {
	if (attachment instanceof Blob) return attachment.size;
	if (typeof attachment === "string") return new TextEncoder().encode(attachment).byteLength;
	if (attachment instanceof ArrayBuffer) return attachment.byteLength;
	if (isReadableStream(attachment)) return;
	return attachment.byteLength;
}
function resolveAttachmentName(attachment, explicitName) {
	if (explicitName && explicitName.trim().length > 0) return explicitName.trim();
	if (isRecord$5(attachment)) {
		const inferredName = attachment.name;
		if (typeof inferredName === "string" && inferredName.trim().length > 0) return inferredName.trim();
	}
	return "attachment.bin";
}
function buildTimeParam(timeExtent, extraParams) {
	if (!timeExtent) return;
	if (extraParams && "time" in extraParams) return;
	return `${timeExtent.start.getTime()},${timeExtent.end.getTime()}`;
}
function normalizeAttachmentData(attachment, contentType, maxAttachmentBytes) {
	if (attachment instanceof Blob) return attachment;
	if (typeof attachment === "string") return new Blob([attachment], { type: contentType ?? "text/plain" });
	if (attachment instanceof ArrayBuffer) return new Blob([attachment], { type: contentType ?? "application/octet-stream" });
	if (isReadableStream(attachment)) return collectStreamToBlob(attachment, contentType ?? "application/octet-stream", maxAttachmentBytes);
	if (ArrayBuffer.isView(attachment)) {
		const source = new Uint8Array(attachment.buffer, attachment.byteOffset, attachment.byteLength);
		const copy = Uint8Array.from(source);
		return new Blob([copy], { type: contentType ?? "application/octet-stream" });
	}
	throw new Error("Unsupported attachment payload type.");
}
function isReadableStream(value) {
	return typeof value === "object" && value !== null && "getReader" in value && typeof value.getReader === "function";
}
async function collectStreamToBlob(stream, contentType, maxAttachmentBytes) {
	const reader = stream.getReader();
	const chunks = [];
	let totalBytes = 0;
	try {
		for (;;) {
			const { done, value } = await reader.read();
			if (done) break;
			if (value) {
				totalBytes += value.byteLength;
				if (totalBytes > maxAttachmentBytes) {
					try {
						await reader.cancel();
					} catch {}
					throw new Error(`Attachment payload exceeds maxAttachmentBytes (${totalBytes} > ${maxAttachmentBytes}).`);
				}
				chunks.push(copyToArrayBuffer(value));
			}
		}
	} finally {
		reader.releaseLock();
	}
	return new Blob(chunks, { type: contentType });
}
function copyToArrayBuffer(chunk) {
	const copy = new Uint8Array(chunk.byteLength);
	copy.set(chunk);
	return copy.buffer;
}
function normalizeFeatureSource(source) {
	if (source === void 0) return;
	if (Array.isArray(source)) return [...source];
	if (source && typeof source === "object") {
		const record = source;
		if (typeof record.toArray === "function") {
			const items = record.toArray();
			return Array.isArray(items) ? [...items] : [];
		}
		if (Array.isArray(record.items)) return [...record.items];
		if (typeof record.length === "number" && Number.isFinite(record.length)) return Array.from(source);
	}
	return [];
}
function symbolFromRenderer(renderer, feature) {
	if (!renderer || typeof renderer !== "object") return;
	const record = renderer;
	const type = typeof record.type === "string" ? record.type : record.symbol ? "simple" : "";
	if (type === "simple") return record.symbol;
	if (type === "unique-value" && Array.isArray(record.uniqueValueInfos)) {
		const field = typeof record.field === "string" ? record.field : void 0;
		const value = field ? featureAttributes(feature)[field] : void 0;
		for (const info of record.uniqueValueInfos) {
			if (!info || typeof info !== "object") continue;
			const entry = info;
			if (entry.value === value || String(entry.value) === String(value)) return entry.symbol ?? record.defaultSymbol;
		}
		return record.defaultSymbol ?? record.symbol;
	}
	if (type === "class-breaks" && Array.isArray(record.classBreakInfos)) {
		const field = typeof record.field === "string" ? record.field : void 0;
		const raw = field ? featureAttributes(feature)[field] : void 0;
		const value = typeof raw === "number" ? raw : typeof raw === "string" ? Number(raw) : NaN;
		if (!Number.isFinite(value)) return record.defaultSymbol ?? record.symbol;
		for (const info of record.classBreakInfos) {
			if (!info || typeof info !== "object") continue;
			const entry = info;
			const min = typeof entry.minValue === "number" ? entry.minValue : Number.NEGATIVE_INFINITY;
			const max = typeof entry.maxValue === "number" ? entry.maxValue : Number.POSITIVE_INFINITY;
			if (value >= min && value <= max) return entry.symbol ?? record.defaultSymbol;
		}
		return record.defaultSymbol ?? record.symbol;
	}
	return record.symbol;
}
function effectWhere(effect) {
	if (!effect || typeof effect !== "object") return;
	const filter = effect.filter;
	if (!filter || typeof filter !== "object") return;
	const where = filter.where;
	return typeof where === "string" ? where : void 0;
}
function effectString(effect, key) {
	if (!effect || typeof effect !== "object") return;
	const value = effect[key];
	return typeof value === "string" && value.length > 0 ? value : void 0;
}
function excludedSymbol(base, excludedEffect) {
	const opacity = opacityFromEffect(excludedEffect);
	const grayscale = /grayscale\(/i.test(excludedEffect);
	const alpha = Math.round((opacity ?? 1) * 255);
	if (!(grayscale || opacity !== void 0 ? [
		158,
		158,
		158,
		alpha
	] : void 0)) return base;
	if (grayscale) return {
		...base && typeof base === "object" ? { ...base } : {
			type: "simple-marker",
			size: 12
		},
		color: [
			158,
			158,
			158,
			alpha
		]
	};
	const rgb = rgbFromColor(base && typeof base === "object" ? base.color : void 0);
	const next = rgb ? [
		rgb[0],
		rgb[1],
		rgb[2],
		alpha
	] : [
		158,
		158,
		158,
		alpha
	];
	return {
		...base && typeof base === "object" ? { ...base } : {
			type: "simple-marker",
			size: 12
		},
		color: next
	};
}
function opacityFromEffect(effect) {
	const match = /opacity\(\s*(\d+(?:\.\d+)?)\s*(%?)\s*\)/i.exec(effect);
	if (!match) return;
	const amount = Number(match[1]);
	if (!Number.isFinite(amount)) return;
	const ratio = match[2] === "%" || amount > 1 ? amount / 100 : amount;
	return Math.min(1, Math.max(0, ratio));
}
function rgbFromColor(value) {
	if (Array.isArray(value) && value.length >= 3 && value.every((part) => typeof part === "number")) return [
		value[0],
		value[1],
		value[2]
	];
	if (typeof value !== "string") return;
	const hex = /^#?([0-9a-f]{6})$/i.exec(value.trim());
	if (!hex?.[1]) return;
	return [
		Number.parseInt(hex[1].slice(0, 2), 16),
		Number.parseInt(hex[1].slice(2, 4), 16),
		Number.parseInt(hex[1].slice(4, 6), 16)
	];
}
function featureAttributes(feature) {
	if (!feature || typeof feature !== "object") return {};
	const attributes = feature.attributes;
	return attributes && typeof attributes === "object" ? attributes : {};
}
function featureObjectId(feature, objectIdField) {
	const attributes = featureAttributes(feature);
	const raw = attributes[objectIdField ?? "OBJECTID"] ?? attributes.OBJECTID ?? attributes.objectId;
	const value = typeof raw === "number" ? raw : typeof raw === "string" ? Number(raw) : NaN;
	return Number.isFinite(value) ? value : void 0;
}
function featureMatchesWhere(feature, where) {
	const clause = (where ?? "1=1").trim();
	if (clause.length === 0 || clause === "1=1" || clause.replace(/\s+/g, "").toLowerCase() === "1=1") return true;
	return splitWhereAnd(clause).every((part) => featureMatchesComparison(feature, part));
}
function splitWhereAnd(where) {
	const parts = [];
	let current = "";
	let quote;
	for (let index = 0; index < where.length; index += 1) {
		const char = where[index] ?? "";
		if (quote) {
			current += char;
			if (char === quote) {
				if (where[index + 1] === quote) {
					current += quote;
					index += 1;
				} else quote = void 0;
			}
			continue;
		}
		if (char === "'" || char === "\"") {
			quote = char;
			current += char;
			continue;
		}
		if (where.slice(index, index + 5).toLowerCase() === " and ") {
			parts.push(current.trim());
			current = "";
			index += 4;
			continue;
		}
		current += char;
	}
	if (current.trim().length > 0) parts.push(current.trim());
	return parts;
}
function isSupportedWhereComparison(comparison) {
	return /^([A-Za-z_][\w.]*)\s*(=|like)\s*('(?:[^']|'')*'|"(?:[^"]|"")*"|-?\d+(?:\.\d+)?)$/i.test(comparison.trim());
}
function featureMatchesComparison(feature, comparison) {
	const match = /^([A-Za-z_][\w.]*)\s*(=|like)\s*('(?:[^']|'')*'|"(?:[^"]|"")*"|-?\d+(?:\.\d+)?)$/i.exec(comparison.trim());
	if (!match) return false;
	const field = match[1] ?? "";
	const operator = (match[2] ?? "").toLowerCase();
	const expected = unquoteWhereLiteral(match[3] ?? "");
	const attributes = featureAttributes(feature);
	const actual = Object.entries(attributes).find(([name]) => name.toLowerCase() === field.toLowerCase())?.[1];
	const actualText = actual === void 0 || actual === null ? "" : String(actual);
	if (operator === "like") {
		const pattern = expected.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/%/g, ".*").replace(/_/g, ".");
		return new RegExp(`^${pattern}$`, "i").test(actualText);
	}
	return actualText === expected || expected !== "" && Number(actualText) === Number(expected) && Number.isFinite(Number(expected));
}
function unquoteWhereLiteral(value) {
	const trimmed = value.trim();
	const quote = trimmed[0];
	if ((quote === "'" || quote === "\"") && trimmed.endsWith(quote) && trimmed.length >= 2) return trimmed.slice(1, -1).replaceAll(`${quote}${quote}`, quote);
	return trimmed;
}
function normalizeEditDeletes(deletes, objectIdField) {
	if (deletes === void 0) return;
	if (typeof deletes === "string") return deletes;
	return deletes.map((entry) => objectIdFromEditEntry(entry, objectIdField)).filter((value) => value !== void 0);
}
function objectIdFromEditEntry(entry, objectIdField) {
	if (typeof entry === "number" && Number.isFinite(entry)) return entry;
	if (!entry || typeof entry !== "object") return;
	const record = entry;
	if (typeof record.objectId === "number" && Number.isFinite(record.objectId)) return record.objectId;
	const attributes = record.attributes;
	if (!attributes) return;
	const raw = attributes[objectIdField ?? "OBJECTID"] ?? attributes.OBJECTID ?? attributes.objectId;
	const value = typeof raw === "number" ? raw : typeof raw === "string" ? Number(raw) : NaN;
	return Number.isFinite(value) ? value : void 0;
}
function withEsriEditNames(result) {
	return {
		...result,
		addFeatureResults: result.addResults,
		updateFeatureResults: result.updateResults,
		deleteFeatureResults: result.deleteResults
	};
}
function applyMemoryEdits(features, objectIdField, adds, updates, deletes) {
	const deleteResults = [...new Set(Array.isArray(deletes) ? deletes : [])].map((objectId) => {
		const index = features.findIndex((feature) => featureObjectId(feature, objectIdField) === objectId);
		if (index >= 0) features.splice(index, 1);
		return {
			objectId,
			success: index >= 0
		};
	});
	let nextId = 0;
	for (const feature of features) nextId = Math.max(nextId, featureObjectId(feature, objectIdField) ?? 0);
	return {
		addResults: (adds ?? []).map((feature) => {
			const existing = featureObjectId(feature, objectIdField);
			const objectId = existing ?? ++nextId;
			if (existing === void 0 && feature && typeof feature === "object") {
				const record = feature;
				record.attributes = {
					...record.attributes ?? {},
					[objectIdField ?? "OBJECTID"]: objectId
				};
			}
			features.push(feature);
			return {
				objectId,
				success: true
			};
		}),
		updateResults: (updates ?? []).map((feature) => {
			const objectId = featureObjectId(feature, objectIdField);
			if (objectId === void 0) return {
				objectId: -1,
				success: false,
				error: {
					code: 400,
					description: "Update is missing an object id."
				}
			};
			const index = features.findIndex((candidate) => featureObjectId(candidate, objectIdField) === objectId);
			if (index < 0) return {
				objectId,
				success: false,
				error: {
					code: 404,
					description: "Feature was not in the in-memory source."
				}
			};
			features[index] = feature;
			return {
				objectId,
				success: true
			};
		}),
		deleteResults
	};
}
// .tmp/sample-runner/4e0b2f93-26cc-493d-8012-e4fc4c62b30e/packed-sdk/extract/package/dist/src/client-compat/widget-host.js
/**
* `HonuaWidgetHost` — mounts the app-platform survival-tier web components
* (`@honua/app-platform/web-components`) into the
* `container` an client-compat widget shim was constructed with, so shim UI
* renders through the shared component set instead of shim-only markup
* (issue #493, REQ-004).
*
* Shims that construct this host delegate their container to a kit element.
* A shim that does not construct a host stays state-model-only. The host
* never imports the kit; {@link expectedKitConstructor} names the class that
* must own each tag.
*
* The host **never imports the web-component kit** — not even dynamically:
* the `/client-compat` entrypoint is bundle-budgeted, and any intra-package
* import (static or `import()`) would pull the whole kit plus its geometry
* closure into every compat bundle. Instead the application injects the kit
* once via {@link registerHonuaWidgetKit}:
*
* ```ts doc-test=skip reason="wiring snippet requires an application host"
* import { registerComponent } from "@honua/app-platform/controls";
* import { registerHonuaWidgetKit } from "@honua/sdk-client-compat";
*
* // One tag. registerComponent imports the side-effect-free elements module
* // and calls defineHonuaWebComponent for that catalog id only.
* await registerComponent("web-components.legend");
* registerHonuaWidgetKit({
*   HonuaLegendElement: customElements.get("honua-legend"),
* });
* ```
*
* The host is deliberately defensive:
*
* - It resolves the ArcGIS-style `container` option (an `HTMLElement` or an
*   element id) only when a DOM is present; headless (Node) shim usage keeps
*   working with no DOM side effects.
* - Without a registered kit — the default, and the only possibility in the
*   standalone `@honua/sdk-client-compat` split package unless the app installs
*   the kit — mounting no-ops and the shims stay state-model-only, exactly
*   their pre-delegation behavior. That degradation is deliberate but silent
*   in a way that reads as a broken app, so the **first** mount in that state
*   emits a one-time diagnostic (issue #957): a `console.warn` naming
*   {@link registerHonuaWidgetKit} and linking the migration guide, plus a
*   `widget-kit.missing` event on the owning shim's `CompatEventBus`. The
*   diagnostic is per runtime, not per widget instance, and re-arms whenever
*   {@link registerHonuaWidgetKit} is called again.
* - The delegation tag must be owned by the kit's own element class; a
*   foreign registrant (e.g. an app that explicitly opted into the controls
*   kit's `honua-legend` via `defineHonuaLegend()`, which has a different
*   `entries` API) also falls back to the headless behavior.
*
* @module
*/
var globalDom = globalThis;
/**
* Where the required registration step is documented. Named verbatim in the
* missing-kit diagnostic so a developer staring at an empty container has the
* exact call and the exact page in one line of console output.
*/
var WIDGET_KIT_DOCS_URL = "https://github.com/honua-io/honua-sdk-js/blob/trunk/docs/migration-honua-maplibre.md#widget-kit-registration";
/**
* Latch for the one-time missing-kit diagnostic. Deliberately module-scoped
* rather than per-host: an app that forgot the registration usually builds
* several widgets, and one actionable line is a signal while one line per
* widget instance is noise.
*/
var missingWidgetKitReported = false;
/** Human-readable half of the missing-kit diagnostic. */
function missingWidgetKitMessage(tagName) {
	return [
		`[honua/client-compat] <${tagName}> was not mounted because no Honua widget kit is registered,`,
		"so this widget stays state-model-only and its container renders nothing.",
		"Call registerComponent from @honua/app-platform/controls for that one tag, then",
		"registerHonuaWidgetKit with the registered constructor and without defineHonuaWebComponents,",
		"once during application startup. Importing @honua/app-platform/web-components runs",
		"defineHonuaWebComponents() for every tag. This affects the shims that construct a widget host.",
		`See ${WIDGET_KIT_DOCS_URL}`
	].join(" ");
}
/**
* Emits the one-time missing-kit diagnostic: a `console.warn` plus a
* `widget-kit.missing` event on the shim's bus (issue #957). Both halves share
* one latch, so the event lands on the bus of the first widget that tried to
* mount — subscribe before constructing widgets.
*/
function reportMissingWidgetKit(tagName, eventBus, source) {
	if (missingWidgetKitReported) return;
	missingWidgetKitReported = true;
	const message = missingWidgetKitMessage(tagName);
	globalThis.console?.warn?.(message);
	eventBus?.emit("widget-kit.missing", {
		tagName,
		api: "registerHonuaWidgetKit",
		docs: WIDGET_KIT_DOCS_URL,
		message
	}, source);
}
var HonuaWidgetHost = class {
	#tagName;
	#container;
	#eventBus;
	#element;
	#kitLoad;
	#kitLoadSource;
	/**
	* @param eventBus Bus the owning shim publishes on. Optional so headless /
	*   standalone construction keeps working; when omitted the missing-kit
	*   diagnostic still reaches the console.
	*/
	constructor(tagName, container, eventBus) {
		this.#tagName = tagName;
		this.#container = resolveContainer(container);
		this.#eventBus = eventBus;
	}
	/** Whether a usable container was resolved (requires a DOM). */
	get available() {
		return this.#container !== void 0;
	}
	/** The mounted element, when {@link mount} has completed. */
	get element() {
		return this.#element;
	}
	/**
	* Ensures the injected web-component kit is registered and the element is
	* mounted into the container. Returns the element, or `undefined` when no
	* DOM / container / kit is available (headless shims, or an application
	* that never called {@link registerHonuaWidgetKit}).
	*
	* A container was supplied but no kit was registered — the "migrated app
	* comes up blank" case — is the one failure worth being loud about, so it
	* emits the one-time diagnostic. Headless usage (no DOM, no container) stays
	* silent: that is a legitimate state-model-only mode, not a mistake.
	*/
	async mount() {
		if (!this.#container || !globalDom.document) return void 0;
		this.destroy();
		reportMissingWidgetKit(this.#tagName, this.#eventBus, this);
	}
	/**
	* Mounts (when needed) and applies `assign` to the element. Fire-and-forget
	* friendly: shims call `void host.update(...)` from synchronous refresh
	* paths.
	*/
	async update(assign) {
		const element = await this.mount();
		if (element) assign(element);
	}
	/** Removes the mounted element from the container. */
	destroy() {
		this.#element?.remove();
		this.#element = void 0;
	}
	#loadKit() {
		return Promise.resolve(false);
	}
};
/**
* Constructs a host when `container` is set and a DOM can resolve it.
* Headless construction returns `undefined` and does not touch a document.
*/
function bindHonuaWidgetHost(tagName, container, eventBus) {
	if (container == null) return void 0;
	const host = new HonuaWidgetHost(tagName, container, eventBus);
	return host.available ? host : void 0;
}
/** Copies shim state onto the mounted element. Missing kit leaves the container empty. */
function pushWidgetHostState(host, state) {
	if (!host) return;
	host.update((element) => {
		for (const [key, value] of Object.entries(state)) element[key] = value;
	});
}
function resolveContainer(container) {
	if (!globalDom.document) return void 0;
	if (typeof container === "string") return globalDom.document.getElementById(container) ?? void 0;
	if (typeof container === "object" && container !== null && typeof container.appendChild === "function") return container;
}
// .tmp/sample-runner/4e0b2f93-26cc-493d-8012-e4fc4c62b30e/packed-sdk/extract/package/dist/src/client-compat/feature-table.js
var FeatureTableHighlightIdsCompat = class {
	values;
	listeners;
	constructor(initialIds = []) {
		this.values = [];
		this.listeners = /* @__PURE__ */ new Set();
		this.set(initialIds);
	}
	get length() {
		return this.values.length;
	}
	at(index) {
		return this.values.at(index);
	}
	toArray() {
		return [...this.values];
	}
	indexOf(objectId) {
		const normalized = normalizeObjectId(objectId);
		if (normalized === void 0) return -1;
		return this.values.indexOf(normalized);
	}
	add(...objectIds) {
		return this.push(...objectIds);
	}
	push(...objectIds) {
		const additions = normalizeUniqueObjectIds(objectIds).filter((objectId) => !this.values.includes(objectId));
		if (additions.length === 0) return this.values.length;
		this.values.push(...additions);
		this.emitChange({
			added: additions,
			removed: []
		});
		return this.values.length;
	}
	remove(objectId) {
		const index = this.indexOf(objectId);
		if (index < 0) return false;
		const removed = this.values.splice(index, 1);
		this.emitChange({
			added: [],
			removed
		});
		return true;
	}
	removeAll() {
		if (this.values.length === 0) return;
		const removed = [...this.values];
		this.values.length = 0;
		this.emitChange({
			added: [],
			removed
		});
	}
	set(objectIds) {
		const next = normalizeUniqueObjectIds(objectIds);
		const removed = this.values.filter((objectId) => !next.includes(objectId));
		const added = next.filter((objectId) => !this.values.includes(objectId));
		if (removed.length === 0 && added.length === 0 && this.values.length === next.length) return;
		this.values.length = 0;
		this.values.push(...next);
		this.emitChange({
			added,
			removed
		});
	}
	splice(start, deleteCount, ...items) {
		const currentLength = this.values.length;
		const normalizedStart = normalizeSpliceStart(start, currentLength);
		const normalizedDeleteCount = normalizeSpliceDeleteCount(deleteCount, normalizedStart, currentLength);
		const removed = this.values.splice(normalizedStart, normalizedDeleteCount);
		const additions = normalizeUniqueObjectIds(items).filter((objectId) => !this.values.includes(objectId));
		if (additions.length > 0) this.values.splice(normalizedStart, 0, ...additions);
		if (removed.length > 0 || additions.length > 0) this.emitChange({
			added: additions,
			removed
		});
		return removed;
	}
	on(type, listener) {
		if (type !== "change") return { remove: () => void 0 };
		this.listeners.add(listener);
		return { remove: () => {
			this.listeners.delete(listener);
		} };
	}
	[Symbol.iterator]() {
		return this.values[Symbol.iterator]();
	}
	emitChange(event) {
		for (const listener of this.listeners) try {
			listener({
				added: [...event.added],
				removed: [...event.removed]
			});
		} catch {}
	}
};
var FeatureTableCompat = class {
	view;
	container;
	eventBus;
	title;
	description;
	actionColumnConfig;
	attachmentsEnabled;
	paginationEnabled;
	editingEnabled;
	multiSortEnabled;
	relatedRecordsEnabled;
	objectIdField;
	state;
	loadStatus;
	filterGeometry;
	filterBySelectionEnabled;
	where;
	tableTemplate;
	visibleElements;
	fieldConfigs;
	selectionMode;
	rowSelectionEnabled;
	highlightEnabled;
	pageSize;
	autoRefreshEnabled;
	highlightIds;
	rows;
	watchListeners;
	refreshRevision;
	layerInternal;
	widgetHost;
	get size() {
		return this.rows.length;
	}
	get layer() {
		return this.layerInternal;
	}
	/** Field names the host pushes into `<honua-feature-table>`. */
	get visibleFields() {
		return (this.fieldConfigs ?? []).flatMap((config) => {
			const name = config.name ?? config.field ?? config.fieldName;
			return typeof name === "string" ? [name] : [];
		});
	}
	set layer(layer) {
		this.setLayer(layer);
	}
	get loaded() {
		return this.loadStatus === "loaded" || this.state === "loaded";
	}
	constructor(options = {}) {
		this.view = options.view;
		this.layerInternal = options.layer;
		this.container = options.container;
		this.eventBus = options.eventBus ?? resolveCompatEventBus(options.view, options.layer) ?? new CompatEventBus();
		this.title = options.title ?? null;
		this.description = options.description;
		this.actionColumnConfig = options.actionColumnConfig ?? null;
		this.attachmentsEnabled = options.attachmentsEnabled ?? false;
		this.paginationEnabled = options.paginationEnabled ?? false;
		this.editingEnabled = options.editingEnabled ?? false;
		this.multiSortEnabled = options.multiSortEnabled ?? false;
		this.relatedRecordsEnabled = options.relatedRecordsEnabled ?? false;
		this.objectIdField = options.objectIdField ?? "OBJECTID";
		this.state = "loading";
		this.loadStatus = "not-loaded";
		this.where = options.where ?? "1=1";
		this.filterGeometry = options.filterGeometry ?? null;
		this.filterBySelectionEnabled = options.filterBySelectionEnabled ?? false;
		this.tableTemplate = options.tableTemplate ?? null;
		this.visibleElements = options.visibleElements ?? null;
		this.fieldConfigs = options.fieldConfigs ?? null;
		this.selectionMode = options.selectionMode ?? "multiple";
		this.rowSelectionEnabled = options.rowSelectionEnabled ?? true;
		this.highlightEnabled = options.highlightEnabled ?? true;
		this.pageSize = typeof options.pageSize === "number" && Number.isFinite(options.pageSize) ? Math.max(1, Math.trunc(options.pageSize)) : 25;
		this.autoRefreshEnabled = options.autoRefreshEnabled ?? true;
		this.highlightIds = new FeatureTableHighlightIdsCompat(options.highlightIds);
		this.rows = [];
		this.watchListeners = /* @__PURE__ */ new Map();
		this.refreshRevision = 0;
		this.widgetHost = bindHonuaWidgetHost("honua-feature-table", this.container, this.eventBus);
		this.pushWidgetHost();
		this.highlightIds.on("change", (event) => {
			this.notifyWatchers("highlightIds", this.highlightIds.toArray());
			this.eventBus.emit("feature-table.selection-changed", {
				objectIds: this.highlightIds.toArray(),
				added: event.added,
				removed: event.removed
			}, this);
		});
	}
	async when(callback) {
		await this.load();
		if (callback) callback(this);
		return this;
	}
	async load() {
		if (this.loadStatus === "loaded") return this;
		await this.refresh();
		return this;
	}
	watch(propertyName, listener) {
		let listeners = this.watchListeners.get(propertyName);
		if (!listeners) {
			listeners = /* @__PURE__ */ new Set();
			this.watchListeners.set(propertyName, listeners);
		}
		listeners.add(listener);
		return { remove: () => {
			listeners?.delete(listener);
		} };
	}
	async refresh() {
		const refreshRevision = this.nextRefreshRevision();
		if (this.loadStatus !== "loading") {
			this.loadStatus = "loading";
			this.notifyWatchers("loadStatus", this.loadStatus);
			this.eventBus.emit("feature-table.loading", void 0, this);
		}
		this.state = "loading";
		this.notifyWatchers("state", this.state);
		this.eventBus.emit("feature-table.state-changed", { state: this.state }, this);
		if (!this.layer) {
			if (refreshRevision !== this.refreshRevision) return this.rows;
			this.rows = [];
			this.notifyWatchers("rows", this.rows);
			this.notifyWatchers("size", this.size);
			this.state = "loaded";
			this.notifyWatchers("state", this.state);
			this.eventBus.emit("feature-table.state-changed", { state: this.state }, this);
			this.loadStatus = "loaded";
			this.notifyWatchers("loadStatus", this.loadStatus);
			this.notifyWatchers("loaded", this.loaded);
			this.eventBus.emit("feature-table.loaded", { rowCount: 0 }, this);
			this.eventBus.emit("feature-table.refreshed", { rowCount: 0 }, this);
			return this.rows;
		}
		try {
			const response = await this.layer.queryFeatures({
				where: this.where,
				returnGeometry: true
			});
			if (refreshRevision !== this.refreshRevision) return this.rows;
			this.rows = extractRows(response, this.objectIdField);
			this.notifyWatchers("rows", this.rows);
			this.notifyWatchers("size", this.size);
			this.state = "loaded";
			this.notifyWatchers("state", this.state);
			this.eventBus.emit("feature-table.state-changed", { state: this.state }, this);
			this.loadStatus = "loaded";
			this.notifyWatchers("loadStatus", this.loadStatus);
			this.notifyWatchers("loaded", this.loaded);
			this.eventBus.emit("feature-table.loaded", { rowCount: this.rows.length }, this);
			this.eventBus.emit("feature-table.refreshed", { rowCount: this.rows.length }, this);
			return this.rows;
		} catch (error) {
			if (refreshRevision !== this.refreshRevision) return this.rows;
			this.state = "error";
			this.notifyWatchers("state", this.state);
			this.eventBus.emit("feature-table.state-changed", { state: this.state }, this);
			this.loadStatus = "failed";
			this.notifyWatchers("loadStatus", this.loadStatus);
			this.notifyWatchers("loaded", this.loaded);
			this.eventBus.emit("feature-table.failed", { error }, this);
			throw error;
		}
	}
	setLayer(layer) {
		if (Object.is(this.layerInternal, layer)) return;
		this.nextRefreshRevision();
		this.layerInternal = layer;
		this.notifyWatchers("layer", this.layerInternal);
		this.eventBus.emit("feature-table.layer-changed", { hasLayer: Boolean(layer) }, this);
		this.pushWidgetHost();
	}
	setVisibleFields(fields) {
		this.fieldConfigs = fields.map((name) => ({ name }));
		this.notifyWatchers("fieldConfigs", this.fieldConfigs);
		this.pushWidgetHost();
	}
	setWhere(where) {
		this.where = where;
		this.notifyWatchers("where", this.where);
		this.eventBus.emit("feature-table.filter-changed", { where }, this);
	}
	setFilterGeometry(filterGeometry) {
		this.filterGeometry = filterGeometry;
		this.notifyWatchers("filterGeometry", this.filterGeometry);
		this.eventBus.emit("feature-table.filter-geometry-changed", { filterGeometry }, this);
	}
	selectRows(objectIds) {
		this.highlightIds.set(objectIds);
	}
	clearSelection() {
		this.highlightIds.removeAll();
	}
	getSelectedObjectIds() {
		return this.highlightIds.toArray();
	}
	getSelectedRows() {
		if (this.highlightIds.length === 0) return [];
		const selectedIds = new Set(this.highlightIds.toArray());
		return this.rows.filter((row) => selectedIds.has(row.objectId));
	}
	/**
	* Sorts current rows by the given field name and direction.
	* Returns a new sorted snapshot (does not re-fetch from the server).
	*/
	sortRows(fieldName, direction = "asc") {
		const sorted = [...this.rows].sort((a, b) => {
			const comparison = compareAttributeValues(a.attributes[fieldName], b.attributes[fieldName]);
			return direction === "desc" ? -comparison : comparison;
		});
		this.rows = sorted;
		this.notifyWatchers("rows", this.rows);
		this.eventBus.emit("feature-table.sorted", {
			fieldName,
			direction,
			rowCount: this.rows.length
		}, this);
		return this.rows;
	}
	/**
	* Exports current rows as a JSON-serializable array of attribute records.
	* Optionally accepts a list of field names to include.
	*/
	exportRows(fieldNames) {
		return this.rows.map((row) => {
			if (!fieldNames || fieldNames.length === 0) return { ...row.attributes };
			const filtered = {};
			for (const field of fieldNames) if (field in row.attributes) filtered[field] = row.attributes[field];
			return filtered;
		});
	}
	/**
	* Finds a row by its object ID, or undefined if not found.
	*/
	findRowByObjectId(objectId) {
		return this.rows.find((row) => row.objectId === objectId);
	}
	destroy() {
		this.watchListeners.clear();
		this.eventBus.emit("feature-table.destroyed", void 0, this);
	}
	async queryRelatedRecords(options) {
		if (!this.layer) return { relatedRecordGroups: [] };
		const objectIds = options.objectIds === void 0 ? this.highlightIds.length > 0 ? this.highlightIds.toArray() : void 0 : Array.isArray(options.objectIds) ? [...options.objectIds] : options.objectIds;
		return this.layer.queryRelatedFeatures({
			relationshipId: options.relationshipId,
			objectIds,
			where: options.where ?? this.where,
			outFields: options.outFields,
			returnGeometry: options.returnGeometry,
			method: options.method,
			extraParams: options.extraParams
		});
	}
	pushWidgetHost() {
		pushWidgetHostState(this.widgetHost, {
			layer: this.layer,
			visibleFields: this.visibleFields
		});
	}
	notifyWatchers(propertyName, value) {
		const listeners = this.watchListeners.get(propertyName);
		if (!listeners) return;
		for (const listener of listeners) safeInvokeCompatListener(listener, value);
	}
	nextRefreshRevision() {
		this.refreshRevision += 1;
		return this.refreshRevision;
	}
};
function extractRows(response, objectIdField) {
	if (!isRecord$4(response) || !Array.isArray(response.features)) return [];
	const rows = [];
	for (const feature of response.features) {
		if (!isRecord$4(feature) || !isRecord$4(feature.attributes)) continue;
		const objectId = extractObjectId$1(feature.attributes, objectIdField);
		if (objectId === void 0) continue;
		rows.push({
			objectId,
			attributes: { ...feature.attributes },
			geometry: feature.geometry
		});
	}
	return rows;
}
function extractObjectId$1(attributes, objectIdField) {
	const preferred = Number(attributes[objectIdField]);
	if (Number.isFinite(preferred)) return preferred;
	for (const key of [
		"OBJECTID",
		"objectid",
		"ObjectId",
		"id"
	]) {
		const parsed = Number(attributes[key]);
		if (Number.isFinite(parsed)) return parsed;
	}
}
function isRecord$4(value) {
	return typeof value === "object" && value !== null;
}
function normalizeObjectId(value) {
	const parsed = Number(value);
	return Number.isFinite(parsed) ? parsed : void 0;
}
function normalizeUniqueObjectIds(values) {
	const normalized = [];
	for (const value of values) {
		const objectId = normalizeObjectId(value);
		if (objectId === void 0 || normalized.includes(objectId)) continue;
		normalized.push(objectId);
	}
	return normalized;
}
function normalizeSpliceStart(start, length) {
	if (!Number.isFinite(start)) return length;
	const integer = Math.trunc(start);
	if (integer < 0) return Math.max(length + integer, 0);
	return Math.min(integer, length);
}
function normalizeSpliceDeleteCount(deleteCount, start, length) {
	if (deleteCount === void 0) return Math.max(length - start, 0);
	if (!Number.isFinite(deleteCount)) return 0;
	return Math.min(Math.max(Math.trunc(deleteCount), 0), Math.max(length - start, 0));
}
function compareAttributeValues(a, b) {
	if (a === b) return 0;
	if (a === void 0 || a === null) return -1;
	if (b === void 0 || b === null) return 1;
	if (typeof a === "number" && typeof b === "number") return a - b;
	if (typeof a === "string" && typeof b === "string") return a.localeCompare(b);
	return String(a).localeCompare(String(b));
}
// .tmp/sample-runner/4e0b2f93-26cc-493d-8012-e4fc4c62b30e/packed-sdk/extract/package/dist/src/client-compat/controls.js
/** Map construction replaces the view's children, so a later slot is a new container. */
function retargetWidgetHost(current, tagName, element, eventBus) {
	current?.destroy();
	return bindHonuaWidgetHost(tagName, element, eventBus);
}
var BaseControlCompat = class {
	view;
	container;
	eventBus;
	loaded;
	loadStatus;
	subscriptions;
	watchListeners;
	constructor(options, ...extraEventBusCandidates) {
		this.view = options.view;
		this.container = options.container ?? null;
		this.eventBus = options.eventBus ?? resolveCompatEventBus(options.view, ...extraEventBusCandidates) ?? new CompatEventBus();
		this.loaded = false;
		this.loadStatus = "not-loaded";
		this.watchListeners = /* @__PURE__ */ new Map();
		this.subscriptions = [];
	}
	/**
	* Subclasses override to provide the event-name prefix used in load(), e.g.
	* `"home"` yields `"home.loading"` / `"home.loaded"`.
	*/
	get controlName() {
		return "control";
	}
	async load() {
		if (this.loaded) return this;
		this.loadStatus = "loading";
		this.notifyWatchers("loadStatus", this.loadStatus);
		this.eventBus.emit(`${this.controlName}.loading`, void 0, this);
		this.onLoad();
		this.loaded = true;
		this.notifyWatchers("loaded", this.loaded);
		this.loadStatus = "loaded";
		this.notifyWatchers("loadStatus", this.loadStatus);
		this.eventBus.emit(`${this.controlName}.loaded`, void 0, this);
		return this;
	}
	/** Hook for subclasses to perform work during load (e.g. ScaleBarCompat.refresh). */
	onLoad() {}
	async when(callback) {
		const widget = await this.load();
		if (callback) callback(widget);
		return widget;
	}
	watch(propertyName, listener) {
		let listeners = this.watchListeners.get(propertyName);
		if (!listeners) {
			listeners = /* @__PURE__ */ new Set();
			this.watchListeners.set(propertyName, listeners);
		}
		listeners.add(listener);
		return { remove: () => {
			listeners?.delete(listener);
		} };
	}
	destroy() {
		for (const subscription of this.subscriptions.splice(0)) subscription.remove();
		this.watchListeners.clear();
	}
	notifyWatchers(propertyName, value) {
		const listeners = this.watchListeners.get(propertyName);
		if (!listeners) return;
		for (const listener of listeners) safeInvokeCompatListener(listener, value);
	}
};
var CompassCompat = class extends BaseControlCompat {
	orientation;
	widgetHost;
	get controlName() {
		return "compass";
	}
	constructor(options = {}) {
		super(options);
		this.orientation = extractViewRotation(options.view) ?? 0;
		this.widgetHost = bindHonuaWidgetHost("honua-compass", this.container, this.eventBus);
		this.pushWidgetHost();
	}
	attachContainer(element) {
		if (this.container === element && this.widgetHost) {
			this.pushWidgetHost();
			return;
		}
		this.container = element;
		this.widgetHost = retargetWidgetHost(this.widgetHost, "honua-compass", element, this.eventBus);
		this.pushWidgetHost();
	}
	rotateTo(rotation) {
		const next = Number.isFinite(rotation) ? rotation : this.orientation;
		this.orientation = next;
		this.notifyWatchers("orientation", this.orientation);
		if (isRecord$3(this.view)) this.view.rotation = next;
		this.eventBus.emit("compass.rotated", { rotation: next }, this);
		this.pushWidgetHost();
		return this.orientation;
	}
	pushWidgetHost() {
		pushWidgetHostState(this.widgetHost, { view: this.view });
	}
	reset() {
		const rotation = this.rotateTo(0);
		this.eventBus.emit("compass.reset", { rotation }, this);
		return rotation;
	}
	goToNorth() {
		return this.reset();
	}
};
var ZoomCompat = class extends BaseControlCompat {
	layout;
	widgetHost;
	get controlName() {
		return "zoom";
	}
	constructor(options = {}) {
		super(options);
		this.layout = options.layout ?? "vertical";
		this.widgetHost = bindHonuaWidgetHost("honua-zoom", this.container, this.eventBus);
		this.pushWidgetHost();
	}
	attachContainer(element) {
		if (this.container === element && this.widgetHost) {
			this.pushWidgetHost();
			return;
		}
		this.container = element;
		this.widgetHost = retargetWidgetHost(this.widgetHost, "honua-zoom", element, this.eventBus);
		this.pushWidgetHost();
	}
	zoomIn(step = 1) {
		return this.adjustZoom(Math.abs(step));
	}
	zoomOut(step = 1) {
		return this.adjustZoom(-Math.abs(step));
	}
	adjustZoom(delta) {
		if (!isRecord$3(this.view)) return;
		const next = (typeof this.view.zoom === "number" && Number.isFinite(this.view.zoom) ? this.view.zoom : 2) + delta;
		this.view.zoom = next;
		const goTo = this.view.goTo;
		if (typeof goTo === "function") goTo.call(this.view, { zoom: next });
		this.notifyWatchers("zoom", next);
		this.eventBus.emit("zoom.changed", {
			zoom: next,
			delta
		}, this);
		return next;
	}
	pushWidgetHost() {
		pushWidgetHostState(this.widgetHost, {
			view: this.view,
			map: this.view,
			layout: this.layout
		});
	}
};
var AttributionCompat = class extends BaseControlCompat {
	map;
	itemDelimiter;
	attributions;
	widgetHost;
	get controlName() {
		return "attribution";
	}
	constructor(options = {}) {
		super({
			view: options.view,
			container: options.container,
			eventBus: options.eventBus
		}, options.map);
		this.map = options.map ?? extractViewMap(options.view);
		this.itemDelimiter = options.itemDelimiter ?? " | ";
		this.attributions = options.attributions ? [...options.attributions] : [];
		this.widgetHost = bindHonuaWidgetHost("honua-attribution", this.container, this.eventBus);
		this.pushWidgetHost();
	}
	attachContainer(element) {
		if (this.container === element && this.widgetHost) {
			this.pushWidgetHost();
			return;
		}
		this.container = element;
		this.widgetHost = retargetWidgetHost(this.widgetHost, "honua-attribution", element, this.eventBus);
		this.pushWidgetHost();
	}
	addAttribution(value) {
		if (value.trim().length === 0) return;
		this.attributions.push(value);
		this.notifyWatchers("attributions", this.attributions);
		this.notifyWatchers("text", this.getText());
		this.eventBus.emit("attribution.updated", { count: this.attributions.length }, this);
		this.pushWidgetHost();
	}
	removeAttribution(value) {
		const index = this.attributions.indexOf(value);
		if (index < 0) return false;
		this.attributions.splice(index, 1);
		this.notifyWatchers("attributions", this.attributions);
		this.notifyWatchers("text", this.getText());
		this.eventBus.emit("attribution.updated", { count: this.attributions.length }, this);
		this.pushWidgetHost();
		return true;
	}
	pushWidgetHost() {
		pushWidgetHostState(this.widgetHost, {
			view: this.view,
			map: this.map,
			attributions: this.attributions
		});
	}
	getText() {
		if (this.attributions.length === 0) return "";
		return this.attributions.join(this.itemDelimiter);
	}
};
function extractViewMap(view) {
	if (!isRecord$3(view)) return;
	return view.map;
}
function extractViewRotation(view) {
	if (!isRecord$3(view)) return;
	const rotation = view.rotation;
	return typeof rotation === "number" && Number.isFinite(rotation) ? rotation : void 0;
}
function isRecord$3(value) {
	return typeof value === "object" && value !== null;
}
// .tmp/sample-runner/4e0b2f93-26cc-493d-8012-e4fc4c62b30e/packed-sdk/extract/package/dist/src/client-compat/graphics-layer.js
var GraphicsLayerCompat = class {
	type;
	id;
	title;
	visible;
	opacity;
	listMode;
	loaded;
	loadStatus;
	eventBus;
	graphicsInternal;
	watchListeners;
	eventListeners;
	constructor(options = {}) {
		this.type = "graphics";
		this.id = options.id;
		this.title = options.title;
		this.visible = options.visible ?? true;
		this.opacity = options.opacity ?? 1;
		this.listMode = options.listMode ?? "show";
		this.loaded = false;
		this.loadStatus = "not-loaded";
		this.graphicsInternal = Array.isArray(options.graphics) ? [...options.graphics] : [];
		this.eventBus = options.eventBus ?? resolveCompatEventBus(options.graphics) ?? new CompatEventBus();
		this.watchListeners = /* @__PURE__ */ new Map();
		this.eventListeners = /* @__PURE__ */ new Map();
	}
	async load() {
		if (this.loaded) return this;
		this.loadStatus = "loading";
		this.notifyWatchers("loadStatus", this.loadStatus);
		this.eventBus.emit("graphics-layer.loading", { layerId: this.id }, this);
		this.loaded = true;
		this.notifyWatchers("loaded", this.loaded);
		this.loadStatus = "loaded";
		this.notifyWatchers("loadStatus", this.loadStatus);
		this.eventBus.emit("graphics-layer.loaded", { layerId: this.id }, this);
		return this;
	}
	async when(callback) {
		const layer = await this.load();
		if (callback) callback(layer);
		return layer;
	}
	watch(propertyName, listener) {
		let listeners = this.watchListeners.get(propertyName);
		if (!listeners) {
			listeners = /* @__PURE__ */ new Set();
			this.watchListeners.set(propertyName, listeners);
		}
		listeners.add(listener);
		return { remove: () => {
			listeners?.delete(listener);
		} };
	}
	get graphics() {
		return this.graphicsInternal;
	}
	add(graphic, index) {
		if (index === void 0) {
			this.graphicsInternal.push(graphic);
			this.notifyWatchers("graphics", this.graphics);
			this.eventBus.emit("graphics-layer.graphic-added", {
				layerId: this.id,
				graphic,
				index: this.graphicsInternal.length - 1
			}, this);
			return graphic;
		}
		const insertAt = normalizeInsertIndex$1(index, this.graphicsInternal.length);
		this.graphicsInternal.splice(insertAt, 0, graphic);
		this.notifyWatchers("graphics", this.graphics);
		this.eventBus.emit("graphics-layer.graphic-added", {
			layerId: this.id,
			graphic,
			index: insertAt
		}, this);
		return graphic;
	}
	addMany(graphics, index) {
		if (graphics.length === 0) return [];
		if (index === void 0) {
			const startIndex = this.graphicsInternal.length;
			this.graphicsInternal.push(...graphics);
			this.notifyWatchers("graphics", this.graphics);
			this.eventBus.emit("graphics-layer.graphics-added", {
				layerId: this.id,
				graphics: [...graphics],
				index: startIndex
			}, this);
			return graphics;
		}
		const insertAt = normalizeInsertIndex$1(index, this.graphicsInternal.length);
		this.graphicsInternal.splice(insertAt, 0, ...graphics);
		this.notifyWatchers("graphics", this.graphics);
		this.eventBus.emit("graphics-layer.graphics-added", {
			layerId: this.id,
			graphics: [...graphics],
			index: insertAt
		}, this);
		return graphics;
	}
	remove(graphic) {
		const index = this.graphicsInternal.indexOf(graphic);
		if (index < 0) return;
		const [removed] = this.graphicsInternal.splice(index, 1);
		this.notifyWatchers("graphics", this.graphics);
		this.eventBus.emit("graphics-layer.graphic-removed", {
			layerId: this.id,
			graphic: removed,
			index
		}, this);
		return removed;
	}
	removeMany(graphics) {
		const removed = [];
		for (const graphic of graphics) {
			const removedGraphic = this.remove(graphic);
			if (removedGraphic !== void 0) removed.push(removedGraphic);
		}
		return removed;
	}
	removeAll() {
		if (this.graphicsInternal.length === 0) return;
		const removed = [...this.graphicsInternal];
		this.graphicsInternal.length = 0;
		this.notifyWatchers("graphics", this.graphics);
		this.eventBus.emit("graphics-layer.graphics-cleared", {
			layerId: this.id,
			graphics: removed
		}, this);
	}
	setVisibility(visible) {
		this.visible = visible;
		this.notifyWatchers("visible", this.visible);
		this.eventBus.emit("layer.visibility-changed", {
			layerId: this.id,
			visible
		}, this);
	}
	setOpacity(opacity) {
		this.opacity = normalizeOpacity(opacity);
		this.notifyWatchers("opacity", this.opacity);
		this.eventBus.emit("layer.opacity-changed", {
			layerId: this.id,
			opacity: this.opacity
		}, this);
	}
	async queryFeatures() {
		return { features: [...this.graphicsInternal] };
	}
	async queryFeatureCount() {
		return this.graphicsInternal.length;
	}
	on(eventName, listener) {
		const namespacedEvent = `graphics-layer.${eventName}`;
		let listeners = this.eventListeners.get(eventName);
		if (!listeners) {
			listeners = /* @__PURE__ */ new Set();
			this.eventListeners.set(eventName, listeners);
		}
		listeners.add(listener);
		const subscription = this.eventBus.on(namespacedEvent, (event) => {
			safeInvokeCompatListener(listener, event.payload);
		});
		return { remove: () => {
			listeners?.delete(listener);
			subscription.remove();
		} };
	}
	destroy() {
		this.watchListeners.clear();
		this.eventListeners.clear();
		this.eventBus.emit("graphics-layer.destroyed", { layerId: this.id }, this);
	}
	notifyWatchers(propertyName, value) {
		const listeners = this.watchListeners.get(propertyName);
		if (!listeners) return;
		for (const listener of listeners) safeInvokeCompatListener(listener, value);
	}
};
function normalizeInsertIndex$1(index, length) {
	return Math.min(Math.max(Number.isFinite(index) ? Math.trunc(index) : length, 0), length);
}
function normalizeOpacity(opacity) {
	if (!Number.isFinite(opacity)) return 1;
	return Math.min(Math.max(opacity, 0), 1);
}
// .tmp/sample-runner/4e0b2f93-26cc-493d-8012-e4fc4c62b30e/packed-sdk/extract/package/dist/src/client-compat/map.js
var MapCompat = class {
	basemap;
	ground;
	tables;
	portalItem;
	spatialReference;
	loaded;
	loadStatus;
	eventBus;
	watchListeners;
	layersInternal;
	constructor(options = {}) {
		this.basemap = options.basemap;
		this.ground = options.ground;
		this.tables = Array.isArray(options.tables) ? [...options.tables] : [];
		this.portalItem = options.portalItem;
		this.spatialReference = options.spatialReference;
		this.loaded = false;
		this.loadStatus = "not-loaded";
		this.layersInternal = Array.isArray(options.layers) ? [...options.layers] : [];
		Object.defineProperty(this.layersInternal, "add", {
			configurable: true,
			enumerable: false,
			writable: false,
			value: (layer, index) => {
				this.add(layer, index);
				return this.layers;
			}
		});
		this.eventBus = options.eventBus ?? resolveCompatEventBus(options.layers) ?? new CompatEventBus();
		this.watchListeners = /* @__PURE__ */ new Map();
	}
	async load() {
		if (this.loaded) return this;
		this.loadStatus = "loading";
		this.notifyWatchers("loadStatus", this.loadStatus);
		this.eventBus.emit("map.loading", { layerCount: this.layersInternal.length }, this);
		this.loaded = true;
		this.notifyWatchers("loaded", this.loaded);
		this.loadStatus = "loaded";
		this.notifyWatchers("loadStatus", this.loadStatus);
		this.eventBus.emit("map.loaded", { layerCount: this.layersInternal.length }, this);
		return this;
	}
	async when(callback) {
		const map = await this.load();
		if (callback) callback(map);
		return map;
	}
	watch(propertyName, listener) {
		let listeners = this.watchListeners.get(propertyName);
		if (!listeners) {
			listeners = /* @__PURE__ */ new Set();
			this.watchListeners.set(propertyName, listeners);
		}
		listeners.add(listener);
		return { remove: () => {
			listeners?.delete(listener);
		} };
	}
	get layers() {
		return this.layersInternal;
	}
	get allLayers() {
		const flattened = [];
		for (const layer of this.layersInternal) {
			flattened.push(layer);
			flattened.push(...extractNestedLayers(layer));
		}
		return flattened;
	}
	add(layer, index) {
		if (index === void 0) {
			this.layersInternal.push(layer);
			this.notifyWatchers("layers", this.layers);
			this.notifyWatchers("allLayers", this.allLayers);
			this.eventBus.emit("map.layer-added", {
				layer,
				index: this.layersInternal.length - 1
			}, this);
			return;
		}
		const insertAt = normalizeInsertIndex(index, this.layersInternal.length);
		this.layersInternal.splice(insertAt, 0, layer);
		this.notifyWatchers("layers", this.layers);
		this.notifyWatchers("allLayers", this.allLayers);
		this.eventBus.emit("map.layer-added", {
			layer,
			index: insertAt
		}, this);
	}
	addMany(layers, index) {
		if (layers.length === 0) return;
		if (index === void 0) {
			const startIndex = this.layersInternal.length;
			this.layersInternal.push(...layers);
			this.notifyWatchers("layers", this.layers);
			this.notifyWatchers("allLayers", this.allLayers);
			this.eventBus.emit("map.layers-added", {
				layers: [...layers],
				index: startIndex
			}, this);
			return;
		}
		const insertAt = normalizeInsertIndex(index, this.layersInternal.length);
		this.layersInternal.splice(insertAt, 0, ...layers);
		this.notifyWatchers("layers", this.layers);
		this.notifyWatchers("allLayers", this.allLayers);
		this.eventBus.emit("map.layers-added", {
			layers: [...layers],
			index: insertAt
		}, this);
	}
	remove(layer) {
		const index = this.layersInternal.indexOf(layer);
		if (index < 0) return false;
		this.layersInternal.splice(index, 1);
		this.notifyWatchers("layers", this.layers);
		this.notifyWatchers("allLayers", this.allLayers);
		this.eventBus.emit("map.layer-removed", {
			layer,
			index
		}, this);
		return true;
	}
	removeMany(layers) {
		let removedCount = 0;
		for (const layer of layers) if (this.remove(layer)) removedCount += 1;
		return removedCount;
	}
	removeAll() {
		const removedLayers = [...this.layersInternal];
		this.layersInternal.length = 0;
		this.notifyWatchers("layers", this.layers);
		this.notifyWatchers("allLayers", this.allLayers);
		this.eventBus.emit("map.layers-cleared", { layers: removedLayers }, this);
	}
	reorder(layer, index) {
		const existingIndex = this.layersInternal.indexOf(layer);
		if (existingIndex < 0) return false;
		this.layersInternal.splice(existingIndex, 1);
		const insertAt = normalizeInsertIndex(index, this.layersInternal.length);
		this.layersInternal.splice(insertAt, 0, layer);
		this.notifyWatchers("layers", this.layers);
		this.notifyWatchers("allLayers", this.allLayers);
		this.eventBus.emit("map.layer-reordered", {
			layer,
			fromIndex: existingIndex,
			toIndex: insertAt
		}, this);
		return true;
	}
	findLayerById(id) {
		for (const layer of this.allLayers) if (isLayerWithId(layer) && layer.id === id) return layer;
	}
	setBasemap(basemap) {
		this.basemap = basemap;
		this.notifyWatchers("basemap", this.basemap);
		this.eventBus.emit("map.basemap-changed", { basemap }, this);
	}
	setGround(ground) {
		this.ground = ground;
		this.notifyWatchers("ground", this.ground);
		this.eventBus.emit("map.ground-changed", { ground }, this);
	}
	setTables(tables) {
		this.tables = [...tables];
		this.notifyWatchers("tables", this.tables);
		this.eventBus.emit("map.tables-changed", { tables: this.tables }, this);
	}
	setPortalItem(portalItem) {
		this.portalItem = portalItem;
		this.notifyWatchers("portalItem", this.portalItem);
		this.eventBus.emit("map.portal-item-changed", { portalItem }, this);
	}
	destroy() {
		this.watchListeners.clear();
		this.eventBus.emit("map.destroyed", { layerCount: this.layersInternal.length }, this);
	}
	setSpatialReference(spatialReference) {
		this.spatialReference = spatialReference;
		this.notifyWatchers("spatialReference", this.spatialReference);
		this.eventBus.emit("map.spatial-reference-changed", { spatialReference }, this);
	}
	notifyWatchers(propertyName, value) {
		const listeners = this.watchListeners.get(propertyName);
		if (!listeners) return;
		for (const listener of listeners) safeInvokeCompatListener(listener, value);
	}
};
function isLayerWithId(value) {
	return typeof value === "object" && value !== null && "id" in value && typeof value.id === "string";
}
function extractNestedLayers(layer) {
	if (!isLayerWithChildren(layer)) return [];
	const nested = [];
	for (const child of layer.layers) {
		nested.push(child);
		nested.push(...extractNestedLayers(child));
	}
	return nested;
}
function isLayerWithChildren(value) {
	return typeof value === "object" && value !== null && "layers" in value && Array.isArray(value.layers);
}
function normalizeInsertIndex(index, length) {
	return Math.min(Math.max(Number.isFinite(index) ? Math.trunc(index) : length, 0), length);
}
// .tmp/sample-runner/4e0b2f93-26cc-493d-8012-e4fc4c62b30e/packed-sdk/extract/package/dist/src/client-compat/map-view-mount.js
/**
* Mounts a MapLibre map into a compat view container. `maplibre-gl` stays a
* dynamic peer import so the client-compat bundle does not inline the renderer.
* Headless callers (no element) get `undefined`. A real element whose renderer
* fails to start also gets `undefined`, and the view treats that as a failed load.
*/
var OSM_TILES = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
var THIRD_PARTY_BASEMAP_TILES = {
	streets: "https://services.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}",
	"streets-vector": "https://services.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}",
	"streets-navigation-vector": "https://services.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}",
	satellite: "https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
	hybrid: "https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
	"satellite-vector": "https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
	"hybrid-vector": "https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
	topo: "https://services.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}",
	"topo-vector": "https://services.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}",
	gray: "https://services.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}",
	"gray-vector": "https://services.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}",
	"dark-gray": "https://services.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}",
	oceans: "https://services.arcgisonline.com/ArcGIS/rest/services/Ocean/World_Ocean_Base/MapServer/tile/{z}/{y}/{x}",
	osm: OSM_TILES
};
function resolveViewContainer(container) {
	if (typeof HTMLElement !== "undefined" && container instanceof HTMLElement) return container;
	if (typeof container === "string" && typeof document !== "undefined") {
		const element = document.getElementById(container);
		return typeof HTMLElement !== "undefined" && element instanceof HTMLElement ? element : void 0;
	}
}
function rasterStyleForBasemap(basemap) {
	const templates = tileTemplatesForBasemap(basemap);
	const tiles = templates.length > 0 ? templates : [OSM_TILES];
	const sources = {};
	const layers = [];
	for (const [index, template] of tiles.entries()) {
		const id = index === 0 ? "honua-basemap" : `honua-basemap-${index}`;
		sources[id] = {
			type: "raster",
			tiles: [template],
			tileSize: 256,
			attribution: template === OSM_TILES ? "© OpenStreetMap contributors" : "Esri, Maxar, Earthstar Geographics"
		};
		layers.push({
			id,
			type: "raster",
			source: id
		});
	}
	return {
		version: 8,
		sources,
		layers
	};
}
async function mountCompatMap(container, center, zoom, basemap) {
	let namespace;
	try {
		namespace = await __vitePreload(() => import("./maplibre-gl-kq4ViTQQ.js"), [], import.meta.url);
	} catch {
		return;
	}
	const MapCtor = namespace.Map ?? namespace.default?.Map;
	if (!MapCtor) return;
	const map = new MapCtor({
		container,
		style: rasterStyleForBasemap(basemap),
		center: center ?? [0, 20],
		zoom: zoom ?? 2,
		attributionControl: true
	});
	if (!await new Promise((resolve) => {
		let settled = false;
		const finish = (ok) => {
			if (settled) return;
			settled = true;
			resolve(ok);
		};
		map.once?.("load", () => finish(true));
		map.once?.("error", () => finish(false));
		setTimeout(() => finish(false), 15e3);
	})) {
		map.remove?.();
		return;
	}
	let graphics = [];
	const paint = () => {
		const data = {
			type: "FeatureCollection",
			features: graphics.flatMap((graphic) => drawnFeaturesFromGraphic(graphic))
		};
		const source = map.getSource?.("honua-overlays");
		if (source?.setData) {
			source.setData(data);
			return;
		}
		map.addSource?.("honua-overlays", {
			type: "geojson",
			data
		});
		map.addLayer?.({
			id: "honua-overlays-fill",
			type: "fill",
			source: "honua-overlays",
			filter: [
				"==",
				["geometry-type"],
				"Polygon"
			],
			paint: {
				"fill-color": [
					"coalesce",
					["get", "color"],
					"#c62828"
				],
				"fill-opacity": .35
			}
		});
		map.addLayer?.({
			id: "honua-overlays-line",
			type: "line",
			source: "honua-overlays",
			filter: [
				"in",
				["geometry-type"],
				["literal", ["LineString", "Polygon"]]
			],
			paint: {
				"line-color": [
					"coalesce",
					["get", "color"],
					"#c62828"
				],
				"line-width": [
					"coalesce",
					["get", "width"],
					2
				]
			}
		});
		map.addLayer?.({
			id: "honua-overlays-circle",
			type: "circle",
			source: "honua-overlays",
			filter: [
				"==",
				["geometry-type"],
				"Point"
			],
			paint: {
				"circle-radius": [
					"coalesce",
					["get", "radius"],
					6
				],
				"circle-color": [
					"coalesce",
					["get", "color"],
					"#c62828"
				],
				"circle-stroke-width": 1,
				"circle-stroke-color": "#ffffff"
			}
		});
	};
	return {
		setView(nextCenter, nextZoom) {
			if (nextCenter) map.setCenter?.(nextCenter);
			if (typeof nextZoom === "number" && Number.isFinite(nextZoom)) map.setZoom?.(nextZoom);
		},
		setGraphics(next) {
			graphics = next;
			paint();
		},
		setOverlays(next) {
			graphics = next;
			paint();
		},
		fitExtent(extent) {
			const sw = coordinateToLonLat([extent.xmin, extent.ymin], extent.spatialReference?.wkid);
			const ne = coordinateToLonLat([extent.xmax, extent.ymax], extent.spatialReference?.wkid);
			if (!sw || !ne) return;
			map.fitBounds?.([[sw[0], sw[1]], [ne[0], ne[1]]], {
				padding: 24,
				animate: false
			});
		},
		project(longitude, latitude) {
			const point = map.project?.([longitude, latitude]);
			if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return;
			return {
				x: point.x,
				y: point.y
			};
		},
		unproject(x, y) {
			const lngLat = map.unproject?.([x, y]);
			if (!lngLat || !Number.isFinite(lngLat.lng) || !Number.isFinite(lngLat.lat)) return;
			return {
				longitude: lngLat.lng,
				latitude: lngLat.lat
			};
		},
		setBasemap(basemap) {
			map.setStyle?.(rasterStyleForBasemap(basemap));
			map.once?.("style.load", () => paint());
		},
		onClick(handler) {
			map.on?.("click", (event) => {
				const x = event.point?.x;
				const y = event.point?.y;
				const longitude = event.lngLat?.lng;
				const latitude = event.lngLat?.lat;
				if (typeof x !== "number" || typeof y !== "number" || typeof longitude !== "number" || typeof latitude !== "number") return;
				handler({
					x,
					y,
					longitude,
					latitude
				});
			});
		},
		destroy() {
			map.remove?.();
		}
	};
}
function lonLatFromUnknown(value) {
	if (Array.isArray(value) && value.length >= 2 && typeof value[0] === "number" && typeof value[1] === "number") return coordinateToLonLat([value[0], value[1]]);
	if (!value || typeof value !== "object") return;
	const record = value;
	if (typeof record.longitude === "number" && typeof record.latitude === "number") return [record.longitude, record.latitude];
	if (typeof record.x !== "number" || typeof record.y !== "number") return;
	return coordinateToLonLat([record.x, record.y], record.spatialReference?.wkid);
}
function drawnFeaturesFromGraphic(graphic) {
	if (!graphic || typeof graphic !== "object") return [];
	const record = graphic;
	const geometry = geoJsonGeometry(record.geometry);
	if (!geometry) return [];
	const style = symbolStyle(record.symbol);
	return [{
		type: "Feature",
		geometry,
		properties: {
			...record.attributes && typeof record.attributes === "object" ? record.attributes : {},
			color: style.color,
			radius: style.radius,
			width: style.width
		}
	}];
}
function coordinateToLonLat(pair, wkid) {
	const x = pair[0];
	const y = pair[1];
	if (typeof x !== "number" || typeof y !== "number" || !Number.isFinite(x) || !Number.isFinite(y)) return;
	if (wkid === 102100 || wkid === 3857 || Math.abs(x) > 180 || Math.abs(y) > 90) return webMercatorToLonLat(x, y);
	return [x, y];
}
function tileTemplatesForBasemap(basemap) {
	if (typeof basemap === "string") {
		const known = THIRD_PARTY_BASEMAP_TILES[basemap];
		return known ? [known] : [];
	}
	if (!basemap || typeof basemap !== "object") return [];
	const record = basemap;
	const fromLayers = tileTemplatesFromLayerLists(record.baseLayers, record.baseMapLayers, record.referenceLayers);
	if (fromLayers.length > 0) return fromLayers;
	if (record.portalItem !== void 0 && record.portalItem !== null) return [];
	const id = typeof record.id === "string" ? record.id : typeof record.title === "string" ? record.title : void 0;
	if (id && THIRD_PARTY_BASEMAP_TILES[id]) return [THIRD_PARTY_BASEMAP_TILES[id]];
	return [];
}
function tileTemplatesFromLayerLists(...lists) {
	const templates = [];
	for (const list of lists) {
		if (!Array.isArray(list)) continue;
		for (const layer of list) {
			if (!layer || typeof layer !== "object") continue;
			const url = layer.url;
			if (typeof url === "string" && /MapServer/i.test(url)) templates.push(`${url.replace(/\/$/, "")}/tile/{z}/{y}/{x}`);
		}
	}
	return templates;
}
function geoJsonGeometry(geometry) {
	if (!geometry || typeof geometry !== "object") return;
	const record = geometry;
	const wkid = record.spatialReference?.wkid;
	const point = lonLatFromUnknown(record);
	if (point && record.paths === void 0 && record.rings === void 0) return {
		type: "Point",
		coordinates: point
	};
	const paths = lineCoordinates(record.paths, wkid);
	if (paths.length === 1) return {
		type: "LineString",
		coordinates: paths[0]
	};
	if (paths.length > 1) return {
		type: "MultiLineString",
		coordinates: paths
	};
	const rings = lineCoordinates(record.rings, wkid);
	if (rings.length > 0) return {
		type: "Polygon",
		coordinates: rings
	};
}
function lineCoordinates(value, wkid) {
	if (!Array.isArray(value)) return [];
	const lines = [];
	for (const line of value) {
		if (!Array.isArray(line)) continue;
		const coordinates = [];
		for (const pair of line) {
			if (!Array.isArray(pair)) continue;
			const lonLat = coordinateToLonLat(pair, wkid);
			if (lonLat) coordinates.push(lonLat);
		}
		if (coordinates.length >= 2) lines.push(coordinates);
	}
	return lines;
}
function symbolStyle(symbol) {
	const fallback = {
		color: "#c62828",
		radius: 6,
		width: 2
	};
	if (!symbol || typeof symbol !== "object") return fallback;
	const record = symbol;
	return {
		color: cssColor(record.color) ?? cssColor(record.outline?.color) ?? fallback.color,
		radius: typeof record.size === "number" && record.size > 0 ? record.size / 2 : fallback.radius,
		width: typeof record.width === "number" && record.width > 0 ? record.width : typeof record.outline?.width === "number" && record.outline.width > 0 ? record.outline.width : fallback.width
	};
}
function cssColor(value) {
	if (typeof value === "string" && value.length > 0) return value;
	if (!Array.isArray(value) || value.length < 3) return;
	const [red, green, blue, alpha] = value;
	if (typeof red !== "number" || typeof green !== "number" || typeof blue !== "number") return;
	return `rgba(${red}, ${green}, ${blue}, ${typeof alpha === "number" ? alpha / 255 : 1})`;
}
function webMercatorToLonLat(x, y) {
	return [x / 20037508.34 * 180, (Math.atan(Math.exp(y / 20037508.34 * Math.PI)) * 2 - Math.PI / 2) * 180 / Math.PI];
}
// .tmp/sample-runner/4e0b2f93-26cc-493d-8012-e4fc4c62b30e/packed-sdk/extract/package/dist/src/client-compat/layer-list.js
var LayerListCompat = class {
	view;
	map;
	container;
	eventBus;
	includeHidden;
	loaded;
	loadStatus;
	items;
	autoRefresh;
	listItemCreatedFunction;
	listenersByType;
	watchListeners;
	subscriptions;
	/**
	* When a `container` is supplied and a DOM is present, the shim delegates
	* its rendering to the app-platform `<honua-layer-list>` component through
	* {@link HonuaWidgetHost} (issue #493 REQ-004): rows come from the shim's
	* item model, and checkbox toggles route back through {@link toggle}.
	* Headless usage keeps the state-model-only behavior.
	*/
	widgetHost;
	/**
	* The element the toggle listener is currently bound to. Tracked per element
	* rather than as a "bound once" flag because the host legitimately mounts a
	* *new* element after a teardown — an unregister/re-register cycle, or a
	* container whose children were replaced — and a flag would leave that new
	* element without a listener, silently breaking visibility toggles.
	*/
	widgetHostBoundElement;
	constructor(options = {}) {
		this.view = options.view;
		this.map = options.map ?? extractMapFromView(options.view);
		this.container = options.container;
		this.eventBus = options.eventBus ?? resolveCompatEventBus(this.view, this.map) ?? new CompatEventBus();
		this.includeHidden = options.includeHidden ?? false;
		this.loaded = false;
		this.loadStatus = "not-loaded";
		this.autoRefresh = options.autoRefresh ?? true;
		this.listItemCreatedFunction = options.listItemCreatedFunction;
		this.items = [];
		this.listenersByType = /* @__PURE__ */ new Map();
		this.watchListeners = /* @__PURE__ */ new Map();
		this.subscriptions = [];
		const widgetHost = options.container != null ? new HonuaWidgetHost("honua-layer-list", options.container, this.eventBus) : void 0;
		this.widgetHost = widgetHost?.available ? widgetHost : void 0;
		if (this.autoRefresh) {
			this.subscriptions.push(this.eventBus.on("map.layer-added", () => this.refresh()));
			this.subscriptions.push(this.eventBus.on("map.layer-removed", () => this.refresh()));
			this.subscriptions.push(this.eventBus.on("map.layers-added", () => this.refresh()));
			this.subscriptions.push(this.eventBus.on("map.layers-cleared", () => this.refresh()));
			this.subscriptions.push(this.eventBus.on("map.layer-reordered", () => this.refresh()));
			this.subscriptions.push(this.eventBus.on("group-layer.layer-added", () => this.refresh()));
			this.subscriptions.push(this.eventBus.on("group-layer.layer-removed", () => this.refresh()));
			this.subscriptions.push(this.eventBus.on("group-layer.layers-added", () => this.refresh()));
			this.subscriptions.push(this.eventBus.on("group-layer.layers-cleared", () => this.refresh()));
			this.subscriptions.push(this.eventBus.on("layer.visibility-changed", () => this.refresh()));
		}
	}
	async load() {
		if (this.loaded) return this;
		this.loadStatus = "loading";
		this.notifyWatchers("loadStatus", this.loadStatus);
		this.eventBus.emit("layer-list.loading", void 0, this);
		this.refresh();
		this.loaded = true;
		this.notifyWatchers("loaded", this.loaded);
		this.loadStatus = "loaded";
		this.notifyWatchers("loadStatus", this.loadStatus);
		this.eventBus.emit("layer-list.loaded", { itemCount: this.items.length }, this);
		return this;
	}
	async when(callback) {
		const widget = await this.load();
		if (callback) callback(widget);
		return widget;
	}
	watch(propertyName, listener) {
		let listeners = this.watchListeners.get(propertyName);
		if (!listeners) {
			listeners = /* @__PURE__ */ new Set();
			this.watchListeners.set(propertyName, listeners);
		}
		listeners.add(listener);
		return { remove: () => {
			listeners?.delete(listener);
		} };
	}
	refresh() {
		const rootLayers = getRootLayers(this.map);
		this.items = rootLayers.map((layer, index) => toLayerListItem(layer, this.includeHidden, index)).filter((item) => item !== void 0);
		if (this.listItemCreatedFunction) for (const item of this.items) applyListItemCreated(item, this.listItemCreatedFunction);
		this.notifyWatchers("items", this.items);
		const updateEvent = { itemCount: this.items.length };
		this.eventBus.emit("layer-list.updated", updateEvent, this);
		this.emit("updated", updateEvent);
		this.renderWidgetHost();
		return this.items;
	}
	toggle(layerOrId, visible) {
		const layer = this.findLayer(layerOrId);
		if (!layer || !isLayerLike(layer)) return false;
		const nextVisible = visible ?? !toVisible(layer);
		if (hasSetVisibility(layer)) layer.setVisibility(nextVisible);
		else {
			layer.visible = nextVisible;
			this.eventBus.emit("layer.visibility-changed", {
				layerId: layer.id,
				visible: nextVisible
			}, this);
		}
		this.refresh();
		return true;
	}
	setItemActions(layerOrId, actionsSections) {
		const item = this.findItem(layerOrId);
		if (!item) return false;
		item.actionsSections = normalizeActionSections(actionsSections);
		this.notifyWatchers("items", this.items);
		const updateEvent = { itemCount: this.items.length };
		this.eventBus.emit("layer-list.updated", updateEvent, this);
		this.emit("updated", updateEvent);
		return true;
	}
	triggerAction(actionId, layerOrId) {
		const item = layerOrId === void 0 ? this.items[0] : this.findItem(layerOrId);
		if (!item) return false;
		const action = findActionById(item.actionsSections, actionId);
		if (!action) return false;
		const event = {
			action,
			actionId: action.id,
			item,
			layer: item.layer
		};
		this.eventBus.emit("layer-list.trigger-action", event, this);
		this.emit("trigger-action", event);
		return true;
	}
	on(type, listener) {
		let listeners = this.listenersByType.get(type);
		if (!listeners) {
			listeners = /* @__PURE__ */ new Set();
			this.listenersByType.set(type, listeners);
		}
		const untypedListener = listener;
		listeners.add(untypedListener);
		return { remove: () => {
			listeners?.delete(untypedListener);
		} };
	}
	destroy() {
		for (const subscription of this.subscriptions.splice(0)) subscription.remove();
		this.listenersByType.clear();
		this.watchListeners.clear();
		this.widgetHost?.destroy();
	}
	/** Pushes the current items into the delegated `<honua-layer-list>` element. */
	async renderWidgetHost() {
		const host = this.widgetHost;
		if (!host) return;
		const rows = flattenLayerListItems(this.items);
		await host.update((element) => {
			if (this.widgetHostBoundElement !== element) {
				this.widgetHostBoundElement = element;
				element.addEventListener("honua-layer-visibility-change", (event) => {
					const detail = event.detail;
					if (detail?.layerId === void 0 || typeof detail.visible !== "boolean") return;
					this.toggle(detail.layerId, detail.visible);
				});
			}
			element.layers = rows;
		});
	}
	findLayer(layerOrId) {
		const rootLayers = getRootLayers(this.map);
		if (typeof layerOrId !== "string" && typeof layerOrId !== "number") return findLayerByReference(rootLayers, layerOrId);
		return findLayerById(rootLayers, layerOrId);
	}
	findItem(layerOrId) {
		if (typeof layerOrId !== "string" && typeof layerOrId !== "number") return findItemByLayer(this.items, layerOrId);
		return findItemById(this.items, layerOrId);
	}
	emit(type, event) {
		const listeners = this.listenersByType.get(type);
		if (!listeners) return;
		for (const listener of listeners) try {
			safeInvokeCompatListener(listener, event);
		} catch {}
	}
	notifyWatchers(propertyName, value) {
		const listeners = this.watchListeners.get(propertyName);
		if (!listeners) return;
		for (const listener of listeners) safeInvokeCompatListener(listener, value);
	}
};
/**
* Flattens the compat item tree (depth-first) into the flat row model the
* `<honua-layer-list>` component renders; child rows are indented in their
* title. Layer ids are stringified so `toggle(detail.layerId, ...)` resolves
* them again via {@link findLayerById}.
*/
function flattenLayerListItems(items, depth = 0) {
	return items.flatMap((item, index) => [{
		id: item.id !== void 0 ? String(item.id) : `layer-${depth}-${index}`,
		title: `${" ".repeat(depth)}${item.title}`,
		visible: item.visible
	}, ...flattenLayerListItems(item.children, depth + 1)]);
}
function extractMapFromView(view) {
	if (!isRecord$2(view)) return;
	return view.map;
}
function getRootLayers(map) {
	if (!isRecord$2(map) || !Array.isArray(map.layers)) return [];
	return [...map.layers];
}
function toLayerListItem(layer, includeHidden, index) {
	if (!isLayerLike(layer)) return;
	if (!includeHidden && !toVisible(layer)) return;
	const children = getChildLayers(layer).map((child, childIndex) => toLayerListItem(child, includeHidden, childIndex)).filter((item) => item !== void 0);
	return {
		id: layer.id,
		title: toLayerTitle(layer, index),
		visible: toVisible(layer),
		layer,
		actionsSections: [],
		children
	};
}
function applyListItemCreated(item, callback) {
	callback({ item });
	for (const child of item.children) applyListItemCreated(child, callback);
}
function normalizeActionSections(actionsSections) {
	return actionsSections.map((section) => section.filter((action) => typeof action.id === "string" && action.id.trim().length > 0).map((action) => ({ ...action })));
}
function findActionById(actionsSections, actionId) {
	for (const section of actionsSections) for (const action of section) if (action.id === actionId) return action;
}
function findItemByLayer(items, layer) {
	for (const item of items) {
		if (item.layer === layer) return item;
		const nested = findItemByLayer(item.children, layer);
		if (nested) return nested;
	}
}
function findItemById(items, id) {
	const normalizedId = String(id);
	for (const item of items) {
		if (item.id !== void 0 && String(item.id) === normalizedId) return item;
		const nested = findItemById(item.children, id);
		if (nested) return nested;
	}
}
function findLayerByReference(layers, target) {
	for (const layer of layers) {
		if (layer === target) return layer;
		const nested = findLayerByReference(getChildLayers(layer), target);
		if (nested !== void 0) return nested;
	}
}
function findLayerById(layers, id) {
	const normalizedId = String(id);
	for (const layer of layers) {
		if (isLayerLike(layer) && layer.id !== void 0 && String(layer.id) === normalizedId) return layer;
		const nested = findLayerById(getChildLayers(layer), id);
		if (nested !== void 0) return nested;
	}
}
function isLayerLike(value) {
	return typeof value === "object" && value !== null;
}
function hasSetVisibility(value) {
	if (!isLayerLike(value)) return false;
	return typeof value.setVisibility === "function";
}
function getChildLayers(layer) {
	if (!isRecord$2(layer)) return [];
	if (Array.isArray(layer.layers)) return [...layer.layers];
	if (Array.isArray(layer.allSublayers)) return [...layer.allSublayers];
	if (Array.isArray(layer.sublayers)) return [...layer.sublayers];
	return [];
}
function toLayerTitle(layer, index) {
	if (typeof layer.title === "string" && layer.title.trim().length > 0) return layer.title;
	if (typeof layer.id === "string" && layer.id.trim().length > 0) return layer.id;
	if (typeof layer.id === "number" && Number.isFinite(layer.id)) return String(layer.id);
	return `Layer ${index + 1}`;
}
function toVisible(layer) {
	return layer.visible ?? true;
}
function isRecord$2(value) {
	return typeof value === "object" && value !== null;
}
// .tmp/sample-runner/4e0b2f93-26cc-493d-8012-e4fc4c62b30e/packed-sdk/extract/package/dist/src/client-compat/feature-filter.js
/**
* Feature filter adapter.
*
* **Documented divergence — `objectIds` element type.** Some
* GeoServices REST services use numeric identifiers, while OGC API Features,
* GeoJSON, and STAC sources may use strings. The public filter therefore
* accepts `Array<number | string>` so feature identifiers survive a
* queryFeatures / queryObjectIds round trip. The array remains mutable, and
* `filter.objectIds.push(id)` is honored because the stored array is evaluated.
*
* Use {@link FeatureFilterCompat.toFeatureFilterProperties} to project the
* filter onto the legacy feature filter shape. It fails rather than silently
* dropping an identifier that the target cannot represent.
*/
var FeatureFilterCompat = class FeatureFilterCompat {
	where;
	objectIds;
	geometry;
	spatialRelationship;
	distance;
	units;
	timeExtent;
	loaded;
	loadStatus;
	eventBus;
	watchListeners;
	constructor(options = {}) {
		this.where = options.where ?? null;
		this.objectIds = options.objectIds == null ? null : [...options.objectIds];
		this.geometry = options.geometry ?? null;
		this.spatialRelationship = options.spatialRelationship ?? "intersects";
		this.distance = options.distance;
		this.units = options.units;
		this.timeExtent = options.timeExtent ?? null;
		this.loaded = true;
		this.loadStatus = "loaded";
		this.eventBus = options.eventBus ?? new CompatEventBus();
		this.watchListeners = /* @__PURE__ */ new Map();
	}
	watch(propertyName, listener) {
		let listeners = this.watchListeners.get(propertyName);
		if (!listeners) {
			listeners = /* @__PURE__ */ new Set();
			this.watchListeners.set(propertyName, listeners);
		}
		listeners.add(listener);
		return { remove: () => {
			listeners?.delete(listener);
		} };
	}
	clone() {
		return new FeatureFilterCompat({
			where: this.where ?? void 0,
			objectIds: this.objectIds ?? void 0,
			geometry: this.geometry ?? void 0,
			spatialRelationship: this.spatialRelationship,
			distance: this.distance,
			units: this.units,
			timeExtent: this.timeExtent ?? void 0,
			eventBus: this.eventBus
		});
	}
	update(patch) {
		if (patch.where !== void 0) {
			this.where = patch.where ?? null;
			this.notifyWatchers("where", this.where);
		}
		if (patch.objectIds !== void 0) {
			this.objectIds = patch.objectIds == null ? null : [...patch.objectIds];
			this.notifyWatchers("objectIds", this.objectIds);
		}
		if (patch.geometry !== void 0) {
			this.geometry = patch.geometry ?? null;
			this.notifyWatchers("geometry", this.geometry);
		}
		if (patch.spatialRelationship !== void 0) {
			this.spatialRelationship = patch.spatialRelationship;
			this.notifyWatchers("spatialRelationship", this.spatialRelationship);
		}
		if (patch.distance !== void 0) {
			this.distance = patch.distance;
			this.notifyWatchers("distance", this.distance);
		}
		if (patch.units !== void 0) {
			this.units = patch.units;
			this.notifyWatchers("units", this.units);
		}
		if (patch.timeExtent !== void 0) {
			this.timeExtent = patch.timeExtent ?? null;
			this.notifyWatchers("timeExtent", this.timeExtent);
		}
		this.eventBus.emit("feature-filter.updated", { filter: this.toJSON() }, this);
		return this;
	}
	/**
	* Project this filter onto the legacy `FeatureFilterProperties` shape so a
	* partially migrated app can hand it to an unmigrated component.
	*
	* Throws when `objectIds` holds an identifier the target shape cannot
	* represent. Quietly dropping or coercing it would return a filter that
	* selects a different set of features than the caller requested.
	*/
	toFeatureFilterProperties() {
		const properties = { spatialRelationship: this.spatialRelationship };
		if (this.where != null) properties.where = this.where;
		if (this.objectIds != null) {
			const unrepresentable = this.objectIds.filter((objectId) => typeof objectId !== "number" || !Number.isFinite(objectId));
			if (unrepresentable.length > 0) {
				const rendered = unrepresentable.map((objectId) => JSON.stringify(objectId)).join(", ");
				throw new Error(`FeatureFilterCompat.toFeatureFilterProperties cannot represent non-numeric object ids: ${rendered}.`);
			}
			properties.objectIds = this.objectIds;
		}
		if (this.geometry != null) properties.geometry = this.geometry;
		if (this.distance !== void 0) properties.distance = this.distance;
		if (this.units !== void 0) properties.units = this.units;
		if (this.timeExtent != null) properties.timeExtent = this.timeExtent;
		return properties;
	}
	toJSON() {
		const json = {};
		if (this.where != null) json.where = this.where;
		if (this.objectIds != null) json.objectIds = [...this.objectIds];
		if (this.geometry != null) json.geometry = this.geometry;
		json.spatialRelationship = this.spatialRelationship;
		if (this.distance !== void 0) json.distance = this.distance;
		if (this.units !== void 0) json.units = this.units;
		if (this.timeExtent != null) json.timeExtent = this.timeExtent;
		return json;
	}
	notifyWatchers(propertyName, value) {
		const listeners = this.watchListeners.get(propertyName);
		if (!listeners) return;
		for (const listener of listeners) safeInvokeCompatListener(listener, value);
	}
};
// .tmp/sample-runner/4e0b2f93-26cc-493d-8012-e4fc4c62b30e/packed-sdk/extract/package/dist/src/client-compat/map-view.js
var MapViewPopupCompat = class {
	visible;
	location;
	features;
	selectedFeature;
	selectedFeatureIndex;
	title;
	content;
	autoOpenEnabled;
	dockEnabled;
	dockOptions;
	viewModel;
	onChange;
	constructor(onChange, options = {}) {
		this.visible = false;
		this.location = void 0;
		this.features = [];
		this.selectedFeature = void 0;
		this.selectedFeatureIndex = -1;
		this.title = void 0;
		this.content = void 0;
		this.autoOpenEnabled = options.autoOpenEnabled ?? true;
		this.dockEnabled = options.dockEnabled ?? false;
		this.dockOptions = options.dockOptions;
		this.viewModel = { active: false };
		this.onChange = onChange;
	}
	open(options = {}) {
		this.visible = true;
		this.viewModel.active = true;
		this.location = options.location;
		this.features = options.features ? [...options.features] : [];
		this.selectedFeature = this.features[0];
		this.selectedFeatureIndex = this.features.length > 0 ? 0 : -1;
		this.title = options.title;
		this.content = options.content;
		this.onChange("open", options);
	}
	close() {
		if (!this.visible) return;
		this.visible = false;
		this.viewModel.active = false;
		this.location = void 0;
		this.features = [];
		this.selectedFeature = void 0;
		this.selectedFeatureIndex = -1;
		this.title = void 0;
		this.content = void 0;
		this.onChange("close");
	}
	selectFeature(featureOrIndex) {
		if (this.features.length === 0) return;
		const index = typeof featureOrIndex === "number" ? normalizeFeatureIndex$1(featureOrIndex, this.features.length) : this.features.findIndex((feature) => feature === featureOrIndex);
		if (index < 0) return;
		this.selectedFeatureIndex = index;
		this.selectedFeature = this.features[index];
		this.onChange("selection");
		return this.selectedFeature;
	}
	next() {
		if (this.features.length === 0) return;
		const current = this.selectedFeatureIndex >= 0 ? this.selectedFeatureIndex : 0;
		const next = Math.min(current + 1, this.features.length - 1);
		return this.selectFeature(next);
	}
	previous() {
		if (this.features.length === 0) return;
		const current = this.selectedFeatureIndex >= 0 ? this.selectedFeatureIndex : 0;
		const previous = Math.max(current - 1, 0);
		return this.selectFeature(previous);
	}
};
var MapViewLayerViewCompat = class {
	layer;
	updating;
	suspended;
	hasAllFeatures;
	hasAllFeaturesInView;
	visible;
	filter;
	effect;
	watchListeners;
	eventBus;
	highlightsInternal;
	nextHighlightId;
	constructor(layer, eventBus) {
		this.layer = layer;
		this.updating = false;
		this.suspended = false;
		this.hasAllFeatures = true;
		this.hasAllFeaturesInView = true;
		this.visible = true;
		this.filter = null;
		this.effect = void 0;
		this.watchListeners = /* @__PURE__ */ new Map();
		this.eventBus = eventBus;
		this.highlightsInternal = /* @__PURE__ */ new Map();
		this.nextHighlightId = 1;
	}
	setFilter(input) {
		if (input === null || input === void 0) this.filter = null;
		else if (input instanceof FeatureFilterCompat) this.filter = input;
		else this.filter = new FeatureFilterCompat({
			...input,
			eventBus: this.eventBus
		});
		this.notifyWatchers("filter", this.filter);
		this.eventBus?.emit("view.layer-view-filter-changed", {
			layer: this.layer,
			filter: this.filter?.toJSON() ?? null
		}, this);
	}
	setEffect(effect) {
		this.effect = effect;
		this.notifyWatchers("effect", effect);
		this.eventBus?.emit("view.layer-view-effect-changed", {
			layer: this.layer,
			effect
		}, this);
	}
	setVisibility(visible) {
		if (this.visible === visible) return;
		this.visible = visible;
		this.notifyWatchers("visible", visible);
		this.eventBus?.emit("view.layer-view-visibility-changed", {
			layer: this.layer,
			visible
		}, this);
	}
	get highlights() {
		return Array.from(this.highlightsInternal.values()).map((record) => ({
			targets: [...record.targets],
			options: { ...record.options }
		}));
	}
	watch(propertyName, listener) {
		let listeners = this.watchListeners.get(propertyName);
		if (!listeners) {
			listeners = /* @__PURE__ */ new Set();
			this.watchListeners.set(propertyName, listeners);
		}
		listeners.add(listener);
		return { remove: () => {
			listeners?.delete(listener);
		} };
	}
	setUpdating(value) {
		this.updating = value;
		this.notifyWatchers("updating", value);
		this.eventBus?.emit("view.layer-view-updating-changed", {
			layer: this.layer,
			updating: value
		}, this);
	}
	setSuspended(value) {
		this.suspended = value;
		this.notifyWatchers("suspended", value);
		this.eventBus?.emit("view.layer-view-suspended-changed", {
			layer: this.layer,
			suspended: value
		}, this);
	}
	setHasAllFeatures(value) {
		this.hasAllFeatures = value;
		this.notifyWatchers("hasAllFeatures", value);
		this.eventBus?.emit("view.layer-view-has-all-features-changed", {
			layer: this.layer,
			hasAllFeatures: value
		}, this);
	}
	setHasAllFeaturesInView(value) {
		this.hasAllFeaturesInView = value;
		this.notifyWatchers("hasAllFeaturesInView", value);
		this.eventBus?.emit("view.layer-view-has-all-features-in-view-changed", {
			layer: this.layer,
			hasAllFeaturesInView: value
		}, this);
	}
	async queryFeatures(options = {}) {
		const merged = this.mergeFilter(options);
		if (isQueryFeaturesProvider(this.layer)) return this.layer.queryFeatures(merged);
		return { features: [] };
	}
	mergeFilter(options) {
		const filter = this.filter;
		if (!filter) return options;
		const merged = { ...options };
		const filterWhere = filter.where;
		if (typeof filterWhere === "string" && filterWhere.length > 0) {
			const optionWhere = typeof merged.where === "string" && merged.where.length > 0 ? merged.where : void 0;
			merged.where = optionWhere ? `(${optionWhere}) AND (${filterWhere})` : filterWhere;
		}
		if (filter.objectIds) {
			if (merged.objectIds === void 0) merged.objectIds = [...filter.objectIds];
			else if (Array.isArray(merged.objectIds)) {
				const filterIds = new Set(filter.objectIds);
				merged.objectIds = merged.objectIds.filter((id) => filterIds.has(id));
			}
		}
		if (merged.geometry === void 0 && filter.geometry) merged.geometry = filter.geometry;
		if (merged.spatialRelationship === void 0) merged.spatialRelationship = filter.spatialRelationship;
		if (merged.timeExtent === void 0 && filter.timeExtent != null) merged.timeExtent = filter.timeExtent;
		return merged;
	}
	async queryFeatureCount(options = {}) {
		const merged = this.mergeFilter(options);
		if (isQueryFeatureCountProvider(this.layer)) return normalizeCount(await this.layer.queryFeatureCount(merged));
		const result = await this.queryFeatures(merged);
		if (isFeatureCollection(result)) return result.features.length;
		return 0;
	}
	async queryObjectIds(options = {}) {
		const merged = this.mergeFilter(options);
		if (isQueryObjectIdsProvider(this.layer)) {
			const ids = await this.layer.queryObjectIds(merged);
			return Array.isArray(ids) ? ids.filter((value) => typeof value === "number" && Number.isFinite(value)) : [];
		}
		const result = await this.queryFeatures(merged);
		if (!isFeatureCollection(result)) return [];
		const ids = [];
		for (const feature of result.features) {
			const objectId = extractObjectId(feature);
			if (typeof objectId === "number" && Number.isFinite(objectId)) ids.push(objectId);
		}
		return ids;
	}
	highlight(target, options = {}) {
		const id = this.nextHighlightId;
		this.nextHighlightId += 1;
		const record = {
			targets: normalizeHighlightTargets(target),
			options: { ...options }
		};
		this.highlightsInternal.set(id, record);
		this.notifyWatchers("highlights", this.highlights);
		this.eventBus?.emit("view.layer-view-highlight-added", {
			layer: this.layer,
			targets: [...record.targets],
			options: { ...record.options },
			count: this.highlightsInternal.size
		}, this);
		return { remove: () => {
			this.removeHighlight(id);
		} };
	}
	destroy() {
		if (this.highlightsInternal.size > 0) {
			this.highlightsInternal.clear();
			this.notifyWatchers("highlights", this.highlights);
			this.eventBus?.emit("view.layer-view-highlights-cleared", {
				layer: this.layer,
				count: 0
			}, this);
		}
		this.watchListeners.clear();
	}
	removeHighlight(id) {
		const record = this.highlightsInternal.get(id);
		if (!record) return false;
		this.highlightsInternal.delete(id);
		this.notifyWatchers("highlights", this.highlights);
		this.eventBus?.emit("view.layer-view-highlight-removed", {
			layer: this.layer,
			targets: [...record.targets],
			options: { ...record.options },
			count: this.highlightsInternal.size
		}, this);
		return true;
	}
	notifyWatchers(propertyName, value) {
		const listeners = this.watchListeners.get(propertyName);
		if (!listeners) return;
		for (const listener of listeners) safeInvokeListener(() => listener(value));
	}
};
var MapViewUiCompat = class {
	eventBus;
	onChanged;
	componentsInternal;
	constructor(eventBus, onChanged) {
		this.eventBus = eventBus;
		this.onChanged = onChanged;
		this.componentsInternal = [];
	}
	get components() {
		return this.componentsInternal.map((record) => ({ ...record }));
	}
	add(componentOrComponents, positionOrOptions = "manual") {
		if (Array.isArray(componentOrComponents)) {
			for (const component of componentOrComponents) this.add(component, positionOrOptions);
			return;
		}
		const component = componentOrComponents;
		const options = normalizeUiOptions(positionOrOptions);
		const existingIndex = this.findComponentIndex(component);
		if (existingIndex >= 0) this.componentsInternal.splice(existingIndex, 1);
		const insertIndex = normalizeUiIndex(options.index, this.componentsInternal.length);
		const record = {
			component,
			position: options.position,
			index: insertIndex
		};
		this.componentsInternal.splice(insertIndex, 0, record);
		this.reindexComponents();
		this.eventBus.emit("view.ui.component-added", {
			component,
			position: record.position,
			index: record.index
		}, this);
		this.notifyChanged();
	}
	remove(componentOrId) {
		const index = this.findComponentIndex(componentOrId);
		if (index < 0) return false;
		const [removed] = this.componentsInternal.splice(index, 1);
		this.reindexComponents();
		this.eventBus.emit("view.ui.component-removed", {
			component: removed?.component,
			position: removed?.position
		}, this);
		this.notifyChanged();
		return true;
	}
	removeAll() {
		if (this.componentsInternal.length === 0) return;
		const removedComponents = this.componentsInternal.map((record) => record.component);
		this.componentsInternal.length = 0;
		this.eventBus.emit("view.ui.components-cleared", { count: removedComponents.length }, this);
		this.notifyChanged();
	}
	empty(position) {
		const previous = this.componentsInternal.length;
		const remaining = this.componentsInternal.filter((record) => record.position !== position);
		if (remaining.length === previous) return;
		this.componentsInternal.length = 0;
		this.componentsInternal.push(...remaining);
		this.reindexComponents();
		this.eventBus.emit("view.ui.position-cleared", {
			position,
			remainingCount: this.componentsInternal.length
		}, this);
		this.notifyChanged();
	}
	move(componentOrId, positionOrOptions) {
		const index = this.findComponentIndex(componentOrId);
		if (index < 0) return false;
		const [record] = this.componentsInternal.splice(index, 1);
		const options = normalizeUiOptions(positionOrOptions);
		const insertIndex = normalizeUiIndex(options.index, this.componentsInternal.length);
		const movedRecord = {
			component: record.component,
			position: options.position,
			index: insertIndex
		};
		this.componentsInternal.splice(insertIndex, 0, movedRecord);
		this.reindexComponents();
		this.eventBus.emit("view.ui.component-moved", {
			component: movedRecord.component,
			position: movedRecord.position,
			index: movedRecord.index
		}, this);
		this.notifyChanged();
		return true;
	}
	find(componentOrId) {
		const index = this.findComponentIndex(componentOrId);
		return index < 0 ? void 0 : this.componentsInternal[index]?.component;
	}
	getComponents(position) {
		if (position === void 0) return this.componentsInternal.map((record) => record.component);
		return this.componentsInternal.filter((record) => record.position === position).map((record) => record.component);
	}
	findComponentIndex(componentOrId) {
		if (typeof componentOrId === "string") {
			for (let i = 0; i < this.componentsInternal.length; i += 1) {
				const component = this.componentsInternal[i]?.component;
				if (isRecord$1(component) && component.id === componentOrId) return i;
			}
			return -1;
		}
		return this.componentsInternal.findIndex((record) => record.component === componentOrId);
	}
	reindexComponents() {
		for (let i = 0; i < this.componentsInternal.length; i += 1) {
			const existing = this.componentsInternal[i];
			if (!existing) continue;
			existing.index = i;
		}
	}
	notifyChanged() {
		this.onChanged?.(this.components);
	}
};
var MapViewCompat = class {
	map;
	container;
	loaded;
	loadStatus;
	/** SceneView turns this off so a 2D canvas is not presented as a scene. */
	mountRenderer = true;
	centerValue;
	zoomValue;
	extentValue;
	scale;
	rotation;
	constraints;
	padding;
	highlightOptions;
	spatialReference;
	eventBus;
	popup;
	popupEnabled;
	ui;
	/** Esri `MapView.graphics`, the overlay collection `view.graphics.add` writes. */
	graphics;
	eventListeners;
	watchListeners;
	layerViews;
	loadPromise;
	mapSurface;
	painted = [];
	watchedLayers = /* @__PURE__ */ new Set();
	constructor(options = {}) {
		this.map = options.map;
		this.container = options.container;
		this.loaded = false;
		this.loadStatus = "not-loaded";
		this.centerValue = options.center;
		this.zoomValue = options.zoom;
		this.scale = options.scale;
		this.rotation = options.rotation;
		this.extentValue = options.extent;
		this.constraints = options.constraints;
		this.padding = options.padding;
		this.highlightOptions = options.highlightOptions;
		this.spatialReference = options.spatialReference;
		this.eventBus = options.eventBus ?? resolveCompatEventBus(options.map, options.container) ?? new CompatEventBus();
		this.popup = new MapViewPopupCompat((type, popupOptions) => {
			this.notifyWatchers("popup.visible", this.popup.visible);
			this.notifyWatchers("popup.features", this.popup.features);
			this.notifyWatchers("popup.selectedFeature", this.popup.selectedFeature);
			this.notifyWatchers("popup.selectedFeatureIndex", this.popup.selectedFeatureIndex);
			this.notifyWatchers("popup.location", this.popup.location);
			this.notifyWatchers("popup.title", this.popup.title);
			this.notifyWatchers("popup.content", this.popup.content);
			this.notifyWatchers("popup.viewModel.active", this.popup.viewModel.active);
			if (type === "open") {
				this.eventBus.emit("popup.open", popupOptions, this);
				this.emit("popup-open", popupOptions);
			} else if (type === "close") {
				this.eventBus.emit("popup.close", popupOptions, this);
				this.emit("popup-close", popupOptions);
			} else {
				const selection = {
					selectedFeature: this.popup.selectedFeature,
					selectedFeatureIndex: this.popup.selectedFeatureIndex
				};
				this.eventBus.emit("popup.selected-feature-changed", selection, this);
				this.emit("popup-selection-change", selection);
			}
		}, extractPopupOptions(options.popup));
		this.popupEnabled = options.popupEnabled ?? true;
		this.ui = new MapViewUiCompat(this.eventBus, (components) => {
			this.notifyWatchers("ui.components", components);
			this.placeUi(components);
		});
		this.graphics = new GraphicsLayerCompat({
			id: "view-graphics",
			title: "Graphics",
			eventBus: this.eventBus
		});
		this.graphics.eventBus.onAny((event) => {
			if (event.type.startsWith("graphics-layer.")) this.refreshOverlays();
		});
		this.eventListeners = /* @__PURE__ */ new Map();
		this.watchListeners = /* @__PURE__ */ new Map();
		this.layerViews = /* @__PURE__ */ new Map();
		const mapBus = options.map?.eventBus;
		mapBus?.on("map.layer-added", (event) => {
			this.watchLayerPaint(event.payload?.layer);
			this.refreshOverlays();
		});
		mapBus?.on("map.layers-added", (event) => {
			const layers = event.payload?.layers ?? [];
			for (const layer of layers) this.watchLayerPaint(layer);
			this.refreshOverlays();
		});
		mapBus?.on("map.basemap-changed", (event) => {
			const basemap = event.payload?.basemap;
			this.applyBasemap(basemap);
		});
		this.installDefaultUi(options.ui);
		queueMicrotask(() => {
			if (this.mountRenderer && this.loadStatus === "not-loaded") this.load();
		});
	}
	get center() {
		return this.centerValue;
	}
	set center(value) {
		this.setCenter(value);
	}
	get zoom() {
		return this.zoomValue;
	}
	set zoom(value) {
		this.setZoom(value);
	}
	get extent() {
		return this.extentValue;
	}
	set extent(value) {
		if (value) this.setExtent(value);
	}
	/** Esri `view.ready`. True once {@link load} has finished. */
	get ready() {
		return this.loaded;
	}
	load() {
		if (!this.loadPromise) {
			const pending = this.performLoad();
			pending.catch(() => void 0);
			this.loadPromise = pending;
		}
		return this.loadPromise;
	}
	async performLoad() {
		if (this.loaded) return this;
		this.loadStatus = "loading";
		this.notifyWatchers("loadStatus", this.loadStatus);
		this.eventBus.emit("view.loading", void 0, this);
		try {
			const mapWithLoad = this.map;
			if (mapWithLoad && typeof mapWithLoad.load === "function") await mapWithLoad.load();
			this.applyWebMapViewpoint();
			await this.mountSurface();
			await this.ensureLayerViews();
			await this.refreshOverlays();
			this.placeUi(this.ui.components);
			this.loaded = true;
			this.notifyWatchers("loaded", this.loaded);
			this.loadStatus = "loaded";
			this.notifyWatchers("loadStatus", this.loadStatus);
			this.eventBus.emit("view.loaded", void 0, this);
			this.emit("arcgisViewReadyChange", { target: this });
			return this;
		} catch (error) {
			this.loaded = false;
			this.loadStatus = "failed";
			this.notifyWatchers("loadStatus", this.loadStatus);
			this.loadPromise = void 0;
			this.eventBus.emit("view.load-error", { error }, this);
			throw error;
		}
	}
	addEventListener(type, listener) {
		const callback = typeof listener === "function" ? listener : (event) => listener.handleEvent(event);
		this.on(type, callback);
	}
	removeEventListener(type, listener) {
		this.eventListeners.get(type)?.delete(listener);
	}
	async mountSurface() {
		if (!this.mountRenderer) return;
		const container = resolveViewContainer(this.container);
		if (!container) return;
		const basemap = this.map?.basemap;
		const surface = await mountCompatMap(container, lonLatFromUnknown(this.centerValue), this.zoomValue, basemap);
		if (!surface) throw new Error("The map renderer did not start. Install maplibre-gl in a browser view container.");
		this.mapSurface = surface;
		surface.onClick((event) => {
			this.handleMapClick(event);
		});
		if (this.extentValue && this.centerValue === void 0) surface.fitExtent(this.extentValue);
		if (basemap && typeof basemap === "object") await this.applyBasemap(basemap);
		this.placeUi(this.ui.components);
	}
	applyWebMapViewpoint() {
		if (this.centerValue !== void 0 || this.extentValue !== void 0) return;
		const initialExtent = this.map?.initialExtent;
		if (initialExtent) this.extentValue = initialExtent;
	}
	async ensureLayerViews() {
		const layers = this.map?.layers ?? [];
		for (const layer of layers) {
			this.watchLayerPaint(layer);
			await this.whenLayerView(layer);
		}
	}
	watchLayerPaint(layer) {
		if (!layer || typeof layer !== "object" || this.watchedLayers.has(layer)) return;
		this.watchedLayers.add(layer);
		const bus = layer.eventBus;
		if (!bus || typeof bus.on !== "function") return;
		for (const type of [
			"graphics-layer.graphic-added",
			"graphics-layer.graphics-added",
			"graphics-layer.graphic-removed",
			"graphics-layer.graphics-cleared",
			"feature-layer.edits",
			"feature-layer.feature-effect-changed"
		]) bus.on(type, () => {
			this.refreshOverlays();
		});
	}
	async refreshOverlays() {
		if (!this.mapSurface) return;
		const drawn = [...this.graphics.graphics];
		const layers = this.map?.layers ?? [];
		for (const layer of layers) {
			if (!layer || typeof layer !== "object") continue;
			const record = layer;
			if (record.visible === false) continue;
			if (Array.isArray(record.graphics)) {
				drawn.push(...record.graphics);
				if (record.type === "graphics" || record.type === "graphics-layer" || typeof record.queryFeatures !== "function") continue;
			}
			if (typeof record.queryFeatures !== "function") continue;
			try {
				const result = await record.queryFeatures({
					where: record.definitionExpression ?? "1=1",
					outFields: ["*"],
					returnGeometry: true,
					extraParams: { resultRecordCount: 2e3 }
				});
				drawn.push(...(result?.features ?? []).map((feature) => featureWithLayerSymbol(layer, feature)));
			} catch {}
		}
		this.painted = drawn;
		this.mapSurface.setOverlays(drawn);
	}
	installDefaultUi(ui) {
		const names = ui?.components;
		if (!names) return;
		for (const name of names) {
			const widget = createDefaultUiWidget(name, this);
			if (!widget) continue;
			this.ui.add(widget, defaultUiPosition(name));
		}
	}
	async applyBasemap(basemap) {
		if (basemap && typeof basemap === "object" && typeof basemap.load === "function") try {
			await basemap.load();
		} catch {}
		if (this.map?.basemap !== basemap) return;
		this.mapSurface?.setBasemap(basemap);
	}
	async handleMapClick(event) {
		const mapPoint = {
			x: event.longitude,
			y: event.latitude,
			longitude: event.longitude,
			latitude: event.latitude,
			spatialReference: { wkid: 4326 }
		};
		this.emit("click", {
			...event,
			mapPoint
		});
		if (this.popupEnabled === false) return;
		const graphic = (await this.hitTest({
			x: event.x,
			y: event.y,
			mapPoint
		})).results[0]?.graphic;
		if (!graphic || typeof graphic !== "object") return;
		const record = graphic;
		const title = record.popupTemplate?.title ?? (typeof record.attributes?.name === "string" ? record.attributes.name : void 0) ?? "Feature";
		this.openPopup({
			location: mapPoint,
			features: [graphic],
			title
		});
		this.renderPopup(event.x, event.y, title, record.attributes);
	}
	renderPopup(x, y, title, attributes) {
		const container = resolveViewContainer(this.container);
		if (!container || typeof document === "undefined") return;
		container.querySelector(":scope > .honua-popup")?.remove();
		const popup = document.createElement("div");
		popup.className = "honua-popup";
		popup.style.position = "absolute";
		popup.style.left = `${x}px`;
		popup.style.top = `${y}px`;
		popup.style.transform = "translate(-50%, -100%)";
		popup.style.background = "#fff";
		popup.style.padding = "8px";
		popup.style.maxWidth = "240px";
		const heading = document.createElement("strong");
		heading.textContent = title;
		popup.append(heading);
		if (attributes) {
			const list = document.createElement("ul");
			for (const [key, value] of Object.entries(attributes)) {
				if (key === "color" || key === "radius" || key === "width") continue;
				const item = document.createElement("li");
				item.textContent = `${key}: ${String(value)}`;
				list.append(item);
			}
			popup.append(list);
		}
		container.append(popup);
	}
	placeUi(components) {
		const container = resolveViewContainer(this.container);
		if (!container || typeof document === "undefined") return;
		const existing = container.querySelector(":scope > .honua-view-ui");
		const host = typeof HTMLElement !== "undefined" && existing instanceof HTMLElement ? existing : document.createElement("div");
		host.className = "honua-view-ui";
		host.style.position = "absolute";
		host.style.inset = "0";
		host.style.pointerEvents = "none";
		host.style.zIndex = "2";
		container.append(host);
		host.replaceChildren();
		for (const record of components) {
			const slot = document.createElement("div");
			slot.style.position = "absolute";
			slot.style.pointerEvents = "auto";
			const position = record.position;
			if (position.includes("bottom")) slot.style.bottom = "12px";
			else slot.style.top = "12px";
			if (position.includes("right")) slot.style.right = "12px";
			else if (!position.includes("bottom") || position.includes("left") || position === "manual") slot.style.left = "12px";
			const widget = record.component;
			if (widget && typeof widget === "object" && "attachContainer" in widget) {
				const attach = widget.attachContainer;
				if (typeof attach === "function") attach.call(widget, slot);
			} else if (typeof HTMLElement !== "undefined" && widget instanceof HTMLElement) slot.append(widget);
			const load = widget?.load;
			if (typeof load === "function") Promise.resolve(load.call(widget)).catch(() => void 0);
			host.append(slot);
		}
	}
	when(callback) {
		const pending = this.load().then((view) => {
			if (callback) callback(view);
			return view;
		});
		pending.catch(() => void 0);
		return pending;
	}
	toMap(screenPoint) {
		const geographic = this.mapSurface?.unproject(screenPoint.x, screenPoint.y);
		if (geographic) return {
			x: geographic.longitude,
			y: geographic.latitude,
			longitude: geographic.longitude,
			latitude: geographic.latitude,
			spatialReference: { wkid: 4326 }
		};
		const mapPoint = {
			x: screenPoint.x,
			y: screenPoint.y
		};
		if (this.spatialReference !== void 0) mapPoint.spatialReference = this.spatialReference;
		return mapPoint;
	}
	toScreen(mapPoint) {
		const longitude = mapPoint.longitude ?? mapPoint.x;
		const latitude = mapPoint.latitude ?? mapPoint.y;
		const projected = typeof longitude === "number" && typeof latitude === "number" ? this.mapSurface?.project(longitude, latitude) : void 0;
		if (projected) return projected;
		return {
			x: mapPoint.x,
			y: mapPoint.y
		};
	}
	async hitTest(event = {}) {
		const mapPoint = event.mapPoint ?? (typeof event.x === "number" && typeof event.y === "number" ? this.toMap({
			x: event.x,
			y: event.y
		}) : void 0);
		const graphicHits = this.graphicsNear(mapPoint, event);
		if (graphicHits.length > 0) return { results: graphicHits };
		return { results: this.popup.features.map((feature) => ({
			type: "graphic",
			graphic: feature,
			layer: extractGraphicLayer(feature),
			mapPoint
		})) };
	}
	graphicsNear(mapPoint, event) {
		if (!mapPoint) return [];
		const target = lonLatFromUnknown(mapPoint);
		if (!target) return [];
		const candidates = [...this.painted, ...this.graphics.graphics];
		for (const layer of this.map?.layers ?? []) {
			const record = layer;
			if (Array.isArray(record?.graphics)) candidates.push(...record.graphics);
			if (Array.isArray(record?.source)) candidates.push(...record.source);
		}
		const hits = [];
		for (const graphic of candidates) {
			if (!graphic || typeof graphic !== "object") continue;
			if (!graphicHitsTarget(graphic, target, event, this.mapSurface)) continue;
			hits.push({
				type: "graphic",
				graphic,
				layer: extractGraphicLayer(graphic),
				mapPoint
			});
		}
		return hits;
	}
	async goTo(target, options = {}) {
		const normalizedTarget = normalizeGoToTarget(target);
		if (normalizedTarget.center !== void 0) this.setCenter(normalizedTarget.center);
		if (normalizedTarget.zoom !== void 0) this.setZoom(normalizedTarget.zoom);
		if (normalizedTarget.scale !== void 0) this.setScale(normalizedTarget.scale);
		if (normalizedTarget.rotation !== void 0) this.setRotation(normalizedTarget.rotation);
		if (normalizedTarget.extent !== void 0) this.setExtent(normalizedTarget.extent);
		const payload = hasGoToOptions(options) ? {
			target,
			options
		} : target;
		this.eventBus.emit("view.go-to", payload, this);
		this.emit("go-to", payload);
		return this;
	}
	async takeScreenshot(options = {}) {
		const width = normalizeScreenshotDimension(options.width, 1024);
		const height = normalizeScreenshotDimension(options.height, 768);
		const format = normalizeScreenshotFormat(options.format);
		const mimeType = format === "jpg" ? "image/jpeg" : "image/png";
		const result = {
			data: new Uint8ClampedArray(width * height * 4),
			dataUrl: `data:${mimeType};base64,`,
			width,
			height
		};
		const payload = {
			width,
			height,
			format,
			quality: options.quality,
			area: options.area,
			ignoreBackground: options.ignoreBackground
		};
		this.eventBus.emit("view.screenshot", payload, this);
		this.emit("take-screenshot", payload);
		return result;
	}
	openPopup(options = {}) {
		this.popup.open(options);
	}
	closePopup() {
		this.popup.close();
	}
	setCenter(center) {
		this.centerValue = center;
		this.notifyWatchers("center", this.centerValue);
		this.eventBus.emit("view.center-changed", { center }, this);
		if (center) this.mapSurface?.setView(lonLatFromUnknown(center), this.zoomValue);
	}
	setZoom(zoom) {
		this.zoomValue = zoom;
		this.notifyWatchers("zoom", this.zoomValue);
		this.eventBus.emit("view.zoom-changed", { zoom }, this);
		this.mapSurface?.setView(lonLatFromUnknown(this.centerValue), zoom);
	}
	setScale(scale) {
		this.scale = scale;
		this.notifyWatchers("scale", this.scale);
		this.eventBus.emit("view.scale-changed", { scale }, this);
	}
	setRotation(rotation) {
		this.rotation = rotation;
		this.notifyWatchers("rotation", this.rotation);
		this.eventBus.emit("view.rotation-changed", { rotation }, this);
	}
	setExtent(extent) {
		this.extentValue = extent;
		this.notifyWatchers("extent", this.extentValue);
		this.eventBus.emit("view.extent-changed", { extent }, this);
		this.mapSurface?.fitExtent(extent);
	}
	setPadding(padding) {
		this.padding = padding;
		this.notifyWatchers("padding", this.padding);
		this.eventBus.emit("view.padding-changed", { padding }, this);
	}
	setConstraints(constraints) {
		this.constraints = constraints;
		this.notifyWatchers("constraints", this.constraints);
		this.eventBus.emit("view.constraints-changed", { constraints }, this);
	}
	setHighlightOptions(highlightOptions) {
		this.highlightOptions = highlightOptions;
		this.notifyWatchers("highlightOptions", this.highlightOptions);
		this.eventBus.emit("view.highlight-options-changed", { highlightOptions }, this);
	}
	setSpatialReference(spatialReference) {
		this.spatialReference = spatialReference;
		this.notifyWatchers("spatialReference", this.spatialReference);
		this.eventBus.emit("view.spatial-reference-changed", { spatialReference }, this);
	}
	/** Returns all currently created layer views as a read-only collection. */
	get allLayerViews() {
		return Array.from(this.layerViews.values());
	}
	/**
	* Returns an existing layer view for the given layer, or undefined if
	* whenLayerView has not yet been called for it.
	*/
	getLayerView(layer) {
		return this.layerViews.get(layer);
	}
	async whenLayerView(layer) {
		const existing = this.layerViews.get(layer);
		if (existing) return existing;
		const layerView = new MapViewLayerViewCompat(layer, this.eventBus);
		this.layerViews.set(layer, layerView);
		this.notifyWatchers("allLayerViews", this.allLayerViews);
		this.eventBus.emit("view.layer-view-created", {
			layer,
			layerView
		}, this);
		this.eventBus.emit("feature-layer.layerview-create", {
			view: this,
			layerView
		}, this);
		this.emit("layerview-create", {
			layer,
			layerView
		});
		return layerView;
	}
	on(eventName, listener) {
		let listeners = this.eventListeners.get(eventName);
		if (!listeners) {
			listeners = /* @__PURE__ */ new Set();
			this.eventListeners.set(eventName, listeners);
		}
		listeners.add(listener);
		return { remove: () => {
			listeners?.delete(listener);
		} };
	}
	watch(propertyName, listener) {
		let listeners = this.watchListeners.get(propertyName);
		if (!listeners) {
			listeners = /* @__PURE__ */ new Set();
			this.watchListeners.set(propertyName, listeners);
		}
		listeners.add(listener);
		return { remove: () => {
			listeners?.delete(listener);
		} };
	}
	destroy() {
		this.mapSurface?.destroy();
		this.mapSurface = void 0;
		this.eventBus.emit("view.destroy", void 0, this);
		this.emit("destroy", void 0);
		this.ui.removeAll();
		for (const layerView of this.layerViews.values()) layerView.destroy();
		this.layerViews.clear();
		this.notifyWatchers("allLayerViews", this.allLayerViews);
		this.closePopup();
		this.map = void 0;
		this.notifyWatchers("map", this.map);
		this.container = void 0;
		this.notifyWatchers("container", this.container);
		this.centerValue = void 0;
		this.notifyWatchers("center", this.centerValue);
		this.zoomValue = void 0;
		this.notifyWatchers("zoom", this.zoomValue);
		this.scale = void 0;
		this.notifyWatchers("scale", this.scale);
		this.rotation = void 0;
		this.notifyWatchers("rotation", this.rotation);
		this.extentValue = void 0;
		this.notifyWatchers("extent", this.extentValue);
		this.constraints = void 0;
		this.notifyWatchers("constraints", this.constraints);
		this.padding = void 0;
		this.notifyWatchers("padding", this.padding);
		this.highlightOptions = void 0;
		this.notifyWatchers("highlightOptions", this.highlightOptions);
		this.spatialReference = void 0;
		this.notifyWatchers("spatialReference", this.spatialReference);
		this.loaded = false;
		this.notifyWatchers("loaded", this.loaded);
		this.loadStatus = "not-loaded";
		this.notifyWatchers("loadStatus", this.loadStatus);
		this.eventListeners.clear();
		this.watchListeners.clear();
	}
	emit(eventName, payload) {
		const listeners = this.eventListeners.get(eventName);
		if (!listeners || listeners.size === 0) return false;
		for (const listener of listeners) safeInvokeListener(() => listener(payload));
		return true;
	}
	notifyWatchers(propertyName, value) {
		const listeners = this.watchListeners.get(propertyName);
		if (!listeners) return;
		for (const listener of listeners) safeInvokeListener(() => listener(value));
	}
};
var GEOMETRY_SEQUENCE_KEYS = [
	"points",
	"path",
	"paths",
	"ring",
	"rings"
];
function normalizeGoToTarget(target) {
	const normalized = {};
	const targetRecord = asRecord(target);
	if (targetRecord !== void 0) {
		if ("target" in targetRecord && targetRecord.target !== void 0) mergeGoToTarget(normalized, normalizeGoToTarget(targetRecord.target));
		if (targetRecord.center !== void 0) normalized.center = targetRecord.center;
		const zoom = normalizeFiniteNumber(targetRecord.zoom);
		if (zoom !== void 0) normalized.zoom = zoom;
		const scale = normalizeFiniteNumber(targetRecord.scale);
		if (scale !== void 0) normalized.scale = scale;
		const rotation = normalizeFiniteNumber(targetRecord.rotation);
		if (rotation !== void 0) normalized.rotation = rotation;
		if (targetRecord.extent !== void 0) normalized.extent = targetRecord.extent;
	}
	if (normalized.center === void 0) {
		const derivedCenter = extractGoToCenter(target);
		if (derivedCenter !== void 0) normalized.center = derivedCenter;
	}
	if (normalized.extent === void 0) {
		const derivedExtent = extractGoToExtent(target);
		if (derivedExtent !== void 0) normalized.extent = derivedExtent;
	}
	if (normalized.center === void 0 && normalized.extent !== void 0) {
		const centerFromExtent = extractExtentCenter(normalized.extent);
		if (centerFromExtent !== void 0) normalized.center = centerFromExtent;
	}
	return normalized;
}
function mergeGoToTarget(target, source) {
	if (source.center !== void 0) target.center = source.center;
	if (source.zoom !== void 0) target.zoom = source.zoom;
	if (source.scale !== void 0) target.scale = source.scale;
	if (source.rotation !== void 0) target.rotation = source.rotation;
	if (source.extent !== void 0) target.extent = source.extent;
}
function hasGoToOptions(options) {
	return options.animate !== void 0 || options.duration !== void 0 || options.speedFactor !== void 0 || options.easing !== void 0;
}
function extractGoToCenter(value, visited = /* @__PURE__ */ new Set()) {
	if (isCoordinatePair(value)) return [value[0], value[1]];
	if (Array.isArray(value)) return;
	if (!isRecord$1(value)) return;
	if (visited.has(value)) return;
	visited.add(value);
	if ("target" in value && value.target !== void 0) {
		const nestedCenter = extractGoToCenter(value.target, visited);
		if (nestedCenter !== void 0) return nestedCenter;
	}
	if ("geometry" in value && value.geometry !== void 0) {
		const nestedCenter = extractGoToCenter(value.geometry, visited);
		if (nestedCenter !== void 0) return nestedCenter;
	}
	return extractPointCenterFromRecord(value);
}
function extractGoToExtent(value) {
	if (!shouldDeriveExtentFromTarget(value)) return;
	const bounds = collectBounds(value);
	return bounds ? toExtentLike(bounds) : void 0;
}
function shouldDeriveExtentFromTarget(value, visited = /* @__PURE__ */ new Set()) {
	if (isExtentLike(value)) return true;
	if (isCoordinatePair(value)) return false;
	if (Array.isArray(value)) return value.length > 0;
	if (!isRecord$1(value)) return false;
	if (visited.has(value)) return false;
	visited.add(value);
	if ("target" in value && value.target !== void 0 && shouldDeriveExtentFromTarget(value.target, visited)) return true;
	if ("geometry" in value && value.geometry !== void 0 && shouldDeriveExtentFromTarget(value.geometry, visited)) return true;
	return hasCoordinateSequences(value);
}
function collectBounds(value, visited = /* @__PURE__ */ new Set()) {
	if (isExtentLike(value)) return {
		xmin: value.xmin,
		ymin: value.ymin,
		xmax: value.xmax,
		ymax: value.ymax,
		spatialReference: value.spatialReference
	};
	if (isCoordinatePair(value)) return createBoundsFromPoint(value[0], value[1]);
	if (Array.isArray(value)) {
		let bounds;
		for (const item of value) bounds = mergeBounds(bounds, collectBounds(item, visited));
		return bounds;
	}
	if (!isRecord$1(value)) return;
	if (visited.has(value)) return;
	visited.add(value);
	let bounds;
	if ("target" in value && value.target !== void 0) bounds = mergeBounds(bounds, collectBounds(value.target, visited));
	if ("geometry" in value && value.geometry !== void 0) bounds = mergeBounds(bounds, collectBounds(value.geometry, visited));
	const point = extractPointFromRecord(value);
	if (point !== void 0) bounds = mergeBounds(bounds, createBoundsFromPoint(point.x, point.y, point.spatialReference));
	for (const key of GEOMETRY_SEQUENCE_KEYS) if (key in value) bounds = mergeBounds(bounds, collectBounds(value[key], visited));
	return bounds;
}
function hasCoordinateSequences(value) {
	return GEOMETRY_SEQUENCE_KEYS.some((key) => key in value && Array.isArray(value[key]));
}
function extractPointCenterFromRecord(value) {
	const point = extractPointFromRecord(value);
	if (point === void 0) return;
	return {
		x: point.x,
		y: point.y,
		spatialReference: point.spatialReference
	};
}
function extractPointFromRecord(value) {
	const x = normalizeFiniteNumber(value.x);
	const y = normalizeFiniteNumber(value.y);
	if (x !== void 0 && y !== void 0) return {
		x,
		y,
		spatialReference: asSpatialReferenceLike(value.spatialReference)
	};
	const longitude = normalizeFiniteNumber(value.longitude);
	const latitude = normalizeFiniteNumber(value.latitude);
	if (longitude !== void 0 && latitude !== void 0) return {
		x: longitude,
		y: latitude,
		spatialReference: asSpatialReferenceLike(value.spatialReference)
	};
}
function asSpatialReferenceLike(value) {
	return isRecord$1(value) ? value : void 0;
}
function normalizeFiniteNumber(value) {
	return typeof value === "number" && Number.isFinite(value) ? value : void 0;
}
function normalizeScreenshotDimension(value, fallback) {
	if (value === void 0 || !Number.isFinite(value)) return fallback;
	return Math.max(1, Math.trunc(value));
}
function normalizeScreenshotFormat(format) {
	if (format === "jpg" || format === "jpeg") return "jpg";
	return "png";
}
function createBoundsFromPoint(x, y, spatialReference) {
	return {
		xmin: x,
		ymin: y,
		xmax: x,
		ymax: y,
		spatialReference
	};
}
function mergeBounds(current, next) {
	if (next === void 0) return current;
	if (current === void 0) return next;
	return {
		xmin: Math.min(current.xmin, next.xmin),
		ymin: Math.min(current.ymin, next.ymin),
		xmax: Math.max(current.xmax, next.xmax),
		ymax: Math.max(current.ymax, next.ymax),
		spatialReference: current.spatialReference ?? next.spatialReference
	};
}
function toExtentLike(bounds) {
	return {
		xmin: bounds.xmin,
		ymin: bounds.ymin,
		xmax: bounds.xmax,
		ymax: bounds.ymax,
		spatialReference: bounds.spatialReference
	};
}
function extractExtentCenter(extent) {
	if (!isExtentLike(extent)) return;
	return {
		x: (extent.xmin + extent.xmax) / 2,
		y: (extent.ymin + extent.ymax) / 2,
		spatialReference: extent.spatialReference
	};
}
function isCoordinatePair(value) {
	return Array.isArray(value) && value.length >= 2 && typeof value[0] === "number" && Number.isFinite(value[0]) && typeof value[1] === "number" && Number.isFinite(value[1]);
}
function isExtentLike(value) {
	return isRecord$1(value) && typeof value.xmin === "number" && Number.isFinite(value.xmin) && typeof value.ymin === "number" && Number.isFinite(value.ymin) && typeof value.xmax === "number" && Number.isFinite(value.xmax) && typeof value.ymax === "number" && Number.isFinite(value.ymax);
}
function normalizeUiOptions(input) {
	if (typeof input === "string") return {
		position: input,
		index: NaN
	};
	return {
		position: typeof input.position === "string" && input.position.length > 0 ? input.position : "manual",
		index: typeof input.index === "number" && Number.isFinite(input.index) ? Math.trunc(input.index) : NaN
	};
}
function normalizeUiIndex(index, length) {
	if (!Number.isFinite(index)) return length;
	return Math.min(Math.max(index, 0), length);
}
function normalizeFeatureIndex$1(index, length) {
	if (!Number.isFinite(index)) return -1;
	const normalized = Math.trunc(index);
	if (normalized < 0 || normalized >= length) return -1;
	return normalized;
}
function normalizeHighlightTargets(target) {
	if (Array.isArray(target)) return [...target];
	return [target];
}
function isQueryFeaturesProvider(value) {
	return typeof value === "object" && value !== null && "queryFeatures" in value && typeof value.queryFeatures === "function";
}
function isQueryFeatureCountProvider(value) {
	return typeof value === "object" && value !== null && "queryFeatureCount" in value && typeof value.queryFeatureCount === "function";
}
function isQueryObjectIdsProvider(value) {
	return typeof value === "object" && value !== null && "queryObjectIds" in value && typeof value.queryObjectIds === "function";
}
function isFeatureCollection(value) {
	return typeof value === "object" && value !== null && "features" in value && Array.isArray(value.features);
}
function extractObjectId(feature) {
	if (typeof feature !== "object" || feature === null) return;
	if ("objectId" in feature && typeof feature.objectId === "number") return feature.objectId;
	if ("attributes" in feature && typeof feature.attributes === "object" && feature.attributes !== null) {
		if ("OBJECTID" in feature.attributes && typeof feature.attributes.OBJECTID === "number" && Number.isFinite(feature.attributes.OBJECTID)) return feature.attributes.OBJECTID;
		if ("objectid" in feature.attributes && typeof feature.attributes.objectid === "number" && Number.isFinite(feature.attributes.objectid)) return feature.attributes.objectid;
		if ("objectId" in feature.attributes && typeof feature.attributes.objectId === "number" && Number.isFinite(feature.attributes.objectId)) return feature.attributes.objectId;
	}
}
function normalizeCount(value) {
	return typeof value === "number" && Number.isFinite(value) ? value : 0;
}
function graphicHitsTarget(graphic, target, event, surface) {
	const geometry = graphic.geometry;
	if (!geometry || typeof geometry !== "object") return false;
	const record = geometry;
	const point = record.rings === void 0 && record.paths === void 0 ? lonLatFromUnknown(geometry) : void 0;
	if (point && nearLonLat(point, target, event, surface)) return true;
	const wkid = record.spatialReference?.wkid;
	if (Array.isArray(record.rings)) return record.rings.some((ring) => Array.isArray(ring) && pointInRing(target, ring, wkid));
	if (Array.isArray(record.paths)) for (const path of record.paths) {
		if (!Array.isArray(path)) continue;
		for (const pair of path) {
			if (!Array.isArray(pair)) continue;
			const vertex = coordinateToLonLat(pair, wkid);
			if (vertex && nearLonLat(vertex, target, event, surface)) return true;
		}
	}
	return false;
}
function nearLonLat(point, target, event, surface) {
	const geographicNear = Math.abs(point[0] - target[0]) <= 5e-4 && Math.abs(point[1] - target[1]) <= 5e-4;
	const projected = surface?.project(point[0], point[1]);
	const pixelNear = projected !== void 0 && typeof event.x === "number" && typeof event.y === "number" && Math.hypot(projected.x - event.x, projected.y - event.y) <= 12;
	return geographicNear || pixelNear;
}
function pointInRing(target, ring, wkid) {
	const polygon = [];
	for (const pair of ring) {
		if (!Array.isArray(pair)) continue;
		const lonLat = coordinateToLonLat(pair, wkid);
		if (lonLat) polygon.push(lonLat);
	}
	if (polygon.length < 3) return false;
	let inside = false;
	for (let index = 0, previous = polygon.length - 1; index < polygon.length; previous = index, index += 1) {
		const current = polygon[index];
		const earlier = polygon[previous];
		if (!current || !earlier) continue;
		if (current[1] > target[1] !== earlier[1] > target[1] && target[0] < (earlier[0] - current[0]) * (target[1] - current[1]) / (earlier[1] - current[1] + Number.EPSILON) + current[0]) inside = !inside;
	}
	return inside;
}
function extractGraphicLayer(value) {
	if (!("layer" in value) || value.layer === void 0 || value.layer === null) return;
	if (typeof value.layer === "object") return value.layer;
}
function safeInvokeListener(invoke) {
	try {
		invoke();
	} catch {}
}
function isRecord$1(value) {
	return typeof value === "object" && value !== null;
}
function asRecord(value) {
	if (!isRecord$1(value) || Array.isArray(value)) return;
	return value;
}
var DEFAULT_UI_POSITIONS = {
	zoom: "top-left",
	compass: "top-left",
	attribution: "bottom-right"
};
function createDefaultUiWidget(name, view) {
	switch (name) {
		case "zoom": return new ZoomCompat({ view });
		case "compass": return new CompassCompat({ view });
		case "attribution": return new AttributionCompat({ view });
		default: return;
	}
}
function defaultUiPosition(name) {
	return DEFAULT_UI_POSITIONS[name] ?? "manual";
}
function featureWithLayerSymbol(layer, feature) {
	if (!feature || typeof feature !== "object") return feature;
	if (feature.symbol) return feature;
	const provider = layer;
	if (typeof provider.symbolForFeature !== "function") return feature;
	const symbol = provider.symbolForFeature(feature);
	if (!symbol) return feature;
	return {
		...feature,
		symbol
	};
}
function extractPopupOptions(popup) {
	if (!isRecord$1(popup)) return {};
	return {
		autoOpenEnabled: typeof popup.autoOpenEnabled === "boolean" ? popup.autoOpenEnabled : void 0,
		dockEnabled: typeof popup.dockEnabled === "boolean" ? popup.dockEnabled : void 0,
		dockOptions: popup.dockOptions
	};
}
// .tmp/sample-runner/4e0b2f93-26cc-493d-8012-e4fc4c62b30e/packed-sdk/extract/package/dist/src/client-compat/popup.js
var PopupCompat = class {
	view;
	container;
	eventBus;
	loaded;
	loadStatus;
	visible;
	location;
	features;
	title;
	content;
	autoOpenEnabled;
	dockEnabled;
	dockOptions;
	selectedFeature;
	selectedFeatureIndex;
	subscriptions;
	watchListeners;
	widgetHost;
	constructor(options = {}) {
		this.view = options.view;
		this.container = options.container;
		this.eventBus = options.eventBus ?? resolveCompatEventBus(options.view) ?? new CompatEventBus();
		this.loaded = false;
		this.loadStatus = "not-loaded";
		this.visible = false;
		this.location = void 0;
		this.features = [];
		this.title = void 0;
		this.content = void 0;
		this.autoOpenEnabled = options.autoOpenEnabled ?? true;
		this.dockEnabled = options.dockEnabled ?? false;
		this.dockOptions = options.dockOptions;
		this.selectedFeature = void 0;
		this.selectedFeatureIndex = -1;
		this.watchListeners = /* @__PURE__ */ new Map();
		this.widgetHost = bindHonuaWidgetHost("honua-feature-inspection", this.container, this.eventBus);
		this.subscriptions = [this.eventBus.on("popup.open", () => {
			this.syncFromViewPopup();
		}), this.eventBus.on("popup.close", () => {
			this.syncFromViewPopup();
		})];
		this.syncFromViewPopup();
		this.pushWidgetHost();
	}
	async load() {
		if (this.loaded) return this;
		this.loadStatus = "loading";
		this.notifyWatchers("loadStatus", this.loadStatus);
		this.eventBus.emit("popup.loading", void 0, this);
		this.syncFromViewPopup();
		this.loaded = true;
		this.notifyWatchers("loaded", this.loaded);
		this.loadStatus = "loaded";
		this.notifyWatchers("loadStatus", this.loadStatus);
		this.eventBus.emit("popup.loaded", void 0, this);
		return this;
	}
	async when(callback) {
		const widget = await this.load();
		if (callback) callback(widget);
		return widget;
	}
	open(options = {}) {
		const viewPopup = resolveViewPopup(this.view);
		if (viewPopup) {
			viewPopup.open(options);
			if (!isSynchronizedWithViewPopup(this, viewPopup)) this.syncFromViewPopup();
			return;
		}
		this.applyOpenOptions(options);
		this.visible = true;
		this.selectedFeature = this.features[0];
		this.selectedFeatureIndex = this.features.length > 0 ? 0 : -1;
		this.notifyWatchers("visible", this.visible);
		this.notifyWatchers("location", this.location);
		this.notifyWatchers("features", this.features);
		this.notifyWatchers("title", this.title);
		this.notifyWatchers("content", this.content);
		this.notifyWatchers("selectedFeature", this.selectedFeature);
		this.notifyWatchers("selectedFeatureIndex", this.selectedFeatureIndex);
		this.eventBus.emit("popup.open", options, this);
		this.pushWidgetHost();
	}
	close() {
		const viewPopup = resolveViewPopup(this.view);
		if (viewPopup) {
			viewPopup.close();
			if (!isSynchronizedWithViewPopup(this, viewPopup)) this.syncFromViewPopup();
			return;
		}
		if (!this.visible) return;
		this.visible = false;
		this.location = void 0;
		this.features = [];
		this.title = void 0;
		this.content = void 0;
		this.selectedFeature = void 0;
		this.selectedFeatureIndex = -1;
		this.notifyWatchers("visible", this.visible);
		this.notifyWatchers("location", this.location);
		this.notifyWatchers("features", this.features);
		this.notifyWatchers("title", this.title);
		this.notifyWatchers("content", this.content);
		this.notifyWatchers("selectedFeature", this.selectedFeature);
		this.notifyWatchers("selectedFeatureIndex", this.selectedFeatureIndex);
		this.eventBus.emit("popup.close", void 0, this);
	}
	clear() {
		this.close();
	}
	selectFeature(featureOrIndex) {
		const viewPopup = resolveViewPopup(this.view);
		if (viewPopup?.selectFeature) {
			viewPopup.selectFeature(featureOrIndex);
			this.syncFromViewPopup();
			return this.selectedFeature;
		}
		const index = typeof featureOrIndex === "number" ? normalizeFeatureIndex(featureOrIndex, this.features.length) : this.features.findIndex((feature) => feature === featureOrIndex);
		if (index < 0) return;
		this.applySelection(index);
		return this.selectedFeature;
	}
	next() {
		const viewPopup = resolveViewPopup(this.view);
		if (viewPopup?.next) {
			viewPopup.next();
			this.syncFromViewPopup();
			return this.selectedFeature;
		}
		if (this.features.length === 0) return;
		const current = this.selectedFeatureIndex >= 0 ? this.selectedFeatureIndex : 0;
		this.applySelection(Math.min(current + 1, this.features.length - 1));
		return this.selectedFeature;
	}
	previous() {
		const viewPopup = resolveViewPopup(this.view);
		if (viewPopup?.previous) {
			viewPopup.previous();
			this.syncFromViewPopup();
			return this.selectedFeature;
		}
		if (this.features.length === 0) return;
		const current = this.selectedFeatureIndex >= 0 ? this.selectedFeatureIndex : 0;
		this.applySelection(Math.max(current - 1, 0));
		return this.selectedFeature;
	}
	watch(propertyName, listener) {
		let listeners = this.watchListeners.get(propertyName);
		if (!listeners) {
			listeners = /* @__PURE__ */ new Set();
			this.watchListeners.set(propertyName, listeners);
		}
		listeners.add(listener);
		return { remove: () => {
			listeners?.delete(listener);
		} };
	}
	destroy() {
		for (const subscription of this.subscriptions.splice(0)) subscription.remove();
		this.watchListeners.clear();
	}
	applyOpenOptions(options) {
		this.location = options.location;
		this.features = options.features ? [...options.features] : [];
		this.title = options.title;
		this.content = options.content;
	}
	syncFromViewPopup() {
		const viewPopup = resolveViewPopup(this.view);
		if (!viewPopup) return;
		const previousVisible = this.visible;
		const previousLocation = this.location;
		const previousFeatures = this.features;
		const previousTitle = this.title;
		const previousContent = this.content;
		const previousSelectedFeature = this.selectedFeature;
		const previousSelectedFeatureIndex = this.selectedFeatureIndex;
		this.visible = viewPopup.visible;
		this.location = viewPopup.location;
		this.features = [...viewPopup.features];
		this.title = viewPopup.title;
		this.content = viewPopup.content;
		this.selectedFeature = viewPopup.selectedFeature ?? this.features[0];
		this.selectedFeatureIndex = typeof viewPopup.selectedFeatureIndex === "number" ? normalizeFeatureIndex(viewPopup.selectedFeatureIndex, this.features.length) : this.features.findIndex((feature) => feature === this.selectedFeature);
		if (this.selectedFeatureIndex < 0) this.selectedFeatureIndex = this.features.length > 0 ? 0 : -1;
		if (!Object.is(previousVisible, this.visible)) this.notifyWatchers("visible", this.visible);
		if (!Object.is(previousLocation, this.location)) this.notifyWatchers("location", this.location);
		if (!arraysShallowEqual(previousFeatures, this.features)) this.notifyWatchers("features", this.features);
		if (!Object.is(previousTitle, this.title)) this.notifyWatchers("title", this.title);
		if (!Object.is(previousContent, this.content)) this.notifyWatchers("content", this.content);
		if (!Object.is(previousSelectedFeature, this.selectedFeature)) this.notifyWatchers("selectedFeature", this.selectedFeature);
		if (!Object.is(previousSelectedFeatureIndex, this.selectedFeatureIndex)) this.notifyWatchers("selectedFeatureIndex", this.selectedFeatureIndex);
	}
	applySelection(index) {
		const normalizedIndex = normalizeFeatureIndex(index, this.features.length);
		if (normalizedIndex < 0) return;
		this.selectedFeatureIndex = normalizedIndex;
		this.selectedFeature = this.features[normalizedIndex];
		this.notifyWatchers("selectedFeature", this.selectedFeature);
		this.notifyWatchers("selectedFeatureIndex", this.selectedFeatureIndex);
		this.eventBus.emit("popup.selected-feature-changed", {
			selectedFeature: this.selectedFeature,
			selectedFeatureIndex: this.selectedFeatureIndex
		}, this);
	}
	pushWidgetHost() {
		pushWidgetHostState(this.widgetHost, {
			view: this.view,
			selectedFeature: this.selectedFeature,
			template: this.content ?? (this.title !== void 0 ? { title: this.title } : void 0)
		});
	}
	notifyWatchers(propertyName, value) {
		const listeners = this.watchListeners.get(propertyName);
		if (!listeners) return;
		for (const listener of listeners) safeInvokeCompatListener(listener, value);
	}
};
function resolveViewPopup(view) {
	if (!isRecord(view) || !isRecord(view.popup)) return;
	const popup = view.popup;
	if (typeof popup.open !== "function" || typeof popup.close !== "function") return;
	if (typeof popup.visible !== "boolean" || !Array.isArray(popup.features)) return;
	return popup;
}
function isRecord(value) {
	return typeof value === "object" && value !== null;
}
function normalizeFeatureIndex(index, length) {
	if (!Number.isFinite(index)) return -1;
	const normalized = Math.trunc(index);
	if (normalized < 0 || normalized >= length) return -1;
	return normalized;
}
function arraysShallowEqual(left, right) {
	if (left.length !== right.length) return false;
	for (let index = 0; index < left.length; index += 1) if (!Object.is(left[index], right[index])) return false;
	return true;
}
function isSynchronizedWithViewPopup(widget, viewPopup) {
	const selectedFeature = viewPopup.selectedFeature ?? (viewPopup.features.length > 0 ? viewPopup.features[0] : void 0);
	const selectedFeatureIndex = typeof viewPopup.selectedFeatureIndex === "number" ? normalizeFeatureIndex(viewPopup.selectedFeatureIndex, viewPopup.features.length) : viewPopup.features.findIndex((feature) => Object.is(feature, selectedFeature));
	const normalizedSelectedFeatureIndex = selectedFeatureIndex < 0 ? viewPopup.features.length > 0 ? 0 : -1 : selectedFeatureIndex;
	return Object.is(widget.visible, viewPopup.visible) && Object.is(widget.location, viewPopup.location) && arraysShallowEqual(widget.features, viewPopup.features) && Object.is(widget.title, viewPopup.title) && Object.is(widget.content, viewPopup.content) && Object.is(widget.selectedFeature, selectedFeature) && Object.is(widget.selectedFeatureIndex, normalizedSelectedFeatureIndex);
}
// examples/migration-workbench/src/generated/migrated-main.js
var PARCELS = [
	{
		attributes: {
			OBJECTID: 41,
			PARCEL_ID: "TMK-041",
			ZONING: "residential"
		},
		geometry: {
			x: -157.812,
			y: 21.302
		}
	},
	{
		attributes: {
			OBJECTID: 42,
			PARCEL_ID: "TMK-042",
			ZONING: "commercial"
		},
		geometry: {
			x: -157.809,
			y: 21.304
		}
	},
	{
		attributes: {
			OBJECTID: 43,
			PARCEL_ID: "TMK-043",
			ZONING: "residential"
		},
		geometry: {
			x: -157.806,
			y: 21.307
		}
	}
];
var ASSESSMENTS = {
	41: [{ attributes: {
		OBJECTID: 4101,
		PARCEL_ID: "TMK-041",
		YEAR: 2024
	} }, { attributes: {
		OBJECTID: 4102,
		PARCEL_ID: "TMK-041",
		YEAR: 2025
	} }],
	42: [{ attributes: {
		OBJECTID: 4201,
		PARCEL_ID: "TMK-042",
		YEAR: 2025
	} }],
	43: []
};
async function runMigrationWorkbenchScenario() {
	const parcels = new FeatureLayerCompat({
		id: "parcels",
		title: "Honua-authored parcels",
		url: "https://example.test/rest/services/parcels/FeatureServer/0",
		outFields: [
			"OBJECTID",
			"PARCEL_ID",
			"ZONING"
		]
	});
	parcels.queryFeatures = async (query = {}) => {
		return { features: (typeof query.where === "string" ? query.where : "1=1").includes("ZONING = 'residential'") ? PARCELS.filter((feature) => feature.attributes.ZONING === "residential") : PARCELS };
	};
	parcels.queryRelatedFeatures = async (query = {}) => {
		return { relatedRecordGroups: (Array.isArray(query.objectIds) ? query.objectIds : typeof query.objectIds === "string" ? query.objectIds.split(",").map((value) => Number.parseInt(value, 10)) : []).map((objectId) => ({
			objectId,
			relatedRecords: ASSESSMENTS[objectId] ?? []
		})) };
	};
	const map = new MapCompat({
		basemap: "streets",
		layers: [parcels]
	});
	const view = new MapViewCompat({
		map,
		container: null,
		center: [-157.81, 21.304],
		zoom: 13
	});
	const popup = new PopupCompat({ view });
	const table = new FeatureTableCompat({
		view,
		layer: parcels,
		container: null,
		relatedRecordsEnabled: true,
		where: "1=1"
	});
	const layerList = new LayerListCompat({
		view,
		listItemCreatedFunction: ({ item }) => {
			item.actionsSections = [[{
				id: "inspect-selected",
				title: "Inspect selected parcel"
			}]];
		}
	});
	let selectionPopupSynchronized = false;
	table.highlightIds.on("change", () => {
		const selectedRows = table.getSelectedRows();
		if (selectedRows.length === 0) {
			popup.close();
			return;
		}
		popup.open({
			title: "Selected parcel",
			features: selectedRows.map((row) => ({
				id: `parcel-${row.objectId}`,
				attributes: row.attributes,
				geometry: row.geometry
			})),
			location: selectedRows[0].geometry
		});
		selectionPopupSynchronized = popup.visible;
	});
	let layerActionTriggered = false;
	layerList.on("trigger-action", ({ action }) => {
		if (action.id === "inspect-selected") layerActionTriggered = true;
	});
	await table.when();
	const tableCountBeforeFilter = table.size;
	table.setWhere("ZONING = 'residential'");
	await table.refresh();
	const tableCountAfterFilter = table.size;
	table.highlightIds.add(41);
	const selectedRows = table.getSelectedRows();
	const related = await table.queryRelatedRecords({ relationshipId: 0 });
	layerList.refresh();
	layerList.setItemActions(parcels, [[{
		id: "inspect-selected",
		title: "Inspect selected parcel"
	}]]);
	const layerActionDispatched = layerList.triggerAction("inspect-selected", parcels);
	return {
		constructors: {
			layer: parcels.constructor.name,
			map: map.constructor.name,
			view: view.constructor.name,
			table: table.constructor.name,
			popup: popup.constructor.name,
			layerList: layerList.constructor.name
		},
		map: {
			layerCount: map.layers.length,
			center: view.center,
			zoom: view.zoom
		},
		table: {
			countBeforeFilter: tableCountBeforeFilter,
			countAfterFilter: tableCountAfterFilter,
			where: table.where
		},
		selection: {
			objectIds: table.getSelectedObjectIds(),
			selectedRowCount: selectedRows.length,
			popupVisible: popup.visible,
			popupFeatureId: popup.selectedFeature?.id,
			synchronized: selectionPopupSynchronized
		},
		relatedRecords: {
			groupCount: related.relatedRecordGroups.length,
			recordCount: related.relatedRecordGroups.reduce((count, group) => count + (Array.isArray(group.relatedRecords) ? group.relatedRecords.length : 0), 0)
		},
		layerAction: {
			id: "inspect-selected",
			dispatched: layerActionDispatched,
			triggered: layerActionTriggered
		}
	};
}
var migrated_main_default = await runMigrationWorkbenchScenario();
export { migrated_main_default as default, runMigrationWorkbenchScenario };
