#!/usr/bin/env node

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadPublicSurface, subpathName } from "./lib/public-surface.mjs";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(SCRIPT_DIR, "..");
const DIST_ROOT = path.join(PROJECT_ROOT, "dist");
const DIST_SRC_ROOT = path.join(DIST_ROOT, "src");
const OUTPUT_ROOT = path.join(DIST_ROOT, "packages");

const rootPackageJsonPath = path.join(PROJECT_ROOT, "package.json");
const rootPackageJson = JSON.parse(fs.readFileSync(rootPackageJsonPath, "utf8"));
const publicSurface = loadPublicSurface();
const version = rootPackageJson.version;
const ROOT_LICENSE_PATH = path.join(PROJECT_ROOT, "LICENSE");
// Keep published package install support aligned with the SDK runtime floor,
// even when repo-only tooling or example dependencies need a newer Node patch.
const publishedEngines = { node: ">=22.12.0" };
const OPTIONAL_GRPC_RUNTIME_PEERS = [
  "@bufbuild/protobuf",
  "@connectrpc/connect",
  "@connectrpc/connect-web",
];

const OPTIONAL_CORE_RUNTIME_PEERS = [...OPTIONAL_GRPC_RUNTIME_PEERS, "@opentelemetry/api"];

if (!fs.existsSync(DIST_SRC_ROOT)) {
  process.stderr.write(
    `Missing build output at ${DIST_SRC_ROOT}. Run "npm run build" before split packaging.\n`,
  );
  process.exit(1);
}

// The `@honua/geometry` split package (and the geometryEngine compat shim it
// backs) depend on the individual `@turf/*` packages plus `proj4`. Sourced from
// the root manifest so the published pins track the workspace.
const GEOMETRY_TURF_PACKAGES = [
  "@turf/area",
  "@turf/bbox",
  "@turf/boolean-contains",
  "@turf/boolean-intersects",
  "@turf/boolean-within",
  "@turf/buffer",
  "@turf/centroid",
  "@turf/convex",
  "@turf/difference",
  "@turf/helpers",
  "@turf/intersect",
  "@turf/length",
  "@turf/nearest-point",
  "@turf/simplify",
  "@turf/union",
];

function geometryRuntimeDependencies() {
  const deps = {};
  for (const name of GEOMETRY_TURF_PACKAGES) {
    deps[name] = rootPackageJson.devDependencies[name];
  }
  deps.proj4 = rootPackageJson.devDependencies.proj4;
  return deps;
}

// npm discoverability (issue #499, REQ-003): every published @honua/* package
// carries the shared discovery terms plus its own focus terms. Keep the lists
// honest and non-spammy (~15 keywords max per package).
const SHARED_KEYWORDS = ["gis", "geospatial", "maplibre", "typescript"];

function packageKeywords(focusKeywords) {
  const keywords = [...SHARED_KEYWORDS, ...focusKeywords];
  if (keywords.length > 15) {
    throw new Error(`keyword list exceeds the 15-entry discoverability budget: ${keywords.join(", ")}`);
  }
  return keywords;
}

resetOutputRoot();

createSdkPackage();
createCompatPackage();
createReactPackage();
createGeometryPackage();
createAppPlatformPackage();
linkSiblingSdkPeer();

process.stdout.write(`splitPackagesWritten=${OUTPUT_ROOT}\n`);

function resetOutputRoot() {
  fs.rmSync(OUTPUT_ROOT, { recursive: true, force: true });
  fs.mkdirSync(OUTPUT_ROOT, { recursive: true });
}

