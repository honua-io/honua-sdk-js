import path from "node:path";
import { fileURLToPath } from "node:url";

import { loadBrowserShardMap, resolveShardFromEnvironment } from "./lib/browser-shards.mjs";

const DUCKDB_PLAYWRIGHT_SPECS = new Set([
  "overture-geoparquet.spec.mjs",
  "publication-county-budget.spec.mjs",
  "publication-lookup.spec.mjs",
]);

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const shard = resolveShardFromEnvironment(() => loadBrowserShardMap(repoRoot), process.env);
if (shard && !shard.specs.some((spec) => DUCKDB_PLAYWRIGHT_SPECS.has(spec))) {
  process.stdout.write(`duckDbParquetExtension=skipped shard=${shard.id}\n`);
  process.exit(0);
}

await import("../examples/overture-geoparquet/prepare-duckdb-extension.mjs");
