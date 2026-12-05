import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { pathToFileURL } from "node:url";

import { chromium } from "playwright";
import { runNpmSync } from "../../scripts/lib/npm-cli.mjs";

// Run after building the SDK and installing Chromium:
// node --test test/scripts/installed-optional-telemetry.test.mjs
const projectRoot = path.resolve(import.meta.dirname, "../..");
const lock = JSON.parse(readFileSync(path.join(projectRoot, "package-lock.json"), "utf8"));
const viteVersion = lock.packages["node_modules/vite"].version;
const sdk = "@honua/sdk-js";
const api = "@opentelemetry/api";
const service = { name: "Fixture", type: "FeatureServer" };

function npm(cwd, args) {
  const result = runNpmSync(args, { cwd, encoding: "utf8", timeout: 90_000 });
  if (result.error) throw result.error;
  assert.equal(result.status, 0, result.stderr || result.stdout);
  return result.stdout;
}

async function installConsumer(root, telemetryVersion) {
  const [packed] = JSON.parse(npm(projectRoot, [
    "pack", "--ignore-scripts", "--json", "--pack-destination", root,
  ]));
  const consumerManifest = path.join(root, "package.json");
  const dependencies = { [sdk]: `file:./${packed.filename}`, vite: viteVersion };
  if (telemetryVersion) dependencies[api] = telemetryVersion;
  await writeFile(consumerManifest, JSON.stringify({ name: "honua-telemetry-fixture", type: "module", dependencies }));
  const options = ["--ignore-scripts", "--no-audit", "--no-fund", "--prefer-offline"];
  npm(root, ["install", "--package-lock-only", ...options]);
  npm(root, ["ci", ...options]);

  const sdkRequire = createRequire(path.join(root, "node_modules", sdk, "package.json"));
  if (telemetryVersion) {
    assert.ok(sdkRequire.resolve(api).startsWith(path.join(root, "node_modules", api) + path.sep));
  } else {
    assert.throws(() => sdkRequire.resolve(api), { code: "MODULE_NOT_FOUND" });
  }
  const consumerLock = JSON.parse(readFileSync(path.join(root, "package-lock.json"), "utf8"));
  assert.equal(consumerLock.packages[`node_modules/${sdk}`].integrity, packed.integrity);
  return { viteFile: createRequire(consumerManifest).resolve("vite"), integrity: packed.integrity };
}

function telemetrySource(telemetryVersion) {
  return `
    import { tryLoadOpenTelemetryApi, createHonuaTelemetryRecorder } from "@honua/sdk-js/honua";
    ${telemetryVersion ? 'import * as installed from "@opentelemetry/api";' : ""}
    const loaded = await tryLoadOpenTelemetryApi();
    const telemetryWorks = ${telemetryVersion
      ? '["trace", "metrics", "propagation"].every((key) => loaded?.[key] === installed[key]) && !!createHonuaTelemetryRecorder({ openTelemetryApi: loaded })'
      : "loaded === undefined"};
  `;
}

async function startVite(root, viteFile, source) {
  await writeFile(path.join(root, "index.html"), '<link rel="icon" href="data:,"><script type="module" src="/main.js"></script>');
  await writeFile(path.join(root, "main.js"), `${source}
    import { HonuaClient } from "@honua/sdk-js";
    import { maplibreRenderer } from "@honua/sdk-js/runtime";
    const client = new HonuaClient({ baseUrl: location.origin });
    const { services } = await client.listServices();
    window.result = { services, telemetryWorks, renderer: typeof maplibreRenderer };
  `);
  const { createServer } = await import(pathToFileURL(viteFile).href);
  const server = await createServer({
    root,
    configFile: false,
    server: { host: "127.0.0.1", port: 0, hmr: false },
    plugins: [{
      name: "honua-service-fixture",
      configureServer(vite) {
        vite.middlewares.use("/rest/services", (_request, response) => {
          response.setHeader("Content-Type", "application/json");
          response.end(JSON.stringify({ services: [service] }));
        });
      },
    }],
  });
  await server.listen();
  return server;
}

async function checkBrowser(server) {
  const executablePath = process.env.HONUA_TELEMETRY_CHROMIUM_PATH;
  const browser = await chromium.launch({ executablePath });
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (message) => {
      if (message.type() === "error") errors.push(message.text());
    });
    const optimized = page.waitForResponse((response) => response.ok() && new URL(response.url()).pathname.endsWith(
      "/.vite/deps/@honua_sdk-js_honua.js",
    ));
    await Promise.all([page.goto(server.resolvedUrls.local[0]), optimized]);
    await page.waitForFunction(() => window.result, null, { timeout: 15_000 });
    assert.deepEqual(errors, []);
    assert.deepEqual(await page.evaluate(() => window.result), {
      renderer: "function", services: [service], telemetryWorks: true,
    });
  } finally {
    await browser.close();
  }
}

describe("packed Honua SDK optional telemetry", () => {
  for (const telemetryVersion of [undefined, "1.3.0"]) {
    it(`runs in Node and optimized Vite dev with OpenTelemetry ${telemetryVersion ?? "absent"}`, async (test) => {
      const root = await mkdtemp(path.join(tmpdir(), "honua-installed-telemetry-"));
      let server;
      try {
        const { viteFile, integrity } = await installConsumer(root, telemetryVersion);
        test.diagnostic(`SDK tarball integrity ${integrity}`);
        const source = telemetrySource(telemetryVersion);
        execFileSync(process.execPath, ["--input-type=module", "-e", `${source}
          if (!telemetryWorks) throw new Error("OpenTelemetry loader returned an unexpected API");
        `], { cwd: root, timeout: 15_000 });
        server = await startVite(root, viteFile, source);
        await checkBrowser(server);
      } finally {
        await server?.close();
        await rm(root, { recursive: true, force: true });
      }
    });
  }
});