function createSdkPackage() {
  const packageRoot = path.join(OUTPUT_ROOT, "honua-sdk");
  fs.mkdirSync(packageRoot, { recursive: true });

  // Stable-tier closure only. App-platform surfaces (app*, scene-workspace,
  // collaboration, control-plane, replica-sync, share, operate, generated-app,
  // studio, operator, controls, web-components) and the deleted `console`
  // entrypoint moved out to `@honua/app-platform` in the 1.0 scope split
  // (docs/decisions/scope-split-and-1.0.md).
  copyDirectory(path.join(DIST_SRC_ROOT, "contract"), path.join(packageRoot, "contract"));
  copyCogRuntimeClosure(packageRoot);
  copyDirectory(path.join(DIST_SRC_ROOT, "cloud-native"), path.join(packageRoot, "cloud-native"));
  copyDirectory(path.join(DIST_SRC_ROOT, "cloud-native-discovery"), path.join(packageRoot, "cloud-native-discovery"));
  copyDirectory(path.join(DIST_SRC_ROOT, "columnar"), path.join(packageRoot, "columnar"));
  copyDirectory(path.join(DIST_SRC_ROOT, "columnar-workflow"), path.join(packageRoot, "columnar-workflow"));
  copyDirectory(path.join(DIST_SRC_ROOT, "coverages"), path.join(packageRoot, "coverages"));
  copyDirectory(path.join(DIST_SRC_ROOT, "diagnostics"), path.join(packageRoot, "diagnostics"));
  copyDirectory(path.join(DIST_SRC_ROOT, "geoparquet"), path.join(packageRoot, "geoparquet"));
  copyDirectory(path.join(DIST_SRC_ROOT, "pmtiles"), path.join(packageRoot, "pmtiles"));
  copyDirectory(path.join(DIST_SRC_ROOT, "raster"), path.join(packageRoot, "raster"));
  copyDirectory(path.join(DIST_SRC_ROOT, "stac"), path.join(packageRoot, "stac"));
  copyDirectory(path.join(DIST_SRC_ROOT, "zarr"), path.join(packageRoot, "zarr"));
  copyDirectory(path.join(DIST_SRC_ROOT, "core"), path.join(packageRoot, "core"));
  copyDirectory(path.join(DIST_SRC_ROOT, "kernel"), path.join(packageRoot, "kernel"));
  copyDirectory(path.join(DIST_SRC_ROOT, "analytics"), path.join(packageRoot, "analytics"));
  copyDirectory(path.join(DIST_SRC_ROOT, "deckgl"), path.join(packageRoot, "deckgl"));
  copyDirectory(path.join(DIST_SRC_ROOT, "kepler"), path.join(packageRoot, "kepler"));
  copyDirectory(path.join(DIST_SRC_ROOT, "scenes"), path.join(packageRoot, "scenes"));
  copyDirectory(path.join(DIST_SRC_ROOT, "agent-tools"), path.join(packageRoot, "agent-tools"));
  copyDirectory(path.join(DIST_SRC_ROOT, "agent-safety"), path.join(packageRoot, "agent-safety"));
  copyDirectory(path.join(DIST_SRC_ROOT, "nl-map-control"), path.join(packageRoot, "nl-map-control"));
  copyDirectory(path.join(DIST_SRC_ROOT, "studio-agent"), path.join(packageRoot, "studio-agent"));
  copyDirectory(path.join(DIST_SRC_ROOT, "client-compat"), path.join(packageRoot, "client-compat"));
  copyDirectory(path.join(DIST_SRC_ROOT, "portal"), path.join(packageRoot, "portal"));
  // geometry-engine.js imports ../geometry/index.js, and feature-layer.js imports
  // ../widget-capabilities.js. The SDK entry does not load either module, so
  // turf stays a dependency of the packages whose entry does.
  copyDirectory(path.join(DIST_SRC_ROOT, "geometry"), path.join(packageRoot, "geometry"));
  copyEmittedModule(packageRoot, "widget-capabilities");
  copyEmittedModule(packageRoot, "grpc-web");
  copyEmittedModule(packageRoot, "studio/capability-manifest");
  copyEmittedModule(packageRoot, "export/abort");
  copyEmittedModule(packageRoot, "admin/zarr-stores");
  copyEmittedModule(packageRoot, "control-plane/admin-client");
  copyEmittedModule(packageRoot, "control-plane/generated/admin-operations");
  copyEmittedModule(packageRoot, "control-plane/generated/admin-api");
  copyFile(
    path.join(PROJECT_ROOT, "config", "raster-source-registry.v1.json"),
    path.join(packageRoot, "config", "raster-source-registry.v1.json"),
  );
  const sdkRasterRegistryPath = path.join(packageRoot, "raster", "source-registry.js");
  if (fs.existsSync(sdkRasterRegistryPath)) {
    fs.writeFileSync(
      sdkRasterRegistryPath,
      fs
        .readFileSync(sdkRasterRegistryPath, "utf8")
        .replaceAll("../../config/raster-source-registry.v1.json", "../config/raster-source-registry.v1.json"),
    );
  }
  // Offline declarations type-import this module. Its implementation stays on
  // @honua/app-platform; the type module only imports contract/types.js.
  copyEmittedModule(packageRoot, "replica-sync/types");
  copyDirectory(path.join(DIST_SRC_ROOT, "expr"), path.join(packageRoot, "expr"));
  copyDirectory(path.join(DIST_SRC_ROOT, "exploration"), path.join(packageRoot, "exploration"));
  copyDirectory(path.join(DIST_SRC_ROOT, "filter-registry"), path.join(packageRoot, "filter-registry"));
  copyDirectory(path.join(DIST_SRC_ROOT, "geocoding"), path.join(packageRoot, "geocoding"));
  copyDirectory(path.join(DIST_SRC_ROOT, "routing"), path.join(packageRoot, "routing"));
  copyDirectory(path.join(DIST_SRC_ROOT, "gen"), path.join(packageRoot, "gen"));
  copyDirectory(path.join(DIST_SRC_ROOT, "interactions"), path.join(packageRoot, "interactions"));
  copyDirectory(path.join(DIST_SRC_ROOT, "map"), path.join(packageRoot, "map"));
  copyDirectory(path.join(DIST_SRC_ROOT, "plugin"), path.join(packageRoot, "plugin"));
  copyDirectory(path.join(DIST_SRC_ROOT, "offline"), path.join(packageRoot, "offline"));
  // The production map adapter executes accepted plans and its emitted .d.ts
  // references the planner contract, so keep this dependency closure intact.
  copyDirectory(path.join(DIST_SRC_ROOT, "query-planner"), path.join(packageRoot, "query-planner"));
  copyDirectory(path.join(DIST_SRC_ROOT, "realtime"), path.join(packageRoot, "realtime"));
  copyDirectory(path.join(DIST_SRC_ROOT, "runtime"), path.join(packageRoot, "runtime"));
  copyDirectory(path.join(DIST_SRC_ROOT, "style"), path.join(packageRoot, "style"));
  copyDirectory(path.join(DIST_SRC_ROOT, "webmap"), path.join(packageRoot, "webmap"));
  copyFile(path.join(DIST_SRC_ROOT, "connect-schema.js"), path.join(packageRoot, "connect-schema.js"));
  copyFile(path.join(DIST_SRC_ROOT, "connect-schema.d.ts"), path.join(packageRoot, "connect-schema.d.ts"));
  copyFile(path.join(DIST_SRC_ROOT, "connect-geoservices.js"), path.join(packageRoot, "connect-geoservices.js"));
  copyFile(path.join(DIST_SRC_ROOT, "connect-geoservices.d.ts"), path.join(packageRoot, "connect-geoservices.d.ts"));
  for (const moduleName of ["geoservices-discovery", "geoservices-endpoint", "geoservices-metadata"]) {
    copyFile(path.join(DIST_SRC_ROOT, `${moduleName}.js`), path.join(packageRoot, `${moduleName}.js`));
    copyFile(path.join(DIST_SRC_ROOT, `${moduleName}.d.ts`), path.join(packageRoot, `${moduleName}.d.ts`));
  }
  copyFile(path.join(DIST_SRC_ROOT, "connect-raster-evidence.js"), path.join(packageRoot, "connect-raster-evidence.js"));
  copyFile(
    path.join(DIST_SRC_ROOT, "connect-raster-evidence.d.ts"),
    path.join(packageRoot, "connect-raster-evidence.d.ts"),
  );
  copyFile(path.join(DIST_SRC_ROOT, "connect-url-safety.js"), path.join(packageRoot, "connect-url-safety.js"));
  copyFile(path.join(DIST_SRC_ROOT, "connect-url-safety.d.ts"), path.join(packageRoot, "connect-url-safety.d.ts"));
  copyFile(path.join(DIST_SRC_ROOT, "connect-wfs.js"), path.join(packageRoot, "connect-wfs.js"));
  copyFile(path.join(DIST_SRC_ROOT, "connect-wfs.d.ts"), path.join(packageRoot, "connect-wfs.d.ts"));
  copyFile(path.join(DIST_SRC_ROOT, "connect-wms-wmts.js"), path.join(packageRoot, "connect-wms-wmts.js"));
  copyFile(path.join(DIST_SRC_ROOT, "connect-wms-wmts.d.ts"), path.join(packageRoot, "connect-wms-wmts.d.ts"));
  copyFile(path.join(DIST_SRC_ROOT, "connect-odata.js"), path.join(packageRoot, "connect-odata.js"));
  copyFile(path.join(DIST_SRC_ROOT, "connect-odata.d.ts"), path.join(packageRoot, "connect-odata.d.ts"));
  copyFile(path.join(DIST_SRC_ROOT, "connect-geoparquet.js"), path.join(packageRoot, "connect-geoparquet.js"));
  copyFile(path.join(DIST_SRC_ROOT, "connect-geoparquet.d.ts"), path.join(packageRoot, "connect-geoparquet.d.ts"));
  copyFile(path.join(DIST_SRC_ROOT, "connect-pmtiles.js"), path.join(packageRoot, "connect-pmtiles.js"));
  copyFile(path.join(DIST_SRC_ROOT, "connect-pmtiles.d.ts"), path.join(packageRoot, "connect-pmtiles.d.ts"));
  for (const moduleName of [
    "connect-builtin-executors",
    "connect-builtin-loaders",
    "connect-cache-data",
    "connect-constants",
    "connect-grpc-schema",
    "connect-loaders",
    "connect-ogc-features",
    "connect-ogc-vector-template",
    "connect-endpoint",
    "connect-pmtiles-cache-validation",
    "connect-pmtiles-inspection",
    "connect-stac",
    "connect-transport",
  ]) {
    copyFile(path.join(DIST_SRC_ROOT, `${moduleName}.js`), path.join(packageRoot, `${moduleName}.js`));
    copyFile(path.join(DIST_SRC_ROOT, `${moduleName}.d.ts`), path.join(packageRoot, `${moduleName}.d.ts`));
  }
  copyFile(path.join(DIST_SRC_ROOT, "connect-grpc.js"), path.join(packageRoot, "connect-grpc.js"));
  copyFile(path.join(DIST_SRC_ROOT, "connect-grpc.d.ts"), path.join(packageRoot, "connect-grpc.d.ts"));
  copyFile(path.join(DIST_SRC_ROOT, "connect-stac-static.js"), path.join(packageRoot, "connect-stac-static.js"));
  copyFile(path.join(DIST_SRC_ROOT, "connect-stac-static.d.ts"), path.join(packageRoot, "connect-stac-static.d.ts"));
  copyFile(path.join(DIST_SRC_ROOT, "connect-ogc.js"), path.join(packageRoot, "connect-ogc.js"));
  copyFile(path.join(DIST_SRC_ROOT, "connect-ogc.d.ts"), path.join(packageRoot, "connect-ogc.d.ts"));
  copyFile(path.join(DIST_SRC_ROOT, "connect.js"), path.join(packageRoot, "connect.js"));
  copyFile(path.join(DIST_SRC_ROOT, "connect.d.ts"), path.join(packageRoot, "connect.d.ts"));
  copyFile(path.join(DIST_SRC_ROOT, "source-schema.js"), path.join(packageRoot, "source-schema.js"));
  copyFile(path.join(DIST_SRC_ROOT, "source-schema.d.ts"), path.join(packageRoot, "source-schema.d.ts"));
  copyFile(
    path.join(DIST_SRC_ROOT, "source-schema-connect-projection.js"),
    path.join(packageRoot, "source-schema-connect-projection.js"),
  );
  copyFile(
    path.join(DIST_SRC_ROOT, "source-schema-connect-projection.d.ts"),
    path.join(packageRoot, "source-schema-connect-projection.d.ts"),
  );
  copyFile(path.join(DIST_SRC_ROOT, "source-capabilities.js"), path.join(packageRoot, "source-capabilities.js"));
  copyFile(path.join(DIST_SRC_ROOT, "source-capabilities.d.ts"), path.join(packageRoot, "source-capabilities.d.ts"));
  copyFile(
    path.join(DIST_SRC_ROOT, "source-capability-discovery.js"),
    path.join(packageRoot, "source-capability-discovery.js"),
  );
  copyFile(
    path.join(DIST_SRC_ROOT, "source-capability-discovery.d.ts"),
    path.join(packageRoot, "source-capability-discovery.d.ts"),
  );
  for (const moduleName of [
    "source-capability-types",
    "source-capability-json",
    "source-capability-limits",
    "source-capability-registry",
    "source-capability-security",
    "source-capability-endpoint",
    "source-capability-discovery-endpoint",
    "source-capability-evidence",
    "source-capability-evaluation",
    // Protocol-default filter constraints that discovery attaches to the
    // `query` capability. Reached from source-capability-discovery, so the
    // packed package cannot resolve that entrypoint without it.
    "source-capability-filter-constraints",
    "source-capability-transport",
  ]) {
    copyFile(path.join(DIST_SRC_ROOT, `${moduleName}.js`), path.join(packageRoot, `${moduleName}.js`));
    copyFile(path.join(DIST_SRC_ROOT, `${moduleName}.d.ts`), path.join(packageRoot, `${moduleName}.d.ts`));
  }
  copyFile(path.join(DIST_SRC_ROOT, "index.js"), path.join(packageRoot, "index.js"));
  copyFile(path.join(DIST_SRC_ROOT, "index.d.ts"), path.join(packageRoot, "index.d.ts"));
  copyFile(path.join(DIST_SRC_ROOT, "honua.js"), path.join(packageRoot, "honua.js"));
  copyFile(path.join(DIST_SRC_ROOT, "honua.d.ts"), path.join(packageRoot, "honua.d.ts"));

  writePackageJson(packageRoot, {
    name: "@honua/sdk",
    description:
      "Core Honua GIS client for MapLibre — gRPC-Web, PMTiles, GeoParquet, and COG, plus typed queries for OGC API, GeoServices REST, STAC, WFS, WMS, and OData",
    keywords: packageKeywords(["grpc-web", "pmtiles", "geoparquet", "cog", "ogc-api", "geoservices", "stac", "wfs", "wms", "geocoding", "routing"]),
    main: "./index.js",
    types: "./index.d.ts",
    sideEffects: ["./grpc-web.js"],
    exports: {
      ".": {
        types: "./index.d.ts",
        default: "./index.js",
      },
      "./honua": {
        types: "./honua.d.ts",
        default: "./honua.js",
      },
      "./grpc-web": {
        types: "./grpc-web.d.ts",
        default: "./grpc-web.js",
      },
      "./auth": {
        types: "./core/auth/index.d.ts",
        default: "./core/auth/index.js",
      },
      "./contract": {
        types: "./contract/index.d.ts",
        default: "./contract/index.js",
      },
      "./cloud-native": {
        types: "./cloud-native/index.d.ts",
        default: "./cloud-native/index.js",
      },
      "./agent-tools": {
        types: "./agent-tools/index.d.ts",
        default: "./agent-tools/index.js",
      },
      "./geocoding": {
        types: "./geocoding/index.d.ts",
        default: "./geocoding/index.js",
      },
      "./routing": {
        types: "./routing/index.d.ts",
        default: "./routing/index.js",
      },
      "./realtime": {
        types: "./realtime/index.d.ts",
        default: "./realtime/index.js",
      },
      "./runtime": {
        types: "./runtime/index.d.ts",
        default: "./runtime/index.js",
      },
      "./map": {
        types: "./map/index.d.ts",
        default: "./map/index.js",
      },
      "./offline": {
        types: "./offline/index.d.ts",
        default: "./offline/index.js",
      },
      "./style": {
        types: "./style/index.d.ts",
        default: "./style/index.js",
      },
    },
    dependencies: {
      "@noble/post-quantum": rootPackageJson.dependencies["@noble/post-quantum"],
    },
    peerDependencies: {
      ...optionalRuntimePeerDependencies(OPTIONAL_CORE_RUNTIME_PEERS),
      "@deck.gl/layers": rootPackageJson.peerDependencies["@deck.gl/layers"],
      "@kepler.gl/actions": rootPackageJson.peerDependencies["@kepler.gl/actions"],
      "@kepler.gl/processors": rootPackageJson.peerDependencies["@kepler.gl/processors"],
      "@maplibre/maplibre-gl-style-spec": rootPackageJson.peerDependencies["@maplibre/maplibre-gl-style-spec"],
      "apache-arrow": rootPackageJson.peerDependencies["apache-arrow"],
      geotiff: rootPackageJson.peerDependencies.geotiff,
    },
    peerDependenciesMeta: {
      ...optionalRuntimePeerDependenciesMeta(OPTIONAL_CORE_RUNTIME_PEERS),
      "@deck.gl/layers": { optional: true },
      "@kepler.gl/actions": { optional: true },
      "@kepler.gl/processors": { optional: true },
      "@maplibre/maplibre-gl-style-spec": { optional: true },
      "apache-arrow": { optional: true },
      geotiff: { optional: true },
    },
  });

  writeReadme(
    packageRoot,
    [
      "# @honua/sdk",
      "",
      "Core Honua JavaScript SDK client APIs.",
      "",
      "This package is generated from `@honua/sdk-js` build artifacts.",
    ].join("\n"),
  );
}

