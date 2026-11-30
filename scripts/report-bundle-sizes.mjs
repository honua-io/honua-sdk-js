#!/usr/bin/env node

/**
 * Per-entrypoint bundle-size report + budget gate (issue #350).
 *
 * Builds each public entrypoint from the `dist/` output the way a real consumer
 * would (esbuild --bundle --minify, target es2020, runtime peers external —
 * matching `scripts/build-browser-bundle.mjs`), records the minified and
 * gzipped byte sizes, and compares them to the ceilings in `bundle-budgets.json`.
 *
 * Modes:
 *   - `report:bundle-sizes` (default): refresh `docs/bundle-sizes.md` with the
 *     current measured table (date + commit), resync the README excerpt from
 *     it, then enforce budgets.
 *   - `verify:bundle-budgets` (`--check`): enforce budgets and fail if the
 *     README excerpt drifted from the committed doc; never writes files. This
 *     is the CI gate.
 *   - `--sync-readme`: splice the README excerpt from the committed
 *     `docs/bundle-sizes.md` without rebuilding or re-measuring.
 *
 * Either mode exits non-zero when any entry exceeds its budget, printing a
 * per-entry delta table so the failure is actionable.
 *
 * Prerequisites (CI and local both do this): `npm run build` then
 * `npm run build:browser` so `dist/src/**` and `dist/browser/**` exist.
 *
 * Runs with: `npm run report:bundle-sizes` / `npm run verify:bundle-budgets`.
 */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { gzipSync } from "node:zlib";
import * as esbuild from "esbuild";
import { build as viteBuild } from "vite";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(SCRIPT_DIR, "..");
const BUDGETS_FILE = path.join(PROJECT_ROOT, "bundle-budgets.json");
const DOCS_FILE = path.join(PROJECT_ROOT, "docs", "bundle-sizes.md");
const README_FILE = path.join(PROJECT_ROOT, "README.md");
const README_START = "<!-- bundle-sizes:readme:start -->";
const README_END = "<!-- bundle-sizes:readme:end -->";

/**
 * Rows excerpted into README.md between the bundle-sizes:readme markers,
 * as [docs/bundle-sizes.md first-column label, README display label].
 * The excerpt is parsed from the committed generated doc — never hand-typed —
 * so the README cannot disagree with the table it links to.
 */
const README_EXCERPT = [
  ["`/expr`", "`@honua/sdk-js/expr`"],
  ["`/geocoding`", "`@honua/sdk-js/geocoding`"],
  ["`/webmap`", "`@honua/sdk-js/webmap`"],
  ["`/style`", "`@honua/sdk-js/style`"],
  ["`/map`", "`@honua/sdk-js/map`"],
  ["`.` (root)", "`@honua/sdk-js` (root)"],
  ["tree-shake guard (`{ HonuaClient }` only)", "`{ HonuaClient }` from the root (tree-shake guard)"],
  ["tree-shake guard (`{ connect }` from root, source-schema runtime excluded)", "`{ connect }` from the root (tree-shake guard)"],
  [
    "tree-shake guard (`{ createHonua }` managed discovery + accepted-plan facade)",
    "`{ createHonua }` from the root (tree-shake guard)",
  ],
];
const ROOT_DOC_LABEL = "`.` (root)";
const CONNECT_GUARD_DOC_LABEL = "tree-shake guard (`{ connect }` from root, source-schema runtime excluded)";
const CREATE_HONUA_GUARD_DOC_LABEL = "tree-shake guard (`{ createHonua }` managed discovery + accepted-plan facade)";

/**
 * Runtime peers consumers provide themselves. Kept external so measurements
 * match `scripts/build-browser-bundle.mjs` and real consumer builds, instead of
 * inlining multi-megabyte map/protobuf runtimes.
 */
const EXTERNAL = [
  "maplibre-gl",
  "@maplibre/maplibre-gl-style-spec",
  "cesium",
  "pmtiles",
  "@bufbuild/protobuf",
  "@connectrpc/connect",
  "@connectrpc/connect-web",
  "@duckdb/duckdb-wasm",
  "@deck.gl/layers",
  "apache-arrow",
  "hyparquet",
  "fzstd",
  "terra-draw",
  "terra-draw-maplibre-gl-adapter",
];

const SHARED_ESBUILD_OPTIONS = {
  bundle: true,
  minify: true,
  platform: "browser",
  target: ["es2020"],
  external: EXTERNAL,
  legalComments: "none",
  write: false,
};

/**
 * Static inputs the app-platform component kits must never retain (issue #683
 * NFR-001). Renderers, document/image encoders, and localization frameworks all
 * belong on the application side of the export-adapter seam; a test-only peer in
 * a shipped component bundle is always a packaging mistake.
 */
