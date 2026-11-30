import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { HonuaAnalyticsError } from "../src/analytics/types.js";
import { HonuaControllerError } from "../src/app-controller/controller.js";
import { PortalError } from "../src/client-compat/portal.js";
import { HonuaCogError, HonuaCogMapLibreError } from "../src/cog/index.js";
import { HonuaCollaborationError } from "../src/collaboration/errors.js";
import { HonuaArrowWkbError } from "../src/columnar-workflow/honua-arrow-wkb.js";
import { ColumnarWorkflowError } from "../src/columnar-workflow/index.js";
import { HonuaWarehouseError } from "../src/columnar-workflow/warehouse-security.js";
import { HonuaColumnarPatchError } from "../src/columnar/geoarrow-patch.js";
import { HonuaGeoArrowError } from "../src/columnar/geoarrow-types.js";
import { HonuaColumnarTransferError } from "../src/columnar/types.js";
import { HonuaColumnarWorkerError } from "../src/columnar/worker.js";
import { HonuaJobPollTimeoutError } from "../src/contract/jobs.js";
import { HonuaAdminApiError } from "../src/control-plane/admin-client.js";
import { DatasetImportTaskApiError } from "../src/control-plane/dataset-import/errors.js";
import { HonuaLegendDeriveError } from "../src/controls/legend-derive.js";
import { HonuaComponentCatalogError } from "../src/controls/registry.js";
import { HONUA_ERROR_KIND, HonuaSdkError, isHonuaErrorCode, serializeHonuaError } from "../src/core/error-envelope.js";
import { isHonuaError } from "../src/core/errors.js";
import { GeoParquetWhereClauseError } from "../src/core/geoparquet-sql.js";
import { HonuaOptionalGrpcPeerError } from "../src/core/optional-grpc-peer.js";
import { PbfDecodeError } from "../src/core/pbf-decoder.js";
import { HonuaDeckGlAdapterError } from "../src/deckgl/types.js";
import { HonuaDiagnosticSafetyError } from "../src/diagnostics/sanitize.js";
import { DuckDbLosslessDecodeError } from "../src/geoparquet/lossless-decoder.js";
import { GeoParquetNativeGeometryError } from "../src/geoparquet/native-geometry.js";
import { HonuaKeplerBridgeError } from "../src/kepler/types.js";
import { HonuaAskMapClarification } from "../src/nl-map-control/ask-map-control.js";
import { HonuaNlMapControlError } from "../src/nl-map-control/index.js";
import {
  HonuaOperatorAppError,
  HonuaOperatorApprovalError,
  HonuaOperatorExecutionError,
  HonuaOperatorIntentError,
  HonuaOperatorMapError,
  HonuaOperatorPlanError,
} from "../src/operator/errors.js";
import { HonuaRasterBudgetError } from "../src/raster/budget-error.js";
import { HonuaCesiumSceneMountError } from "../src/scene-workspace/cesium-mount.js";
import { HonuaCesiumSceneOwnerError } from "../src/scene-workspace/cesium-scene-owner.js";
import { HonuaQuantizedMeshError } from "../src/scene-workspace/quantized-mesh.js";
import { HonuaSceneAccessSessionError } from "../src/scene-workspace/scene-access-session.js";
import { HonuaCesiumEntityAdapterError } from "../src/scene-workspace/source-to-cesium.js";
import { HonuaSceneStateSyncError } from "../src/scene-workspace/state-sync.js";
import { McpProtocolError, McpToolError, McpTransportError } from "../src/studio-agent/mcp-errors.js";
import { ChatTransportError } from "../src/studio-agent/transport.js";
import { HonuaCapabilityManifestContractError } from "../src/studio/capability-manifest.js";
import { HonuaStudioError } from "../src/studio/lifecycle-errors.js";
import { HonuaFeatureEditorOfflineError } from "../src/web-components/feature-editor-offline.js";
import { HonuaSessionDataError } from "../src/web-components/session-data-types.js";

