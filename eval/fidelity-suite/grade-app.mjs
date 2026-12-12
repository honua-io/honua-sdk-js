#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import http from "node:http";
import { dirname, extname, join, relative, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath, pathToFileURL } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const REPO_ROOT = resolve(__dirname, "..", "..");
const SCENARIOS_PATH = resolve(__dirname, "scenarios.v1.json");
const PREFERRED_CHROMIUM_PATH = "/home/mike/.cache/ms-playwright/chromium-1254/chrome-linux64/chrome";

const VALID_ARMS = new Set(["skills", "no-skills", "skills-mcp"]);
const LEAKED_CODEC_PATTERN = /(?:geotiff|lerc|zstd)/i;
const LEGACY_WIRE_PREFIX = Buffer.from("ZXNyaQ==", "base64").toString("utf8");
const RETIRED_WIRE_TERMS_PATTERN = new RegExp(
  `\\b(?:${LEGACY_WIRE_PREFIX}[A-Z]\\w*|outFields|outSr|outSR|objectIds|maxRecordCount|mapPackage|appPackage|WebMap|FeatureServer|MapServer|GeometryServer|ImageServer)\\b`,
  "g",
);

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".pbf": "application/x-protobuf",
  ".wasm": "application/wasm",
  ".geojson": "application/geo+json; charset=utf-8",
};

export function loadScenarios(scenariosFile = SCENARIOS_PATH) {
  const raw = readFileSync(scenariosFile, "utf8");
  const parsed = JSON.parse(raw);
  if (!parsed || !Array.isArray(parsed.scenarios)) {
    throw new Error(`Invalid scenarios manifest at ${scenariosFile}`);
  }
  return parsed;
}

export function getScenarioById(id, scenariosFile = SCENARIOS_PATH) {
  const manifest = loadScenarios(scenariosFile);
  const found = manifest.scenarios.find((s) => s.id === id);
  if (!found) {
    const known = manifest.scenarios.map((s) => s.id).join(", ");
    throw new Error(`Unknown scenario "${id}". Known scenarios: ${known}`);
  }
  return found;
}

function stripJsComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/(^|[^:\\])\/\/.*$/gm, "$1 ");
}

function countLines(text) {
  if (!text) return 0;
  const trimmed = text.endsWith("\n") ? text.slice(0, -1) : text;
  if (!trimmed) return 0;
  return trimmed.split(/\r?\n/).length;
}

function walkFiles(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === "dist" || entry.name === ".git" || entry.name === ".vite") {
      continue;
    }
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(full, out);
    } else if (entry.isFile()) {
      out.push(full);
    }
  }
  return out;
}