const COMPONENT_KIT_FORBIDDEN_INPUTS = [
  "node_modules/maplibre-gl/",
  "node_modules/cesium/",
  "node_modules/@deck.gl/",
  "node_modules/geotiff/",
  "node_modules/jspdf/",
  "node_modules/pdfkit/",
  "node_modules/html2canvas/",
  "node_modules/canvas/",
  "node_modules/i18next/",
  "node_modules/intl-messageformat/",
  "node_modules/@formatjs/",
  "node_modules/vitest/",
  "node_modules/jsdom/",
  "node_modules/@playwright/",
];

const PMTILES_FORBIDDEN_INPUTS = [
  "dist/src/connect.js",
  "dist/src/cog/",
  "dist/src/map/",
  "dist/src/plugin/",
  "dist/src/runtime/",
  "node_modules/geotiff/",
  "node_modules/maplibre-gl/",
  "node_modules/cesium/",
];

/**
 * The measurable surface. Keys match `bundle-budgets.json`.
 *   - kind "bundle": bundled from a dist entry file.
 *   - kind "prebuilt": measured directly from an already-built artifact.
 *   - kind "fixture": bundled from a committed tree-shake fixture.
 */
const TARGETS = [
  {
    key: ".",
    kind: "bundle",
    codeSplit: true,
    entry: "dist/src/index.js",
    label: "`.` (root)",
    forbiddenInputs: ["dist/src/cog/", "node_modules/geotiff/"],
  },
  {
    key: "/honua",
    kind: "bundle",
    entry: "dist/src/honua.js",
    label: "`/honua`",
    forbiddenInputs: ["dist/src/cog/", "node_modules/geotiff/"],
  },
  { key: "/contract", kind: "bundle", entry: "dist/src/contract/index.js", label: "`/contract`" },
  {
    key: "/source-schema",
    kind: "bundle",
    codeSplit: true,
    entry: "dist/src/source-schema.js",
    label: "`/source-schema` (focused schema + pinned PROJJSON validator)",
  },
  {
    key: "/source-capabilities",
    kind: "bundle",
    entry: "dist/src/source-capabilities.js",
    label: "`/source-capabilities` (static evidence ingestion + lightweight evaluator)",
  },
  {
    key: "/source-capability-discovery",
    kind: "bundle",
    entry: "dist/src/source-capability-discovery.js",
    label: "`/source-capability-discovery` (GeoServices/OData/WMS/WMTS schema-bound evaluation)",
  },
  { key: "/plugin", kind: "bundle", entry: "dist/src/plugin/index.js", label: "`/plugin` (registry + certification, no heavy peers)" },
  { key: "/agent-tools", kind: "bundle", entry: "dist/src/agent-tools/index.js", label: "`/agent-tools`" },
  { key: "/agent-safety", kind: "bundle", entry: "dist/src/agent-safety/index.js", label: "`/agent-safety`" },
  { key: "/nl-map-control", kind: "bundle", entry: "dist/src/nl-map-control/index.js", label: "`/nl-map-control`" },
  { key: "/exploration", kind: "bundle", entry: "dist/src/exploration/index.js", label: "`/exploration`" },
  { key: "/interactions", kind: "bundle", entry: "dist/src/interactions/index.js", label: "`/interactions`" },
  {
    key: "/interactions/declarative",
    kind: "bundle",
    entry: "dist/src/interactions/declarative.js",
    label: "`/interactions/declarative` (ADR-0030 compiler over the existing binding primitives)",
  },
  { key: "/filter-registry", kind: "bundle", entry: "dist/src/filter-registry/index.js", label: "`/filter-registry`" },
  {
    key: "/studio-agent",
    kind: "bundle",
    entry: "dist/src/studio-agent/index.js",
    label: "`/studio-agent` (SSE + MCP transports and the turn loop; bundles its agent-tools dependency)",
  },
  { key: "/runtime", kind: "bundle", entry: "dist/src/runtime/index.js", label: "`/runtime`" },
  { key: "/realtime", kind: "bundle", entry: "dist/src/realtime/index.js", label: "`/realtime`" },
  { key: "/offline", kind: "bundle", entry: "dist/src/offline/index.js", label: "`/offline`" },
  {
    key: "/query-planner",
    kind: "bundle",
    entry: "dist/src/query-planner/index.js",
    label: "`/query-planner` (worker runtime injected)",
  },
  {
    key: "/scene-workspace",
    kind: "bundle",
    entry: "dist/src/scene-workspace/index.js",
    label: "`/scene-workspace` (MapLibre/Cesium external — optional peers)",
  },
  { key: "/client-compat", kind: "bundle", entry: "dist/src/client-compat-entry.js", label: "`/client-compat`" },
  {
    key: "/portal",
    kind: "bundle",
    entry: "dist/src/portal/index.js",
    label: "`/portal` (lightweight Portal client + Source handoff, decoupled from /client-compat widgets)",
    forbiddenInputs: [
      "dist/src/client-compat-entry.js",
      "dist/src/client-compat/geometry-engine.js",
      "dist/src/geometry/",
      "dist/src/web-components/",
      "dist/src/controls/",
      "dist/src/map/",
      "dist/src/runtime/",
      "node_modules/@turf/",
      "node_modules/maplibre-gl/",
      "node_modules/cesium/",
    ],
  },
  { key: "/expr", kind: "bundle", entry: "dist/src/expr/index.js", label: "`/expr`" },
  { key: "/webmap", kind: "bundle", entry: "dist/src/webmap/index.js", label: "`/webmap`" },
  { key: "/geocoding", kind: "bundle", entry: "dist/src/geocoding/index.js", label: "`/geocoding`" },
  { key: "/routing", kind: "bundle", entry: "dist/src/routing/index.js", label: "`/routing`" },
  { key: "/auth", kind: "bundle", entry: "dist/src/core/auth/index.js", label: "`/auth`" },
  { key: "/style", kind: "bundle", entry: "dist/src/style/index.js", label: "`/style`" },
  { key: "/map", kind: "bundle", entry: "dist/src/map/index.js", label: "`/map`" },
  {
    key: "/geoparquet",
    kind: "bundle",
    entry: "dist/src/geoparquet/index.js",
    label: "`/geoparquet` (duckdb-wasm external — lazy peer)",
  },
  {
    key: "/cog",
    kind: "bundle",
    entry: "dist/src/cog/index.js",
    label: "`/cog` (caller-injected decoder; no raster peer in the static graph)",
    forbiddenInputs: ["node_modules/geotiff/", "node_modules/maplibre-gl/", "node_modules/cesium/"],
  },
  {
    key: "/raster",
    kind: "bundle",
    entry: "dist/src/raster/index.js",
    label: "`/raster` (unified COG/ImageServer/Coverages/WCS/Zarr workflow; renderer and raster peers excluded)",
    forbiddenInputs: [
      "node_modules/geotiff/",
      "node_modules/maplibre-gl/",
      "node_modules/cesium/",
      "node_modules/@deck.gl/",
      "dist/src/web-components/",
      "dist/src/controls/",
      "dist/src/scene-workspace/",
      "dist/src/client-compat-entry.js",
    ],
  },
  {
    key: "/zarr",
    kind: "bundle",
    entry: "dist/src/zarr/index.js",
    label: "`/zarr` (bounded Zarr datacube tile handoff + direct chunk reader; zero UI/renderer/COG peers)",
    forbiddenInputs: [
      "dist/src/cog/",
      "dist/src/connect.js",
      "dist/src/web-components/",
      "dist/src/controls/",
      "dist/src/scene-workspace/",
      "dist/src/map/",
      "dist/src/runtime/",
      "node_modules/geotiff/",
      "node_modules/maplibre-gl/",
      "node_modules/cesium/",
    ],
  },
  {
    key: "/pmtiles",
    kind: "bundle",
    entry: "dist/src/pmtiles/index.js",
    label: "`/pmtiles` (bounded direct inspection + managed lifecycle; renderer runtime excluded)",
    forbiddenInputs: PMTILES_FORBIDDEN_INPUTS,
  },
  {
    key: "/admin",
    kind: "bundle",
    entry: "dist/src/admin/index.js",
    label: "`/admin` (lean Admin REST client + 456 OpenAPI ops + Zarr store admin; zero UI/renderer peers)",
    forbiddenInputs: [
      ...COMPONENT_KIT_FORBIDDEN_INPUTS,
      "dist/src/web-components/",
      "dist/src/controls/",
      "dist/src/scene-workspace/",
      "dist/src/studio/",
      "dist/src/control-plane/commands/",
      "dist/src/control-plane/client.js",
      "dist/src/control-plane/dataset-import/",
    ],
  },
  {
    key: "/scenes",
    kind: "bundle",
    entry: "dist/src/scenes/index.js",
    label: "`/scenes` (zero-UI 3D scene discovery + protected asset sessions; zero Cesium/MapLibre/UI)",
    forbiddenInputs: [
      ...COMPONENT_KIT_FORBIDDEN_INPUTS,
      "dist/src/web-components/",
      "dist/src/controls/",
      "dist/src/scene-workspace/cesium-adapter.js",
      "dist/src/scene-workspace/cesium-mount.js",
      "dist/src/scene-workspace/cesium-scene-owner.js",
      "dist/src/scene-workspace/cesium-state-sync.js",
      "dist/src/scene-workspace/scene-view.js",
      "dist/src/scene-workspace/workspace.js",
      "dist/src/scene-workspace/analysis-widgets.js",
    ],
  },
  {
    key: "/deckgl",
    kind: "bundle",
    entry: "dist/src/deckgl/index.js",
    label: "`/deckgl` (deck.gl external — lazy peer)",
  },
  // The two app-platform component kits (issue #683 NFR-001). Both are budgeted
  // and both forbid a renderer, PDF writer, image encoder, localization
  // framework, or test-only peer in the static graph: secure export reaches all
  // of those through the application-supplied adapter seam, never through the
  // component bundle.
  //
  // Note on `/controls`: this measurement is deliberately the *pessimistic* one.
  // `src/controls/registry.ts` reaches the web-components kit through a dynamic
  // `import()` precisely so a controls-only consumer never pays for it, and a
  // real Rollup/Vite build emits that as a separate lazily-fetched chunk. The
  // measurement here bundles dynamic imports into the same graph, so the
  // reported size is the worst case in which a consumer registers a
  // web-components-sourced tag and pays for both kits. That is the honest
  // ceiling to budget against; it is not evidence that the eager controls path
  // retains the SDK core.
  {
    key: "/controls",
    kind: "bundle",
    entry: "dist/src/controls/index.js",
    label: "`/controls` (framework-free control kit; includes the lazy web-components registration chunk)",
    forbiddenInputs: COMPONENT_KIT_FORBIDDEN_INPUTS,
  },
  {
    key: "/web-components",
    kind: "bundle",
    entry: "dist/src/web-components/index.js",
    label: "`/web-components` (custom-element kit; maplibre-gl external, export adapters injected)",
    forbiddenInputs: COMPONENT_KIT_FORBIDDEN_INPUTS,
  },
  {
    key: "/kepler",
    kind: "bundle",
    entry: "dist/src/kepler/index.js",
    label: "`/kepler` (kepler.gl/react/redux absent — dynamic optional peer)",
    forbiddenInputs: ["node_modules/@kepler.gl/", "node_modules/react/", "node_modules/react-dom/", "node_modules/redux/"],
  },
  {
    key: "/analytics",
    kind: "bundle",
    entry: "dist/src/analytics/index.js",
    label: "`/analytics` (contract + accessible default presentation; no chart adapter, no chart peer)",
    forbiddenInputs: ["dist/src/analytics/adapters/", "node_modules/uplot/"],
  },
  {
    key: "/analytics/uplot",
    kind: "bundle",
    entry: "dist/src/analytics/adapters/uplot.js",
    label: "`/analytics/uplot` (µPlot external — dynamically imported optional peer)",
    forbiddenInputs: ["node_modules/uplot/"],
  },
  {
    key: "/react",
    kind: "bundle",
    entry: "dist/src/react/index.js",
    label: "`/react` (react/react-dom external)",
    external: ["react", "react-dom", "react/jsx-runtime"],
  },
  {
    key: "/geometry",
    kind: "bundle",
    entry: "dist/src/geometry/index.js",
    label: "`/geometry` (turf/proj4 bundled — real consumer cost)",
  },
  {
    key: "browser-iife",
    kind: "prebuilt",
    entry: "dist/browser/honua-sdk.min.js",
    label: "browser IIFE (`./browser` unpkg/jsdelivr)",
  },
  { key: "browser-esm", kind: "prebuilt", entry: "dist/browser/honua-sdk.esm.js", label: "browser ESM (`./browser`)" },
  {
    key: "tree-shake:HonuaClient",
    kind: "fixture",
    entry: "scripts/bundle-size-fixtures/tree-shake-honua-client.mjs",
    label: "tree-shake guard (`{ HonuaClient }` only)",
    forbiddenInputs: [
      "dist/src/contract/generated/projjson-v0.7-crs-validator.js",
      "dist/src/core/grpc-adapter.js",
      "dist/src/gen/geospatial/",
      "node_modules/@bufbuild/",
      "node_modules/@connectrpc/",
    ],
  },
  {
    key: "tree-shake:root-connect",
    kind: "fixture",
    codeSplit: true,
    entry: "scripts/bundle-size-fixtures/tree-shake-root-connect.mjs",
    label: "tree-shake guard (`{ connect }` from root, source-schema runtime excluded)",
    forbiddenInputs: [
      "dist/src/cog/",
      "dist/src/contract/generated/projjson-v0.7-crs-validator.js",
      "dist/src/core/grpc-adapter.js",
      "dist/src/gen/geospatial/",
      "node_modules/@bufbuild/",
      "node_modules/@connectrpc/",
      "node_modules/geotiff/",
    ],
  },
  {
    key: "tree-shake:source-capabilities-evaluate",
    kind: "fixture",
    entry: "scripts/bundle-size-fixtures/tree-shake-source-capabilities-evaluate.mjs",
    label: "tree-shake guard (`{ evaluateCapabilityProfile }` only, CRS/PROJJSON validator excluded)",
    forbiddenInputs: ["dist/src/contract/schema.js", "dist/src/contract/generated/projjson-v0.7-crs-validator.js"],
  },
  {
    key: "tree-shake:error-leaf",
    kind: "fixture",
    entry: "scripts/bundle-size-fixtures/tree-shake-error-leaf.mjs",
    label: "tree-shake guard (`{ HonuaTimeoutError }` only, descriptive code registry excluded)",
    forbiddenInputs: ["dist/src/core/error-code-registry.js"],
  },
  {
    key: "tree-shake:error-registry",
    kind: "fixture",
    entry: "scripts/bundle-size-fixtures/tree-shake-error-registry.mjs",
    label: "explicit registry import (`{ HONUA_ERROR_CODE_REGISTRY }`, full descriptive summaries)",
  },
  {
    key: "tree-shake:root-createHonua",
    kind: "fixture",
    codeSplit: true,
    entry: "scripts/bundle-size-fixtures/tree-shake-root-create-honua.mjs",
    label: "tree-shake guard (`{ createHonua }` managed discovery + accepted-plan facade)",
    forbiddenInputs: [
      "dist/src/app/",
      "dist/src/app-controller/",
      "dist/src/app-workspace/",
      "dist/src/cog/",
      "dist/src/contract/generated/projjson-v0.7-crs-validator.js",
      "dist/src/core/grpc-adapter.js",
      "dist/src/deckgl/",
      "dist/src/gen/geospatial/",
      "dist/src/generated-app/",
      "dist/src/map/",
      "dist/src/plugin/",
      "dist/src/runtime/",
      "dist/src/scene-workspace/",
      "dist/src/style/",
      "dist/src/webmap/",
      "node_modules/@bufbuild/",
      "node_modules/@connectrpc/",
      "node_modules/@duckdb/",
      "node_modules/apache-arrow/",
    ],
  },
  {
    key: "tree-shake:client-compat-FeatureLayerCompat",
    kind: "fixture",
    entry: "scripts/bundle-size-fixtures/tree-shake-client-compat-feature-layer.mjs",
    label: "tree-shake guard (`{ FeatureLayerCompat }` from `/client-compat`)",
    forbiddenInputs: [
      "dist/src/contract/generated/projjson-v0.7-crs-validator.js",
      "dist/src/core/grpc-adapter.js",
      "dist/src/gen/geospatial/",
      "node_modules/@bufbuild/",
      "node_modules/@connectrpc/",
    ],
  },
  {
    key: "tree-shake:geometry-buffer",
    kind: "fixture",
    entry: "scripts/bundle-size-fixtures/tree-shake-geometry-buffer.mjs",
    label: "tree-shake guard (`{ buffer }` from `/geometry`, turf bundled)",
  },
  {
    key: "tree-shake:map-source-workflow",
    kind: "fixture",
    entry: "scripts/bundle-size-fixtures/tree-shake-map-source-workflow.mjs",
    label: "tree-shake guard (`{ mountSourceToMapLibre }` from `/map`)",
  },
  {
    key: "tree-shake:pmtiles-lifecycle",
    kind: "fixture",
    entry: "scripts/bundle-size-fixtures/tree-shake-pmtiles-lifecycle.mjs",
    label:
      "tree-shake guard (`{ createHonuaPmtilesLifecycle }` from `/pmtiles`, generic discovery excluded)",
    forbiddenInputs: [
      "dist/src/connect.js",
      "dist/src/connect-pmtiles.js",
      "dist/src/pmtiles/inspect.js",
      "dist/src/cog/",
      "dist/src/map/",
      "dist/src/plugin/",
      "dist/src/runtime/",
      "node_modules/geotiff/",
      "node_modules/maplibre-gl/",
      "node_modules/pmtiles/",
    ],
  },
  {
    key: "tree-shake:runtime-terra-draw-sketch",
    kind: "fixture",
    entry: "scripts/bundle-size-fixtures/tree-shake-runtime-terra-draw-sketch.mjs",
    label: "tree-shake guard (`{ bindTerraDrawSketch }` from `/runtime`, terra-draw external)",
  },
  {
    key: "tree-shake:analytics-core",
    kind: "fixture",
    entry: "scripts/bundle-size-fixtures/tree-shake-analytics-core.mjs",
    label: "tree-shake guard (`/analytics` contract + default presentation, chart adapters/peers excluded)",
    forbiddenInputs: ["dist/src/analytics/adapters/", "node_modules/uplot/"],
  },
];

