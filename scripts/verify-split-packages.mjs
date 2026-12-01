#!/usr/bin/env node

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { runNpmSync } from "./lib/npm-cli.mjs";
import { splitPackageDiscoverabilityErrors } from "./lib/package-discoverability.mjs";
import { missingRelativeImports } from "./lib/split-package-relative-imports.mjs";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(SCRIPT_DIR, "..");
const PACKAGES_ROOT = path.join(PROJECT_ROOT, "dist", "packages");
const EXPECTED_PUBLISHED_NODE_ENGINE = ">=22.12.0";
const ROOT_PACKAGE_JSON = JSON.parse(fs.readFileSync(path.join(PROJECT_ROOT, "package.json"), "utf8"));
const EXPECTED_LICENSE = ROOT_PACKAGE_JSON.license;
const OPTIONAL_GRPC_RUNTIME_PEERS = [
  "@bufbuild/protobuf",
  "@connectrpc/connect",
  "@connectrpc/connect-web",
];
const CAPABILITY_PROFILE_COMPANIONS = new Set([
  "@honua/sdk-client-compat",
  "@honua/react",
  "@honua/geometry",
  "@honua/app-platform",
]);
const GRPC_CLIENT_PACKAGES = new Set([
  "@honua/sdk",
  "@honua/sdk-client-compat",
  "@honua/react",
  "@honua/app-platform",
]);

const packageDirs = {
  "@honua/sdk": path.join(PACKAGES_ROOT, "honua-sdk"),
  "@honua/sdk-client-compat": path.join(PACKAGES_ROOT, "honua-sdk-client-compat"),
  "@honua/react": path.join(PACKAGES_ROOT, "honua-react"),
  "@honua/geometry": path.join(PACKAGES_ROOT, "honua-geometry"),
  "@honua/app-platform": path.join(PACKAGES_ROOT, "honua-app-platform"),
};

for (const [name, directory] of Object.entries(packageDirs)) {
  if (!fs.existsSync(directory)) {
    process.stderr.write(`Missing split package output for ${name}: ${directory}\n`);
    process.stderr.write('Run "npm run build:split-packages" first.\n');
    process.exit(1);
  }

  const packageJson = JSON.parse(fs.readFileSync(path.join(directory, "package.json"), "utf8"));
  const discoverabilityErrors = splitPackageDiscoverabilityErrors(packageJson, name);
  if (discoverabilityErrors.length > 0) {
    process.stderr.write(
      `Invalid discoverability metadata for ${name}:\n${discoverabilityErrors.map((error) => `- ${error}`).join("\n")}\n`,
    );
    process.exit(1);
  }
  if (packageJson?.engines?.node !== EXPECTED_PUBLISHED_NODE_ENGINE) {
    process.stderr.write(
      `Unexpected published Node engine for ${name}: ${packageJson?.engines?.node ?? "<missing>"}\n`,
    );
    process.stderr.write(
      `Expected split packages to keep the SDK runtime floor at ${EXPECTED_PUBLISHED_NODE_ENGINE}.\n`,
    );
    process.exit(1);
  }

  if (packageJson?.license !== EXPECTED_LICENSE) {
    process.stderr.write(
      `Missing or unexpected license for ${name}: ${packageJson?.license ?? "<missing>"} (expected ${EXPECTED_LICENSE}).\n`,
    );
    process.exit(1);
  }

  if (name === "@honua/sdk") {
    const validSideEffects =
      Array.isArray(packageJson.sideEffects) &&
      packageJson.sideEffects.length === 1 &&
      packageJson.sideEffects[0] === "./grpc-web.js";
    if (!validSideEffects) {
      process.stderr.write(
        'Split @honua/sdk must declare sideEffects=["./grpc-web.js"] for named-import tree shaking and gRPC-Web runtime registration.\n',
      );
      process.exit(1);
    }
  }
  if (name === "@honua/sdk") {
    const leakedInternalExports = Object.keys(packageJson.exports ?? {}).filter((key) =>
      key.startsWith("./internal/"),
    );
    if (leakedInternalExports.length > 0) {
      process.stderr.write(`Split @honua/sdk must not leak internal exports: ${leakedInternalExports.join(", ")}\n`);
      process.exit(1);
    }
  }
  if (name === "@honua/react") {
    for (const duplicatedDir of ["client-compat", "studio", "control-plane", "query-planner", "columnar"]) {
      if (fs.existsSync(path.join(directory, duplicatedDir))) {
        process.stderr.write(`Split @honua/react must not duplicate @honua/sdk directory: ${duplicatedDir}\n`);
        process.exit(1);
      }
    }
  }

  if (name === "@honua/sdk-client-compat") {
    const maplibrePeer = "maplibre-gl";
    const expectedMaplibre = ROOT_PACKAGE_JSON.peerDependencies?.[maplibrePeer];
    if (
      packageJson.dependencies?.[maplibrePeer] !== undefined ||
      packageJson.peerDependencies?.[maplibrePeer] !== expectedMaplibre ||
      packageJson.peerDependenciesMeta?.[maplibrePeer]?.optional !== true
    ) {
      process.stderr.write(
        `Split @honua/sdk-client-compat must keep ${maplibrePeer}@${expectedMaplibre ?? "<missing>"} as an optional peer.\n`,
      );
      process.exit(1);
    }
  }

  for (const peerName of OPTIONAL_GRPC_RUNTIME_PEERS) {
    if (packageJson.dependencies?.[peerName] !== undefined) {
      process.stderr.write(
        `Split ${name} must not install optional gRPC runtime peer ${peerName} for REST-only consumers.\n`,
      );
      process.exit(1);
    }
    if (!GRPC_CLIENT_PACKAGES.has(name)) continue;
    const expectedRange = ROOT_PACKAGE_JSON.peerDependencies?.[peerName];
    if (
      typeof expectedRange !== "string" ||
      packageJson.peerDependencies?.[peerName] !== expectedRange ||
      packageJson.peerDependenciesMeta?.[peerName]?.optional !== true
    ) {
      process.stderr.write(
        `Split ${name} must preserve ${peerName}@${expectedRange ?? "<missing>"} as an optional runtime peer.\n`,
      );
      process.exit(1);
    }
  }

  if (
    CAPABILITY_PROFILE_COMPANIONS.has(name) &&
    packageJson?.peerDependencies?.["@honua/sdk"] !== ROOT_PACKAGE_JSON.version
  ) {
    process.stderr.write(
      `${name} must require the exact @honua/sdk peer so capability-profile identity is shared.\n`,
    );
    process.exit(1);
  }

  if (!fs.existsSync(path.join(directory, "LICENSE"))) {
    process.stderr.write(`Missing LICENSE file in split package ${name}: ${directory}\n`);
    process.exit(1);
  }
}

for (const [name, directory] of Object.entries(packageDirs)) {
  const missing = missingRelativeImports(directory);
  if (missing.length > 0) {
    process.stderr.write(`Split ${name} is missing relative import targets:\n`);
    for (const item of missing) {
      process.stderr.write(`  ${item.file} imports ${item.specifier}\n`);
    }
    process.exit(1);
  }
}

for (const fileName of ["widget-capabilities.js", "widget-capabilities.d.ts"]) {
  for (const [name, reason] of [
    [
      "@honua/sdk-client-compat",
      "client-compat/feature-layer.js and feature-form.js import ../widget-capabilities.js.",
    ],
    [
      "@honua/app-platform",
      "web-components/elements.js and client-compat/feature-layer.js import ../widget-capabilities.js.",
    ],
  ]) {
    const capabilityFile = path.join(packageDirs[name], fileName);
    if (!fs.existsSync(capabilityFile)) {
      process.stderr.write(`Split ${name} is missing ${fileName}. ${reason}\n`);
      process.exit(1);
    }
  }
}

const generatedProjJsonValidator = path.join(
  packageDirs["@honua/sdk"],
  "contract",
  "generated",
  "projjson-v0.7-crs-validator.js",
);
const generatedProjJsonContents = fs.readFileSync(generatedProjJsonValidator, "utf8");
for (const noticeFragment of [
  "Copyright (c) Even Rouault and PROJ contributors, 2019-2023",
  "Copyright (c) 2015-2021 Evgeny Poberezkin",
  "Permission is hereby granted, free of charge, to any person obtaining a copy",
  'THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND',
]) {
  if (!generatedProjJsonContents.includes(noticeFragment)) {
    process.stderr.write(`Split @honua/sdk PROJJSON validator is missing required license text: ${noticeFragment}\n`);
    process.exit(1);
  }
}

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "honua-split-verify-"));