function createCompatPackage() {
  const packageRoot = path.join(OUTPUT_ROOT, "honua-sdk-client-compat");
  fs.mkdirSync(packageRoot, { recursive: true });

  copyDirectory(path.join(DIST_SRC_ROOT, "contract"), path.join(packageRoot, "contract"));
  copySourceCapabilityContractSupport(packageRoot);
  copyDirectory(path.join(DIST_SRC_ROOT, "core"), path.join(packageRoot, "core"));
  forwardCoreClientToSdkPeer(packageRoot);
  copyDirectory(path.join(DIST_SRC_ROOT, "client-compat"), path.join(packageRoot, "client-compat"));
  copyDirectory(path.join(DIST_SRC_ROOT, "portal"), path.join(packageRoot, "portal"));
  copyDirectory(path.join(DIST_SRC_ROOT, "gen"), path.join(packageRoot, "gen"));
  // The geometryEngine compat shim (client-compat/geometry-engine.js) imports the
  // geometry package, so the compat tarball ships it and pulls turf/proj4.
  copyDirectory(path.join(DIST_SRC_ROOT, "geometry"), path.join(packageRoot, "geometry"));
  // LocatorCompat (client-compat/locator.js) rides on the provider-pluggable
  // geocoding contract, so the compat tarball ships it and the BYO-endpoint
  // adapters callers configure it with (issue #956).
  copyDirectory(path.join(DIST_SRC_ROOT, "geocoding"), path.join(packageRoot, "geocoding"));
  copyDirectory(path.join(DIST_SRC_ROOT, "expr"), path.join(packageRoot, "expr"));
  // client-compat/renderer-objects.js projects compat renderers through the
  // first-class renderer objects (webmap/convert-renderer.js -> style/renderers.js),
  // so the compat tarball ships both directories (issue #497).
  copyDirectory(path.join(DIST_SRC_ROOT, "webmap"), path.join(packageRoot, "webmap"));
  copyDirectory(path.join(DIST_SRC_ROOT, "style"), path.join(packageRoot, "style"));
  // client-compat/feature-layer.js and feature-form.js import ../widget-capabilities.js.
  // That module sits beside client-compat/ in dist/src, so the tarball has to ship it.
  copyFile(path.join(DIST_SRC_ROOT, "widget-capabilities.js"), path.join(packageRoot, "widget-capabilities.js"));
  copyFile(path.join(DIST_SRC_ROOT, "widget-capabilities.d.ts"), path.join(packageRoot, "widget-capabilities.d.ts"));
  copyEmittedModule(packageRoot, "map/maplibre-target");
  copyContractRuntimeClosure(packageRoot);
  copyFile(path.join(DIST_SRC_ROOT, "client-compat-entry.js"), path.join(packageRoot, "index.js"));
  copyFile(path.join(DIST_SRC_ROOT, "client-compat-entry.d.ts"), path.join(packageRoot, "index.d.ts"));

  writePackageJson(packageRoot, {
    name: "@honua/sdk-client-compat",
    description: "Compatibility layer for migrating web mapping applications to Honua and MapLibre",
    keywords: packageKeywords(["web-mapping", "gis-migration", "compatibility"]),
    main: "./index.js",
    types: "./index.d.ts",
    sideEffects: false,
    exports: {
      ".": {
        types: "./index.d.ts",
        default: "./index.js",
      },
    },
    dependencies: geometryRuntimeDependencies(),
    peerDependencies: {
      "@honua/sdk": version,
      ...optionalRuntimePeerDependencies(OPTIONAL_CORE_RUNTIME_PEERS),
      // MapView's loader is a literal dynamic import. Declaring the renderer
      // optional lets a REST Vite build omit it; installing it still bundles it.
      "maplibre-gl": rootPackageJson.peerDependencies["maplibre-gl"],
    },
    peerDependenciesMeta: {
      ...optionalRuntimePeerDependenciesMeta(OPTIONAL_CORE_RUNTIME_PEERS),
      "maplibre-gl": { optional: true },
    },
  });

  writeReadme(
    packageRoot,
    [
      "# @honua/sdk-client-compat",
      "",
      "Compatibility bridge APIs for migrating web mapping applications to Honua.",
      "",
      "`maplibre-gl` is an optional peer used when a compat map view is mounted.",
      "",
      "This package is generated from `@honua/sdk-js` build artifacts.",
    ].join("\n"),
  );
}

