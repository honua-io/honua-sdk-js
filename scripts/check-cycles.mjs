import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

const ROOT = resolve(process.cwd(), "packages/sdk/src");

function collectTsFiles(dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...collectTsFiles(p));
    else if (entry.name.endsWith(".ts") && !entry.name.endsWith(".d.ts")) out.push(p);
  }
  return out;
}

function parseEdges(filePath, allFiles) {
  const content = readFileSync(filePath, "utf8");
  const starBarrels = content.match(/^\s*export\s+\*\s+from\s+["'][^"']+["']/gm) ?? [];
  const edges = [];
  const importRe = /(?:import|export)\s+(?:type\s+)?[\s\S]*?\s+from\s+["'](\.[^"']+)["']/g;
  let match = importRe.exec(content);
  while (match !== null) {
    const spec = match[1].replace(/\.js$/, ".ts");
    const target = resolve(dirname(filePath), spec);
    if (allFiles.has(target)) {
      edges.push(target);
    }
    match = importRe.exec(content);
  }
  return { edges, starBarrels };
}

function findCycles(nodes, adj) {
  let index = 0;
  const indices = new Map();
  const lowlink = new Map();
  const onStack = new Set();
  const stack = [];
  const cycles = [];

  function strongConnect(v) {
    indices.set(v, index);
    lowlink.set(v, index);
    index += 1;
    stack.push(v);
    onStack.add(v);

    for (const w of adj.get(v) ?? []) {
      if (!indices.has(w)) {
        strongConnect(w);
        lowlink.set(v, Math.min(lowlink.get(v), lowlink.get(w)));
      } else if (onStack.has(w)) {
        lowlink.set(v, Math.min(lowlink.get(v), indices.get(w)));
      }
    }

    if (lowlink.get(v) === indices.get(v)) {
      const scc = [];
      let w;
      do {
        w = stack.pop();
        onStack.delete(w);
        scc.push(w);
      } while (w !== v);

      if (scc.length > 1) {
        cycles.push(scc);
      } else if (scc.length === 1 && (adj.get(v) ?? []).includes(v)) {
        cycles.push(scc);
      }
    }
  }

  for (const n of nodes) {
    if (!indices.has(n)) strongConnect(n);
  }
  return cycles;
}

const files = collectTsFiles(ROOT);
const fileSet = new Set(files);
const fileAdj = new Map();
const starViolations = [];

for (const file of files) {
  const { edges, starBarrels } = parseEdges(file, fileSet);
  fileAdj.set(file, edges);
  for (const s of starBarrels) {
    starViolations.push(`${relative(process.cwd(), file)}: ${s.trim()}`);
  }
}

const fileCycles = findCycles(files, fileAdj);

if (starViolations.length > 0) {
  console.error("Star-barrel violations found:");
  for (const v of starViolations) console.error(`  - ${v}`);
  process.exit(1);
}

if (fileCycles.length > 0) {
  console.error(`Found ${fileCycles.length} circular SCC(s):`);
  for (const scc of fileCycles) {
    console.error(`  - ${scc.map((f) => relative(ROOT, f)).join(" -> ")}`);
  }
  process.exit(1);
}

console.log(`[PASS] ${files.length} files in packages/sdk/src: 0 circular SCCs, 0 export * star-barrels.`);