function loadBudgets() {
  const raw = JSON.parse(fs.readFileSync(BUDGETS_FILE, "utf8"));
  const entrypoints = raw.entrypoints;
  if (!entrypoints || typeof entrypoints !== "object") {
    throw new Error(`bundle-budgets.json is missing an "entrypoints" object.`);
  }
  return entrypoints;
}

function gzipBytes(buffer) {
  return gzipSync(buffer, { level: 9 }).byteLength;
}

async function measureBundle(entryAbs, extraExternal = [], forbiddenInputs = []) {
  const result = await esbuild.build({
    ...SHARED_ESBUILD_OPTIONS,
    external: [...EXTERNAL, ...extraExternal],
    format: "esm",
    entryPoints: [entryAbs],
    metafile: forbiddenInputs.length > 0,
  });
  if (forbiddenInputs.length > 0) {
    const retainedInputs = Object.values(result.metafile.outputs).flatMap((output) =>
      Object.entries(output.inputs)
        .filter(([, metadata]) => metadata.bytesInOutput > 0)
        .map(([input]) => input.replaceAll("\\", "/")),
    );
    for (const forbiddenInput of forbiddenInputs) {
      const retained = retainedInputs.find((input) => input.includes(forbiddenInput));
      if (retained !== undefined) {
        throw new Error(`Tree-shake fixture ${entryAbs} unexpectedly retained ${retained}`);
      }
    }
  }
  const buffer = Buffer.from(result.outputFiles[0].contents);
  return { min: buffer.byteLength, gzip: gzipBytes(buffer) };
}