function createGeometryPackage() {
  const packageRoot = path.join(OUTPUT_ROOT, "honua-geometry");
  fs.mkdirSync(packageRoot, { recursive: true });

  // Runtime graph: geometry/*.js + core/geoservices-geojson.js (its type imports are
  // erased). contract/expr/core are copied so the shipped .d.ts references
  // resolve; only geometry + the GeoServices conversion module load at runtime.
  copyDirectory(path.join(DIST_SRC_ROOT, "geometry"), path.join(packageRoot, "geometry"));
  copyDirectory(path.join(DIST_SRC_ROOT, "core"), path.join(packageRoot, "core"));
  forwardCoreClientToSdkPeer(packageRoot);
  copyDirectory(path.join(DIST_SRC_ROOT, "contract"), path.join(packageRoot, "contract"));
  copySourceCapabilityContractSupport(packageRoot);
  copyDirectory(path.join(DIST_SRC_ROOT, "expr"), path.join(packageRoot, "expr"));
  copyDirectory(path.join(DIST_SRC_ROOT, "gen"), path.join(packageRoot, "gen"));
  copyContractRuntimeClosure(packageRoot);

  writePackageJson(packageRoot, {
    name: "@honua/geometry",
    description: "Curated turf/proj4 client-side geometry operations for the Honua SDK",
    keywords: packageKeywords(["geometry", "turf", "proj4", "buffer", "reprojection"]),
    main: "./geometry/index.js",
    types: "./geometry/index.d.ts",
    exports: {
      ".": {
        types: "./geometry/index.d.ts",
        default: "./geometry/index.js",
      },
    },
    dependencies: geometryRuntimeDependencies(),
    peerDependencies: {
      "@honua/sdk": version,
    },
  });

  writeReadme(
    packageRoot,
    [
      "# @honua/geometry",
      "",
      "Curated, tree-shakeable client-side geometry operations (buffer, area,",
      "length, simplify, boolean predicates, union/intersect/difference,",
      "reprojection) wrapping the individual `@turf/*` packages and `proj4`,",
      "typed against the Honua SDK GeoJSON contract.",
      "",
      "This package is generated from `@honua/sdk-js` build artifacts.",
    ].join("\n"),
  );
}

