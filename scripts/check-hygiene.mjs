import { readFileSync, readdirSync } from "node:fs";
import { join, relative, resolve } from "node:path";

const FORBIDDEN_CORE_PATTERN =
  /\b(?:esri[A-Z]\w*|outFields|outSr|outSR|objectIds|maxRecordCount|mapPackage|appPackage|WebMap)\b/g;
const FORBIDDEN_TRADEMARK_PATTERN = /\bcarto\b|cartocdn/gi;

function walk(dir, filterFn) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === "dist" || entry.name === ".git") continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full, filterFn));
    else if (filterFn(full)) out.push(full);
  }
  return out;
}

let failed = false;

// 1. Zero NUL bytes across packages/ and scripts/
const allTextFiles = [
  ...walk(resolve(process.cwd(), "packages"), (f) => /\.(ts|tsx|js|mjs|json|css|html|md)$/.test(f)),
  ...walk(resolve(process.cwd(), "scripts"), (f) => /\.(ts|js|mjs|json)$/.test(f)),
];
for (const file of allTextFiles) {
  if (readFileSync(file).includes(0)) {
    console.error(`[FAIL] NUL byte found in ${relative(process.cwd(), file)}`);
    failed = true;
  }
}

// 2. Zero Esri / retired wire terms in packages/sdk/src
const sdkFiles = walk(resolve(process.cwd(), "packages/sdk/src"), (f) => f.endsWith(".ts"));
for (const file of sdkFiles) {
  const text = readFileSync(file, "utf8");
  const matches = text.match(FORBIDDEN_CORE_PATTERN);
  if (matches && matches.length > 0) {
    console.error(`[FAIL] Forbidden term(s) in ${relative(process.cwd(), file)}: ${[...new Set(matches)].join(", ")}`);
    failed = true;
  }
}

// 2b. Zero standalone trademark terms or vendor tile hosts across packages/ and skills/
const trademarkFiles = [
  ...walk(resolve(process.cwd(), "packages"), (f) => /\.(ts|tsx|js|mjs|json|css|html|md)$/.test(f)),
  ...walk(resolve(process.cwd(), "skills"), (f) => /\.(ts|tsx|js|mjs|json|css|html|md)$/.test(f)),
];
for (const file of trademarkFiles) {
  const text = readFileSync(file, "utf8");
  const matches = text.match(FORBIDDEN_TRADEMARK_PATTERN);
  if (matches && matches.length > 0) {
    console.error(
      `[FAIL] Forbidden trademark/host reference in ${relative(process.cwd(), file)}: ${[...new Set(matches)].join(", ")}`,
    );
    failed = true;
  }
}

// 3. Root export count <= 50
const indexText = readFileSync(resolve(process.cwd(), "packages/sdk/src/index.ts"), "utf8");
const exportBlocks = [...indexText.matchAll(/export\s+(?:type\s+)?\{([\s\S]*?)\}\s+from/g)];
const exportedSymbols = exportBlocks
  .flatMap((m) => m[1].split(","))
  .map((s) => s.trim())
  .filter((s) => s.length > 0);

if (exportedSymbols.length > 50) {
  console.error(`[FAIL] @honua/sdk root exports ${exportedSymbols.length} symbols (budget <= 50)`);
  failed = true;
}

// 4. Root npm scripts <= 25 & workflows <= 8
const pkg = JSON.parse(readFileSync(resolve(process.cwd(), "package.json"), "utf8"));
const scriptCount = Object.keys(pkg.scripts ?? {}).length;
if (scriptCount > 25) {
  console.error(`[FAIL] Root package.json has ${scriptCount} scripts (budget <= 25)`);
  failed = true;
}

const workflows = readdirSync(resolve(process.cwd(), ".github/workflows")).filter((f) => f.endsWith(".yml"));
if (workflows.length > 8) {
  console.error(`[FAIL] .github/workflows has ${workflows.length} workflows (budget <= 8)`);
  failed = true;
}

if (failed) {
  process.exit(1);
}

console.log(
  `[PASS] Hygiene verified: 0 NUL bytes, 0 Esri/retired terms in @honua/sdk, ${exportedSymbols.length} root exports (<=50), ${scriptCount} npm scripts (<=25), ${workflows.length} workflows (<=8).`,
);