function assertNoForbiddenChunkInputs(entryAbs, chunks, forbiddenInputs) {
  if (forbiddenInputs.length === 0) return;
  const retainedInputs = chunks.flatMap((chunk) =>
    Object.keys(chunk.modules).map((input) => input.replaceAll("\\", "/")),
  );
  for (const forbiddenInput of forbiddenInputs) {
    const retained = retainedInputs.find((input) => input.includes(forbiddenInput));
    if (retained !== undefined) {
      throw new Error(`Tree-shake fixture ${entryAbs} unexpectedly retained ${retained}`);
    }
  }
}

function sumReachableChunkSizes(chunks) {
  const entry = chunks.find((chunk) => chunk.isEntry);
  const byName = new Map(chunks.map((chunk) => [chunk.fileName, chunk]));
  const visited = new Set();
  const queue = entry ? [entry.fileName] : [];
  let min = 0;
  let gzip = 0;
  while (queue.length > 0) {
    const name = queue.pop();
    const chunk = visited.has(name) ? undefined : byName.get(name);
    if (!chunk) continue;
    visited.add(name);
    const buffer = Buffer.from(chunk.code);
    min += buffer.byteLength;
    gzip += gzipBytes(buffer);
    queue.push(...(chunk.imports ?? []).filter((imported) => byName.has(imported)));
  }
  return { min, gzip };
}