function createReactPackage() {
  const packageRoot = path.join(OUTPUT_ROOT, "honua-react");
  fs.mkdirSync(packageRoot, { recursive: true });

  // Ship only React-owned modules plus the tiny dependency-free paint helper.
  // Core SDK surfaces resolve through the required `@honua/sdk` peer instead
  // of duplicating 22 `dist/src/*` directories inside `@honua/react`.
  for (const directory of ["react", "app-controller", "coordinates"]) {
    copyDirectory(path.join(DIST_SRC_ROOT, directory), path.join(packageRoot, directory));
  }
  copyEmittedModule(packageRoot, "map/default-paint");
  forwardReactImportsToSdkPeer(packageRoot);

  writePackageJson(packageRoot, {
    name: "@honua/react",
    description: "React bindings for the Honua SDK: provider, hooks, and map components",
    keywords: packageKeywords(["react", "hooks", "map", "ogc-api", "geocoding"]),
    main: "./react/index.js",
    types: "./react/index.d.ts",
    exports: {
      ".": {
        types: "./react/index.d.ts",
        default: "./react/index.js",
      },
    },
    peerDependencies: {
      "@honua/sdk": version,
      ...optionalRuntimePeerDependencies(OPTIONAL_GRPC_RUNTIME_PEERS),
      "@maplibre/maplibre-gl-style-spec": rootPackageJson.peerDependencies["@maplibre/maplibre-gl-style-spec"],
      react: rootPackageJson.peerDependencies.react,
      "react-dom": rootPackageJson.peerDependencies["react-dom"],
      "maplibre-gl": rootPackageJson.peerDependencies["maplibre-gl"],
    },
    peerDependenciesMeta: {
      ...optionalRuntimePeerDependenciesMeta(OPTIONAL_GRPC_RUNTIME_PEERS),
      "@maplibre/maplibre-gl-style-spec": { optional: true },
      react: { optional: true },
      "react-dom": { optional: true },
      "maplibre-gl": { optional: true },
    },
  });

  writeReadme(
    packageRoot,
    [
      "# @honua/react",
      "",
      "Idiomatic React bindings for the Honua SDK — `HonuaProvider`, hooks",
      "(`useDataset`, `useQuery`, `useCapabilities`, ...), and map components",
      "(`HonuaMap`, `HonuaLayer`, `HonuaPopup`).",
      "",
      "`react` / `react-dom` are optional peer dependencies.",
      "",
      "This package is generated from `@honua/sdk-js` build artifacts.",
    ].join("\n"),
  );
}

