import fs from "node:fs";
import path from "node:path";
import ts from "typescript";

/**
 * Parse a `stable-api.json` export line (`"SymbolName — kind"`) into `{ name, kind }`.
 */
export function parseExportEntry(entry) {
  const separator = " — ";
  const index = entry.lastIndexOf(separator);
  if (index === -1) return { name: entry.trim(), kind: "unknown" };
  return { name: entry.slice(0, index), kind: entry.slice(index + separator.length) };
}

/**
 * Map a single `stableEntrypoints` item's export strings into a `Map<name, kind>`.
 */
function exportMapFor(entrypoint) {
  const map = new Map();
  for (const raw of entrypoint.exports ?? []) {
    const parsed = parseExportEntry(raw);
    map.set(parsed.name, parsed.kind);
  }
  return map;
}

/**
 * Compare a baseline `stable-api.json` report against a current built report.
 *
 * Additive changes (new entrypoints, new exports) pass cleanly. Breaking changes
 * (removed entrypoints, removed/renamed exports, changed declaration kinds) are
 * returned as structured findings so callers can block non-breaking PRs.
 */
export function compareStableApiSurfaces(baseline, current) {
  const findings = [];
  const currentByPath = new Map((current.stableEntrypoints ?? []).map((entry) => [entry.subpath, entry]));
  for (const baseEntry of baseline.stableEntrypoints ?? []) {
    const curEntry = currentByPath.get(baseEntry.subpath);
    if (!curEntry) {
      findings.push({
        code: "removed-entrypoint",
        subpath: baseEntry.subpath,
        message: `Removed stable entrypoint "${baseEntry.subpath}".`,
      });
      continue;
    }
    findings.push(...compareEntrypointExports(baseEntry, curEntry));
  }
  return findings;
}

function compareEntrypointExports(baseEntry, curEntry) {
  const findings = [];
  const baseExports = exportMapFor(baseEntry);
  const curExports = exportMapFor(curEntry);
  for (const [name, baseKind] of baseExports) {
    const curKind = curExports.get(name);
    if (curKind === undefined) {
      findings.push({
        code: "removed-export",
        subpath: baseEntry.subpath,
        symbol: name,
        message: `Removed or renamed stable export "${name}" (${baseKind}) from "${baseEntry.subpath}".`,
      });
      continue;
    }
    if (curKind !== baseKind) {
      findings.push({
        code: "changed-export-kind",
        subpath: baseEntry.subpath,
        symbol: name,
        message: `Changed export kind of "${name}" in "${baseEntry.subpath}" from "${baseKind}" to "${curKind}".`,
      });
    }
  }
  return findings;
}

function symbolKind(symbol, checker) {
  const target = symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
  const f = target.flags;
  if (f & ts.SymbolFlags.Class) return "class";
  if (f & ts.SymbolFlags.Enum) return "enum";
  if (f & ts.SymbolFlags.Interface) return "interface";
  if (f & ts.SymbolFlags.TypeAlias) return "type";
  if (f & ts.SymbolFlags.Function) return "function";
  if (f & ts.SymbolFlags.Namespace || f & ts.SymbolFlags.Module) return "namespace";
  if (f & ts.SymbolFlags.Variable || f & ts.SymbolFlags.BlockScopedVariable) return "const";
  return "value";
}

function createDtsProgram(filePaths) {
  return ts.createProgram(filePaths, {
    module: ts.ModuleKind.NodeNext,
    moduleResolution: ts.ModuleResolutionKind.NodeNext,
    target: ts.ScriptTarget.ES2022,
    skipLibCheck: true,
    noEmit: true,
  });
}

/**
 * Extract exported symbol names, declaration kinds, and AST declarations from a
 * list of `{ subpath, typesPath }` `.d.ts` files.
 */