async function measureCodeSplitBundle(entryAbs, extraExternal = [], forbiddenInputs = []) {
  const output = await viteBuild({
    logLevel: "silent",
    build: {
      write: false,
      minify: "esbuild",
      target: "es2020",
      lib: { entry: entryAbs, formats: ["es"] },
      rollupOptions: { external: [...EXTERNAL, ...extraExternal] },
    },
  });
  const chunks = (Array.isArray(output) ? output.flatMap((item) => item.output) : output.output).filter(
    (item) => item.type === "chunk",
  );
  assertNoForbiddenChunkInputs(entryAbs, chunks, forbiddenInputs);
  return sumReachableChunkSizes(chunks);
}

function measurePrebuilt(entryAbs) {
  const buffer = fs.readFileSync(entryAbs);
  return { min: buffer.byteLength, gzip: gzipBytes(buffer) };
}

async function measureAll() {
  const measurements = {};
  for (const target of TARGETS) {
    const entryAbs = path.resolve(PROJECT_ROOT, target.entry);
    if (!fs.existsSync(entryAbs)) {
      throw new Error(
        `Cannot measure "${target.key}": missing ${target.entry}. Run "npm run build" and "npm run build:browser" first.`,
      );
    }
    measurements[target.key] =
      target.kind === "prebuilt"
        ? measurePrebuilt(entryAbs)
        : target.codeSplit
          ? await measureCodeSplitBundle(entryAbs, target.external ?? [], target.forbiddenInputs ?? [])
          : await measureBundle(entryAbs, target.external ?? [], target.forbiddenInputs ?? []);
  }
  return measurements;
}