function createAppPlatformPackage() {
  const packageRoot = path.join(OUTPUT_ROOT, "honua-app-platform");
  fs.mkdirSync(packageRoot, { recursive: true });

  // Application-platform surfaces evicted from the stable SDK in the 1.0 scope
  // split (docs/decisions/scope-split-and-1.0.md). Self-contained, mirroring the
  // client-compat / migration / react split targets: the app-platform entrypoints
  // plus their downward stable-tier closure are copied so the package resolves
  // without a separate `@honua/sdk-js` install.
  const movedSubpaths = publicSurface.appPlatformSubpaths.map(subpathName);
  const appPlatformDirectories = [...new Set(movedSubpaths.map((subpath) => subpath.split("/")[0]))];
  const stableClosureDirectories = [
    // `web-components/indicator.js` watches the statistic an exploration
    // context binds it to through the analytics statistics watch.
    "analytics",
    "contract",
    "core",
    "client-compat",
    "deckgl",
    "exploration",
    "expr",
    "filter-registry",
    "gen",
    "geocoding",
    // `web-components/measurement.js` (the survival-tier measurement widget,
    // issue #493) computes distance/area through the public geometry ops, so
    // the geometry closure — and its turf/proj4 runtime deps below — ships
    // with the app platform (this also completes the client-compat
    // geometry-engine closure copied above).
    "geometry",
    "interactions",
    "kepler",
    "map",
    "plugin",
    "query-planner",
    // The planner barrel imports columnar. Web-component declarations import
    // offline/edit-queue.js, and the columnar batch cache imports the offline
    // digest modules in that same directory.
    "columnar",
    // `web-components/coordinate-conversion.js` converts with the dependency-free core.
    "coordinates",
    "offline",
    "portal",
    "realtime",
    // `web-components/nearby.js` solves routes and travel-time areas through
    // the routing provider contract.
    "routing",
    "runtime",
    "scenes",
    "style",
    "webmap",
  ];
  for (const directory of [...appPlatformDirectories, ...stableClosureDirectories]) {
    copyDirectory(path.join(DIST_SRC_ROOT, directory), path.join(packageRoot, directory));
  }
  forwardCoreClientToSdkPeer(packageRoot);
  // Scene imagery applies the same credential-name classifier as discovery so
  // the app-platform package must carry this internal stable-tier dependency.
  copyFile(path.join(DIST_SRC_ROOT, "connect-url-safety.js"), path.join(packageRoot, "connect-url-safety.js"));
  copyFile(path.join(DIST_SRC_ROOT, "connect-url-safety.d.ts"), path.join(packageRoot, "connect-url-safety.d.ts"));
  // web-components/elements.js and client-compat/feature-layer.js import
  // ../widget-capabilities.js, which lives beside those directories in dist/src.
  copyFile(path.join(DIST_SRC_ROOT, "widget-capabilities.js"), path.join(packageRoot, "widget-capabilities.js"));
  copyFile(path.join(DIST_SRC_ROOT, "widget-capabilities.d.ts"), path.join(packageRoot, "widget-capabilities.d.ts"));
  // runtime/maplibre-renderer.d.ts type-imports this module. The rest of kernel
  // imports connect.js, which this package does not ship.
  copyEmittedModule(packageRoot, "kernel/renderer");
  copySourceCapabilityContractSupport(packageRoot);
  // Custom Elements Manifest for the web components this package registers
  // (issue #1419), advertised through the conventional `customElements` key so
  // IDEs, framework binding generators, and agent registries can find it.
  copyFile(
    path.join(PROJECT_ROOT, "config", "custom-elements.json"),
    path.join(packageRoot, "custom-elements.json"),
  );

  const subpathExport = (dir) => ({
    types: `./${dir}/index.d.ts`,
    default: `./${dir}/index.js`,
  });
  const appPlatformExports = Object.fromEntries(
    movedSubpaths.map((subpath) => [`./${subpath}`, subpathExport(subpath)]),
  );

  writePackageJson(packageRoot, {
    name: "@honua/app-platform",
    keywords: packageKeywords(["cesium", "webmap", "app-platform"]),
    description:
      "Honua application-platform surfaces: app-shell, workspace, scene, operator, studio, and hosted-product clients",
    main: "./app-workspace/index.js",
    types: "./app-workspace/index.d.ts",
    customElements: "./custom-elements.json",
    exports: {
      ".": subpathExport("app-workspace"),
      ...appPlatformExports,
      "./custom-elements.json": "./custom-elements.json",
    },
    dependencies: {
      ...geometryRuntimeDependencies(),
      // Static web-component imports must resolve in a clean consumer install.
      "terra-draw": rootPackageJson.devDependencies["terra-draw"],
      "terra-draw-maplibre-gl-adapter": rootPackageJson.devDependencies["terra-draw-maplibre-gl-adapter"],
      pmtiles: rootPackageJson.devDependencies.pmtiles,
    },
    peerDependencies: {
      "@honua/sdk": version,
      ...optionalRuntimePeerDependencies(OPTIONAL_CORE_RUNTIME_PEERS),
      "@maplibre/maplibre-gl-style-spec": rootPackageJson.peerDependencies["@maplibre/maplibre-gl-style-spec"],
      "maplibre-gl": rootPackageJson.peerDependencies["maplibre-gl"],
      cesium: rootPackageJson.peerDependencies.cesium,
    },
    peerDependenciesMeta: {
      ...optionalRuntimePeerDependenciesMeta(OPTIONAL_CORE_RUNTIME_PEERS),
      "@maplibre/maplibre-gl-style-spec": { optional: true },
      "maplibre-gl": { optional: true },
      cesium: { optional: true },
    },
  });

  writeReadme(
    packageRoot,
    [
      "# @honua/app-platform",
      "",
      "Honua application-platform surfaces extracted from `@honua/sdk-js` in the",
      "1.0 scope split: app-shell bootstrap, framework-neutral workspace and scene",
      "state, the app-builder studio/generated-app contracts, operator controllers,",
      "native UI controls / web components, and hosted-product clients",
      "(control-plane, collaboration, share, operate, replica-sync).",
      "",
      "`maplibre-gl` and `cesium` are optional peer dependencies.",
      "Drawing and PMTiles runtime dependencies are installed automatically.",
      "",
      "This package is generated from `@honua/sdk-js` build artifacts.",
    ].join("\n"),
  );
}

