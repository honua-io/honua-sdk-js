import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { findDemoTerms } from "./lib/demo-terms.mjs";
import { findDirectNetworkCalls, findUnreadHttpErrors } from "./lib/request-path.mjs";
import { SKILLS_COMMAND, findUnnamedSkillsCommands } from "./lib/skills-command.mjs";

const FORBIDDEN_CORE_PATTERN =
  /\b(?:esri[A-Z]\w*|outFields|outSr|outSR|objectIds|maxRecordCount|mapPackage|appPackage|WebMap)\b/g;
const FORBIDDEN_TRADEMARK_PATTERN = /\bcarto\b|cartocdn/gi;
const FORBIDDEN_DOC_VENDORS_PATTERN = /\b(?:esri|arcgis|carto|cartocdn|mapbox)\b/gi;
const FORBIDDEN_SKILL_VENDORS_PATTERN = /\b(?:esri|arcgis|carto|cartocdn)\b/gi;
const FORBIDDEN_V0_REFS_PATTERN = /@honua\/sdk-js|\bclient-compat\b|\bhonua-migrate\b|@honua\/mcp-server/g;
/** Names that a protocol defines, each allowed only in the module that writes or reads them. */
const WIRE_NAMES = new Map([
  ["packages/sdk/src/grpc-web/query.ts", ["outFields", "outSr", "objectIds"]],
  ["packages/sdk/src/geocoding/index.ts", ["outFields", "outSR"]],
  ["packages/sdk/src/layer-description.ts", ["maxRecordCount"]],
]);
const WIRE_ADAPTER_EXEMPT = new Set(["packages/sdk/src/protocols.ts"]);

function walk(dir, filterFn) {
  if (!existsSync(dir)) return [];
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === "dist" || entry.name === ".git") continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full, filterFn));
    else if (filterFn(full)) out.push(full);
  }
  return out;
}

function walkIncludingDist(dir, filterFn) {
  if (!existsSync(dir)) return [];
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === ".git") continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkIncludingDist(full, filterFn));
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

// 2. Zero retired/legacy wire terms in packages/sdk/src (internal protocols.ts wire-spec adapter exempt) and public .d.ts
const sdkFiles = walk(resolve(process.cwd(), "packages/sdk/src"), (f) => f.endsWith(".ts"));
for (const file of sdkFiles) {
  const rel = relative(process.cwd(), file).replaceAll("\\", "/");
  if (WIRE_ADAPTER_EXEMPT.has(rel)) continue;
  const text = readFileSync(file, "utf8");
  const matches = text.match(FORBIDDEN_CORE_PATTERN)?.filter((term) => !WIRE_NAMES.get(rel)?.includes(term));
  if (matches && matches.length > 0) {
    console.error(`[FAIL] Forbidden term(s) in ${rel}: ${[...new Set(matches)].join(", ")}`);
    failed = true;
  }
}

const sdkDtsFiles = walkIncludingDist(resolve(process.cwd(), "packages/sdk/dist"), (f) => f.endsWith(".d.ts"));
for (const file of sdkDtsFiles) {
  const rel = relative(process.cwd(), file).replaceAll("\\", "/");
  const text = readFileSync(file, "utf8");
  const matches = text.match(FORBIDDEN_CORE_PATTERN);
  if (matches && matches.length > 0) {
    console.error(`[FAIL] Forbidden term(s) in public declaration ${rel}: ${[...new Set(matches)].join(", ")}`);
    failed = true;
  }
}

// 2a. Every request goes through the client's transport and one reader explains every refusal
const shippedSources = ["sdk", "ui"].flatMap((name) =>
  walk(resolve(process.cwd(), `packages/${name}/src`), (f) => /\.tsx?$/.test(f)),
);
for (const file of shippedSources) {
  const rel = relative(process.cwd(), file).replaceAll("\\", "/");
  const source = readFileSync(file, "utf8");
  for (const built of findUnreadHttpErrors(rel, source)) {
    console.error(`[FAIL] ${rel} builds an HTTP error with "${built}"; use serverError from server-error.ts`);
    failed = true;
  }
  for (const call of findDirectNetworkCalls(rel, source)) {
    console.error(`[FAIL] ${rel} calls the network directly with "${call}"; use the client's transport`);
    failed = true;
  }
}