const SRC_ROOT = path.resolve(import.meta.dirname, "../src");

function collectPlainErrorViolations(file: string, allowed: ReadonlySet<string>): string[] {
  const relative = path.relative(SRC_ROOT, file);
  const violations: string[] = [];
  const lines = readFileSync(file, "utf8").split("\n");
  for (const [index, line] of lines.entries()) {
    const match = /^export\s+(?:abstract\s+)?class\s+(\w+)\s+extends\s+Error\b/.exec(line);
    const className = match?.[1];
    if (className && !allowed.has(className)) violations.push(`${relative}:${index + 1} (${className})`);
  }
  return violations;
}

function walkTsFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) results.push(...walkTsFiles(full));
    else if (full.endsWith(".ts") || full.endsWith(".tsx")) results.push(full);
  }
  return results;
}

describe("unified HonuaSdkError hierarchy", () => {
  it("migrates every exported error class onto HonuaSdkError with safe serialization", () => {
    const cause = new Error("root cause");
    const response503 = new Response(JSON.stringify({ detail: "upstream busy" }), { status: 503 });
    const response400 = new Response(JSON.stringify({ detail: "bad input" }), { status: 400 });

    const cases: readonly (readonly [HonuaSdkError, new (...args: never[]) => Error, string])[] = [
      [
        new HonuaAnalyticsError("artifact-invalid", "bad artifact", { token: "secret" }, { cause }),
        HonuaAnalyticsError,
        "HonuaAnalyticsError",
      ],
      [
        new HonuaControllerError("invalid-runtime", "bad controller state"),
        HonuaControllerError,
        "HonuaControllerError",
      ],
      [new PortalError("portal failed", 498, { detail: "expired" }), PortalError, "PortalError"],
      [new HonuaCogError("http-error", "range failed", { cause }), HonuaCogError, "HonuaCogError"],
      [
        new HonuaCogMapLibreError("render-overflow", "overflow", { token: "secret" }, { cause }),
        HonuaCogMapLibreError,
        "HonuaCogMapLibreError",
      ],
      [
        new HonuaCollaborationError("resync-required", "resync", { retryAfterMs: 1000, cause }),
        HonuaCollaborationError,
        "HonuaCollaborationError",
      ],
      [
        new HonuaColumnarPatchError("invalid-geometry", "bad patch", { row: 1 }, { cause }),
        HonuaColumnarPatchError,
        "HonuaColumnarPatchError",
      ],
      [
        new HonuaGeoArrowError("unsupported-layout", "bad layout", { col: "geom" }, { cause }),
        HonuaGeoArrowError,
        "HonuaGeoArrowError",
      ],
      [
        new HonuaColumnarTransferError("aborted", "aborted", { cause }),
        HonuaColumnarTransferError,
        "HonuaColumnarTransferError",
      ],
      [
        new HonuaColumnarWorkerError("disposed", "disposed", { requestId: "req-1", operation: "agg", cause }),
        HonuaColumnarWorkerError,
        "HonuaColumnarWorkerError",
      ],
      [
        new HonuaArrowWkbError("invalid-payload", "bad wkb", { offset: 4 }, { cause }),
        HonuaArrowWkbError,
        "HonuaArrowWkbError",
      ],
      [
        new ColumnarWorkflowError("REQUEST_FAILED", "workflow failed", { step: 1 }, { cause }),
        ColumnarWorkflowError,
        "ColumnarWorkflowError",
      ],
      [
        new HonuaWarehouseError("secret-detected", "secret found", { key: "x" }),
        HonuaWarehouseError,
        "HonuaWarehouseError",
      ],
      [
        new HonuaJobPollTimeoutError("deadline elapsed", "deadline", "job-1", "running"),
        HonuaJobPollTimeoutError,
        "HonuaJobPollTimeoutError",
      ],
      [
        new HonuaAdminApiError("listServices", response503, { detail: "busy" }),
        HonuaAdminApiError,
        "HonuaAdminApiError",
      ],
      [
        new HonuaAdminApiError("listServices", response400, { detail: "bad" }),
        HonuaAdminApiError,
        "HonuaAdminApiError",
      ],
      [new DatasetImportTaskApiError(502), DatasetImportTaskApiError, "DatasetImportTaskApiError"],
      [
        new HonuaLegendDeriveError("layer-not-found", "missing layer"),
        HonuaLegendDeriveError,
        "HonuaLegendDeriveError",
      ],
      [new HonuaComponentCatalogError("unknown.id"), HonuaComponentCatalogError, "HonuaComponentCatalogError"],
      [
        new GeoParquetWhereClauseError("GEOPARQUET_WHERE_FORBIDDEN_KEYWORD", "forbidden", "DROP"),
        GeoParquetWhereClauseError,
        "GeoParquetWhereClauseError",
      ],
      [
        new HonuaOptionalGrpcPeerError("@connectrpc/connect-web", cause),
        HonuaOptionalGrpcPeerError,
        "HonuaOptionalGrpcPeerError",
      ],
      [new PbfDecodeError("bad wire type"), PbfDecodeError, "PbfDecodeError"],
      [
        new HonuaDeckGlAdapterError("disposed", "disposed", { layer: "pts" }, { cause }),
        HonuaDeckGlAdapterError,
        "HonuaDeckGlAdapterError",
      ],
      [
        new HonuaDiagnosticSafetyError("unsafe-secret", "secret detected"),
        HonuaDiagnosticSafetyError,
        "HonuaDiagnosticSafetyError",
      ],
      [
        new DuckDbLosslessDecodeError("GEOPARQUET_LOSSLESS_UNSUPPORTED_TYPE", "col.a", "INTERVAL"),
        DuckDbLosslessDecodeError,
        "DuckDbLosslessDecodeError",
      ],
      [
        new GeoParquetNativeGeometryError("GEOPARQUET_NATIVE_INVALID_VALUE", "geom", { row: 0 }, { cause }),
        GeoParquetNativeGeometryError,
        "GeoParquetNativeGeometryError",
      ],
      [
        new HonuaKeplerBridgeError("disposed", "disposed", { dataset: "a" }, { cause }),
        HonuaKeplerBridgeError,
        "HonuaKeplerBridgeError",
      ],
      [new HonuaAskMapClarification("Which county?"), HonuaAskMapClarification, "HonuaAskMapClarification"],
      [
        new HonuaNlMapControlError("plan-invalid", "bad plan", { cause }),
        HonuaNlMapControlError,
        "HonuaNlMapControlError",
      ],
      [
        new HonuaOperatorIntentError("bad intent", { intentId: "i-1", cause }),
        HonuaOperatorIntentError,
        "HonuaOperatorIntentError",
      ],
      [new HonuaOperatorPlanError("bad plan", { planId: "p-1" }), HonuaOperatorPlanError, "HonuaOperatorPlanError"],
      [
        new HonuaOperatorExecutionError("exec failed", { executionId: "e-1", failureKind: "Timeout" }),
        HonuaOperatorExecutionError,
        "HonuaOperatorExecutionError",
      ],
      [new HonuaOperatorApprovalError("approval denied"), HonuaOperatorApprovalError, "HonuaOperatorApprovalError"],
      [new HonuaOperatorMapError("map failed"), HonuaOperatorMapError, "HonuaOperatorMapError"],
      [new HonuaOperatorAppError("app failed"), HonuaOperatorAppError, "HonuaOperatorAppError"],
      [
        new HonuaRasterBudgetError(413, "budget exceeded", { dimension: "maxDecodedBytes" }),
        HonuaRasterBudgetError,
        "HonuaRasterBudgetError",
      ],
      [
        new HonuaCesiumSceneMountError("disposed", "disposed", { id: "s1" }, { cause }),
        HonuaCesiumSceneMountError,
        "HonuaCesiumSceneMountError",
      ],
      [
        new HonuaCesiumSceneOwnerError("disposed", "disposed", { id: "s1" }, { cause }),
        HonuaCesiumSceneOwnerError,
        "HonuaCesiumSceneOwnerError",
      ],
      [
        new HonuaQuantizedMeshError("invalid-tile", "bad tile", { statusCode: 422, cause }),
        HonuaQuantizedMeshError,
        "HonuaQuantizedMeshError",
      ],
      [
        new HonuaSceneAccessSessionError("unauthorized", "denied", { statusCode: 401, cause }),
        HonuaSceneAccessSessionError,
        "HonuaSceneAccessSessionError",
      ],
      [
        new HonuaCesiumEntityAdapterError("disposed", "disposed", { id: "e1" }, { cause }),
        HonuaCesiumEntityAdapterError,
        "HonuaCesiumEntityAdapterError",
      ],
      [
        new HonuaSceneStateSyncError("dispose-failed", "failed", { cause }),
        HonuaSceneStateSyncError,
        "HonuaSceneStateSyncError",
      ],
      [
        new HonuaCapabilityManifestContractError("missing field"),
        HonuaCapabilityManifestContractError,
        "HonuaCapabilityManifestContractError",
      ],
      [
        new HonuaStudioError("generation-conflict", 409, "stale draft", undefined, { cause }),
        HonuaStudioError,
        "HonuaStudioError",
      ],
      [new McpTransportError("socket closed", cause), McpTransportError, "McpTransportError"],
      [new McpProtocolError("invalid params", -32602, { field: "x" }), McpProtocolError, "McpProtocolError"],
      [new McpToolError("tool failed", "not_found", "get_layer", { id: 1 }), McpToolError, "McpToolError"],
      [new ChatTransportError("stream dropped", cause), ChatTransportError, "ChatTransportError"],
      [
        new HonuaFeatureEditorOfflineError("attachment-payload", "attachments unsupported"),
        HonuaFeatureEditorOfflineError,
        "HonuaFeatureEditorOfflineError",
      ],
      [
        new HonuaSessionDataError("map-unavailable", "no map", { cause }),
        HonuaSessionDataError,
        "HonuaSessionDataError",
      ],
    ];

    for (const [error, Ctor, expectedName] of cases) {
      expect(error, expectedName).toBeInstanceOf(Error);
      expect(error, expectedName).toBeInstanceOf(HonuaSdkError);
      expect(error, expectedName).toBeInstanceOf(Ctor);
      expect(error.name).toBe(expectedName);
      expect(error.kind).toBe(HONUA_ERROR_KIND);
      expect(isHonuaError(error), expectedName).toBe(true);
      expect(isHonuaErrorCode(error.sdkCode), expectedName).toBe(true);

      const serialized = serializeHonuaError(error);
      expect(serialized.kind).toBe(HONUA_ERROR_KIND);
      expect(serialized.name).toBe(expectedName);
      expect(serialized.code).toBe(error.sdkCode);
      expect(JSON.stringify(error)).toBe(JSON.stringify(serialized));
    }

    const analyticsSerialized = serializeHonuaError(cases[0][0]);
    expect(analyticsSerialized.context.token).toBe("[REDACTED]");
    expect(cases[14][0].retryable).toBe(true);
    expect(cases[15][0].retryable).toBe(false);
    expect(new HonuaJobPollTimeoutError("aborted", "aborted", "job-2", "running").sdkCode).toBe(
      "core.job-poll-aborted",
    );
  });

  it("ensures no exported *Error class in public subpaths bypasses HonuaSdkError", () => {
    const allowedPlainErrors = new Set([
      "HonuaSdkError",
      "HonuaCommandError",
      "AdminSecretPersistenceError",
      "ArgError",
      "CommandExitError",
    ]);
    const violations = walkTsFiles(SRC_ROOT).flatMap((file) => collectPlainErrorViolations(file, allowedPlainErrors));

    expect(violations).toEqual([]);
  });
});
