import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { build } from "esbuild";
import { prepareConsumer } from "./prepare-consumer.mjs";

const root = resolve(import.meta.dirname, "..");
const [environmentPath, resultsPath, ...only] = process.argv.slice(2);
if (!environmentPath || !resultsPath) {
  throw new Error("Usage: node scripts/run-conformance.mjs <environment.json> <results.json> [scenario,...]");
}

/** Take every package from the consumer, where the packed tarballs are installed, and never from this workspace. */
const installedPackages = (consumer) => ({
  name: "installed-packages",
  setup(bundle) {
    bundle.onResolve({ filter: /^(?:@honua\/|flatgeobuf|hyparquet)/ }, ({ path, kind, pluginData }) =>
      pluginData?.isInstalled
        ? undefined
        : bundle.resolve(path, { kind, resolveDir: consumer, pluginData: { isInstalled: true } }),
    );
  },
});

const directory = mkdtempSync(join(tmpdir(), "honua-conformance-"));
try {
  const consumer = mkdtempSync(join(directory, "consumer-"));
  prepareConsumer(consumer, ["sdk", "ui"], ["flatgeobuf", "hyparquet"]);
  execFileSync("npm", ["ci", "--ignore-scripts", "--offline"], { cwd: consumer, stdio: "inherit" });
  // The production bundle sits outside the consumer, so it only works with what was bundled.
  const outfile = join(directory, "conformance.mjs");
  await build({
    entryPoints: [join(root, "packages/sdk/test/live/conformance/run.ts")],
    outfile,
    bundle: true,
    minify: true,
    platform: "node",
    format: "esm",
    target: "node22",
    external: ["maplibre-gl"],
    plugins: [installedPackages(consumer)],
  });
  execFileSync(process.execPath, [outfile, resolve(resultsPath), ...only], {
    stdio: "inherit",
    env: { ...process.env, SDK_CONFORMANCE_ENVIRONMENT: resolve(environmentPath) },
  });
} finally {
  rmSync(directory, { recursive: true, force: true });
}