function isDataFile(relPath) {
  const normalized = relPath.replace(/\\/g, "/");
  if (/(?:^|\/)data\//i.test(normalized)) return true;
  const base = normalized.split("/").pop() ?? "";
  return /^data(?:[.-].*)?\.(?:ts|tsx|js|jsx|mjs)$/i.test(base) || /\.data\.(?:ts|tsx|js|jsx|mjs)$/i.test(base);
}

function isConfigOrDeclFile(relPath) {
  const base = relPath.split("/").pop() ?? "";
  return /^vite\.config\./i.test(base) || /\.d\.ts$/i.test(base) || /\.(?:test|spec)\.(?:ts|tsx|js|mjs)$/i.test(base);
}

export function analyzeAppSource(appDir) {
  const absDir = resolve(appDir);
  const files = walkFiles(absDir);

  let appGlueLoc = 0;
  let dataLoc = 0;
  let totalLoc = 0;
  let asAnyCount = 0;
  let rawMaplibreMapCount = 0;
  let rawMoveendHackCount = 0;
  const retiredWireTerms = new Set();
  let hasStaticPolygonFillLayer = false;
  let hasStaticPolygonGeometry = false;
  let hasStaticFeatureLayer = false;
  const glueFiles = [];

  for (const file of files) {
    const rel = relative(absDir, file).replace(/\\/g, "/");
    const ext = extname(file).toLowerCase();
    const isCode = [".ts", ".tsx", ".js", ".jsx", ".mjs"].includes(ext);
    const isTrackedTotal = isCode || ext === ".css" || ext === ".html";
    if (!isTrackedTotal) continue;

    const text = readFileSync(file, "utf8");
    const lines = countLines(text);
    totalLoc += lines;

    if (!isCode) continue;

    if (isDataFile(rel)) {
      dataLoc += lines;
    } else if (!isConfigOrDeclFile(rel)) {
      appGlueLoc += lines;
      glueFiles.push({ file: rel, lines });
    }

    const stripped = stripJsComments(text);

    const anyMatches = stripped.match(/\bas\s+any\b/g);
    if (anyMatches) asAnyCount += anyMatches.length;

    const directMapMatches = stripped.match(/\bnew\s+(?:maplibregl|maplibre)\.Map\s*\(/g);
    if (directMapMatches) rawMaplibreMapCount += directMapMatches.length;

    const namedImportMatch = stripped.match(
      /import\s*\{[^}]*\bMap(?:\s+as\s+(\w+))?[^}]*\}\s*from\s*["']maplibre-gl["']/,
    );
    if (namedImportMatch) {
      const mapAlias = namedImportMatch[1] || "Map";
      const ctorRe = new RegExp(`\\bnew\\s+${mapAlias}\\s*\\(`, "g");
      const ctorMatches = stripped.match(ctorRe);
      if (ctorMatches) rawMaplibreMapCount += ctorMatches.length;
    }

    const moveendMatches = stripped.match(/\.on\(\s*["']moveend["']/g);
    if (moveendMatches) rawMoveendHackCount += moveendMatches.length;

    const retiredMatches = stripped.match(RETIRED_WIRE_TERMS_PATTERN);
    if (retiredMatches) {
      for (const m of retiredMatches) retiredWireTerms.add(m);
    }

    if (/type\s*:\s*["'](?:fill|fill-extrusion)["']/.test(stripped)) {
      hasStaticPolygonFillLayer = true;
      hasStaticFeatureLayer = true;
    }
    if (/type\s*:\s*["'](?:circle|symbol|line|heatmap)["']/.test(stripped)) {
      hasStaticFeatureLayer = true;
    }
    if (/["'](?:Multi)?Polygon["']/.test(stripped)) {
      hasStaticPolygonGeometry = true;
    }
  }

  return {
    appGlueLoc,
    dataLoc,
    totalLoc,
    glueFiles,
    asAnyCount,
    rawMaplibreMapCount,
    rawMoveendHackCount,
    retiredWireTerms: [...retiredWireTerms].sort(),
    hasStaticPolygonFillLayer,
    hasStaticPolygonGeometry,
    hasStaticFeatureLayer,
  };
}

export function detectLeakedCodecChunks(distDir, expectCodecChunksAllowed = false) {
  const assetsDir = join(distDir, "assets");
  const leaked = [];
  if (existsSync(assetsDir)) {
    for (const entry of readdirSync(assetsDir)) {
      if (LEAKED_CODEC_PATTERN.test(entry)) {
        leaked.push(entry);
      }
    }
  }
  return {
    leakedCodecChunks: leaked.sort(),
    allowed: Boolean(expectCodecChunksAllowed),
    violation: !expectCodecChunksAllowed && leaked.length > 0,
  };
}

export function evaluateAntiMockupGate(cartographic, scenario, arm = "skills") {
  const checks = scenario.checks ?? {};
  const failures = [];

  if (!cartographic.hasRealBasemap) {
    failures.push("missing real basemap (blank background or <20 vector layers without real raster/vector tiles)");
  }
  if (checks.expectScaleBar && !cartographic.scaleBarVisible) {
    failures.push("missing visible scale bar (.maplibregl-ctrl-scale)");
  }
  if (!cartographic.canvasNonEmpty) {
    failures.push("empty or missing WebGL map canvas");
  }
  if (
    checks.expectBasemapSwitcher &&
    cartographic.basemapSwitcherPresent &&
    cartographic.basemapSwitcherInsideMap &&
    typeof cartographic.basemapSwitcherWidthPx === "number" &&
    cartographic.basemapSwitcherWidthPx > 56
  ) {
    failures.push(`in-map basemap switcher too wide when collapsed (${cartographic.basemapSwitcherWidthPx}px > 56px)`);
  }
  if (checks.expectPolygons) {
    if (!cartographic.hasRenderedPolygons) {
      failures.push("0 rendered polygon fill features on polygon-required scenario");
    }
  } else if (!cartographic.hasRenderedFeatures) {
    failures.push(`0 rendered thematic map features (${arm} arm)`);
  }
  if ((cartographic.desktopOverflowPx ?? 0) > 0) {
    failures.push(`desktop horizontal overflow ${cartographic.desktopOverflowPx}px @ 1440x960`);
  }
  if ((cartographic.mobileOverflowPx ?? 0) > 0) {
    failures.push(`mobile horizontal overflow ${cartographic.mobileOverflowPx}px @ 390x844`);
  }

  // Visual diversity & mobile map-ratio gates (prevents mobile 0% map collapse)
  const hasMobileRatio =
    typeof cartographic.mobileMapRatio === "number" && Number.isFinite(cartographic.mobileMapRatio);
  if (hasMobileRatio && cartographic.mobileMapRatio === 0) {
    const reqNote =
      typeof checks.minMobileMapRatio === "number"
        ? `; required >= ${Math.round(checks.minMobileMapRatio * 100)}%`
        : "";
    failures.push(`mobile map collapsed (0% viewport @ 390x844${reqNote})`);
  } else if (typeof checks.minMobileMapRatio === "number") {
    if (!hasMobileRatio) {
      failures.push(
        `missing mobile map ratio measurement @ 390x844 (required >= ${Math.round(checks.minMobileMapRatio * 100)}%)`,
      );
    } else if (cartographic.mobileMapRatio < checks.minMobileMapRatio) {
      failures.push(
        `mobile map ratio ${(cartographic.mobileMapRatio * 100).toFixed(1)}% < required ${Math.round(checks.minMobileMapRatio * 100)}% @ 390x844`,
      );
    }
  }

  if (typeof checks.minDesktopMapRatio === "number") {
    const desktopRatio =
      typeof cartographic.desktopMapRatio === "number" && Number.isFinite(cartographic.desktopMapRatio)
        ? cartographic.desktopMapRatio
        : typeof cartographic.canvasWidth === "number" && typeof cartographic.canvasHeight === "number"
          ? Number(Math.min(1, (cartographic.canvasWidth * cartographic.canvasHeight) / (1440 * 960)).toFixed(4))
          : null;
    if (desktopRatio === null) {
      failures.push(
        `missing desktop map ratio measurement @ 1440x960 (required >= ${Math.round(checks.minDesktopMapRatio * 100)}%)`,
      );
    } else if (desktopRatio < checks.minDesktopMapRatio) {
      failures.push(
        `desktop map ratio ${(desktopRatio * 100).toFixed(1)}% < required ${Math.round(checks.minDesktopMapRatio * 100)}% @ 1440x960`,
      );
    }
  }

  if (typeof checks.expectProjection === "string" && checks.expectProjection.length > 0) {
    const actualProj =
      typeof cartographic.projectionType === "string" ? cartographic.projectionType.trim().toLowerCase() : "";
    const expectedProj = checks.expectProjection.trim().toLowerCase();
    if (actualProj !== expectedProj) {
      failures.push(
        `expected map projection "${checks.expectProjection}", observed "${cartographic.projectionType ?? "none"}"`,
      );
    }
  }

  return {
    passed: failures.length === 0,
    failures,
  };
}

export function scoreFidelity(evidence, scenario, arm = "skills") {
  const checks = scenario.checks ?? {};
  const sla = scenario.sla ?? { minFidelityScore: 90, maxTtfbSec: 120, maxGlueLoc: 240 };

  // D1: Functional Completeness (/30)
  const fn = evidence.functional ?? {};
  const d1CanvasShell = (fn.mapCanvasPresent ? 4 : 0) + (fn.hasAppShell ? 4 : 0);
  const d1DataAndTable = (fn.hasRenderedData ? 4 : 0) + ((fn.tableOrListRowCount ?? 0) >= 3 ? 4 : (fn.tableOrListRowCount ?? 0) > 0 ? 2 : 0);
  const d1Kpis = (fn.kpiCount ?? 0) >= 2 ? 5 : (fn.kpiCount ?? 0) === 1 ? 3 : 0;
  const d1Controls = Math.min(6, (fn.interactiveControlCategoryCount ?? 0) * 3);
  const d1Action = fn.hasExportOrDomainAction ? 3 : 0;
  const d1Score = d1CanvasShell + d1DataAndTable + d1Kpis + d1Controls + d1Action;

  // D2: Cartographic Fidelity & Anti-Mockup Gate (/25)
  const cartographic = evidence.cartographic ?? {};
  const antiMockup = evaluateAntiMockupGate(cartographic, scenario, arm);
  let d2Score = 0;
  if (antiMockup.passed) {
    const d2Basemap = cartographic.hasRealBasemap ? 7 : 0;
    const d2Features = (checks.expectPolygons ? cartographic.hasRenderedPolygons : cartographic.hasRenderedFeatures) ? 6 : 0;
    const d2Scale = !checks.expectScaleBar || cartographic.scaleBarVisible ? 4 : 0;
    const d2Switcher =
      !checks.expectBasemapSwitcher ||
      (cartographic.basemapSwitcherPresent &&
        (!cartographic.basemapSwitcherInsideMap || (cartographic.basemapSwitcherWidthPx ?? 0) <= 56))
        ? 4
        : 0;
    const d2Overflow = (cartographic.desktopOverflowPx ?? 0) === 0 && (cartographic.mobileOverflowPx ?? 0) === 0 ? 4 : 0;
    d2Score = d2Basemap + d2Features + d2Scale + d2Switcher + d2Overflow;
  }

  // D3: Interactive Reactivity (/20)
  const react = evidence.reactivity ?? {};
  const interactionErrors = react.interactionErrorCount ?? 0;
  const panBase = react.panZoomWorked ? 4 : 0;
  const panSync =
    react.panZoomWorked && (!checks.expectFollowExtent || react.panZoomUpdatedDom) ? 3 : 0;
  const primaryFilter = react.controlInteractionUpdatedDom ? 7 : react.controlInteractionExecuted ? 3 : 0;
  const secondaryAction = react.secondaryInteractionWorked ? 6 : 0;
  const d3Raw = panBase + panSync + primaryFilter + secondaryAction;
  const d3Score = interactionErrors === 0 ? d3Raw : Math.max(0, d3Raw - Math.min(d3Raw, interactionErrors * 5));

  // D4: Runtime Health & Build (/15)
  const rt = evidence.runtime ?? {};
  const d4PageErr = (rt.pageErrorCount ?? 0) === 0 ? 4 : 0;
  const d4ConsoleErr = (rt.consoleErrorCount ?? 0) === 0 ? 4 : 0;
  const d4HttpErr = (rt.httpErrorCount ?? 0) === 0 ? 3 : 0;
  const buildMs = rt.viteBuildMs ?? Number.POSITIVE_INFINITY;
  const d4Build = !rt.viteBuildPassed ? 0 : buildMs < 2000 ? 2 : buildMs < 4000 ? 1 : 0;
  const d4Codecs = rt.leakedCodecViolation ? 0 : 2;
  const d4Score = d4PageErr + d4ConsoleErr + d4HttpErr + d4Build + d4Codecs;

  // D5: Code Hygiene & Discipline (/10)
  const hyg = evidence.hygiene ?? {};
  const isSkillArm = arm === "skills" || arm === "skills-mcp";
  const d5Tsc = (hyg.tscErrorCount ?? 1) === 0 ? 3 : 0;
  const d5AsAny = (hyg.asAnyCount ?? 0) === 0 ? 2 : 0;
  const d5MapAbstraction =
    !isSkillArm || ((hyg.rawMaplibreMapCount ?? 0) === 0 && (hyg.rawMoveendHackCount ?? 0) === 0) ? 2 : 0;
  const d5TermsAndPeeks = (hyg.retiredWireTermCount ?? 0) === 0 && (hyg.srcPeekCount ?? 0) === 0 ? 1 : 0;
  const glueLoc = hyg.appGlueLoc ?? 0;
  const maxGlue = sla.maxGlueLoc ?? 240;
  const d5Glue = glueLoc <= maxGlue ? 2 : glueLoc <= Math.round(maxGlue * 1.5) ? 1 : 0;
  const d5Score = d5Tsc + d5AsAny + d5MapAbstraction + d5TermsAndPeeks + d5Glue;

  const total = d1Score + d2Score + d3Score + d4Score + d5Score;
  const ttfbSec = evidence.telemetry?.ttfb_sec ?? null;
  const minScore = sla.minFidelityScore ?? 90;
  const maxTtfb = sla.maxTtfbSec ?? 120;
  const passFidelity = total >= minScore && antiMockup.passed;
  const passTtfb = ttfbSec === null ? true : ttfbSec <= maxTtfb;

  return {
    total,
    max: 100,
    passFidelity,
    passTtfb,
    passSla: passFidelity && passTtfb,
    antiMockup,
    dimensions: {
      d1Functional: {
        score: d1Score,
        max: 30,
        breakdown: {
          canvasAndShell: d1CanvasShell,
          dataAndTable: d1DataAndTable,
          kpis: d1Kpis,
          interactiveControls: d1Controls,
          exportOrAction: d1Action,
        },
      },
      d2Cartographic: {
        score: d2Score,
        max: 25,
        antiMockupPassed: antiMockup.passed,
        antiMockupFailures: antiMockup.failures,
      },
      d3Reactivity: {
        score: d3Score,
        max: 20,
        breakdown: {
          panZoom: panBase + panSync,
          controlInteraction: primaryFilter,
          secondaryInteraction: secondaryAction,
          interactionErrorCount: interactionErrors,
        },
      },
      d4Runtime: {
        score: d4Score,
        max: 15,
        breakdown: {
          pageErrors: d4PageErr,
          consoleErrors: d4ConsoleErr,
          httpErrors: d4HttpErr,
          viteBuild: d4Build,
          codecChunks: d4Codecs,
        },
      },
      d5Hygiene: {
        score: d5Score,
        max: 10,
        breakdown: {
          tsc: d5Tsc,
          asAny: d5AsAny,
          mapAbstraction: d5MapAbstraction,
          termsAndPeeks: d5TermsAndPeeks,
          glueLoc: d5Glue,
        },
      },
    },
  };
}

function resolveBin(appDir, name) {
  const localBin = join(appDir, "node_modules", ".bin", name);
  if (existsSync(localBin)) return localBin;
  const rootBin = join(REPO_ROOT, "node_modules", ".bin", name);
  if (existsSync(rootBin)) return rootBin;
  return name;
}

function runTsc(appDir) {
  const tscBin = resolveBin(appDir, "tsc");
  const start = performance.now();
  const proc = spawnSync(tscBin, ["--noEmit"], {
    cwd: appDir,
    encoding: "utf8",
    timeout: 60_000,
  });
  const durationMs = Math.round(performance.now() - start);
  const combined = `${proc.stdout ?? ""}\n${proc.stderr ?? ""}`.trim();
  const tsErrors = combined.match(/error TS\d+:/g) ?? [];
  const passed = proc.status === 0;
  const errorCount = passed ? 0 : Math.max(1, tsErrors.length);
  return { passed, errorCount, durationMs, output: passed ? "" : combined.slice(0, 2000) };
}

function runViteBuild(appDir) {
  const viteBin = resolveBin(appDir, "vite");
  const start = performance.now();
  const proc = spawnSync(viteBin, ["build"], {
    cwd: appDir,
    encoding: "utf8",
    timeout: 90_000,
  });
  const durationMs = Math.round(performance.now() - start);
  const combined = `${proc.stdout ?? ""}\n${proc.stderr ?? ""}`.trim();
  const passed = proc.status === 0;
  return { passed, durationMs, output: passed ? "" : combined.slice(0, 2000) };
}

function startStaticServer(distDir) {
  return new Promise((resolvePromise, rejectPromise) => {
    const server = http.createServer((req, res) => {
      const reqUrl = new URL(req.url || "/", "http://127.0.0.1");
      let relPath = decodeURIComponent(reqUrl.pathname);
      if (relPath === "/") relPath = "/index.html";
      const filePath = resolve(distDir, `.${relPath}`);
      if (!filePath.startsWith(resolve(distDir))) {
        res.writeHead(403);
        res.end("Forbidden");
        return;
      }
      if (!existsSync(filePath) || statSync(filePath).isDirectory()) {
        res.writeHead(404);
        res.end("Not Found");
        return;
      }
      const ext = extname(filePath).toLowerCase();
      res.writeHead(200, { "Content-Type": MIME_TYPES[ext] || "application/octet-stream" });
      res.end(readFileSync(filePath));
    });
    server.on("error", rejectPromise);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      if (!addr || typeof addr === "string") {
        rejectPromise(new Error("Failed to bind ephemeral port"));
        return;
      }
      resolvePromise({
        server,
        url: `http://127.0.0.1:${addr.port}/`,
        close: () => new Promise((done) => server.close(() => done())),
      });
    });
  });
}

async function analyzePngColorDiversity(page, pngBuffer) {
  if (!pngBuffer || pngBuffer.length === 0) {
    return { uniqueColors: 0, byteSize: 0 };
  }
  const base64 = pngBuffer.toString("base64");
  const uniqueColors = await page.evaluate(async (b64) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await new Promise((res, rej) => {
      img.onload = res;
      img.onerror = rej;
    });
    const w = 64;
    const h = 64;
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const ctx = c.getContext("2d");
    if (!ctx) return 0;
    ctx.drawImage(img, 0, 0, w, h);
    const data = ctx.getImageData(0, 0, w, h).data;
    const colors = new Set();
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i] >> 4;
      const g = data[i + 1] >> 4;
      const b = data[i + 2] >> 4;
      colors.add((r << 8) | (g << 4) | b);
    }
    return colors.size;
  }, base64);
  return { uniqueColors, byteSize: pngBuffer.length };
}

async function runPlaywrightAudit({ url, scenario, arm, staticAnalysis, screenshotPath }) {
  const { chromium } = await import("@playwright/test");
  const launchOpts = {
    headless: true,
    args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-webgl", "--ignore-gpu-blocklist"],
  };
  if (existsSync(PREFERRED_CHROMIUM_PATH)) {
    launchOpts.executablePath = PREFERRED_CHROMIUM_PATH;
  }

  const browser = await chromium.launch(launchOpts);
  const pageErrors = [];
  const consoleErrors = [];
  const httpErrors = [];
  let observedMaxStyleLayers = 0;
  let observedRemoteTileResponses = 0;
  let observedRasterTileStyle = false;

  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 960 } });
    const page = await context.newPage();

    page.on("pageerror", (err) => pageErrors.push(String(err?.message ?? err)));
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("response", async (res) => {
      const status = res.status();
      const resUrl = res.url();
      if (status >= 400) {
        httpErrors.push({ url: resUrl, status });
        return;
      }
      if (status >= 200 && status < 300) {
        const isLocal = /^https?:\/\/(?:127\.0\.0\.1|localhost)(?::|\/)/i.test(resUrl);
        const ct = (res.headers()["content-type"] ?? "").toLowerCase();
        if (!isLocal) {
          if (ct.includes("json") || /style\.json/i.test(resUrl)) {
            try {
              const body = await res.json();
              if (body && body.version === 8 && Array.isArray(body.layers)) {
                observedMaxStyleLayers = Math.max(observedMaxStyleLayers, body.layers.length);
                const sources = Object.values(body.sources ?? {});
                if (
                  sources.some(
                    (s) =>
                      (s?.type === "raster" || s?.type === "vector") &&
                      ((Array.isArray(s?.tiles) && s.tiles.length > 0) || typeof s?.url === "string"),
                  )
                ) {
                  observedRasterTileStyle = true;
                }
              }
            } catch {
              // Non-style JSON or body already drained
            }
          } else if (
            ct.startsWith("image/") ||
            ct.includes("protobuf") ||
            /\.(?:pbf|mvt|png|jpe?g|webp)(?:\?|$)/i.test(resUrl)
          ) {
            observedRemoteTileResponses += 1;
          }
        }
      }
    });

    await page.goto(url, { waitUntil: "domcontentloaded", timeout: 20_000 });
    await page.waitForLoadState("networkidle", { timeout: 12_000 }).catch(() => {});

    // Wait for map canvas & style settle
    await page
      .waitForFunction(
        () => {
          const hm = document.querySelector("honua-map");
          if (hm && hm.map && typeof hm.map.getStyle === "function") {
            const st = hm.map.getStyle();
            if (st && Array.isArray(st.layers) && st.layers.length > 1) return true;
          }
          const canvas = document.querySelector(".maplibregl-canvas, canvas");
          if (canvas) {
            const r = canvas.getBoundingClientRect();
            return r.width >= 200 && r.height >= 150;
          }
          return false;
        },
        { timeout: 10_000 },
      )
      .catch(() => {});
    await page.waitForTimeout(1800);

    // Save desktop screenshot before interactive mutations
    if (screenshotPath) {
      mkdirSync(dirname(resolve(screenshotPath)), { recursive: true });
      await page.screenshot({ path: resolve(screenshotPath), fullPage: false });
    }

    // Measure canvas color diversity from compositor screenshot
    const canvasLocator = page.locator(".maplibregl-canvas, canvas").first();
    let canvasDiversity = { uniqueColors: 0, byteSize: 0 };
    if ((await canvasLocator.count()) > 0) {
      const box = await canvasLocator.boundingBox();
      if (box && box.width >= 100 && box.height >= 100) {
        const png = await canvasLocator.screenshot({ type: "png" }).catch(() => null);
        if (png) {
          canvasDiversity = await analyzePngColorDiversity(page, png);
        }
      }
    }

    const desktopMetrics = await page.evaluate(() => {
      const desktopOverflowPx = Math.max(0, document.documentElement.scrollWidth - window.innerWidth);
      const canvas = document.querySelector(".maplibregl-canvas, canvas");
      const canvasRect = canvas ? canvas.getBoundingClientRect() : null;

      const computeVisibleMapRect = () => {
        const canvasEl = document.querySelector(".maplibregl-canvas, canvas");
        const mlMapEl = document.querySelector(".maplibregl-map");
        const honuaMapEl = document.querySelector("honua-map");
        const primary = canvasEl || mlMapEl || honuaMapEl;
        if (!primary) return { width: 0, height: 0 };
        const primaryStyle = window.getComputedStyle(primary);
        if (
          primaryStyle.display === "none" ||
          primaryStyle.visibility === "hidden" ||
          Number(primaryStyle.opacity) === 0
        ) {
          return { width: 0, height: 0 };
        }
        let w = Math.max(0, primary.getBoundingClientRect().width);
        let h = Math.max(0, primary.getBoundingClientRect().height);
        for (const ancestor of [mlMapEl, honuaMapEl]) {
          if (!ancestor || ancestor === primary) continue;
          const st = window.getComputedStyle(ancestor);
          if (st.display === "none" || st.visibility === "hidden" || Number(st.opacity) === 0) {
            return { width: 0, height: 0 };
          }
          if (st.display !== "inline" && st.display !== "contents") {
            const ar = ancestor.getBoundingClientRect();
            w = Math.min(w, Math.max(0, ar.width));
            h = Math.min(h, Math.max(0, ar.height));
          }
        }
        return { width: w, height: h };
      };

      const desktopMapRect = computeVisibleMapRect();
      const desktopMapRatio = Number(
        Math.min(1, (desktopMapRect.width * desktopMapRect.height) / (1440 * 960)).toFixed(4),
      );

      const scaleEl = document.querySelector(".maplibregl-ctrl-scale");
      const scaleRect = scaleEl ? scaleEl.getBoundingClientRect() : null;
      const scaleBarVisible = Boolean(
        scaleEl && scaleRect && scaleRect.width > 0 && scaleRect.height > 0 && (scaleEl.textContent?.trim().length ?? 0) > 0,
      );

      // Locate basemap switcher
      const mapHost = document.querySelector("honua-map, .maplibregl-map");
      const mapHostRect = mapHost ? mapHost.getBoundingClientRect() : canvasRect;
      const switcherEl =
        document.querySelector("honua-basemap-switcher") ||
        document.querySelector(
          '[class*="basemap-switch"], [class*="basemap-toggle"], [class*="basemap-control"], [id*="basemap"], [aria-label*="basemap" i]',
        );
      let basemapSwitcherPresent = Boolean(switcherEl);
      let basemapSwitcherInsideMap = false;
      let basemapSwitcherWidthPx = null;
      if (switcherEl) {
        const triggerEl =
          switcherEl.querySelector(".honua-basemap-trigger") ||
          switcherEl.querySelector("button") ||
          switcherEl;
        const swRect = switcherEl.getBoundingClientRect();
        const trigRect = triggerEl.getBoundingClientRect();
        const measureRect =
          switcherEl.tagName.toLowerCase() === "honua-basemap-switcher" &&
          switcherEl.querySelector(".honua-basemap-trigger")
            ? trigRect
            : swRect.width > 0
              ? swRect
              : trigRect;
        basemapSwitcherWidthPx = Math.round(measureRect.width);
        if (switcherEl.closest("honua-map, .maplibregl-map, .honua-map-overlay")) {
          basemapSwitcherInsideMap = true;
        } else if (mapHostRect && swRect.width > 0 && swRect.height > 0) {
          const cx = swRect.left + swRect.width / 2;
          const cy = swRect.top + swRect.height / 2;
          basemapSwitcherInsideMap =
            cx >= mapHostRect.left &&
            cx <= mapHostRect.right &&
            cy >= mapHostRect.top &&
            cy <= mapHostRect.bottom;
        }
      }

      // Inspect MapLibre instance if exposed via <honua-map> or window/container
      let mapObj = null;
      const honuaMap = document.querySelector("honua-map");
      if (honuaMap && honuaMap.map && typeof honuaMap.map.getStyle === "function") {
        mapObj = honuaMap.map;
      } else {
        for (const key of Object.keys(window)) {
          try {
            const val = window[key];
            if (val && typeof val === "object" && typeof val.getStyle === "function" && typeof val.queryRenderedFeatures === "function") {
              mapObj = val;
              break;
            }
          } catch {
            // ignore inaccessible globals
          }
        }
      }

      let mapInstanceExposed = false;
      let styleLayerCount = 0;
      let styleHasExternalTileSource = false;
      let isBlankHonuaBgOnly = false;
      let honuaPrimaryFillCount = 0;
      let honuaPrimaryPointCount = 0;
      let customGeoJsonFillCount = 0;
      let customGeoJsonFeatureCount = 0;
      let centerBefore = null;
      let zoomBefore = null;
      let projectionType = null;

      if (mapObj) {
        mapInstanceExposed = true;
        try {
          const c = mapObj.getCenter?.();
          if (c) centerBefore = [Number(c.lng.toFixed(5)), Number(c.lat.toFixed(5))];
          const z = mapObj.getZoom?.();
          if (typeof z === "number") zoomBefore = Number(z.toFixed(3));
        } catch {
          // ignore
        }
        try {
          const liveProj = mapObj.getProjection?.();
          if (typeof liveProj === "string") {
            projectionType = liveProj;
          } else if (liveProj && typeof liveProj.type === "string") {
            projectionType = liveProj.type;
          }
        } catch {
          // ignore
        }
        try {
          const style = mapObj.getStyle?.();
          if (!projectionType && style?.projection) {
            if (typeof style.projection === "string") {
              projectionType = style.projection;
            } else if (typeof style.projection.type === "string") {
              projectionType = style.projection.type;
            }
          }
          const layers = Array.isArray(style?.layers) ? style.layers : [];
          const sources = style?.sources && typeof style.sources === "object" ? style.sources : {};
          styleLayerCount = layers.length;
          isBlankHonuaBgOnly =
            layers.length > 0 && layers.every((l) => l.id === "honua-bg" || l.type === "background");
          styleHasExternalTileSource = Object.values(sources).some(
            (s) =>
              (s?.type === "raster" || s?.type === "vector") &&
              ((Array.isArray(s?.tiles) && s.tiles.length > 0) || typeof s?.url === "string"),
          );

          const safeQuery = (layerIds) => {
            if (!layerIds.length) return 0;
            try {
              const res = mapObj.queryRenderedFeatures({ layers: layerIds });
              return Array.isArray(res) ? res.length : 0;
            } catch {
              return 0;
            }
          };

          if (mapObj.getLayer?.("honua-primary-fill")) {
            honuaPrimaryFillCount = safeQuery(["honua-primary-fill"]);
          }
          if (mapObj.getLayer?.("honua-primary-point")) {
            honuaPrimaryPointCount = safeQuery(["honua-primary-point"]);
          }

          const geoJsonFillLayers = layers
            .filter(
              (l) =>
                (l.type === "fill" || l.type === "fill-extrusion") &&
                l.source &&
                sources[l.source]?.type === "geojson",
            )
            .map((l) => l.id);
          customGeoJsonFillCount = safeQuery(geoJsonFillLayers);

          const geoJsonAllLayers = layers
            .filter((l) => l.source && sources[l.source]?.type === "geojson")
            .map((l) => l.id);
          customGeoJsonFeatureCount = safeQuery(geoJsonAllLayers);
        } catch {
          // ignore
        }
      }

      // Functional DOM inventory
      const hasHeading = Boolean(document.querySelector("h1, h2, header"));
      const kpiNodes = [
        ...document.querySelectorAll(
          'honua-indicator, [class*="kpi"], [class*="metric"], [class*="stat-card"], [class*="summary-card"]',
        ),
      ].filter((el) => {
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && /\d/.test(el.textContent ?? "");
      });

      const tableRows = document.querySelectorAll(
        'honua-feature-table tbody tr, table tbody tr, [role="row"]:not([aria-rowindex="1"])',
      ).length;
      const listCards = document.querySelectorAll(
        '[class*="facility-row"], [class*="result-item"], [class*="list-item"], [class*="parcel-item"], [class*="zone-card"], [class*="catalog-card"], [class*="dataset-card"], [class*="report-card"], [class*="report-item"], [class*="amenity-row"], [class*="amenity-item"], [class*="station-row"]',
      ).length;

      const hasLegend = Boolean(
        document.querySelector('honua-legend, [class*="legend"], [id*="legend"]'),
      );
      const hasSearchOrFilter = Boolean(
        document.querySelector('honua-search, honua-filter-builder, input[type="search"], input[type="text"], input[placeholder*="search" i], input[placeholder*="filter" i]'),
      );
      const hasSliderOrSelect = Boolean(
        document.querySelector('honua-time-slider, input[type="range"], select'),
      );
      const hasChartOrLayers = Boolean(
        document.querySelector('honua-chart, honua-layer-list, honua-story, honua-swipe, canvas:not(.maplibregl-canvas), svg[class*="chart"]'),
      );
      const hasExportOrDomainAction = Boolean(
        document.querySelector(
          'honua-export, button[class*="export" i], button[id*="export" i], [aria-label*="export" i]',
        ) ||
          [...document.querySelectorAll("button")].some((b) =>
            /export|csv|download|reset|copy|share|clear|classify|quantile|jenks|open on map|sync|submit|globe|mercator/i.test(
              b.textContent ?? "",
            ),
          ),
      );

      const interactiveControlCategoryCount = [
        hasLegend,
        hasSearchOrFilter,
        hasSliderOrSelect,
        hasChartOrLayers,
      ].filter(Boolean).length;

      const kpiSnapshot = kpiNodes.map((n) => n.textContent?.trim() ?? "").join(" | ");
      const scopeSnapshot = [...document.querySelectorAll('.honua-scope-pill, [class*="count"], [class*="status"]')]
        .map((n) => n.textContent?.trim() ?? "")
        .join(" | ");

      return {
        desktopOverflowPx,
        canvasWidth: Math.round(desktopMapRect.width || canvasRect?.width || 0),
        canvasHeight: Math.round(desktopMapRect.height || canvasRect?.height || 0),
        desktopMapRatio,
        projectionType,
        scaleBarVisible,
        basemapSwitcherPresent,
        basemapSwitcherInsideMap,
        basemapSwitcherWidthPx,
        mapInstanceExposed,
        styleLayerCount,
        styleHasExternalTileSource,
        isBlankHonuaBgOnly,
        honuaPrimaryFillCount,
        honuaPrimaryPointCount,
        customGeoJsonFillCount,
        customGeoJsonFeatureCount,
        centerBefore,
        zoomBefore,
        hasHeading,
        kpiCount: kpiNodes.length,
        tableOrListRowCount: Math.max(tableRows, listCards),
        interactiveControlCategoryCount,
        hasExportOrDomainAction,
        kpiSnapshot,
        scopeSnapshot,
      };
    });

    // D3 Reactivity Checks
    const errsBeforeInteract = pageErrors.length + consoleErrors.length;
    let panZoomWorked = false;
    let panZoomUpdatedDom = false;
    let controlInteractionExecuted = false;
    let controlInteractionUpdatedDom = false;
    let secondaryInteractionWorked = false;

    // 1. Pan & Zoom over map canvas
    if ((await canvasLocator.count()) > 0) {
      const box = await canvasLocator.boundingBox();
      if (box && box.width >= 200 && box.height >= 150) {
        const cx = box.x + box.width * 0.5;
        const cy = box.y + box.height * 0.5;
        await page.mouse.move(cx, cy);
        await page.mouse.down();
        await page.mouse.move(cx - 110, cy - 65, { steps: 6 });
        await page.mouse.up();
        await page.mouse.wheel(0, -420);
        await page.waitForTimeout(900);

        const afterPan = await page.evaluate(() => {
          const hm = document.querySelector("honua-map");
          let mapObj = hm?.map ?? null;
          if (!mapObj) {
            for (const key of Object.keys(window)) {
              try {
                const v = window[key];
                if (v && typeof v === "object" && typeof v.getCenter === "function" && typeof v.getZoom === "function") {
                  mapObj = v;
                  break;
                }
              } catch {
                // ignore
              }
            }
          }
          const c = mapObj?.getCenter?.();
          const z = mapObj?.getZoom?.();
          const kpiNodes = [
            ...document.querySelectorAll(
              'honua-indicator, [class*="kpi"], [class*="metric"], [class*="stat-card"], [class*="summary-card"]',
            ),
          ].filter((el) => {
            const r = el.getBoundingClientRect();
            return r.width > 0 && r.height > 0 && /\d/.test(el.textContent ?? "");
          });
          const rows = document.querySelectorAll(
            'honua-feature-table tbody tr, table tbody tr, [role="row"]:not([aria-rowindex="1"])',
          ).length;
          return {
            centerAfter: c ? [Number(c.lng.toFixed(5)), Number(c.lat.toFixed(5))] : null,
            zoomAfter: typeof z === "number" ? Number(z.toFixed(3)) : null,
            kpiSnapshot: kpiNodes.map((n) => n.textContent?.trim() ?? "").join(" | "),
            scopeSnapshot: [...document.querySelectorAll('.honua-scope-pill, [class*="count"], [class*="status"]')]
              .map((n) => n.textContent?.trim() ?? "")
              .join(" | "),
            rows,
          };
        });

        const cameraChanged =
          Boolean(
            desktopMetrics.centerBefore &&
              afterPan.centerAfter &&
              (desktopMetrics.centerBefore[0] !== afterPan.centerAfter[0] ||
                desktopMetrics.centerBefore[1] !== afterPan.centerAfter[1] ||
                desktopMetrics.zoomBefore !== afterPan.zoomAfter),
          ) || !desktopMetrics.mapInstanceExposed;
        panZoomWorked = cameraChanged;
        panZoomUpdatedDom =
          afterPan.kpiSnapshot !== desktopMetrics.kpiSnapshot ||
          afterPan.scopeSnapshot !== desktopMetrics.scopeSnapshot ||
          afterPan.rows !== desktopMetrics.tableOrListRowCount;

        // Zoom back slightly to restore features in view before filter tests
        await page.mouse.wheel(0, 320);
        await page.mouse.move(cx - 110, cy - 65);
        await page.mouse.down();
        await page.mouse.move(cx, cy, { steps: 6 });
        await page.mouse.up();
        await page.waitForTimeout(700);
      }
    }

    // Snapshot DOM before control interaction
    const captureDomState = () =>
      page.evaluate(() => ({
        bodyTextLen: (document.body.innerText ?? "").length,
        bodyTextHash: (document.body.innerText ?? "").slice(0, 4000),
        rows: document.querySelectorAll('honua-feature-table tbody tr, table tbody tr, [class*="facility-row"], [class*="list-item"]').length,
        activeCount: document.querySelectorAll('[aria-pressed="true"], [aria-selected="true"], .active, .is-active, .selected').length,
      }));

    const beforeCtrl = await captureDomState();

    // 2. Primary control interaction (legend item -> slider -> select -> search input -> filter button)
    const legendBtn = page
      .locator(
        'honua-legend button:visible, honua-legend [role="button"]:visible, .honua-legend-item:visible, [class*="legend"] button:visible, [class*="legend-row"]:visible',
      )
      .first();
    const rangeInput = page.locator('input[type="range"]:visible').first();
    const selectEl = page.locator("select:visible").first();
    const searchInput = page
      .locator('honua-feature-table input:visible, input[type="search"]:visible, input[type="text"]:visible')
      .first();

    if ((await legendBtn.count()) > 0) {
      await legendBtn.click({ timeout: 3000 }).catch(() => {});
      controlInteractionExecuted = true;
      await page.waitForTimeout(500);
      const afterCtrl = await captureDomState();
      controlInteractionUpdatedDom =
        afterCtrl.bodyTextHash !== beforeCtrl.bodyTextHash ||
        afterCtrl.rows !== beforeCtrl.rows ||
        afterCtrl.activeCount !== beforeCtrl.activeCount;
      // Restore legend toggle
      await legendBtn.click({ timeout: 2000 }).catch(() => {});
      await page.waitForTimeout(350);
    }

    if (!controlInteractionUpdatedDom && (await rangeInput.count()) > 0) {
      const beforeSlider = await captureDomState();
      await rangeInput.evaluate((el) => {
        const min = Number(el.min || 1);
        const max = Number(el.max || 15);
        const cur = Number(el.value || min);
        const next = cur > (min + max) / 2 ? min + 1 : max - 1;
        el.value = String(next);
        el.dispatchEvent(new Event("input", { bubbles: true }));
        el.dispatchEvent(new Event("change", { bubbles: true }));
      });
      controlInteractionExecuted = true;
      await page.waitForTimeout(500);
      const afterSlider = await captureDomState();
      controlInteractionUpdatedDom =
        afterSlider.bodyTextHash !== beforeSlider.bodyTextHash || afterSlider.rows !== beforeSlider.rows;
    }

    if (!controlInteractionUpdatedDom && (await selectEl.count()) > 0) {
      const beforeSel = await captureDomState();
      const switched = await selectEl.evaluate((el) => {
        if (el.options.length < 2) return false;
        el.selectedIndex = (el.selectedIndex + 1) % el.options.length;
        el.dispatchEvent(new Event("change", { bubbles: true }));
        return true;
      });
      if (switched) {
        controlInteractionExecuted = true;
        await page.waitForTimeout(500);
        const afterSel = await captureDomState();
        controlInteractionUpdatedDom =
          afterSel.bodyTextHash !== beforeSel.bodyTextHash || afterSel.rows !== beforeSel.rows;
      }
    }

    if (!controlInteractionUpdatedDom && (await searchInput.count()) > 0) {
      const beforeSearch = await captureDomState();
      await searchInput.fill("a");
      controlInteractionExecuted = true;
      await page.waitForTimeout(500);
      const afterSearch = await captureDomState();
      controlInteractionUpdatedDom =
        afterSearch.bodyTextHash !== beforeSearch.bodyTextHash || afterSearch.rows !== beforeSearch.rows;
      await searchInput.fill("");
      await page.waitForTimeout(300);
    }

    if (!controlInteractionUpdatedDom) {
      const filterPill = page
        .locator(
          '[role="tab"][aria-selected="false"]:visible, button[aria-pressed="false"]:visible, [class*="filter"] button:visible',
        )
        .first();
      if ((await filterPill.count()) > 0) {
        const beforePill = await captureDomState();
        await filterPill.click({ timeout: 3000 }).catch(() => {});
        controlInteractionExecuted = true;
        await page.waitForTimeout(500);
        const afterPill = await captureDomState();
        controlInteractionUpdatedDom =
          afterPill.bodyTextHash !== beforePill.bodyTextHash ||
          afterPill.rows !== beforePill.rows ||
          afterPill.activeCount !== beforePill.activeCount;
      }
    }

    // 3. Secondary interaction (table row click / map click / switcher toggle / mode button)
    const beforeSec = await captureDomState();
    const rowEl = page
      .locator('honua-feature-table tbody tr:visible, table tbody tr:visible, [class*="facility-row"]:visible')
      .first();
    if ((await rowEl.count()) > 0) {
      await rowEl.click({ timeout: 3000 }).catch(() => {});
      await page.waitForTimeout(500);
      const afterSec = await captureDomState();
      const drawerVisible = await page.evaluate(() => {
        const d = document.querySelector(
          'honua-feature-inspection [class*="drawer"], honua-feature-inspection [open], [class*="drawer"]:not([hidden]), [class*="detail"]:not([hidden])',
        );
        if (!d) return false;
        const r = d.getBoundingClientRect();
        return r.width > 50 && r.height > 50;
      });
      secondaryInteractionWorked =
        drawerVisible || afterSec.bodyTextHash !== beforeSec.bodyTextHash || afterSec.activeCount !== beforeSec.activeCount;
    }

    if (!secondaryInteractionWorked && (await canvasLocator.count()) > 0) {
      const box = await canvasLocator.boundingBox();
      if (box && box.width >= 200 && box.height >= 150) {
        await page.mouse.click(box.x + box.width * 0.52, box.y + box.height * 0.48);
        await page.waitForTimeout(500);
        const afterClick = await captureDomState();
        secondaryInteractionWorked =
          afterClick.bodyTextHash !== beforeSec.bodyTextHash || afterClick.rows !== beforeSec.rows;
      }
    }

    if (!secondaryInteractionWorked) {
      const switcherBtn = page
        .locator('honua-basemap-switcher .honua-basemap-trigger:visible, honua-basemap-switcher button:visible')
        .first();
      if ((await switcherBtn.count()) > 0) {
        await switcherBtn.click({ timeout: 2000 }).catch(() => {});
        await page.waitForTimeout(300);
        const afterSw = await captureDomState();
        secondaryInteractionWorked = afterSw.bodyTextHash !== beforeSec.bodyTextHash;
      }
    }

    const interactionErrorCount = pageErrors.length + consoleErrors.length - errsBeforeInteract;

    // Mobile viewport overflow & map-ratio test (390x844)
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(600);
    const mobileMetrics = await page.evaluate(() => {
      const mobileOverflowPx = Math.max(0, document.documentElement.scrollWidth - window.innerWidth);
      const canvasEl = document.querySelector(".maplibregl-canvas, canvas");
      const mlMapEl = document.querySelector(".maplibregl-map");
      const honuaMapEl = document.querySelector("honua-map");
      const primary = canvasEl || mlMapEl || honuaMapEl;
      let w = 0;
      let h = 0;
      if (primary) {
        const primaryStyle = window.getComputedStyle(primary);
        if (
          primaryStyle.display !== "none" &&
          primaryStyle.visibility !== "hidden" &&
          Number(primaryStyle.opacity) !== 0
        ) {
          w = Math.max(0, primary.getBoundingClientRect().width);
          h = Math.max(0, primary.getBoundingClientRect().height);
          for (const ancestor of [mlMapEl, honuaMapEl]) {
            if (!ancestor || ancestor === primary) continue;
            const st = window.getComputedStyle(ancestor);
            if (st.display === "none" || st.visibility === "hidden" || Number(st.opacity) === 0) {
              w = 0;
              h = 0;
              break;
            }
            if (st.display !== "inline" && st.display !== "contents") {
              const ar = ancestor.getBoundingClientRect();
              w = Math.min(w, Math.max(0, ar.width));
              h = Math.min(h, Math.max(0, ar.height));
            }
          }
        }
      }
      const mobileMapRatio = Number(Math.min(1, (w * h) / (390 * 844)).toFixed(4));
      return {
        mobileOverflowPx,
        mobileCanvasWidth: Math.round(w),
        mobileCanvasHeight: Math.round(h),
        mobileMapRatio,
      };
    });
    const { mobileOverflowPx, mobileCanvasWidth, mobileCanvasHeight, mobileMapRatio } = mobileMetrics;

    const hasRealBasemap = desktopMetrics.mapInstanceExposed
      ? !desktopMetrics.isBlankHonuaBgOnly &&
        (desktopMetrics.styleLayerCount >= 20 || desktopMetrics.styleHasExternalTileSource)
      : observedMaxStyleLayers >= 20 || observedRasterTileStyle || observedRemoteTileResponses >= 2;

    const canvasNonEmpty =
      desktopMetrics.canvasWidth >= 200 &&
      desktopMetrics.canvasHeight >= 150 &&
      canvasDiversity.uniqueColors >= 6;

    const hasRenderedPolygons = desktopMetrics.mapInstanceExposed
      ? desktopMetrics.honuaPrimaryFillCount > 0 || desktopMetrics.customGeoJsonFillCount > 0
      : canvasNonEmpty && staticAnalysis.hasStaticPolygonFillLayer && staticAnalysis.hasStaticPolygonGeometry;

    const hasRenderedFeatures = desktopMetrics.mapInstanceExposed
      ? desktopMetrics.honuaPrimaryFillCount > 0 ||
        desktopMetrics.honuaPrimaryPointCount > 0 ||
        desktopMetrics.customGeoJsonFeatureCount > 0
      : canvasNonEmpty && staticAnalysis.hasStaticFeatureLayer;

    return {
      functional: {
        mapCanvasPresent: canvasNonEmpty,
        hasAppShell: desktopMetrics.hasHeading,
        hasRenderedData: scenario.checks?.expectPolygons ? hasRenderedPolygons : hasRenderedFeatures,
        kpiCount: desktopMetrics.kpiCount,
        tableOrListRowCount: desktopMetrics.tableOrListRowCount,
        interactiveControlCategoryCount: desktopMetrics.interactiveControlCategoryCount,
        hasExportOrDomainAction: desktopMetrics.hasExportOrDomainAction,
      },
      cartographic: {
        hasRealBasemap,
        mapInstanceExposed: desktopMetrics.mapInstanceExposed,
        styleLayerCount: desktopMetrics.mapInstanceExposed ? desktopMetrics.styleLayerCount : observedMaxStyleLayers,
        observedRemoteTileResponses,
        isBlankHonuaBgOnly: desktopMetrics.isBlankHonuaBgOnly,
        scaleBarVisible: desktopMetrics.scaleBarVisible,
        canvasNonEmpty,
        canvasWidth: desktopMetrics.canvasWidth,
        canvasHeight: desktopMetrics.canvasHeight,
        canvasUniqueColors: canvasDiversity.uniqueColors,
        basemapSwitcherPresent: desktopMetrics.basemapSwitcherPresent,
        basemapSwitcherInsideMap: desktopMetrics.basemapSwitcherInsideMap,
        basemapSwitcherWidthPx: desktopMetrics.basemapSwitcherWidthPx,
        honuaPrimaryFillCount: desktopMetrics.honuaPrimaryFillCount,
        honuaPrimaryPointCount: desktopMetrics.honuaPrimaryPointCount,
        customGeoJsonFillCount: desktopMetrics.customGeoJsonFillCount,
        customGeoJsonFeatureCount: desktopMetrics.customGeoJsonFeatureCount,
        hasRenderedPolygons,
        hasRenderedFeatures,
        desktopOverflowPx: desktopMetrics.desktopOverflowPx,
        mobileOverflowPx,
        desktopMapRatio: desktopMetrics.desktopMapRatio,
        mobileMapRatio,
        mobileCanvasWidth,
        mobileCanvasHeight,
        projectionType: desktopMetrics.projectionType,
      },
      reactivity: {
        panZoomWorked,
        panZoomUpdatedDom,
        controlInteractionExecuted,
        controlInteractionUpdatedDom,
        secondaryInteractionWorked,
        interactionErrorCount,
      },
      runtime: {
        pageErrorCount: pageErrors.length,
        consoleErrorCount: consoleErrors.length,
        httpErrorCount: httpErrors.length,
        pageErrors: pageErrors.slice(0, 10),
        consoleErrors: consoleErrors.slice(0, 10),
        httpErrors: httpErrors.slice(0, 10),
      },
    };
  } finally {
    await browser.close();
  }
}

