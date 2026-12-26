import { existsSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";

export const AGENT_INDEX = "llms.txt";
export const AGENT_INDEX_LINE_LIMIT = 200;

const REPOSITORY_FILES = "https://github.com/honua-io/honua-sdk-js/blob/trunk/";
const CORE_INTERFACES = ["HonuaClient", "HonuaSource", "MountedMap"];
const GUIDES = [
  ["README.md", "Install, quickstart, streams, edits and offline work."],
  ["docs/replica-sync.md", "Download a replica, edit it and send the changes back."],
  ["skills/README.md", "What each skill teaches and how it is checked."],
];

const firstSentence = (text) => text.replace(/\s+/g, " ").match(/^.*?[.](?= |$)|^.*$/)[0];
const codeList = (names) => names.map((name) => `\`${name}\``).join(", ");

function required(summary, subject) {
  if (!summary) throw new Error(`${subject} has no documentation summary`);
  return firstSentence(summary);
}

/** The text of the `@packageDocumentation` comment at the top of a module. */
function moduleSummary(sourceFile, path) {
  const comment = sourceFile.getFullText().match(/^\/\*\*((?:(?!\*\/)[\s\S])*?)@packageDocumentation\s*\*\//);
  return required(comment?.[1].replace(/^\s*\*/gm, "").trim(), path);
}

const isValue = (symbol) => Boolean(symbol.flags & ts.SymbolFlags.Value);

function memberSignature(member) {
  const name = member.name.getText();
  if (!member.parameters) return name;
  const parameters = member.parameters.map((p) => p.name.getText() + (p.questionToken ? "?" : ""));
  return `${name}(${parameters.join(", ")})`;
}

function interfaceMembers(symbol) {
  const members = symbol.getDeclarations().flatMap((declaration) => [...(declaration.members ?? [])]);
  return [...new Set(members.filter(({ name }) => name).map(memberSignature))];
}

/** The class comment starts with the tag in code marks and a dash. */
function elementSummary(checker, symbol, tag) {
  const comment = symbol && ts.displayPartsToString(symbol.getDocumentationComment(checker));
  return required(comment?.replace(/^`<[^>]+>`\s*—\s*/, ""), `<${tag}>`);
}

function moduleLine([path, { sourceFile, exports, typeOnly }]) {
  const values = [...exports].filter(([name, symbol]) => !typeOnly?.has(name) && isValue(symbol)).map(([name]) => name);
  return `- \`import { ${values.sort().join(", ")} } from "${path}"\`: ${moduleSummary(sourceFile, path)}`;
}

function elementLine({ tag, observedAttributes }, summary, couplingAttributes) {
  const couples = couplingAttributes.every((name) => observedAttributes.includes(name));
  const own = observedAttributes.filter((name) => !couples || !couplingAttributes.includes(name));
  const marker = couples ? "*" : "";
  return `- \`<${tag}>\`${marker}: ${summary} Attributes: ${codeList(own)}`;
}

const INTRODUCTION = [
  "# Honua JavaScript SDK",
  "",
  "> `@honua/sdk` reads, edits and maps Layers of a Honua Server and other open geospatial services. `@honua/ui` adds linked map, chart, table and filter elements.",
  "",
  "Generated from the packages. Do not edit it by hand.",
  "",
  "- Install: `npm install @honua/sdk @honua/ui maplibre-gl`",
  "- Start: `createHonua({ baseUrl, apiKey })`, then `client.layer(service, layerId)`.",
  "- Take service names, Layer numbers and field names from the server. The skill `connect-data` shows how.",
  "- `query()` returns one page. `queryAll()` reads every row, and `count()` checks it.",
  "- A request that fails or is not supported throws a `HonuaError`. It is not an empty result.",
  "",
];

/** Functions and errors that hand-written text names and no module or core interface has. */
export function findUnknownNames(text, known) {
  const code = [...text.matchAll(/`([^`]+)`/g)].map(([, span]) => span).join("\n");
  const names = [...code.matchAll(/(\w+)\(|\b(Honua[A-Z]\w*)/g)].map(([, call, type]) => call ?? type);
  return names.filter((name) => !known.has(name));
}

/** Everything the introduction may name: each export, and each member of the core interfaces. */
function knownNames(entries) {
  const root = entries.get("@honua/sdk").exports;
  const members = CORE_INTERFACES.flatMap((name) => interfaceMembers(root.get(name)).map((m) => m.replace(/\(.*/, "")));
  return new Set([...members, ...[...entries.values()].flatMap(({ exports }) => [...exports.keys()])]);
}

function checkedIntroduction(entries) {
  const unknown = findUnknownNames(INTRODUCTION.join("\n"), knownNames(entries));
  if (unknown.length) throw new Error(`The introduction names ${unknown.join(", ")}, which no package has`);
  return INTRODUCTION;
}

/**
 * Write the index that a coding agent reads first.
 * `entries` maps each public module to its declaration file and its exports with their aliases resolved.
 */
export function createAgentIndex({ checker, entries, elements, couplingAttributes, skills }) {
  const root = entries.get("@honua/sdk").exports;
  const ui = entries.get("@honua/ui").exports;
  const summaryOf = ({ tag, ctor }) => elementSummary(checker, ui.get(ctor.name), tag);
  const lines = [
    ...checkedIntroduction(entries),
    "## Skills",
    "",
    "Print one with `npx --package @honua/sdk honua-skills print <name>`.",
    "",
    ...skills.map(({ name, description }) => {
      return `- [${name}](${REPOSITORY_FILES}skills/${name}/SKILL.md): ${required(description, name)}`;
    }),
    "",
    "## Core interfaces",
    "",
    ...CORE_INTERFACES.map((name) => `- \`${name}\`: ${codeList(interfaceMembers(root.get(name)))}`),
    "",
    "## Modules",
    "",
    "Each line names every value that a module exports. Import the ones you need. The modules export their types too.",
    "",
    ...[...entries].map(moduleLine),
    "",
    "## Elements",
    "",
    "Importing `@honua/ui` in a browser defines all of them. Put them inside `<honua-exploration>` to share its state.",
    "",
    `An element with * also has ${codeList(couplingAttributes)}.`,
    "",
    ...elements.map((element) => elementLine(element, summaryOf(element), couplingAttributes)),
    "",
    "## Guides",
    "",
    ...GUIDES.map(([file, summary]) => `- [${file}](${REPOSITORY_FILES}${file}): ${summary}`),
  ];
  if (lines.length >= AGENT_INDEX_LINE_LIMIT) throw new Error(`The agent index has ${lines.length} lines`);
  return `${lines.join("\n")}\n`;
}

/** Links that do not lead to a file of this repository. */
export function findDeadLinks(text, repositoryRoot) {
  return [...text.matchAll(/\]\(([^)\s]+)\)/g)]
    .map(([, link]) => link)
    .filter(
      (link) =>
        !link.startsWith(REPOSITORY_FILES) || !existsSync(join(repositoryRoot, link.slice(REPOSITORY_FILES.length))),
    );
}

/** Every import in the index as a module, for a compiler to check against installed packages. */
export function importsIn(text) {
  const imports = [...text.matchAll(/import \{ ([^}]+) \} from "([^"]+)"/g)];
  if (!imports.length) throw new Error("The agent index names no import");
  return imports
    .map(([, names, path], index) => {
      const aliased = names.split(", ").map((name) => `${name} as i${index}_${name}`);
      return `import { ${aliased.join(", ")} } from "${path}";\nvoid [${names.split(", ").map((name) => `i${index}_${name}`)}];`;
    })
    .join("\n");
}
