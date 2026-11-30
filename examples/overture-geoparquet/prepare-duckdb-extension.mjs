import path from "node:path";
import { fileURLToPath } from "node:url";

import { loadBrowserShardMap, resolveShardFromEnvironment } from "../../scripts/lib/browser-shards.mjs";
import { ensurePinnedParquetExtension, resolveParquetExtensionCachePath } from "./extension-cache.mjs";

const DUCKDB_PLAYWRIGHT_SPECS = new Set([
  "overture-geoparquet.spec.mjs",
  "publication-county-budget.spec.mjs",
  "publication-lookup.spec.mjs",
]);

const exampleRoot = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(exampleRoot, "../..");
const args = new Set(process.argv.slice(2));
for (const argument of args) {
  if (argument !== "--offline") throw new Error(`Unknown argument: ${argument}`);
}
const offline = args.has("--offline");

if (!offline) {
  const shard = resolveShardFromEnvironment(() => loadBrowserShardMap(repoRoot), process.env);
  if (shard && !shard.specs.some((spec) => DUCKDB_PLAYWRIGHT_SPECS.has(spec))) {
    process.stdout.write(`duckDbParquetExtension=skipped shard=${shard.id}\n`);
    process.exit(0);
  }
}

const cachePath = resolveParquetExtensionCachePath({ repoRoot });
const prepared = await ensurePinnedParquetExtension({ cachePath, offline });
process.stdout.write(
  `duckDbParquetExtension=${prepared.status} sha256=${prepared.sha256} path=${path.relative(repoRoot, cachePath)}\n`,
);
