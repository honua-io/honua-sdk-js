import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { gzipSync } from "node:zlib";
import { build } from "esbuild";

const PEER_EXTERNALS = [
  "maplibre-gl",
  "pmtiles",
  "hyparquet",
  "geotiff",
  "proj4",
  "react",
  "react-dom",
  "@connectrpc/connect",
  "@connectrpc/connect-web",
  "@honua/sdk",
];

const TARGETS = [
  { name: "@honua/sdk (root)", entry: "packages/sdk/dist/index.js", budgetKb: 25 },
  { name: "@honua/ui (root)", entry: "packages/ui/dist/index.js", budgetKb: 45 },
];

let failed = false;

for (const target of TARGETS) {
  const fullPath = resolve(process.cwd(), target.entry);
  if (!existsSync(fullPath)) {
    console.error(`Missing built entrypoint: ${target.entry} (run npm run build first)`);
    failed = true;
    continue;
  }

  const result = await build({
    entryPoints: [fullPath],
    bundle: true,
    minify: true,
    format: "esm",
    platform: "browser",
    write: false,
    external: PEER_EXTERNALS,
  });

  const bytes = result.outputFiles[0].contents;
  const gzipped = gzipSync(bytes, { level: 9 });
  const rawKb = (bytes.byteLength / 1024).toFixed(2);
  const gzKb = (gzipped.byteLength / 1024).toFixed(2);
  const ok = gzipped.byteLength / 1024 <= target.budgetKb;
  const status = ok ? "PASS" : "FAIL";
  console.log(`[${status}] ${target.name}: ${rawKb} KB min / ${gzKb} KB gz (budget <= ${target.budgetKb} KB gz)`);
  if (!ok) failed = true;
}

if (failed) {
  process.exit(1);
}