// 2b. The packages carry nothing of a demo
for (const file of shippedSources) {
  const terms = findDemoTerms(readFileSync(file, "utf8"));
  if (terms.length) {
    console.error(`[FAIL] ${relative(process.cwd(), file)} names parts of a demo: ${terms.join(", ")}`);
    failed = true;
  }
}

// 2c. Zero standalone trademark terms or vendor tile hosts across packages/ and skills/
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

// 2d. Docs freshness & zero vendor trademark names in README.md and in the generated documents named as arguments
// (The committed llms.txt and docs/bundle-sizes.md are trunk/release-owned derived files.)
for (const docRel of ["README.md", ...process.argv.slice(2)]) {
  const docPath = resolve(process.cwd(), docRel);
  if (!existsSync(docPath)) {
    console.error(`[FAIL] Missing required doc file: ${docRel}`);
    failed = true;
    continue;
  }
  const text = readFileSync(docPath, "utf8");
  const v0Matches = text.match(FORBIDDEN_V0_REFS_PATTERN);
  if (v0Matches && v0Matches.length > 0) {
    console.error(`[FAIL] Stale v0 reference(s) in ${docRel}: ${[...new Set(v0Matches)].join(", ")}`);
    failed = true;
  }
  const vendorMatches = text.match(FORBIDDEN_DOC_VENDORS_PATTERN);
  if (vendorMatches && vendorMatches.length > 0) {
    console.error(`[FAIL] Forbidden vendor trademark(s) in ${docRel}: ${[...new Set(vendorMatches)].join(", ")}`);
    failed = true;
  }
}

// 2e. Skills hygiene: <= 100 lines, 0 `as any`, 0 vendor trademark names
const skillFiles = walk(resolve(process.cwd(), "skills"), (f) => f.endsWith("SKILL.md"));
for (const file of skillFiles) {
  const rel = relative(process.cwd(), file).replaceAll("\\", "/");
  const text = readFileSync(file, "utf8");
  const lineCount = text.split(/\r?\n/).length;
  if (lineCount > 100) {
    console.error(`[FAIL] Skill ${rel} has ${lineCount} lines (budget <= 100)`);
    failed = true;
  }
  if (/\bas\s+any\b/.test(text)) {
    console.error(`[FAIL] Skill ${rel} contains forbidden "as any" cast`);
    failed = true;
  }
  const vendorMatches = text.match(FORBIDDEN_SKILL_VENDORS_PATTERN);
  if (vendorMatches && vendorMatches.length > 0) {
    console.error(`[FAIL] Forbidden vendor trademark(s) in ${rel}: ${[...new Set(vendorMatches)].join(", ")}`);
    failed = true;
  }
}

// 2f. Docs, skills and help text run the skills CLI from the SDK package
const skillsCommandFiles = [
  ...readdirSync(process.cwd())
    .filter((name) => name.endsWith(".md") && name !== "CHANGELOG.md")
    .map((name) => resolve(process.cwd(), name)),
  ...["docs", "examples", "packages", "skills"].flatMap((dir) =>
    walk(resolve(process.cwd(), dir), (f) => f.endsWith(".md") && !f.endsWith("CHANGELOG.md")),
  ),
  ...walk(resolve(process.cwd(), "packages/sdk/bin"), (f) => f.endsWith(".mjs")),
];
for (const file of skillsCommandFiles) {
  for (const command of findUnnamedSkillsCommands(readFileSync(file, "utf8"))) {
    console.error(`[FAIL] ${relative(process.cwd(), file)} runs "${command}"; use "${SKILLS_COMMAND} <command>"`);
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
  `[PASS] Hygiene verified: 0 NUL bytes, 0 legacy wire leaks in @honua/sdk, 0 demo terms, 0 stale v0 refs or vendor trademarks in docs/skills, ${skillFiles.length} skills (<=100L), ${exportedSymbols.length} root exports (<=50), ${scriptCount} npm scripts (<=25), ${workflows.length} workflows (<=8).`,
);