/**
 * Pure comparison used by both the CLI and the unit test. Returns per-entry
 * rows (with over/under deltas) and the list of failures (budget exceedances).
 */
export function evaluateBudgets(measurements, budgets) {
  const rows = [];
  const failures = [];
  const missingBudget = [];
  for (const key of Object.keys(measurements)) {
    const measured = measurements[key];
    const budget = budgets[key];
    if (!budget) {
      missingBudget.push(key);
      continue;
    }
    const minDelta = measured.min - budget.min;
    const gzipDelta = measured.gzip - budget.gzip;
    const overMin = minDelta > 0;
    const overGzip = gzipDelta > 0;
    const row = { key, measured, budget, minDelta, gzipDelta, overBudget: overMin || overGzip };
    rows.push(row);
    if (row.overBudget) {
      failures.push(row);
    }
  }
  return { rows, failures, missingBudget };
}

function formatKiB(bytes) {
  return `${(bytes / 1024).toFixed(1)} KiB`;
}

function signed(n) {
  return n > 0 ? `+${n}` : `${n}`;
}

function labelFor(key) {
  return TARGETS.find((t) => t.key === key)?.label ?? `\`${key}\``;
}

function gitCommit() {
  try {
    return execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd: PROJECT_ROOT }).toString().trim();
  } catch {
    return "unknown";
  }
}