export function inspectDeclarationSurface(entryFiles) {
  const absPaths = entryFiles.map((entry) => entry.typesPath);
  const program = createDtsProgram(absPaths);
  const checker = program.getTypeChecker();
  const stableEntrypoints = [];
  const declarationsByPath = new Map();

  for (const entry of entryFiles) {
    const sf = program.getSourceFile(entry.typesPath);
    if (!sf) throw new Error(`TypeScript could not load declaration file: ${entry.typesPath}`);
    const moduleSymbol = checker.getSymbolAtLocation(sf);
    const symbols = moduleSymbol ? checker.getExportsOfModule(moduleSymbol) : [];
    const rows = [];
    const declMap = new Map();
    for (const sym of symbols) {
      const target = sym.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(sym) : sym;
      const name = sym.getName();
      const kind = symbolKind(sym, checker);
      rows.push({ name, kind });
      declMap.set(name, { kind, declarations: target.declarations ?? sym.declarations ?? [] });
    }
    rows.sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0));
    stableEntrypoints.push({
      subpath: entry.subpath,
      types: entry.typesLabel,
      exportCount: rows.length,
      exports: rows.map((row) => `${row.name} — ${row.kind}`),
    });
    declarationsByPath.set(entry.subpath, declMap);
  }
  return { report: { stableEntrypoints }, declarationsByPath };
}

/**
 * Compare structural TypeScript `.d.ts` signatures between a baseline declaration
 * map and a current declaration map for shared exported symbols.
 */
export function compareDeclarationSurfaces(baselineDeclsByPath, currentDeclsByPath) {
  const findings = [];
  for (const [subpath, baseSymbols] of baselineDeclsByPath) {
    const curSymbols = currentDeclsByPath.get(subpath);
    if (!curSymbols) continue;
    for (const [name, baseInfo] of baseSymbols) {
      const curInfo = curSymbols.get(name);
      if (!curInfo || curInfo.kind !== baseInfo.kind) continue;
      findings.push(...compareSymbolDeclarations(subpath, name, { base: baseInfo, current: curInfo }));
    }
  }
  return findings;
}

function compareSymbolDeclarations(subpath, name, pair) {
  if (pair.base.kind === "function") return compareFunctionDeclarations(subpath, name, pair);
  if (pair.base.kind === "interface") return compareInterfaceDeclarations(subpath, name, pair);
  if (pair.base.kind === "enum") return compareEnumDeclarations(subpath, name, pair);
  return [];
}

function requiredParamCount(decl) {
  let count = 0;
  for (const param of decl.parameters ?? []) {
    if (param.questionToken || param.initializer || param.dotDotDotToken) break;
    count += 1;
  }
  return count;
}

function compareFunctionDeclarations(subpath, name, pair) {
  const baseFns = pair.base.declarations.filter((decl) => ts.isFunctionDeclaration(decl));
  const curFns = pair.current.declarations.filter((decl) => ts.isFunctionDeclaration(decl));
  if (baseFns.length === 0 || curFns.length === 0) return [];
  const baseMinRequired = Math.min(...baseFns.map(requiredParamCount));
  const curMinRequired = Math.min(...curFns.map(requiredParamCount));
  if (curMinRequired > baseMinRequired) {
    return [
      {
        code: "narrowed-function-signature",
        subpath,
        symbol: name,
        message: `Function "${name}" in "${subpath}" increased minimum required parameters (${baseMinRequired} -> ${curMinRequired}).`,
      },
    ];
  }
  return [];
}

function collectInterfaceMembers(declarations) {
  const members = new Map();
  for (const decl of declarations) {
    if (!ts.isInterfaceDeclaration(decl)) continue;
    for (const member of decl.members) {
      if (!member.name) continue;
      const memberName = member.name.getText();
      const optional = Boolean(member.questionToken);
      members.set(memberName, { optional });
    }
  }
  return members;
}