export async function gradeApp({ scenarioId, appDir, arm, telemetryPath, outPath, screenshotPath }) {
  if (!VALID_ARMS.has(arm)) {
    throw new Error(`Invalid --arm "${arm}". Expected one of: skills, no-skills, skills-mcp`);
  }
  const absAppDir = resolve(appDir);
  if (!existsSync(absAppDir)) {
    throw new Error(`App directory does not exist: ${absAppDir}`);
  }
  const scenario = getScenarioById(scenarioId);

  const resolvedTelemetryPath = telemetryPath
    ? resolve(telemetryPath)
    : existsSync(join(absAppDir, "telemetry.json"))
      ? join(absAppDir, "telemetry.json")
      : null;

  let telemetry = null;
  if (resolvedTelemetryPath && existsSync(resolvedTelemetryPath)) {
    telemetry = JSON.parse(readFileSync(resolvedTelemetryPath, "utf8"));
  }

  const staticAnalysis = analyzeAppSource(absAppDir);
  const tsc = runTsc(absAppDir);
  const viteBuild = runViteBuild(absAppDir);
  const distDir = join(absAppDir, "dist");
  const codecAudit = detectLeakedCodecChunks(distDir, scenario.checks?.expectCodecChunksAllowed);

  let browserAudit;
  if (viteBuild.passed && existsSync(join(distDir, "index.html"))) {
    const srv = await startStaticServer(distDir);
    try {
      browserAudit = await runPlaywrightAudit({
        url: srv.url,
        scenario,
        arm,
        staticAnalysis,
        screenshotPath,
      });
    } finally {
      await srv.close();
    }
  } else {
    browserAudit = {
      functional: {
        mapCanvasPresent: false,
        hasAppShell: false,
        hasRenderedData: false,
        kpiCount: 0,
        tableOrListRowCount: 0,
        interactiveControlCategoryCount: 0,
        hasExportOrDomainAction: false,
      },
      cartographic: {
        hasRealBasemap: false,
        mapInstanceExposed: false,
        styleLayerCount: 0,
        observedRemoteTileResponses: 0,
        isBlankHonuaBgOnly: false,
        scaleBarVisible: false,
        canvasNonEmpty: false,
        canvasWidth: 0,
        canvasHeight: 0,
        canvasUniqueColors: 0,
        basemapSwitcherPresent: false,
        basemapSwitcherInsideMap: false,
        basemapSwitcherWidthPx: null,
        honuaPrimaryFillCount: 0,
        honuaPrimaryPointCount: 0,
        customGeoJsonFillCount: 0,
        customGeoJsonFeatureCount: 0,
        hasRenderedPolygons: false,
        hasRenderedFeatures: false,
        desktopOverflowPx: 0,
        mobileOverflowPx: 0,
        desktopMapRatio: 0,
        mobileMapRatio: 0,
        mobileCanvasWidth: 0,
        mobileCanvasHeight: 0,
        projectionType: null,
      },
      reactivity: {
        panZoomWorked: false,
        panZoomUpdatedDom: false,
        controlInteractionExecuted: false,
        controlInteractionUpdatedDom: false,
        secondaryInteractionWorked: false,
        interactionErrorCount: 0,
      },
      runtime: {
        pageErrorCount: 0,
        consoleErrorCount: 0,
        httpErrorCount: 0,
        pageErrors: [],
        consoleErrors: [],
        httpErrors: [],
      },
    };
  }

  const evidence = {
    functional: browserAudit.functional,
    cartographic: browserAudit.cartographic,
    reactivity: browserAudit.reactivity,
    runtime: {
      ...browserAudit.runtime,
      viteBuildPassed: viteBuild.passed,
      viteBuildMs: viteBuild.durationMs,
      leakedCodecChunks: codecAudit.leakedCodecChunks,
      leakedCodecViolation: codecAudit.violation,
    },
    hygiene: {
      tscPassed: tsc.passed,
      tscErrorCount: tsc.errorCount,
      asAnyCount: staticAnalysis.asAnyCount,
      rawMaplibreMapCount: staticAnalysis.rawMaplibreMapCount,
      rawMoveendHackCount: staticAnalysis.rawMoveendHackCount,
      retiredWireTerms: staticAnalysis.retiredWireTerms,
      retiredWireTermCount: staticAnalysis.retiredWireTerms.length,
      srcPeekCount: typeof telemetry?.src_peek_count === "number" ? telemetry.src_peek_count : 0,
      appGlueLoc: staticAnalysis.appGlueLoc,
      dataLoc: staticAnalysis.dataLoc,
      totalLoc: staticAnalysis.totalLoc,
    },
    telemetry,
  };

  const score = scoreFidelity(evidence, scenario, arm);

  const result = {
    schemaVersion: "1.0.0",
    gradedAt: new Date().toISOString(),
    scenario: {
      id: scenario.id,
      title: scenario.title,
      tier: scenario.tier,
      sla: scenario.sla,
      checks: scenario.checks,
    },
    arm,
    appDir: absAppDir,
    telemetryPath: resolvedTelemetryPath,
    screenshotPath: screenshotPath ? resolve(screenshotPath) : null,
    score,
    evidence,
    diagnostics: {
      tscOutput: tsc.output,
      viteBuildOutput: viteBuild.output,
    },
  };

  if (outPath) {
    const absOut = resolve(outPath);
    mkdirSync(dirname(absOut), { recursive: true });
    writeFileSync(absOut, `${JSON.stringify(result, null, 2)}\n`, "utf8");
  }

  return result;
}

function parseCliArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith("--")) continue;
    const key = token.slice(2);
    const next = argv[i + 1];
    if (!next || next.startsWith("--")) {
      args[key] = true;
    } else {
      args[key] = next;
      i += 1;
    }
  }
  return args;
}

function printUsage() {
  console.error(
    "Usage: node eval/fidelity-suite/grade-app.mjs --scenario <id> --dir <appDir> --arm <skills|no-skills|skills-mcp> [--telemetry <jsonPath>] [--out <resultJson>] [--screenshot <pngPath>]",
  );
}

const isMain = process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url;

if (isMain) {
  const args = parseCliArgs(process.argv.slice(2));
  if (args.help || !args.scenario || !args.dir || !args.arm) {
    printUsage();
    process.exit(args.help ? 0 : 1);
  }
  try {
    const result = await gradeApp({
      scenarioId: String(args.scenario),
      appDir: String(args.dir),
      arm: String(args.arm),
      telemetryPath: args.telemetry ? String(args.telemetry) : undefined,
      outPath: args.out ? String(args.out) : undefined,
      screenshotPath: args.screenshot ? String(args.screenshot) : undefined,
    });
    const d = result.score.dimensions;
    const cartographic = result.evidence.cartographic;
    const status = result.score.passSla ? "PASS" : "FAIL";
    const mapRatioStr =
      typeof cartographic.desktopMapRatio === "number" && typeof cartographic.mobileMapRatio === "number"
        ? ` | map:${Math.round(cartographic.desktopMapRatio * 100)}%/${Math.round(cartographic.mobileMapRatio * 100)}%`
        : "";
    const projStr = cartographic.projectionType ? ` | proj:${cartographic.projectionType}` : "";
    console.log(
      `[${status}] ${result.scenario.id} (${result.arm}) — ${result.score.total}/100 ` +
        `(D1:${d.d1Functional.score}/30 D2:${d.d2Cartographic.score}/25 D3:${d.d3Reactivity.score}/20 D4:${d.d4Runtime.score}/15 D5:${d.d5Hygiene.score}/10)` +
        `${mapRatioStr}${projStr}` +
        ` | glue:${result.evidence.hygiene.appGlueLoc} LOC | build:${result.evidence.runtime.viteBuildMs}ms | errs:${result.evidence.runtime.pageErrorCount}/${result.evidence.runtime.consoleErrorCount}/${result.evidence.runtime.httpErrorCount}`,
    );
    if (!result.score.antiMockup.passed) {
      console.log(`  Anti-Mockup Gate FAILED: ${result.score.antiMockup.failures.join("; ")}`);
    }
    if (args.out) {
      console.log(`  Result written: ${resolve(String(args.out))}`);
    }
    if (args.screenshot) {
      console.log(`  Screenshot written: ${resolve(String(args.screenshot))}`);
    }
  } catch (err) {
    console.error(`[ERROR] ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
}