function renderDoc(rows) {
  const date = new Date().toISOString().slice(0, 10);
  const commit = gitCommit();
  const lines = [];
  lines.push("<!-- GENERATED FILE — do not edit by hand. -->");
  lines.push("<!-- Regenerate with: npm run report:bundle-sizes -->");
  lines.push("");
  lines.push("# Bundle sizes");
  lines.push("");
  lines.push(
    "Per-entrypoint bundle sizes for `@honua/sdk-js`, measured the way a real consumer builds them:",
  );
  lines.push(
    "esbuild `--bundle --minify`, target `es2020`, runtime peers (`maplibre-gl`, `cesium`, `@bufbuild/*`,",
  );
  lines.push("`@connectrpc/*`) kept external. Ceilings are enforced in CI via `npm run verify:bundle-budgets`");
  lines.push("(budgets live in [`bundle-budgets.json`](../bundle-budgets.json), set to actual + ~10% headroom).");
  lines.push("");
  lines.push(`_Generated ${date} at commit \`${commit}\`._`);
  lines.push("");
  lines.push("| Entrypoint | Min | Min budget | Gzip | Gzip budget |");
  lines.push("| --- | ---: | ---: | ---: | ---: |");
  for (const row of rows) {
    lines.push(
      `| ${labelFor(row.key)} | ${formatKiB(row.measured.min)} | ${formatKiB(row.budget.min)} | ${formatKiB(
        row.measured.gzip,
      )} | ${formatKiB(row.budget.gzip)} |`,
    );
  }
  lines.push("");
  return `${lines.join("\n")}`;
}

function printFailureTable(failures) {
  process.stderr.write("\nBundle-size budget EXCEEDED:\n\n");
  process.stderr.write("| Entrypoint | Metric | Measured | Budget | Delta |\n");
  process.stderr.write("| --- | --- | ---: | ---: | ---: |\n");
  for (const row of failures) {
    if (row.minDelta > 0) {
      process.stderr.write(
        `| ${row.key} | min | ${row.measured.min} | ${row.budget.min} | ${signed(row.minDelta)} |\n`,
      );
    }
    if (row.gzipDelta > 0) {
      process.stderr.write(
        `| ${row.key} | gzip | ${row.measured.gzip} | ${row.budget.gzip} | ${signed(row.gzipDelta)} |\n`,
      );
    }
  }
  process.stderr.write(
    "\nEither shrink the entrypoint, or (if the growth is legitimate) re-run\n" +
      '"npm run report:bundle-sizes" and reset the affected budget to actual + ~10% in the same PR.\n',
  );
}

function parseDocGzipSizes() {
  const doc = fs.readFileSync(DOCS_FILE, "utf8");
  const sizes = new Map();
  for (const line of doc.split(/\r?\n/)) {
    const match = line.match(/^\| (.+) \| [0-9.]+ KiB \| [0-9.]+ KiB \| ([0-9.]+ KiB) \| [0-9.]+ KiB \|$/);
    if (match) {
      sizes.set(match[1], match[2]);
    }
  }
  return sizes;
}

