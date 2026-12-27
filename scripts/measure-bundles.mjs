import { existsSync, readFileSync } from "node:fs";
import { basename, relative, resolve } from "node:path";
import { gzipSync } from "node:zlib";
import { build } from "esbuild";

const RUNTIME_PEERS = [
  "maplibre-gl",
  "pmtiles",
  "hyparquet",
  "geotiff",
  "flatgeobuf",
  "proj4",
  "react",
  "react-dom",
  "@turf/turf",
  "@deck.gl/aggregation-layers",
  "@deck.gl/geo-layers",
  "@deck.gl/layers",
  "@deck.gl/mapbox",
];

// A budget sits just above the measured size, so that growth is a decision and not an accident. The UI figure is
// every element, the theme and the totals of a whole Layer, which one page can use together. Code that only some
// pages need is already an async chunk.
const TARGETS = [
  {
    name: "@honua/sdk (root)",
    entry: "packages/sdk/dist/index.js",
    external: RUNTIME_PEERS,
    budgetKb: 25.5,
  },
  {
    name: "@honua/ui (root)",
    entry: "packages/ui/dist/index.js",
    external: [...RUNTIME_PEERS, "@honua/sdk"],
    budgetKb: 51.2,
  },
  {
    name: "@honua/sdk + @honua/ui (combined own code)",
    stdin: 'export * from "@honua/sdk"; export * from "@honua/ui";',
    requires: ["packages/sdk/dist/index.js", "packages/ui/dist/index.js"],
    external: RUNTIME_PEERS,
    budgetKb: 98.3,
  },
];

// Include opt-in @honua/ui/editor subpath when declared and built
const uiPkgPath = resolve(process.cwd(), "packages/ui/package.json");
if (existsSync(uiPkgPath)) {
  const uiPkg = JSON.parse(readFileSync(uiPkgPath, "utf8"));
  const editorExport = uiPkg.exports?.["./editor"];
  const editorRel = typeof editorExport === "string" ? editorExport : editorExport?.default;
  if (typeof editorRel === "string") {
    const normalized = editorRel.replace(/^\.\//, "");
    TARGETS.push({
      name: "@honua/ui/editor (opt-in subpath)",
      entry: `packages/ui/${normalized}`,
      external: [...RUNTIME_PEERS, "@honua/sdk", "@honua/ui"],
      budgetKb: 15,
    });
  }
}

function collectInitialKeys(outputs, entryKey, byRelPath) {
  // Include the entry chunk plus any statically imported chunks in initial load;
  // dynamic import() targets are reported transparently as async chunks.
  const initialKeys = new Set();
  const queue = [entryKey];
  while (queue.length > 0) {
    const current = queue.pop();
    if (!current || initialKeys.has(current)) continue;
    initialKeys.add(current);
    for (const imp of outputs[current]?.imports ?? []) {
      if (imp.kind === "import-statement" && !imp.external && byRelPath.has(imp.path)) {
        queue.push(imp.path);
      }
    }
  }
  return initialKeys;
}

function measureEntryAndChunks(result, expectedEntry) {
  const cwd = process.cwd();
  const normalizedExpected = expectedEntry.replaceAll("\\", "/");
  const byRelPath = new Map(
    result.outputFiles.map((file) => [relative(cwd, file.path).replaceAll("\\", "/"), file.contents]),
  );
  const outputs = result.metafile?.outputs ?? {};
  const entryKey = Object.keys(outputs).find(
    (key) => outputs[key]?.entryPoint?.replaceAll("\\", "/") === normalizedExpected,
  );
  if (!entryKey) {
    throw new Error(`Could not locate entry chunk "${normalizedExpected}" in esbuild metafile`);
  }

  const initialKeys = collectInitialKeys(outputs, entryKey, byRelPath);
  let initialMinBytes = 0;
  let initialGzBytes = 0;
  const asyncChunks = [];

  for (const [key, bytes] of byRelPath.entries()) {
    const gz = gzipSync(bytes, { level: 9 }).byteLength;
    if (initialKeys.has(key)) {
      initialMinBytes += bytes.byteLength;
      initialGzBytes += gz;
    } else {
      asyncChunks.push({ name: basename(key), minKb: bytes.byteLength / 1024, gzKb: gz / 1024 });
    }
  }

  return { initialMinBytes, initialGzBytes, asyncChunks };
}

let failed = false;

for (const target of TARGETS) {
  const requiredFiles = target.requires ?? [target.entry];
  const missing = requiredFiles.filter((file) => !existsSync(resolve(process.cwd(), file)));
  if (missing.length > 0) {
    console.error(`Missing built entrypoint(s): ${missing.join(", ")} (run npm run build first)`);
    failed = true;
    continue;
  }

  const buildOptions = {
    bundle: true,
    minify: true,
    splitting: true,
    format: "esm",
    platform: "browser",
    outdir: ".bundle-measure",
    metafile: true,
    write: false,
    external: target.external,
  };

  const result = target.stdin
    ? await build({
        ...buildOptions,
        stdin: { contents: target.stdin, resolveDir: process.cwd(), sourcefile: "combined-entry.js" },
      })
    : await build({
        ...buildOptions,
        entryPoints: [resolve(process.cwd(), target.entry)],
      });

  const expectedEntry = target.stdin ? "combined-entry.js" : target.entry;
  const { initialMinBytes, initialGzBytes, asyncChunks } = measureEntryAndChunks(result, expectedEntry);
  const rawKb = (initialMinBytes / 1024).toFixed(2);
  const gzKb = (initialGzBytes / 1024).toFixed(2);
  const ok = initialGzBytes / 1024 <= target.budgetKb;
  const status = ok ? "PASS" : "FAIL";
  const asyncNote =
    asyncChunks.length > 0
      ? ` + ${asyncChunks.length} async chunk(s): ${asyncChunks.map((c) => `${c.name} ${c.gzKb.toFixed(2)} KB gz`).join(", ")}`
      : "";
  console.log(
    `[${status}] ${target.name}: ${rawKb} KB min / ${gzKb} KB gz (budget <= ${target.budgetKb} KB gz)${asyncNote}`,
  );
  if (!ok) failed = true;
}

if (failed) {
  process.exit(1);
}