function optionalRuntimePeerDependencies(peers) {
  return Object.fromEntries(
    peers.map((name) => {
      const versionRange = rootPackageJson.peerDependencies?.[name];
      if (typeof versionRange !== "string" || versionRange.length === 0) {
        throw new Error(`root package is missing the optional runtime peer ${name}`);
      }
      if (rootPackageJson.peerDependenciesMeta?.[name]?.optional !== true) {
        throw new Error(`root package must mark the runtime peer ${name} optional`);
      }
      return [name, versionRange];
    }),
  );
}

function optionalRuntimePeerDependenciesMeta(peers) {
  return Object.fromEntries(peers.map((name) => [name, { optional: true }]));
}

function writePeerForwardingModule(packageRoot, relativeBase, contents) {
  for (const extension of [".js", ".d.ts"]) {
    const targetPath = path.join(packageRoot, `${relativeBase}${extension}`);
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    fs.writeFileSync(targetPath, contents, "utf8");
  }
}

function forwardReactImportsToSdkPeer(packageRoot) {
  const mappings = [
    ["core/client", 'export { HonuaClient, HONUA_MINIMUM_SUPPORTED_SERVER_VERSION } from "@honua/sdk";\n'],
    ["core/error-envelope", 'export { HonuaSdkError } from "@honua/sdk";\n'],
    ["core/types", 'export * from "@honua/sdk/honua";\n'],
    ["contract/index", 'export * from "@honua/sdk/contract";\n'],
    ["contract/types", 'export * from "@honua/sdk/contract";\n'],
    ["kernel/index", 'export * from "@honua/sdk";\n'],
    ["runtime/index", 'export * from "@honua/sdk/runtime";\n'],
    ["map/data-to-map-bridge", 'export * from "@honua/sdk/map";\n'],
    ["exploration/index", 'export * from "@honua/sdk/runtime";\n'],
    ["exploration/selection", 'export * from "@honua/sdk/runtime";\n'],
    ["exploration/types", 'export * from "@honua/sdk/runtime";\n'],
    ["interactions/feature-state", 'export * from "@honua/sdk/runtime";\n'],
    ["style/index", 'export * from "@honua/sdk/style";\n'],
    ["style/renderers", 'export * from "@honua/sdk/style";\n'],
  ];
  for (const [relativeBase, contents] of mappings) {
    writePeerForwardingModule(packageRoot, relativeBase, contents);
  }
}

function copySourceCapabilityContractSupport(packageRoot) {
  // Companion packages declare the exact `@honua/sdk` peer. Keep only the
  // data-only types locally and forward `contract/index` + `contract/source`
  // to `@honua/sdk/contract` so capability-profile WeakMap identity stays
  // single-instance inside `@honua/sdk` without exposing an `./internal/*`
  // subpath export.
  copyFile(path.join(DIST_SRC_ROOT, "source-capability-types.js"), path.join(packageRoot, "source-capability-types.js"));
  copyFile(
    path.join(DIST_SRC_ROOT, "source-capability-types.d.ts"),
    path.join(packageRoot, "source-capability-types.d.ts"),
  );
  const forwardingModule = 'export * from "@honua/sdk/contract";\n';
  writePeerForwardingModule(packageRoot, "contract/index", forwardingModule);
  writePeerForwardingModule(packageRoot, "contract/source", forwardingModule);
  fs.rmSync(path.join(packageRoot, "contract", "source-capability-support.js"), { force: true });
  fs.rmSync(path.join(packageRoot, "contract", "source-capability-support.d.ts"), { force: true });
  fs.rmSync(path.join(packageRoot, "contract", "sources"), { recursive: true, force: true });
}

// Companion packages import their exact `@honua/sdk` peer. Inside the repository
// the root node_modules holds an older published `@honua/sdk` (a dev tool's
// dependency), which Node would find first from dist/packages/*. A forwarding
// package at dist/packages/node_modules/@honua/sdk resolves the bare specifier to
// the sibling build instead, keeping one module instance per class. npm pack
// never reads this directory, and the forwarder is not a split package, so it
// takes its name from the SDK manifest rather than declaring one.
function linkSiblingSdkPeer() {
  const forwarderRoot = path.join(OUTPUT_ROOT, "node_modules", "@honua", "sdk");
  const sdkFromForwarder = "../../../honua-sdk";
  fs.mkdirSync(forwarderRoot, { recursive: true });
  const sdkManifestPath = path.join(forwarderRoot, sdkFromForwarder, "package.json");
  const sdkManifest = JSON.parse(fs.readFileSync(sdkManifestPath, "utf8"));
  const toSdk = (target) => `${sdkFromForwarder}/${path.posix.normalize(target)}`;
  const exportsMap = {};
  for (const [index, [subpath, targets]] of Object.entries(sdkManifest.exports).entries()) {
    fs.writeFileSync(path.join(forwarderRoot, `entry-${index}.js`), `export * from "${toSdk(targets.default)}";\n`);
    fs.writeFileSync(path.join(forwarderRoot, `entry-${index}.d.ts`), `export * from "${toSdk(targets.types)}";\n`);
    exportsMap[subpath] = { types: `./entry-${index}.d.ts`, default: `./entry-${index}.js` };
  }
  const forwarderManifest = {
    name: sdkManifest.name,
    version: sdkManifest.version,
    private: true,
    type: "module",
    exports: exportsMap,
  };
  fs.writeFileSync(path.join(forwarderRoot, "package.json"), `${JSON.stringify(forwarderManifest, null, 2)}\n`);
}

