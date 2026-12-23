import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { HONUA_ELEMENT_ATTRIBUTES } from "@honua/ui";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { readSkills } from "../../../scripts/lib/skill-snippets.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");

const SKILLS = readSkills(resolve(ROOT, "skills"));

/** The one server address that lists the Layers of a service. It has to be written the way the server spells it. */
const LAYER_LIST_ADDRESS = /FeatureServer\?f=json/g;

const FORBIDDEN_PATTERNS: readonly { readonly name: string; readonly re: RegExp }[] = [
  { name: "doc-test=skip", re: /doc-test\s*=\s*skip/i },
  { name: "as any", re: /\bas\s+any\b/ },
  {
    name: "legacy Esri wire leak",
    re: /\b(?:esri[A-Z]\w*|outFields|outSr|outSR|objectIds|maxRecordCount|mapPackage|appPackage|WebMap|FeatureServer)\b/,
  },
];

/** What a reader copies into an app and what then fails or misleads on their own server. */
const MISLEADING_PATTERNS: readonly { readonly name: string; readonly re: RegExp }[] = [
  { name: "a fixed layer number", re: /\.layer\(\s*["'`][^,)]*,\s*\d+|source="[^"]*\/\d+"|\blayer(?:Id)?:\s*\d+/ },
  { name: "an address of a server or a file", re: /https?:\/\/(?!localhost)[a-z0-9]/i },
  { name: "an event handler that is removed as soon as it is added", re: /\.on\([^\n]*\)\(\)|\}\)\(\);/ },
  { name: "a registration order that the elements do not need", re: /defineHonuaElements/ },
  { name: "one page of a fixed size", re: /\.query\(\{[^}]*\blimit:\s*\d+/ },
  { name: "a claim about the effect of the skill", re: /\b(?:verified|proven|faster|improves)\b/i },
];

/** Every skill has to say how to do each of these, because it can be used without the others. */
const REQUIRED_GUIDANCE: readonly { readonly name: string; readonly re: RegExp }[] = [
  { name: "how to install", re: /npm install [^\n]*@honua\/sdk/ },
  { name: "how to sign in", re: /apiKey[\s\S]*token/ },
  { name: "where the Layer numbers come from", re: /FeatureServer\?f=json/ },
  { name: "where the field names come from", re: /\.inspect\(\)/ },
  { name: "how to read every row", re: /queryAll/ },
  { name: "how to check the result", re: /\.count\(/ },
];

const STANDARD_HTML_ATTRS = new Set(["id", "class", "style", "title", "slot", "hidden", "tabindex", "role"]);

function typecheckVirtualSnippets(snippets: readonly { readonly filename: string; readonly code: string }[]): string[] {
  const compilerOptions: ts.CompilerOptions = {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    strict: true,
    noEmit: true,
    skipLibCheck: true,
    types: ["react", "react-dom"],
    jsx: ts.JsxEmit.ReactJSX,
    lib: ["lib.es2022.d.ts", "lib.esnext.disposable.d.ts", "lib.dom.d.ts", "lib.dom.iterable.d.ts"],
    baseUrl: ROOT,
    paths: {
      "@honua/sdk": ["packages/sdk/src/index.ts"],
      "@honua/sdk/*": ["packages/sdk/src/*/index.ts"],
      "@honua/ui": ["packages/ui/src/index.ts"],
      "@honua/ui/react": ["packages/ui/src/react/index.ts"],
      "@honua/ui/editor": ["packages/ui/src/editor.ts"],
    },
  };

  const virtualFiles = new Map<string, string>();
  const rootNames: string[] = [];
  for (const s of snippets) {
    const full = resolve(ROOT, s.filename);
    virtualFiles.set(full, s.code);
    rootNames.push(full);
  }

  const defaultHost = ts.createCompilerHost(compilerOptions);
  const host: ts.CompilerHost = {
    ...defaultHost,
    fileExists(fileName) {
      return virtualFiles.has(resolve(fileName)) || defaultHost.fileExists(fileName);
    },
    readFile(fileName) {
      return virtualFiles.get(resolve(fileName)) ?? defaultHost.readFile(fileName);
    },
    getSourceFile(fileName, languageVersion, onError, shouldCreate) {
      const content = virtualFiles.get(resolve(fileName));
      if (content !== undefined) {
        return ts.createSourceFile(fileName, content, languageVersion, true);
      }
      return defaultHost.getSourceFile(fileName, languageVersion, onError, shouldCreate);
    },
  };

  const program = ts.createProgram(rootNames, compilerOptions, host);
  const diagnostics = rootNames.flatMap((name) => {
    const sf = program.getSourceFile(name);
    return sf ? [...ts.getPreEmitDiagnostics(program, sf)] : [];
  });

  return diagnostics.map((d) => {
    const file = d.file?.fileName ?? "<virtual>";
    const pos = d.file && d.start !== undefined ? d.file.getLineAndCharacterOfPosition(d.start) : null;
    const msg = ts.flattenDiagnosticMessageText(d.messageText, "\n");
    return `${file}${pos ? `:${pos.line + 1}:${pos.character + 1}` : ""} TS${d.code}: ${msg}`;
  });
}

function validateHonuaHtmlBlocks(html: string): string[] {
  const errors: string[] = [];
  const tagRe = /<(honua-[a-z0-9-]+)([^>]*)>/gi;
  let match = tagRe.exec(html);
  while (match !== null) {
    const tag = match[1].toLowerCase();
    const attrBlob = match[2] ?? "";
    const allowed = HONUA_ELEMENT_ATTRIBUTES[tag];
    if (!allowed) {
      errors.push(`Unknown Honua custom element <${tag}>`);
    } else {
      const allowedSet = new Set(allowed);
      const attrRe = /\b([a-zA-Z_:][a-zA-Z0-9_.:-]*)(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?/g;
      let am = attrRe.exec(attrBlob);
      while (am !== null) {
        const attr = am[1].toLowerCase();
        if (
          !allowedSet.has(attr) &&
          !STANDARD_HTML_ATTRS.has(attr) &&
          !attr.startsWith("data-") &&
          !attr.startsWith("aria-")
        ) {
          errors.push(`Invalid attribute "${attr}" on <${tag}> (allowed: ${allowed.join(", ")})`);
        }
        am = attrRe.exec(attrBlob);
      }
    }
    match = tagRe.exec(html);
  }
  return errors;
}

describe("Skill compile gate & HTML attribute validation", () => {
  it("covers all five skills", () => {
    expect(SKILLS.map(({ name }) => name)).toEqual([
      "build-a-dashboard",
      "build-a-map-app",
      "connect-data",
      "interactive-gis-apps",
      "migrate-a-map-app",
    ]);
  });

  describe.each(SKILLS)("$name", ({ text, blocks }) => {
    it("has only code that these checks read", () => {
      expect(blocks.length * 2).toBe(text.match(/^```/gm)?.length);
      expect(["bash", "html", "ts", "tsx"]).toEqual(expect.arrayContaining(blocks.map(({ lang }) => lang)));
    });

    it("is short, has no escape hatch and documents clean-up, escaping and errors", () => {
      expect(text.split("\n").length).toBeLessThanOrEqual(100);
      const withoutListAddress = text.replace(LAYER_LIST_ADDRESS, "");
      const violated = FORBIDDEN_PATTERNS.filter(({ re }) => re.test(withoutListAddress)).map(({ name }) => name);
      expect(violated).toEqual([]);
      expect(text).toMatch(/dispose|await using/);
      expect(text).toMatch(/xss|escapehtml|auto-escaped/i);
      expect(text).toMatch(/receipt|honuaerror/i);
    });

    it("has nothing that is only true on one server or not true at all", () => {
      expect(MISLEADING_PATTERNS.filter(({ re }) => re.test(text)).map(({ name }) => name)).toEqual([]);
    });

    it("says how to start, how to read every row and how to check the result", () => {
      expect(REQUIRED_GUIDANCE.filter(({ re }) => !re.test(text)).map(({ name }) => name)).toEqual([]);
    });
  });

  it("compiles every TS/TSX snippet strictly with ts.createProgram", () => {
    const snippets = SKILLS.flatMap(({ name, blocks }) =>
      blocks
        .filter(({ lang }) => lang === "ts" || lang === "tsx")
        .map(({ lang, code, line }) => ({ filename: `__virtual_skill_${name}_${line}.${lang}`, code })),
    );
    expect(snippets.length).toBeGreaterThanOrEqual(4);
    const errors = typecheckVirtualSnippets(snippets);
    expect(errors, `Skill TypeScript compile errors:\n${errors.join("\n")}`).toEqual([]);
  }, 90_000);

  it("uses only elements and attributes that exist", () => {
    const html = SKILLS.flatMap(({ name, blocks }) =>
      blocks.filter(({ lang }) => lang === "html").map((block) => ({ ...block, name })),
    );
    expect(html.flatMap(({ code }) => code.match(/<honua-[a-z0-9-]+/gi) ?? []).length).toBeGreaterThanOrEqual(10);
    const errors = html.flatMap(({ name, line, code }) =>
      validateHonuaHtmlBlocks(code).map((error) => `${name}:${line}: ${error}`),
    );
    expect(errors, `Skill HTML attribute errors:\n${errors.join("\n")}`).toEqual([]);
  });
});