function compareInterfaceDeclarations(subpath, name, pair) {
  const findings = [];
  const baseMembers = collectInterfaceMembers(pair.base.declarations);
  const curMembers = collectInterfaceMembers(pair.current.declarations);
  for (const [memberName] of baseMembers) {
    if (!curMembers.has(memberName)) {
      findings.push({
        code: "removed-interface-member",
        subpath,
        symbol: name,
        message: `Interface "${name}" in "${subpath}" removed member "${memberName}".`,
      });
    }
  }
  for (const [memberName, info] of curMembers) {
    const baseInfo = baseMembers.get(memberName);
    if (!baseInfo && !info.optional) {
      findings.push({
        code: "added-required-interface-member",
        subpath,
        symbol: name,
        message: `Interface "${name}" in "${subpath}" added new required member "${memberName}".`,
      });
    } else if (baseInfo?.optional && !info.optional) {
      findings.push({
        code: "tightened-interface-member",
        subpath,
        symbol: name,
        message: `Interface "${name}" in "${subpath}" changed optional member "${memberName}" to required.`,
      });
    }
  }
  return findings;
}

function collectEnumMembers(declarations) {
  const members = new Set();
  for (const decl of declarations) {
    if (!ts.isEnumDeclaration(decl)) continue;
    for (const member of decl.members) members.add(member.name.getText());
  }
  return members;
}

function compareEnumDeclarations(subpath, name, pair) {
  const findings = [];
  const baseMembers = collectEnumMembers(pair.base.declarations);
  const curMembers = collectEnumMembers(pair.current.declarations);
  for (const memberName of baseMembers) {
    if (!curMembers.has(memberName)) {
      findings.push({
        code: "removed-enum-member",
        subpath,
        symbol: name,
        message: `Enum "${name}" in "${subpath}" removed member "${memberName}".`,
      });
    }
  }
  return findings;
}

const BREAKING_TITLE_PATTERN = /^[a-z]+(\([^)]+\))?!:/i;
const BREAKING_BODY_PATTERN = /^BREAKING[ -]CHANGE:/m;

/**
 * Determine whether breaking API-surface changes are explicitly permitted for
 * the current invocation via CLI flag, environment variable, or PR metadata.
 */
export function resolveBreakingOptIn(options = {}) {
  const argv = options.argv ?? [];
  const env = options.env ?? {};
  if (argv.includes("--allow-breaking")) return { allowed: true, reason: "--allow-breaking flag" };
  if (/^(1|true|yes|on)$/i.test(env.HONUA_ALLOW_BREAKING_API ?? "")) {
    return { allowed: true, reason: "HONUA_ALLOW_BREAKING_API" };
  }
  const eventPath = env.GITHUB_EVENT_PATH;
  if (eventPath && fs.existsSync(eventPath)) {
    const eventOptIn = readGitHubEventBreakingOptIn(eventPath);
    if (eventOptIn.allowed) return eventOptIn;
  }
  return { allowed: false, reason: undefined };
}

function readGitHubEventBreakingOptIn(eventPath) {
  try {
    const payload = JSON.parse(fs.readFileSync(eventPath, "utf8"));
    const title = payload?.pull_request?.title ?? "";
    const body = payload?.pull_request?.body ?? "";
    if (BREAKING_TITLE_PATTERN.test(title)) {
      return { allowed: true, reason: "Conventional Commits breaking PR title" };
    }
    if (BREAKING_BODY_PATTERN.test(body)) {
      return { allowed: true, reason: "BREAKING CHANGE footer in PR body" };
    }
  } catch {
    return { allowed: false, reason: undefined };
  }
  return { allowed: false, reason: undefined };
}

export function resolvePackageTypesPath(pkg, subpath, rootDir) {
  const entry = pkg.exports?.[subpath];
  const typesRel = entry && typeof entry === "object" ? entry.types : undefined;
  if (!typesRel) throw new Error(`No "types" mapping in package.json exports for "${subpath}"`);
  const normalized = typesRel.replace(/^\.\//, "");
  return {
    subpath: subpath === "." ? pkg.name : `${pkg.name}${subpath.slice(1)}`,
    typesLabel: normalized,
    typesPath: path.join(rootDir, normalized),
  };
}