function forwardCoreClientToSdkPeer(packageRoot) {
  // Companion packages declare the exact `@honua/sdk` peer. Re-exporting
  // `HonuaClient` and public error classes from that peer keeps one nominal
  // class declaration and `instanceof` identity across `@honua/sdk`,
  // `@honua/app-platform`, `@honua/react`, `@honua/sdk-client-compat`, and
  // `@honua/geometry`.
  const forwardingModule =
    'export { HonuaClient, HONUA_MINIMUM_SUPPORTED_SERVER_VERSION } from "@honua/sdk";\n';
  writePeerForwardingModule(packageRoot, "core/client", forwardingModule);
  removeEmittedModule(packageRoot, "core/client-facades");
  forwardCoreErrorsToSdkPeer(packageRoot);
}

// Only the forwarded `HonuaClient` imported this module, so it would ship
// dangling relative imports.
function removeEmittedModule(packageRoot, relativeBase) {
  for (const extension of [".js", ".js.map", ".d.ts", ".d.ts.map"]) {
    fs.rmSync(path.join(packageRoot, `${relativeBase}${extension}`), { force: true });
  }
}

function forwardCoreErrorsToSdkPeer(packageRoot) {
  const coreDir = path.join(packageRoot, "core");
  for (const [base, localBase, peerExports] of [
    [
      "error-envelope",
      "error-envelope-local",
      [
        'export { HONUA_ERROR_KIND, HonuaSdkError, isHonuaErrorCode, sanitizeHonuaErrorContext, serializeHonuaError } from "@honua/sdk";',
        'export { isHonuaSdkError, mergeHonuaErrorContext, isRetryableNetworkOrTimeoutHonuaError } from "./error-envelope-local.js";',
      ].join("\n") + "\n",
    ],
    [
      "errors",
      "errors-local",
      [
        'export { HonuaAbortError, HonuaAuthError, HonuaCapabilityNotSupportedError, HonuaDiscoveryError, HonuaGeometryError, HonuaGrpcError, HonuaHttpError, HonuaNetworkError, HonuaRateLimitError, HonuaTimeoutError, isHonuaError } from "@honua/sdk";',
        'export { HonuaExplorationContextError, HonuaWfsExceptionError, createHttpAuthError, parseExplicitHttpRetryable } from "./errors-local.js";',
      ].join("\n") + "\n",
    ],
  ]) {
    const jsPath = path.join(coreDir, `${base}.js`);
    if (!fs.existsSync(jsPath)) continue;
    fs.renameSync(jsPath, path.join(coreDir, `${localBase}.js`));
    fs.writeFileSync(jsPath, peerExports, "utf8");
    const dtsPath = path.join(coreDir, `${base}.d.ts`);
    if (fs.existsSync(dtsPath)) {
      fs.renameSync(dtsPath, path.join(coreDir, `${localBase}.d.ts`));
      fs.writeFileSync(dtsPath, `export * from "./${localBase}.js";\n`, "utf8");
    }
  }
}

function writePackageJson(packageRoot, overrides) {
  const packageJson = {
    name: overrides.name,
    version,
    description: overrides.description,
    keywords: overrides.keywords,
    license: rootPackageJson.license,
    // npm provenance (trusted publishing) rejects tarballs whose
    // repository.url does not match the repo the attestation names.
    repository: rootPackageJson.repository,
    type: "module",
    main: overrides.main,
    types: overrides.types,
    customElements: overrides.customElements,
    exports: overrides.exports,
    bin: overrides.bin,
    dependencies: overrides.dependencies,
    peerDependencies: overrides.peerDependencies,
    peerDependenciesMeta: overrides.peerDependenciesMeta,
    sideEffects: overrides.sideEffects,
    engines: publishedEngines,
  };

  if (packageJson.dependencies?.["@duckdb/node-api"] || packageJson.peerDependencies?.["@duckdb/node-api"]) {
    throw new Error("Native GeoParquet belongs only to the canonical SDK Node entrypoint");
  }

  fs.writeFileSync(
    path.join(packageRoot, "package.json"),
    `${JSON.stringify(packageJson, null, 2)}\n`,
    "utf8",
  );

  // Ship the repository LICENSE alongside each published package so the
  // distributed Apache-2.0 artifacts carry both the `license` field and the
  // license text.
  copyFile(ROOT_LICENSE_PATH, path.join(packageRoot, "LICENSE"));
}

function writeReadme(packageRoot, contents) {
  fs.writeFileSync(path.join(packageRoot, "README.md"), `${contents}\n`, "utf8");
}

function copyFile(sourcePath, destinationPath) {
  fs.mkdirSync(path.dirname(destinationPath), { recursive: true });
  fs.copyFileSync(sourcePath, destinationPath);
}

function copyEmittedModule(packageRoot, moduleName) {
  for (const extension of [".js", ".d.ts"]) {
    copyFile(
      path.join(DIST_SRC_ROOT, `${moduleName}${extension}`),
      path.join(packageRoot, `${moduleName}${extension}`),
    );
  }
}

function copyColumnarRuntimeClosure(packageRoot) {
  // The planner barrel value-imports columnar, and the batch cache imports
  // connect-url-safety plus the offline digest, quota, and types modules.
  copyDirectory(path.join(DIST_SRC_ROOT, "columnar"), path.join(packageRoot, "columnar"));
  copyEmittedModule(packageRoot, "connect-url-safety");
  for (const moduleName of ["offline/digest", "offline/quota", "offline/types"]) {
    copyEmittedModule(packageRoot, moduleName);
  }
}

function copyContractRuntimeClosure(packageRoot) {
  // contract/source.js value-imports the query planner.
  copyDirectory(path.join(DIST_SRC_ROOT, "query-planner"), path.join(packageRoot, "query-planner"));
  copyColumnarRuntimeClosure(packageRoot);
}

function copyCogRuntimeClosure(packageRoot) {
  copyDirectory(path.join(DIST_SRC_ROOT, "cog"), path.join(packageRoot, "cog"));
  copyEmittedModule(packageRoot, "raster/budget-error");
  copyEmittedModule(packageRoot, "raster/ows-exception");
}

function copyDirectory(sourceDirectory, destinationDirectory) {
  fs.cpSync(sourceDirectory, destinationDirectory, { recursive: true });
}