function renderReadmeExcerpt() {
  const sizes = parseDocGzipSizes();
  const missing = README_EXCERPT.map(([docLabel]) => docLabel).filter((docLabel) => !sizes.has(docLabel));
  if (missing.length > 0) {
    throw new Error(
      `README bundle excerpt rows missing from docs/bundle-sizes.md: ${missing.join(
        ", ",
      )} — update README_EXCERPT in scripts/report-bundle-sizes.mjs.`,
    );
  }
  const lines = [];
  lines.push("| Entrypoint (gzip) | Size |");
  lines.push("| --- | ---: |");
  for (const [docLabel, readmeLabel] of README_EXCERPT) {
    lines.push(`| ${readmeLabel} | ${sizes.get(docLabel)} |`);
  }
  lines.push("");
  lines.push(
    `The root is the whole reviewed kernel and the guards price its verbs honestly: importing \`{ connect }\``,
  );
  lines.push(
    `alone costs ${sizes.get(CONNECT_GUARD_DOC_LABEL)} gzip and \`{ createHonua }\` ${sizes.get(
      CREATE_HONUA_GUARD_DOC_LABEL,
    )} against the ${sizes.get(ROOT_DOC_LABEL)} root, so size-sensitive`,
  );
  lines.push("apps should import the focused subpaths rather than the root. Full per-entrypoint");
  lines.push("table (min + gzip, generated): [`docs/bundle-sizes.md`](./docs/bundle-sizes.md);");
  lines.push("refresh the table and this excerpt together with `npm run report:bundle-sizes`.");
  return lines.join("\n");
}

function syncReadmeExcerpt({ checkOnly }) {
  const readme = fs.readFileSync(README_FILE, "utf8");
  const start = readme.indexOf(README_START);
  const end = readme.indexOf(README_END);
  if (start === -1 || end === -1 || end < start) {
    throw new Error(`README.md is missing the ${README_START} / ${README_END} markers.`);
  }
  const next = `${readme.slice(0, start + README_START.length)}\n${renderReadmeExcerpt()}\n${readme.slice(end)}`;
  if (next === readme) {
    return true;
  }
  if (checkOnly) {
    return false;
  }
  fs.writeFileSync(README_FILE, next);
  process.stdout.write(`Wrote ${path.relative(PROJECT_ROOT, README_FILE)} bundle-size excerpt\n`);
  return true;
}

async function main() {
  const checkOnly = process.argv.includes("--check");
  if (process.argv.includes("--sync-readme")) {
    // Splice the README excerpt from the committed generated doc without
    // rebuilding or re-measuring anything.
    syncReadmeExcerpt({ checkOnly: false });
    return;
  }
  const budgets = loadBudgets();
  const measurements = await measureAll();
  const { rows, failures, missingBudget } = evaluateBudgets(measurements, budgets);

  if (missingBudget.length > 0) {
    process.stderr.write(`No budget declared for: ${missingBudget.join(", ")} (add them to bundle-budgets.json).\n`);
    process.exitCode = 1;
  }

  process.stdout.write(`Measured ${rows.length} entrypoints:\n`);
  for (const row of rows) {
    const flag = row.overBudget ? "  OVER BUDGET" : "";
    process.stdout.write(
      `  ${row.key.padEnd(24)} min ${formatKiB(row.measured.min).padStart(10)}  gzip ${formatKiB(
        row.measured.gzip,
      ).padStart(10)}${flag}\n`,
    );
  }

  if (!checkOnly) {
    fs.mkdirSync(path.dirname(DOCS_FILE), { recursive: true });
    fs.writeFileSync(DOCS_FILE, renderDoc(rows));
    process.stdout.write(`\nWrote ${path.relative(PROJECT_ROOT, DOCS_FILE)}\n`);
    syncReadmeExcerpt({ checkOnly: false });
  } else if (!syncReadmeExcerpt({ checkOnly: true })) {
    process.stderr.write(
      "README.md bundle-size excerpt is stale against docs/bundle-sizes.md — run `npm run report:bundle-sizes`\n" +
        "(or `node scripts/report-bundle-sizes.mjs --sync-readme` to resync from the committed table).\n",
    );
    process.exitCode = 1;
  }

  if (failures.length > 0) {
    printFailureTable(failures);
    process.exit(1);
  }

  process.stdout.write("\nAll entrypoints within budget.\n");
}

const invokedDirectly = process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url;
if (invokedDirectly) {
  main().catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.stack : String(error)}\n`);
    process.exit(1);
  });
}