try {
  const packageJson = {
    name: "honua-split-verify",
    private: true,
    type: "module",
    dependencies: {
      "@honua/sdk": `file:${packageDirs["@honua/sdk"]}`,
      "@honua/sdk-client-compat": `file:${packageDirs["@honua/sdk-client-compat"]}`,
      "@honua/react": `file:${packageDirs["@honua/react"]}`,
      react: ROOT_PACKAGE_JSON.devDependencies.react,
      "react-dom": ROOT_PACKAGE_JSON.devDependencies["react-dom"],
      "@types/react": ROOT_PACKAGE_JSON.devDependencies["@types/react"],
      "@honua/geometry": `file:${packageDirs["@honua/geometry"]}`,
      "@honua/app-platform": `file:${packageDirs["@honua/app-platform"]}`,
      // The web-components entry statically imports maplibre-gl. It is an
      // optional peer of @honua/app-platform, so a consumer that imports that
      // entry has to install it. The smoke import does.
      "maplibre-gl": ROOT_PACKAGE_JSON.peerDependencies["maplibre-gl"],
      ...Object.fromEntries(
        OPTIONAL_GRPC_RUNTIME_PEERS.map((name) => [name, ROOT_PACKAGE_JSON.peerDependencies[name]]),
      ),
    },
  };
  fs.writeFileSync(
    path.join(tempRoot, "package.json"),
    `${JSON.stringify(packageJson, null, 2)}\n`,
    "utf8",
  );

  fs.copyFileSync(
    path.join(PROJECT_ROOT, "dist/test/helpers/grpc-wire.js"),
    path.join(tempRoot, "grpc-wire.mjs"),
  );
  const smokeScript = `
import { wireResponse } from "./grpc-wire.mjs";
import {
  HonuaCapabilityNotSupportedError,
  HonuaClient,
  connect,
  createHonua,
} from "@honua/sdk";
import { HonuaCapabilityNotSupportedError as AppPlatformCapabilityError } from "./node_modules/@honua/app-platform/core/errors.js";
import {
  HonuaGeometryService,
  HonuaGeoprocessingService,
  HonuaImageService,
  HonuaMapLayer,
} from "@honua/sdk/honua";
import { HonuaGeocodingClient, nominatimGeocodingProvider } from "@honua/sdk/geocoding";
import { osrmRoutingProvider, valhallaRoutingProvider } from "@honua/sdk/routing";
import { oauth2, clientCredentials, apiKeyAuth, InMemoryCredentialStore } from "@honua/sdk/auth";
import { HONUA_PLUGIN_MANIFEST_VERSION, validateHonuaPluginManifest } from "@honua/sdk/plugin";
import { createSourceSchemaV2 } from "@honua/sdk/source-schema";
import { createCapabilityEvidenceProfile, evaluateCapabilityProfile } from "@honua/sdk/source-capabilities";
import {
  connectWithSourceCapabilities,
  sourceCapabilityEndpointIdentity,
} from "@honua/sdk/source-capability-discovery";
import {
  HONUA_CONTROL_PLANE_BASE_PATH,
  createHonuaControlPlane,
} from "@honua/app-platform/control-plane";
import { createHonuaStudioLifecycleClient } from "@honua/app-platform/studio";
import { HonuaClient as AppPlatformHonuaClient } from "./node_modules/@honua/app-platform/core/client.js";
import {
  createFixtureMapCollaborationTransport,
  createHonuaMapCollaboration,
} from "@honua/app-platform/collaboration";
import {
  parseEmbedTokenFromFragment,
  toDcatDataset,
} from "@honua/app-platform/share";
import {
  HONUA_OPERATE_BASE_PATH,
  HonuaOperateClient,
  createHonuaOperate,
} from "@honua/app-platform/operate";
import {
  CAPABILITIES,
  PROTOCOLS,
  createDataset,
  geoServicesGPServiceSource,
  geoServicesGeometryServiceSource,
  geoServicesImageSource,
} from "@honua/sdk/contract";
import { createDataset as createReactContractDataset } from "./node_modules/@honua/react/contract/index.js";
import { createDataset as createAppPlatformContractDataset } from "./node_modules/@honua/app-platform/contract/index.js";
import {
  HONUA_AGENT_TOOL_NAMES,
  explainHonuaCapabilityGap,
} from "@honua/sdk/agent-tools";
import {
  AGENT_CONSUMPTION_KIND,
  AGENT_EXECUTION_AUDIT_KIND,
  AGENT_SAFETY_HARD_LIMITS,
  AGENT_SAFETY_VERSION,
  dryRunAgentPlan,
  executeAgentPlanStep,
} from "@honua/sdk/agent-safety";
import {
  NL_MAP_PLAN_KIND,
  createNlMapControl,
  toNlMapControlMcpToolDefinitions,
} from "@honua/sdk/nl-map-control";
import {
  createHonuaApp,
  normalizeHonuaAppOptions,
} from "@honua/app-platform/app";
import {
  EMPTY_STATE,
  LINKED_VIEW_PRESETS,
  createExplorationContext,
  selectLinkedViewQueryProjection,
} from "@honua/sdk/exploration";
import {
  createFilterRegistry,
  projectFilterRegistryToQuery,
} from "@honua/sdk/filter-registry";
import {
  bindChartToExploration,
  bindQueryProjectionToExploration,
} from "@honua/sdk/interactions";
import {
  HONUA_CONTROLLER_SNAPSHOT_VERSION,
  createHonuaController,
} from "@honua/app-platform/app-controller";
import {
  createHonuaAppStore,
  selectHonuaAppStoreMetadataCacheModel,
} from "@honua/app-platform/app-workspace";
import {
  CESIUM_SCENE_CAPABILITIES,
  DEFAULT_SCENE_MOUNT_LAYER_LIMIT,
  addCesium3DTileset,
  addCesiumImageryLayer,
  addCesiumModel,
  applyCesiumScenePrimitives,
  createSceneStore,
  diagnoseScenePrimitives,
  mountScenePrimitivesToCesium,
  sceneStoreIntentFromAdapterEvent,
} from "@honua/app-platform/scene-workspace";
import { HonuaMap, mountSourceToMapLibre } from "@honua/sdk/map";
import { HONUA_OFFLINE_REGION_VERSION, planOfflineRegionAdmission } from "@honua/sdk/offline";
import {
  HONUA_GEOARROW_LAYOUT_VERSION,
  createColumnarBatch,
  createGeoArrowBatch,
  decodeGeoArrowBatch,
  explainQuery,
  inspectColumnarBatch,
} from "@honua/sdk/query-planner";
import { DECK_GL_ADAPTER_CONTRACT_VERSION, bindGeoArrowPointBatchToDeckGl } from "@honua/sdk/deckgl";
import { KEPLER_BRIDGE_CONTRACT_VERSION, projectResultToKeplerDataset } from "@honua/sdk/kepler";
import { validateHonuaStyle } from "@honua/sdk/style";
import { loadMapDocument, validateRuntimeStyleSpec } from "@honua/sdk/runtime";
import {
  REALTIME_DURABLE_CHECKPOINT_VERSION,
  createResumableRealtimeSubscription,
} from "@honua/sdk/realtime";
import {
  HonuaLayerListElement,
  HonuaLegendElement as HonuaWebComponentLegendElement,
  HonuaMeasurementElement,
  HonuaSearchElement,
  createHonuaWebComponentController,
  defineHonuaWebComponents,
} from "@honua/app-platform/web-components";
import {
  HonuaBasemapStyleBinding,
  HonuaBasemapSwitcherElement,
  HonuaLegendElement,
  defineHonuaControls,
  deriveLegendEntries,
} from "@honua/app-platform/controls";
import { projectBuildSpecToGeneratedAppManifest } from "@honua/app-platform/generated-app";
import { HONUA_QUERY_PACKAGE_FORMAT_V1, toStudioValidationResponse } from "@honua/app-platform/studio";
import { OPERATOR_EXECUTION_OUTPUT_KEY } from "@honua/app-platform/operator";
import { ChatController } from "@honua/app-platform/operator/controllers";
import { OperatorShell } from "@honua/app-platform/operator/workspace";
import { DEFAULT_OPERATOR_TOKENS } from "@honua/app-platform/operator/theming";
import { DEFAULT_MESSAGES } from "@honua/app-platform/operator/i18n";
import {
  AttributionCompat,
  BasemapCompat,
  BasemapToggleCompat,
  BasemapGalleryCompat,
  BasemapLayerListCompat,
  BookmarksCompat,
  CompassCompat,
  CompatEventBus,
  CoordinateConversionCompat,
  ColorCompat,
  createClientTokenInterceptor,
  createClientRequestInterceptors,
  DirectionsCompat,
  clientConfig,
  clientRequest,
  ClientRequestInterceptorRegistry,
  EditorCompat,
  FeatureCompat,
  FeatureFormCompat,
  FeatureSetCompat,
  FeatureTemplatesCompat,
  ExpandCompat,
  FeatureLayerCompat,
  FeatureTableCompat,
  FullscreenCompat,
  getClientConfigHonuaInterceptors,
  GraphicCompat,
  GraphicsLayerCompat,
  GroupLayerCompat,
  HomeCompat,
  HonuaWidgetHost,
  registerHonuaWidgetKit,
  IdentifyCompat,
  identityManager,
  LayerListCompat,
  LegendCompat,
  LocateCompat,
  LocatorCompat,
  LocatorSearchSourceCompat,
  MeasurementCompat,
  AreaMeasurement2DCompat,
  DistanceMeasurement2DCompat,
  MapImageLayerCompat,
  MapImageSublayerCompat,
  MapViewCompat,
  MapViewUiCompat,
  PrintCompat,
  PopupCompat,
  OAuthInfoCompat,
  PointCompat,
  PolylineCompat,
  PolygonCompat,
  ExtentCompat,
  SpatialReferenceCompat,
  QueryCompat,
  reactiveUtils,
  resetClientConfig,
  RouteLayerCompat,
  RouteTaskCompat,
  SearchCompat,
  SketchCompat,
  SimpleLineSymbolCompat,
  SimpleFillSymbolCompat,
  SimpleMarkerSymbolCompat,
  PictureMarkerSymbolCompat,
  TextSymbolCompat,
  LabelClassCompat,
  ClassBreaksRendererCompat,
  SimpleRendererCompat,
  ScaleBarCompat,
  SwipeCompat,
  TableListCompat,
  TrackCompat,
  TimeSliderCompat,
  TileLayerCompat,
  UniqueValueRendererCompat,
  watch,
  when,
  whenOnce,
  ZoomCompat,
} from "@honua/sdk-client-compat";
import {
  HonuaLayer,
  HonuaMap as HonuaReactMap,
  HonuaPopup,
  HonuaProvider,
  HonuaQueryCache,
  useCapabilities,
  useDataset,
  useHonuaClient,
  useMapRuntime,
  useQuery,
  useRealtime,
} from "@honua/react";
import { area, buffer, project, toWgs84 } from "@honua/geometry";
import { geometryEngineCompat } from "@honua/sdk-client-compat";

if (typeof HonuaClient !== "function") throw new Error("HonuaClient export missing");
if (typeof connect !== "function") throw new Error("connect export missing from @honua/sdk");
{
  // Exercise the packed SDK's actual lazy Buf + Connect path without relying
  // on an external Honua deployment. The fixture speaks the gRPC-Web framing
  // protocol and returns an empty, successful QueryFeaturesResponse.
  let observedRequest;
  const grpcClient = new HonuaClient({
    baseUrl: "https://grpc.example.test",
    transport: "grpc-web",
    apiKey: "packed-consumer-key",
    fetchFn: async (input, init) => {
      const request = input instanceof Request ? input : undefined;
      const headers = request?.headers ?? new Headers(init?.headers);
      const requestBody = request
        ? new Uint8Array(await request.arrayBuffer())
        : new Uint8Array(await new Response(init?.body ?? null).arrayBuffer());
      observedRequest = {
        body: requestBody,
        contentType: headers.get("content-type"),
        method: request?.method ?? init?.method ?? "GET",
        apiKey: headers.get("x-api-key"),
        url: request?.url ?? String(input),
      };

      return wireResponse(new Uint8Array());
    },
  });
  const result = await grpcClient.queryFeatures({
    serviceId: "packed-grpc-smoke",
    layerId: 7,
    where: "OBJECTID > 0",
    outFields: ["OBJECTID"],
    returnGeometry: false,
    extraParams: { returnCountOnly: true },
  });

  if (result.count !== 0)
    throw new Error("packed @honua/sdk did not decode the gRPC-Web QueryFeatures response");
  if (
    observedRequest?.url !== "https://grpc.example.test/geospatial.v1.FeatureService/QueryFeatures" ||
    observedRequest.method !== "POST" ||
    !observedRequest.contentType?.startsWith("application/grpc-web+proto") ||
    observedRequest.apiKey !== "packed-consumer-key"
  )
    throw new Error("packed @honua/sdk did not execute the expected authenticated Connect request");
  const body = observedRequest.body;
  const declaredLength = body.byteLength >= 5 ? new DataView(body.buffer, body.byteOffset, 5).getUint32(1, false) : -1;
  if (
    body[0] !== 0 ||
    declaredLength !== body.byteLength - 5 ||
    !new TextDecoder().decode(body.subarray(5)).includes("packed-grpc-smoke")
  )
    throw new Error("packed @honua/sdk did not serialize the QueryFeatures protobuf request");
  console.log("splitPackageGrpcSmoke=ok");
}
if (typeof HonuaMapLayer !== "function") throw new Error("HonuaMapLayer export missing");
if (typeof HonuaImageService !== "function")
  throw new Error("HonuaImageService export missing from @honua/sdk");
if (typeof HonuaGeometryService !== "function")
  throw new Error("HonuaGeometryService export missing from @honua/sdk");
if (typeof HonuaGeoprocessingService !== "function")
  throw new Error("HonuaGeoprocessingService export missing from @honua/sdk");
if (typeof HonuaGeocodingClient !== "function")
  throw new Error("HonuaGeocodingClient export missing from @honua/sdk/geocoding");
if (typeof nominatimGeocodingProvider !== "function")
  throw new Error("nominatimGeocodingProvider export missing from @honua/sdk/geocoding");
if (typeof osrmRoutingProvider !== "function" || typeof valhallaRoutingProvider !== "function")
  throw new Error("routing provider exports missing from @honua/sdk/routing");
if (typeof oauth2 !== "function" || typeof clientCredentials !== "function" || typeof apiKeyAuth !== "function")
  throw new Error("auth provider exports missing from @honua/sdk/auth");
if (typeof InMemoryCredentialStore !== "function")
  throw new Error("InMemoryCredentialStore export missing from @honua/sdk/auth");
if (HONUA_PLUGIN_MANIFEST_VERSION !== 1 || typeof validateHonuaPluginManifest !== "function")
  throw new Error("plugin certification exports missing from @honua/sdk/plugin");
if (typeof createSourceSchemaV2 !== "function")
  throw new Error("createSourceSchemaV2 export missing from @honua/sdk/source-schema");
if (typeof connectWithSourceCapabilities !== "function")
  throw new Error("connectWithSourceCapabilities export missing from @honua/sdk/source-capability-discovery");
if (
  sourceCapabilityEndpointIdentity({
    id: "Assets",
    protocol: "odata",
    locator: { url: "https://example.test/odata", entitySet: "Assets" },
  }).endpoint !== "https://example.test/odata/Assets"
)
  throw new Error("source capability endpoint replay helper missing from split @honua/sdk");
const capabilityProfile = evaluateCapabilityProfile(
  createCapabilityEvidenceProfile(
    [
      {
        id: "query",
        claimed: "supported",
        observed: "supported",
        evidence: [
          { kind: "protocol-default", truth: "supported", reference: "split-package-smoke" },
          {
            kind: "metadata",
            truth: "supported",
            reference: "split-package-smoke",
            observedAt: "2026-07-14T12:00:00Z",
            expiresAt: "2026-07-15T12:00:00Z",
          },
        ],
      },
    ],
    {
      sourceFingerprint: "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      sourceEndpoint: {
        endpoint: "https://example.test/ogc/features/collections/split-package-smoke",
        protocol: "ogc-features",
        sourceId: "split-package-smoke",
      },
    },
  ),
  { evaluatedAt: "2026-07-14T12:00:01Z" },
);
if (typeof createHonua !== "function")
  throw new Error("createHonua export missing from @honua/sdk root");
if (AppPlatformCapabilityError !== HonuaCapabilityNotSupportedError)
  throw new Error("@honua/app-platform must preserve HonuaCapabilityNotSupportedError identity with @honua/sdk");
if (capabilityProfile.entries[0]?.effective !== "supported")
  throw new Error("evaluateCapabilityProfile export missing from @honua/sdk/source-capabilities");
if (createReactContractDataset !== createDataset || createAppPlatformContractDataset !== createDataset)
  throw new Error("split companions must forward contract dataset creation to @honua/sdk/contract");
{
  const capabilitySource = createDataset({
    id: "split-package-capabilities",
    client: new HonuaClient({ baseUrl: "https://example.test" }),
    skipCompatibilityCheck: true,
    sources: [
      {
        id: "split-package-smoke",
        protocol: "ogc-features",
        locator: {
          url: "https://example.test/ogc/features/collections/split-package-smoke",
          collectionId: "split-package-smoke",
        },
        capabilities: new Set(["query"]),
        schemaV2: {
          kind: "honua.source-schema",
          version: "2.0",
          fingerprint: "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        },
        capabilityProfile,
      },
    ],
  }).source("split-package-smoke");
  if (!capabilitySource?.supports("query"))
    throw new Error("source.supports() missing from split @honua/sdk contract runtime");
}
for (const [packageName, createSplitDataset] of [
  ["@honua/react", createReactContractDataset],
  ["@honua/app-platform", createAppPlatformContractDataset],
]) {
  const descriptor = {
    id: "split-package-smoke",
    protocol: "ogc-features",
    locator: {
      url: "https://example.test/ogc/features/collections/split-package-smoke",
      collectionId: "split-package-smoke",
    },
    capabilities: new Set(["query"]),
    schemaV2: {
      kind: "honua.source-schema",
      version: "2.0",
      fingerprint: "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    },
    capabilityProfile,
  };
  const source = createSplitDataset({
    id: packageName,
    client: new HonuaClient({ baseUrl: "https://example.test" }),
    skipCompatibilityCheck: true,
    sources: [descriptor],
  }).source("split-package-smoke");
  if (!source?.supports("query"))
    throw new Error(packageName + " rejected the canonical @honua/sdk capability-profile endpoint proof");

  let rejectedReplay = false;
  try {
    createSplitDataset({
      id: packageName + "-replayed",
      client: new HonuaClient({ baseUrl: "https://example.test" }),
      skipCompatibilityCheck: true,
      sources: [
        {
          ...descriptor,
          locator: {
            url: "https://other.example.test/ogc/features/collections/split-package-smoke",
            collectionId: "split-package-smoke",
          },
        },
      ],
    });
  } catch (error) {
    rejectedReplay = /capabilityProfile does not match its endpoint fingerprint/.test(String(error));
  }
  if (!rejectedReplay) throw new Error(packageName + " accepted a cross-endpoint capability-profile replay");

  let rejectedClone = false;
  try {
    createSplitDataset({
      id: packageName + "-forged",
      client: new HonuaClient({ baseUrl: "https://example.test" }),
      skipCompatibilityCheck: true,
      sources: [{ ...descriptor, capabilityProfile: structuredClone(capabilityProfile) }],
    });
  } catch (error) {
    rejectedClone = /capabilityProfile must be evaluated or parsed by this SDK instance/.test(String(error));
  }
  if (!rejectedClone) throw new Error(packageName + " accepted an unregistered capability-profile clone");
}
{
  const staticProvider = apiKeyAuth("k");
  const provided = staticProvider.getCredentials({ reason: "initial", forceRefresh: false });
  if (!provided || provided.apiKey !== "k")
    throw new Error("apiKeyAuth from @honua/sdk/auth did not return the expected credential");
}
if (HONUA_CONTROL_PLANE_BASE_PATH !== "/api/v1/admin")
  throw new Error("HONUA_CONTROL_PLANE_BASE_PATH export missing from @honua/sdk/control-plane");
if (typeof createHonuaControlPlane !== "function")
  throw new Error("createHonuaControlPlane export missing from @honua/sdk/control-plane");
if (typeof createHonuaMapCollaboration !== "function")
  throw new Error("createHonuaMapCollaboration export missing from @honua/sdk/collaboration");
if (typeof createFixtureMapCollaborationTransport !== "function")
  throw new Error("createFixtureMapCollaborationTransport export missing from @honua/sdk/collaboration");
if (typeof parseEmbedTokenFromFragment !== "function" || typeof toDcatDataset !== "function")
  throw new Error("share contract exports missing from @honua/sdk/share");
if (parseEmbedTokenFromFragment("https://app.example/embed?embed_token=leaked").ok)
  throw new Error("share embed-token helper accepted a query-string bearer token");
if (HONUA_OPERATE_BASE_PATH !== "/api/v1/operate")
  throw new Error("HONUA_OPERATE_BASE_PATH export missing from @honua/sdk/operate");
if (typeof createHonuaOperate !== "function" || typeof HonuaOperateClient !== "function")
  throw new Error("operate observability exports missing from @honua/sdk/operate");
if (!Array.isArray(HONUA_AGENT_TOOL_NAMES) || !HONUA_AGENT_TOOL_NAMES.includes("explainCapabilityGap"))
  throw new Error("agent tool exports missing from @honua/sdk/agent-tools");
if (explainHonuaCapabilityGap({ protocol: "wmts", capability: "query" }).supported)
  throw new Error("agent tool capability explanation failed to flag unsupported WMTS query");
if (AGENT_SAFETY_VERSION !== "1.0" || typeof dryRunAgentPlan !== "function")
  throw new Error("agent safety exports missing from @honua/sdk/agent-safety");
if (AGENT_CONSUMPTION_KIND !== "honua.agent-approval-consumption" || AGENT_SAFETY_HARD_LIMITS.steps !== 128)
  throw new Error("agent safety consumption or hard-limit exports missing from @honua/sdk/agent-safety");
if (AGENT_EXECUTION_AUDIT_KIND !== "honua.agent-execution-audit" || typeof executeAgentPlanStep !== "function")
  throw new Error("agent safety execution or audit exports missing from @honua/sdk/agent-safety");
if (NL_MAP_PLAN_KIND !== "honua.nl-map-plan" || typeof createNlMapControl !== "function")
  throw new Error("nl map-control exports missing from @honua/sdk/nl-map-control");
if (toNlMapControlMcpToolDefinitions().length < 12)
  throw new Error("nl map-control MCP tool publication missing from @honua/sdk/nl-map-control");
if (typeof createHonuaApp !== "function")
  throw new Error("createHonuaApp export missing from @honua/sdk/app");
if (typeof normalizeHonuaAppOptions !== "function")
  throw new Error("normalizeHonuaAppOptions export missing from @honua/sdk/app");
if (!Array.isArray(CAPABILITIES) || CAPABILITIES.length === 0)
  throw new Error("CAPABILITIES export missing from @honua/sdk/contract");
if (!Array.isArray(PROTOCOLS) || PROTOCOLS.length === 0)
  throw new Error("PROTOCOLS export missing from @honua/sdk/contract");
if (typeof createDataset !== "function")
  throw new Error("createDataset export missing from @honua/sdk/contract");
if (typeof geoServicesImageSource !== "function")
  throw new Error("geoServicesImageSource export missing from @honua/sdk/contract");
if (typeof geoServicesGeometryServiceSource !== "function")
  throw new Error("geoServicesGeometryServiceSource export missing from @honua/sdk/contract");
if (typeof geoServicesGPServiceSource !== "function")
  throw new Error("geoServicesGPServiceSource export missing from @honua/sdk/contract");
if (typeof EMPTY_STATE !== "object" || EMPTY_STATE === null)
  throw new Error("EMPTY_STATE export missing from @honua/sdk/exploration");
if (typeof LINKED_VIEW_PRESETS !== "object" || LINKED_VIEW_PRESETS === null)
  throw new Error("LINKED_VIEW_PRESETS export missing from @honua/sdk/exploration");
if (typeof createExplorationContext !== "function")
  throw new Error("createExplorationContext export missing from @honua/sdk/exploration");
if (typeof selectLinkedViewQueryProjection !== "function")
  throw new Error("selectLinkedViewQueryProjection export missing from @honua/sdk/exploration");
if (typeof createFilterRegistry !== "function")
  throw new Error("createFilterRegistry export missing from @honua/sdk/filter-registry");
if (typeof projectFilterRegistryToQuery !== "function")
  throw new Error("projectFilterRegistryToQuery export missing from @honua/sdk/filter-registry");
if (typeof bindChartToExploration !== "function")
  throw new Error("bindChartToExploration export missing from @honua/sdk/interactions");
if (typeof bindQueryProjectionToExploration !== "function")
  throw new Error("bindQueryProjectionToExploration export missing from @honua/sdk/interactions");
if (typeof createHonuaController !== "function")
  throw new Error("createHonuaController export missing from @honua/sdk/app-controller");
if (HONUA_CONTROLLER_SNAPSHOT_VERSION !== 1)
  throw new Error("HONUA_CONTROLLER_SNAPSHOT_VERSION export missing from @honua/sdk/app-controller");
if (typeof createHonuaAppStore !== "function")
  throw new Error("createHonuaAppStore export missing from @honua/sdk/app-workspace");
if (typeof selectHonuaAppStoreMetadataCacheModel !== "function")
  throw new Error("selectHonuaAppStoreMetadataCacheModel export missing from @honua/sdk/app-workspace");
if (typeof createSceneStore !== "function")
  throw new Error("createSceneStore export missing from @honua/sdk/scene-workspace");
if (typeof sceneStoreIntentFromAdapterEvent !== "function")
  throw new Error("sceneStoreIntentFromAdapterEvent export missing from @honua/sdk/scene-workspace");
if (typeof addCesiumImageryLayer !== "function" || !CESIUM_SCENE_CAPABILITIES.imagery?.protocols.includes("wmts"))
  throw new Error("Cesium imagery exports missing from @honua/app-platform/scene-workspace");
if (
  typeof addCesium3DTileset !== "function" ||
  typeof addCesiumModel !== "function" ||
  !CESIUM_SCENE_CAPABILITIES.modelLayer?.materializedFormats?.includes("3d-tiles")
)
  throw new Error("Cesium model-layer exports missing from @honua/app-platform/scene-workspace");
if (
  diagnoseScenePrimitives(
    [{ kind: "model-layer", id: "signed", uri: "https://example.test/t.json?api_key=x", format: "3d-tiles" }],
    CESIUM_SCENE_CAPABILITIES,
  ).some((diagnostic) => diagnostic.code !== "scene-primitive-model-credentials-forbidden")
)
  throw new Error("Cesium model-layer credential diagnostics missing from @honua/app-platform/scene-workspace");
if (typeof mountScenePrimitivesToCesium !== "function" || DEFAULT_SCENE_MOUNT_LAYER_LIMIT <= 0)
  throw new Error("Cesium scene mount lifecycle missing from @honua/app-platform/scene-workspace");
if (
  diagnoseScenePrimitives(
    [
      {
        kind: "elevation-source",
        id: "terrain",
        sourceId: "terrain",
        protocol: "quantized-mesh",
        url: "https://example.test/terrain",
        crs: "EPSG:27700",
        verticalDatum: "EPSG:5703",
      },
    ],
    CESIUM_SCENE_CAPABILITIES,
  )
    // No template literals here: this whole smoke program is itself embedded in
    // one, so a nested backtick would terminate it.
    .map((diagnostic) => diagnostic.code + ":" + diagnostic.fidelity)
    .join("|") !== "scene-primitive-crs-unsupported:unsupported|scene-primitive-vertical-datum-unsupported:unsupported"
)
  throw new Error("Scene spatial-reference diagnostics missing from @honua/app-platform/scene-workspace");
if (
  diagnoseScenePrimitives(
    [
      {
        kind: "model-layer",
        id: "model",
        uri: "https://example.test/tileset.json",
        format: "3d-tiles",
        sourceVersion: "dem-2026.2",
        cache: { status: "stale" },
        precision: { horizontalMeters: 0.05, coordinateFrame: "geocentric", coordinateStorage: "float32" },
      },
    ],
    CESIUM_SCENE_CAPABILITIES,
  )
    .map((diagnostic) => diagnostic.code + ":" + (diagnostic.fidelity || "none") + ":" + diagnostic.context.sourceVersion)
    .join("|") !==
  "scene-primitive-precision-equivalent:equivalent:dem-2026.2|scene-primitive-cache-stale:none:dem-2026.2"
)
  throw new Error("Scene precision and asset-metadata diagnostics missing from @honua/app-platform/scene-workspace");
if (
  diagnoseScenePrimitives(
    [{ kind: "elevation-source", id: "terrain", sourceId: "terrain", protocol: "quantized-mesh" }],
    CESIUM_SCENE_CAPABILITIES,
  ).some((diagnostic) => diagnostic.code !== "scene-primitive-terrain-source-missing-url")
)
  throw new Error("Per-protocol terrain endpoint validation missing from @honua/app-platform/scene-workspace");
{
  const unsupportedOnly = await applyCesiumScenePrimitives(
    { camera: {} },
    [
      {
        kind: "elevation-source",
        id: "raster-dem",
        sourceId: "raster-dem",
        protocol: "raster-dem",
        url: "https://example.test/terrain/{z}/{x}/{y}.png",
      },
    ],
  );
  if (
    unsupportedOnly.status !== "unsupported" ||
    !unsupportedOnly.diagnostics.some((diagnostic) => diagnostic.code === "scene-primitive-unsupported")
  )
    throw new Error("Unsupported-only Cesium plans require the optional cesium peer");
}
if (typeof HonuaMap !== "function")
  throw new Error("HonuaMap export missing from @honua/sdk/map");
if (typeof validateHonuaStyle !== "function")
  throw new Error("validateHonuaStyle export missing from @honua/sdk/style");
if (typeof loadMapDocument !== "function")
  throw new Error("loadMapDocument export missing from @honua/sdk/runtime");
if (typeof validateRuntimeStyleSpec !== "function")
  throw new Error("validateRuntimeStyleSpec export missing from @honua/sdk/runtime");
if (typeof createResumableRealtimeSubscription !== "function")
  throw new Error("createResumableRealtimeSubscription export missing from @honua/sdk/realtime");
if (REALTIME_DURABLE_CHECKPOINT_VERSION !== 1)
  throw new Error("REALTIME_DURABLE_CHECKPOINT_VERSION export missing from @honua/sdk/realtime");
if (HONUA_OFFLINE_REGION_VERSION !== "1.0" || typeof planOfflineRegionAdmission !== "function")
  throw new Error("offline region exports missing from @honua/sdk/offline");
if (typeof defineHonuaWebComponents !== "function")
  throw new Error("defineHonuaWebComponents export missing from @honua/sdk/web-components");
// Survival-tier widget set (issue #493): the four components plus the
// controller layer-state extensions they bind to.
for (const [name, ctor] of Object.entries({
  HonuaWebComponentLegendElement,
  HonuaLayerListElement,
  HonuaSearchElement,
  HonuaMeasurementElement,
})) {
  if (typeof ctor !== "function")
    throw new Error(name + " export missing from @honua/app-platform/web-components");
}
{
  const widgetController = createHonuaWebComponentController({
    layers: [
      { id: "base", title: "Base", visible: true },
      { id: "overlay", title: "Overlay", visible: true },
    ],
  });
  widgetController.setLayerOpacity("overlay", 0.4);
  widgetController.moveLayer("base");
  const widgetState = widgetController.getState();
  if (widgetState.layers[1]?.id !== "base")
    throw new Error("@honua/app-platform web-component controller moveLayer did not reorder layers");
  if (widgetState.layers[0]?.opacity !== 0.4)
    throw new Error("@honua/app-platform web-component controller setLayerOpacity did not apply");
}
if (typeof defineHonuaControls !== "function")
  throw new Error("defineHonuaControls export missing from @honua/sdk/controls");
if (typeof HonuaBasemapSwitcherElement !== "function")
  throw new Error("HonuaBasemapSwitcherElement export missing from @honua/sdk/controls");
if (typeof HonuaBasemapStyleBinding !== "function")
  throw new Error("HonuaBasemapStyleBinding export missing from @honua/sdk/controls");
{
  const bindingSmoke = new HonuaBasemapStyleBinding();
  bindingSmoke.setBases([
    { id: "light", label: "Light", kind: "vector", sources: {}, layers: [{ id: "light-bg", type: "background" }] },
  ]);
  if (!bindingSmoke.activate("light") || bindingSmoke.activeId !== "light")
    throw new Error("@honua/sdk/controls HonuaBasemapStyleBinding failed to activate a base");
}
if (typeof HonuaLegendElement !== "function")
  throw new Error("HonuaLegendElement export missing from @honua/sdk/controls");
if (typeof deriveLegendEntries !== "function")
  throw new Error("deriveLegendEntries export missing from @honua/sdk/controls");
{
  const legendSmoke = deriveLegendEntries(
    {
      getLayer: () => ({ type: "fill" }),
      getPaintProperty: (_layerId, name) =>
        name === "fill-color" ? ["match", ["get", "district"], "Residential", "#facc15", "#cbd5e1"] : undefined,
    },
    "zoning-districts",
  );
  if (legendSmoke.length !== 2 || legendSmoke[0].label !== "Residential" || legendSmoke[1].label !== "Other")
    throw new Error("@honua/sdk/controls deriveLegendEntries failed to parse a match expression");
}
if (typeof projectBuildSpecToGeneratedAppManifest !== "function")
  throw new Error("projectBuildSpecToGeneratedAppManifest export missing from @honua/app-platform/generated-app");
if (HONUA_QUERY_PACKAGE_FORMAT_V1 !== "honua_query_package.v1")
  throw new Error("HONUA_QUERY_PACKAGE_FORMAT_V1 export missing from @honua/sdk/studio");
if (typeof toStudioValidationResponse !== "function")
  throw new Error("toStudioValidationResponse export missing from @honua/sdk/studio");
if (OPERATOR_EXECUTION_OUTPUT_KEY !== "result")
  throw new Error("OPERATOR_EXECUTION_OUTPUT_KEY export missing from @honua/sdk/operator");
if (typeof ChatController !== "function")
  throw new Error("ChatController export missing from @honua/sdk/operator/controllers");
if (typeof OperatorShell !== "function")
  throw new Error("OperatorShell export missing from @honua/sdk/operator/workspace");
if (typeof DEFAULT_OPERATOR_TOKENS !== "object" || DEFAULT_OPERATOR_TOKENS === null)
  throw new Error("DEFAULT_OPERATOR_TOKENS export missing from @honua/sdk/operator/theming");
if (typeof DEFAULT_MESSAGES !== "object" || DEFAULT_MESSAGES === null)
  throw new Error("DEFAULT_MESSAGES export missing from @honua/sdk/operator/i18n");
if (typeof mountSourceToMapLibre !== "function")
  throw new Error("mountSourceToMapLibre export missing from @honua/sdk/map");
if (typeof explainQuery !== "function")
  throw new Error("explainQuery export missing from @honua/sdk/query-planner");
if (typeof createColumnarBatch !== "function" || typeof inspectColumnarBatch !== "function")
  throw new Error("columnar exports missing from @honua/sdk/query-planner");
{
  const bytes = new ArrayBuffer(8);
  const batch = createColumnarBatch({
    id: "split-smoke",
    sequence: 0,
    rowCount: 1,
    schema: { id: "split-smoke-v1", fields: [{ name: "value", type: { name: "float64" }, nullable: false }] },
    buffers: [{ id: "values", field: "value", role: "values", data: bytes, byteOffset: 0, byteLength: 8 }],
  });
  if (inspectColumnarBatch(batch).copiedBytes !== 0)
    throw new Error("@honua/sdk/query-planner columnar transfer introduced a payload copy");
}
if (DECK_GL_ADAPTER_CONTRACT_VERSION !== "1.0")
  throw new Error("DECK_GL_ADAPTER_CONTRACT_VERSION export missing from @honua/sdk/deckgl");
{
  if (KEPLER_BRIDGE_CONTRACT_VERSION !== "1.0")
    throw new Error("KEPLER_BRIDGE_CONTRACT_VERSION export missing from @honua/sdk/kepler");
  const keplerProjection = projectResultToKeplerDataset({
    datasetId: "split-smoke",
    provenance: { sourceId: "split-smoke", planId: "plan:split-smoke" },
    result: {
      features: [{ attributes: { id: 1 }, geometry: { x: -157.86, y: 21.31 } }],
      exceededTransferLimit: false,
    },
  });
  if (keplerProjection.diagnostic.geoJsonBytes !== 0 || keplerProjection.dataset.data.rows.length !== 1)
    throw new Error("@honua/sdk/kepler direct point path introduced a GeoJSON round trip");
}
{
  const schemaId = "geoarrow-split-smoke@1";
  const { batch } = createGeoArrowBatch({
    id: "geoarrow-split-smoke",
    sequence: 0,
    schemaId,
    identity: {
      sourceId: "split-smoke",
      sourceVersion: "1",
      schemaVersion: schemaId,
      planId: "plan:split-smoke",
      authorizationScope: "auth-scope:split-smoke",
      ordering: { stable: true, keys: [{ field: "id", direction: "ascending", nulls: "last" }] },
      freshness: { observedAt: "2026-07-15T12:00:00Z" },
    },
    geometry: { kind: "point", coordinateLayout: "interleaved", crs: "OGC:CRS84", values: [[-157.86, 21.31]] },
    featureIds: { field: "id", values: new Uint32Array([1]) },
  });
  if (HONUA_GEOARROW_LAYOUT_VERSION !== "1.0" || decodeGeoArrowBatch(batch).rows.length !== 1)
    throw new Error("normative GeoArrow exports missing from @honua/sdk/query-planner");
  const binding = bindGeoArrowPointBatchToDeckGl({ batch, layerId: "split-smoke" });
  if (binding.metrics.copiedBytes !== 0 || binding.request.data.attributes.getPosition.value.buffer !== batch.buffers[0].data)
    throw new Error("@honua/sdk/deckgl direct GeoArrow path introduced a payload copy");
}
const styleSpecDiagnostics = await validateRuntimeStyleSpec({
  version: 8,
  sources: {},
  layers: [],
});
if (styleSpecDiagnostics.length !== 0)
  throw new Error("validateRuntimeStyleSpec failed in split package smoke");
if (typeof CompatEventBus !== "function") throw new Error("CompatEventBus export missing");
if (typeof CoordinateConversionCompat !== "function") throw new Error("CoordinateConversionCompat export missing");
if (typeof createClientRequestInterceptors !== "function") throw new Error("createClientRequestInterceptors export missing");
if (typeof createClientTokenInterceptor !== "function") throw new Error("createClientTokenInterceptor export missing");
if (typeof ClientRequestInterceptorRegistry !== "function") throw new Error("ClientRequestInterceptorRegistry export missing");
if (typeof clientConfig !== "object") throw new Error("clientConfig export missing");
if (typeof clientRequest !== "function") throw new Error("clientRequest export missing");
if (typeof getClientConfigHonuaInterceptors !== "function")
  throw new Error("getClientConfigHonuaInterceptors export missing");
if (typeof resetClientConfig !== "function") throw new Error("resetClientConfig export missing");
if (typeof identityManager !== "object") throw new Error("identityManager export missing");
if (typeof DirectionsCompat !== "function") throw new Error("DirectionsCompat export missing");
if (typeof EditorCompat !== "function") throw new Error("EditorCompat export missing");
if (typeof FeatureCompat !== "function") throw new Error("FeatureCompat export missing");
if (typeof FeatureFormCompat !== "function") throw new Error("FeatureFormCompat export missing");
if (typeof FeatureSetCompat !== "function") throw new Error("FeatureSetCompat export missing");
if (typeof FeatureTemplatesCompat !== "function") throw new Error("FeatureTemplatesCompat export missing");
if (typeof FeatureLayerCompat !== "function") throw new Error("FeatureLayerCompat export missing");
if (typeof FeatureTableCompat !== "function") throw new Error("FeatureTableCompat export missing");
if (typeof HomeCompat !== "function") throw new Error("HomeCompat export missing");
if (typeof BasemapCompat !== "function") throw new Error("BasemapCompat export missing");
if (typeof BasemapToggleCompat !== "function") throw new Error("BasemapToggleCompat export missing");
if (typeof BasemapGalleryCompat !== "function") throw new Error("BasemapGalleryCompat export missing");
if (typeof BasemapLayerListCompat !== "function") throw new Error("BasemapLayerListCompat export missing");
if (typeof BookmarksCompat !== "function") throw new Error("BookmarksCompat export missing");
if (typeof CompassCompat !== "function") throw new Error("CompassCompat export missing");
if (typeof AttributionCompat !== "function") throw new Error("AttributionCompat export missing");
if (typeof LocateCompat !== "function") throw new Error("LocateCompat export missing");
if (typeof MeasurementCompat !== "function") throw new Error("MeasurementCompat export missing");
if (typeof AreaMeasurement2DCompat !== "function") throw new Error("AreaMeasurement2DCompat export missing");
if (typeof DistanceMeasurement2DCompat !== "function") throw new Error("DistanceMeasurement2DCompat export missing");
if (typeof ScaleBarCompat !== "function") throw new Error("ScaleBarCompat export missing");
if (typeof ExpandCompat !== "function") throw new Error("ExpandCompat export missing");
if (typeof FullscreenCompat !== "function") throw new Error("FullscreenCompat export missing");
if (typeof ZoomCompat !== "function") throw new Error("ZoomCompat export missing");
if (typeof GraphicCompat !== "function") throw new Error("GraphicCompat export missing");
if (typeof PointCompat !== "function") throw new Error("PointCompat export missing");
if (typeof PolylineCompat !== "function") throw new Error("PolylineCompat export missing");
if (typeof PolygonCompat !== "function") throw new Error("PolygonCompat export missing");
if (typeof ExtentCompat !== "function") throw new Error("ExtentCompat export missing");
if (typeof SpatialReferenceCompat !== "function")
  throw new Error("SpatialReferenceCompat export missing");
if (typeof ColorCompat !== "function") throw new Error("ColorCompat export missing");
if (typeof GraphicsLayerCompat !== "function") throw new Error("GraphicsLayerCompat export missing");
if (typeof GroupLayerCompat !== "function") throw new Error("GroupLayerCompat export missing");
if (typeof IdentifyCompat !== "function") throw new Error("IdentifyCompat export missing");
if (typeof LayerListCompat !== "function") throw new Error("LayerListCompat export missing");
if (typeof LegendCompat !== "function") throw new Error("LegendCompat export missing");
if (typeof HonuaWidgetHost !== "function") throw new Error("HonuaWidgetHost export missing");
if (typeof registerHonuaWidgetKit !== "function")
  throw new Error("registerHonuaWidgetKit export missing");
{
  // Headless (no DOM): the widget host must resolve to unavailable and its
  // mount must no-op — this is the standalone client-compat package posture.
  const headlessHost = new HonuaWidgetHost("honua-legend", "some-container-id");
  if (headlessHost.available) throw new Error("HonuaWidgetHost resolved a container without a DOM");
  if ((await headlessHost.mount()) !== undefined)
    throw new Error("HonuaWidgetHost mounted an element without a DOM");
}
if (typeof MapImageLayerCompat !== "function") throw new Error("MapImageLayerCompat export missing");
if (typeof MapImageSublayerCompat !== "function") throw new Error("MapImageSublayerCompat export missing");
if (typeof MapViewCompat !== "function") throw new Error("MapViewCompat export missing");
if (typeof MapViewUiCompat !== "function") throw new Error("MapViewUiCompat export missing");
if (typeof PrintCompat !== "function") throw new Error("PrintCompat export missing");
if (typeof PopupCompat !== "function") throw new Error("PopupCompat export missing");
if (typeof OAuthInfoCompat !== "function") throw new Error("OAuthInfoCompat export missing");
if (typeof QueryCompat !== "function") throw new Error("QueryCompat export missing");
if (typeof reactiveUtils.watch !== "function") throw new Error("reactiveUtils export missing");
if (typeof RouteLayerCompat !== "function") throw new Error("RouteLayerCompat export missing");
if (typeof RouteTaskCompat !== "function") throw new Error("RouteTaskCompat export missing");
if (typeof SearchCompat !== "function") throw new Error("SearchCompat export missing");
if (typeof SketchCompat !== "function") throw new Error("SketchCompat export missing");
if (typeof SimpleLineSymbolCompat !== "function")
  throw new Error("SimpleLineSymbolCompat export missing");
if (typeof SimpleFillSymbolCompat !== "function")
  throw new Error("SimpleFillSymbolCompat export missing");
if (typeof SimpleMarkerSymbolCompat !== "function")
  throw new Error("SimpleMarkerSymbolCompat export missing");
if (typeof PictureMarkerSymbolCompat !== "function")
  throw new Error("PictureMarkerSymbolCompat export missing");
if (typeof TextSymbolCompat !== "function")
  throw new Error("TextSymbolCompat export missing");
if (typeof LabelClassCompat !== "function")
  throw new Error("LabelClassCompat export missing");
if (typeof ClassBreaksRendererCompat !== "function")
  throw new Error("ClassBreaksRendererCompat export missing");
if (typeof SimpleRendererCompat !== "function")
  throw new Error("SimpleRendererCompat export missing");
if (typeof UniqueValueRendererCompat !== "function")
  throw new Error("UniqueValueRendererCompat export missing");
if (typeof TileLayerCompat !== "function") throw new Error("TileLayerCompat export missing");
if (typeof SwipeCompat !== "function") throw new Error("SwipeCompat export missing");
if (typeof TableListCompat !== "function") throw new Error("TableListCompat export missing");
if (typeof TrackCompat !== "function") throw new Error("TrackCompat export missing");
if (typeof TimeSliderCompat !== "function") throw new Error("TimeSliderCompat export missing");
if (typeof watch !== "function") throw new Error("watch export missing");
if (typeof when !== "function") throw new Error("when export missing");
if (typeof whenOnce !== "function") throw new Error("whenOnce export missing");
if (typeof HonuaProvider !== "function") throw new Error("HonuaProvider export missing from @honua/react");
if (typeof useHonuaClient !== "function") throw new Error("useHonuaClient export missing from @honua/react");
if (typeof useDataset !== "function") throw new Error("useDataset export missing from @honua/react");
if (typeof useQuery !== "function") throw new Error("useQuery export missing from @honua/react");
if (typeof useCapabilities !== "function") throw new Error("useCapabilities export missing from @honua/react");
if (typeof useMapRuntime !== "function") throw new Error("useMapRuntime export missing from @honua/react");
if (typeof useRealtime !== "function") throw new Error("useRealtime export missing from @honua/react");
if (typeof HonuaReactMap !== "function") throw new Error("HonuaMap export missing from @honua/react");
if (typeof HonuaLayer !== "function") throw new Error("HonuaLayer export missing from @honua/react");
if (typeof HonuaPopup !== "function") throw new Error("HonuaPopup export missing from @honua/react");
if (typeof HonuaQueryCache !== "function") throw new Error("HonuaQueryCache export missing from @honua/react");

if (typeof buffer !== "function" || typeof area !== "function" || typeof project !== "function")
  throw new Error("geometry op exports missing from @honua/geometry");
{
  const square = {
    type: "Polygon",
    coordinates: [
      [
        [0, 0],
        [0, 1],
        [1, 1],
        [1, 0],
        [0, 0],
      ],
    ],
  };
  const buffered = buffer(square, 100, "meters");
  if (!buffered || (buffered.type !== "Polygon" && buffered.type !== "MultiPolygon"))
    throw new Error("@honua/geometry buffer did not return a polygon");
  if (!(area(square) > 0)) throw new Error("@honua/geometry area returned a non-positive value");
  const mercator = project(square, 4326, 3857);
  if (mercator.type !== "Polygon" || Math.abs(mercator.coordinates[0][2][0]) < 1000)
    throw new Error("@honua/geometry project did not reproject to Web Mercator meters");
  const back = toWgs84(mercator, 3857);
  if (Math.abs(back.coordinates[0][2][0] - 1) > 1e-6)
    throw new Error("@honua/geometry toWgs84 round-trip drifted");
}
if (typeof geometryEngineCompat !== "object" || typeof geometryEngineCompat.buffer !== "function")
  throw new Error("geometryEngineCompat export missing from @honua/sdk-client-compat");
{
  const point = { x: 0, y: 0, spatialReference: { wkid: 3857 } };
  const disk = geometryEngineCompat.buffer(point, 100, "meters");
  if (!disk || !Array.isArray(disk.rings)) throw new Error("geometryEngineCompat.buffer did not return an Esri polygon");
}
{
  // LocatorCompat rides the geocoding provider contract, so the compat tarball
  // must resolve @honua/sdk-client-compat/geocoding/* at runtime (issue #956).
  const locator = new LocatorCompat({
    provider: {
      id: "smoke",
      capabilities: ["geocode"],
      attribution: "smoke",
      geocode: async () => [
        { address: "Somewhere", latitude: 1, longitude: 2, score: 1, attributes: {}, provenance: { provider: "smoke", attribution: "smoke" } },
      ],
      reverse: async () => null,
      suggest: async () => [],
    },
  });
  const candidates = await locator.addressToLocations({ address: "Somewhere" });
  if (candidates.length !== 1 || candidates[0].location.x !== 2)
    throw new Error("LocatorCompat.addressToLocations did not project the provider match");
  const source = new LocatorSearchSourceCompat({ locator });
  if (typeof source.search !== "function" || typeof source.suggest === "function")
    throw new Error("LocatorSearchSourceCompat did not honor the provider suggest capability declaration");
}

if (AppPlatformHonuaClient !== HonuaClient) {
  throw new Error("@honua/app-platform must forward HonuaClient to the @honua/sdk peer constructor");
}
{
  const studioLifecycle = createHonuaStudioLifecycleClient({
    client: new HonuaClient({ baseUrl: "https://example.invalid" }),
  });
  if (typeof studioLifecycle.drafts?.list !== "function") {
    throw new Error("createHonuaStudioLifecycleClient did not accept @honua/sdk HonuaClient");
  }
}

console.log("splitPackageSmoke=ok");
`.trimStart();
  fs.writeFileSync(path.join(tempRoot, "smoke.mjs"), smokeScript, "utf8");

  const declarationSmoke = `
import { HonuaClient } from "@honua/sdk";
import { createHonuaApp } from "@honua/app-platform/app";
import { createHonuaAdminClient, createHonuaControlPlane } from "@honua/app-platform/control-plane";
import { createHonuaOperate } from "@honua/app-platform/operate";
import { createHonuaStudioLifecycleClient } from "@honua/app-platform/studio";
import type { HonuaProviderProps } from "@honua/react";
import type { SourceDescriptor as ClientSourceDescriptor } from "./node_modules/@honua/sdk-client-compat/contract/index.js";
import type { SourceDescriptor as ReactSourceDescriptor } from "./node_modules/@honua/react/contract/index.js";
import type { SourceDescriptor as GeometrySourceDescriptor } from "./node_modules/@honua/geometry/contract/index.js";
import type { SourceDescriptor as AppPlatformSourceDescriptor } from "./node_modules/@honua/app-platform/contract/index.js";
import type {
  SceneImageryLayerPrimitive,
  SceneSpatialCapabilities,
  SceneSpatialFidelity,
} from "./node_modules/@honua/app-platform/scene-workspace/index.js";

type CompanionSourceDescriptor =
  | ClientSourceDescriptor
  | ReactSourceDescriptor
  | GeometrySourceDescriptor
  | AppPlatformSourceDescriptor;

export const acceptsCompanionSourceDescriptor = (descriptor: CompanionSourceDescriptor): string => descriptor.id;
export const acceptsSceneImageryPrimitive = (primitive: SceneImageryLayerPrimitive): string => primitive.protocol;
export const acceptsSceneSpatialReference = (
  primitive: SceneImageryLayerPrimitive,
  capabilities: SceneSpatialCapabilities,
  fidelity: SceneSpatialFidelity,
): string => \`\${primitive.crs ?? ""}:\${primitive.verticalDatum ?? ""}:\${capabilities.exactHorizontalCrs?.[0] ?? ""}:\${fidelity}\`;

const coreClient = new HonuaClient({ baseUrl: "https://example.invalid" });
export const studioLifecycleFromCoreClient = createHonuaStudioLifecycleClient({ client: coreClient });
export const controlPlaneFromCoreClient = createHonuaControlPlane({ client: coreClient });
export const operateFromCoreClient = createHonuaOperate({ client: coreClient });
export const adminFromCoreOptions = createHonuaAdminClient({ baseUrl: "https://example.invalid" });
export const appFromCoreOptions = createHonuaApp({ baseUrl: "https://example.invalid" });
export const reactProviderCoreClient: HonuaProviderProps["client"] = coreClient;
`.trimStart();
  fs.writeFileSync(path.join(tempRoot, "smoke-types.ts"), declarationSmoke, "utf8");
  fs.writeFileSync(
    path.join(tempRoot, "tsconfig.json"),
    `${JSON.stringify(
      {
        compilerOptions: {
          lib: ["ES2022", "ESNext.Disposable", "DOM", "DOM.Iterable"],
          module: "NodeNext",
          moduleResolution: "NodeNext",
          noEmit: true,
          skipLibCheck: false,
          strict: true,
          target: "ES2022",
          verbatimModuleSyntax: true,
        },
        files: ["smoke-types.ts"],
      },
      null,
      2,
    )}\n`,
    "utf8",
  );

  // Exercise the generated directories as published archives rather than
  // file: symlinks; peer resolution must occur from the consumer install.
  runCommand("npm", ["install", "--install-links", "--ignore-scripts", "--no-package-lock", "--silent"], tempRoot);
  runCommand(
    process.execPath,
    [path.join(PROJECT_ROOT, "node_modules", "typescript", "bin", "tsc"), "--project", "tsconfig.json"],
    tempRoot,
  );
  // Bundle a clean browser consumer: Node import smoke does not validate Vite's
  // complete static web-components dependency graph (terra-draw and PMTiles).
  const browserEntry = path.join(tempRoot, "browser-entry.mjs");
  fs.writeFileSync(browserEntry, `import { createHonuaFeatureTable } from "@honua/app-platform/web-components";
    globalThis.createHonuaFeatureTable = createHonuaFeatureTable;\n`);
  runCommand(process.execPath, ["--input-type=module", "--eval", `
    import { build } from ${JSON.stringify(import.meta.resolve("vite"))};
    await build(${JSON.stringify({
      root: tempRoot,
      configFile: false,
      logLevel: "error",
      build: { write: false, lib: { entry: browserEntry, formats: ["es"] } },
    })});
  `], tempRoot);
  process.stdout.write("splitPackageBrowserBundle=ok\n");
  const smokeResult = runCommand("node", ["smoke.mjs"], tempRoot);
  process.stdout.write(smokeResult.stdout);
  fs.copyFileSync(
    path.join(PROJECT_ROOT, "test", "fixtures", "packed-app-platform-component-smoke.mjs"),
    path.join(tempRoot, "packed-app-platform-component-smoke.mjs"),
  );
  const componentSmokeResult = runCommand(
    "node",
    ["packed-app-platform-component-smoke.mjs"],
    tempRoot,
    {
      env: {
        ...process.env,
        HONUA_PACKED_JSDOM_ENTRY: path.join(PROJECT_ROOT, "node_modules", "jsdom", "lib", "api.js"),
      },
    },
  );
  process.stdout.write(componentSmokeResult.stdout);
  fs.copyFileSync(
    path.join(PROJECT_ROOT, "test", "fixtures", "packed-app-platform-reference-workbench.mjs"),
    path.join(tempRoot, "packed-app-platform-reference-workbench.mjs"),
  );
  const referenceWorkbenchResult = runCommand(
    "node",
    ["packed-app-platform-reference-workbench.mjs"],
    tempRoot,
    {
      env: {
        ...process.env,
        HONUA_PACKED_JSDOM_ENTRY: path.join(PROJECT_ROOT, "node_modules", "jsdom", "lib", "api.js"),
      },
    },
  );
  process.stdout.write(referenceWorkbenchResult.stdout);
} finally {
  fs.rmSync(tempRoot, { recursive: true, force: true });
}

const restCleanInstall = runCommand(process.execPath, [path.join(SCRIPT_DIR, "verify-rest-clean-install.mjs")], PROJECT_ROOT);
process.stdout.write(restCleanInstall.stdout);

function runCommand(command, args, cwd, extra = {}) {
  const options = {
    cwd,
    encoding: "utf8",
    env: extra.env ?? process.env,
    shell: false,
  };
  const result =
    command === "npm" ? runNpmSync(args, options) : spawnSync(command, args, options);

  if (result.error) {
    process.stderr.write(`${command} ${args.join(" ")} failed to start: ${result.error.message}\n`);
    process.exit(1);
  }

  if (result.status !== 0) {
    if (result.stdout) {
      process.stdout.write(result.stdout);
    }
    if (result.stderr) {
      process.stderr.write(result.stderr);
    }
    process.exit(result.status ?? 1);
  }

  return result;
}
