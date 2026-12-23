import { execFileSync } from "node:child_process";
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { build } from "esbuild";
import { bundlePage } from "./lib/page-bundle.mjs";
import { prepareConsumer, preparePublishedConsumer } from "./prepare-consumer.mjs";

const WORKSPACES = ["sdk", "ui"];
const PEERS = ["flatgeobuf", "hyparquet", "maplibre-gl"];
const root = resolve(import.meta.dirname, "..");
const {
  values: { published },
  positionals: [environmentPath, resultsPath, ...only],
} = parseArgs({ allowPositionals: true, options: { published: { type: "string" } } });
if (!environmentPath || !resultsPath) {
  throw new Error(
    "Usage: node scripts/run-conformance.mjs [--published <version>] <environment.json> <results.json> [scenario,...]",
  );
}
const { tier } = JSON.parse(readFileSync(environmentPath, "utf8"));
if (tier === "candidate" && !published) throw new Error("The tier candidate tests published packages: use --published");

/** Take every package from the consumer, where the packages to test are installed, and never from this workspace. */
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

/** The browser driver is a tool of the runner, not a part of what is tested. */
const workspaceBrowser = {
  name: "workspace-browser",
  setup(bundle) {
    const path = import.meta.resolve("@playwright/test");
    bundle.onResolve({ filter: /^@playwright\/test$/ }, () => ({ path, external: true }));
  },
};

const installedVersion = (consumer) =>
  JSON.parse(readFileSync(join(consumer, "node_modules/@honua/sdk/package.json"), "utf8")).version;

const directory = mkdtempSync(join(tmpdir(), "honua-conformance-"));
try {
  const consumer = mkdtempSync(join(directory, "consumer-"));
  if (published) preparePublishedConsumer(consumer, WORKSPACES, { version: published, peers: PEERS });
  else prepareConsumer(consumer, WORKSPACES, PEERS);
  const install = published ? ["install", "--ignore-scripts"] : ["ci", "--ignore-scripts", "--offline"];
  execFileSync("npm", install, { cwd: consumer, stdio: "inherit" });
  const page = join(directory, "page");
  const entry = join(consumer, "page.ts");
  copyFileSync(join(root, "packages/ui/test/browser/page.ts"), entry);
  await bundlePage({ entry, root: consumer, outDir: page });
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
    plugins: [installedPackages(consumer), workspaceBrowser],
  });
  execFileSync(process.execPath, [outfile, resolve(resultsPath), ...only], {
    stdio: "inherit",
    env: {
      ...process.env,
      SDK_CONFORMANCE_ENVIRONMENT: resolve(environmentPath),
      SDK_CONFORMANCE_PAGE: page,
      ...(published && { SDK_CONFORMANCE_PACKAGE_VERSION: installedVersion(consumer) }),
    },
  });
} finally {
  rmSync(directory, { recursive: true, force: true });
}
