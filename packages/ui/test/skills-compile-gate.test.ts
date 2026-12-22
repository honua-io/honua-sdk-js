import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { HONUA_ELEMENT_ATTRIBUTES } from "@honua/ui";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");

const REQUIRED_SKILLS = [
  "skills/build-a-map-app/SKILL.md",
  "skills/build-a-dashboard/SKILL.md",
  "skills/connect-data/SKILL.md",
  "skills/interactive-gis-apps/SKILL.md",
  "skills/migrate-a-map-app/SKILL.md",
] as const;

const FORBIDDEN_PATTERNS: readonly { readonly name: string; readonly re: RegExp }[] = [
  { name: "doc-test=skip", re: /doc-test\s*=\s*skip/i },
  { name: "as any", re: /\bas\s+any\b/ },
  {
    name: "legacy Esri wire leak",
    re: /\b(?:esri[A-Z]\w*|outFields|outSr|outSR|objectIds|maxRecordCount|mapPackage|appPackage|WebMap|FeatureServer)\b/,
  },
];

const STANDARD_HTML_ATTRS = new Set(["id", "class", "style", "title", "slot", "hidden", "tabindex", "role"]);

interface CodeBlock {
  readonly lang: string;
  readonly info: string;
  readonly code: string;
  readonly line: number;
}

function extractFencedBlocks(markdown: string): CodeBlock[] {
  const blocks: CodeBlock[] = [];
  const lines = markdown.split(/\r?\n/);
  let inBlock = false;
  let lang = "";
  let info = "";
  let startLine = 0;
  let buf: string[] = [];

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (!inBlock) {
      const m = line.match(/^```([A-Za-z0-9_-]*)(.*)$/);
      if (m) {
        inBlock = true;
        lang = m[1].toLowerCase();
        info = m[2].trim();
        startLine = i + 2;
        buf = [];
      }
    } else if (/^```\s*$/.test(line)) {
      blocks.push({ lang, info, code: buf.join("\n"), line: startLine });
      inBlock = false;
    } else {
      buf.push(line);
    }
  }
  return blocks;
}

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
  it("enforces <= 100 lines, 0 doc-test=skip, 0 as any, 0 Esri wire leaks, and safety checklist across all skills", () => {
    for (const rel of REQUIRED_SKILLS) {
      const text = readFileSync(resolve(ROOT, rel), "utf8");
      const lineCount = text.split(/\r?\n/).length;
      expect(lineCount, `${rel} must be <= 100 lines (got ${lineCount})`).toBeLessThanOrEqual(100);

      for (const rule of FORBIDDEN_PATTERNS) {
        expect(text, `${rel} violated forbidden pattern: ${rule.name}`).not.toMatch(rule.re);
      }

      // Mandatory safety & disposal guidance
      expect(text.toLowerCase(), `${rel} must document disposal`).toMatch(/dispose|await using/);
      expect(text.toLowerCase(), `${rel} must document XSS safety`).toMatch(/xss|escapehtml|auto-escaped/);
      expect(text.toLowerCase(), `${rel} must document error/receipt handling`).toMatch(/receipt|honuaerror/);
    }
  });

  it("compiles every TS/TSX snippet in skills/*/SKILL.md strictly with ts.createProgram", () => {
    const snippets: Array<{ filename: string; code: string }> = [];
    for (const rel of REQUIRED_SKILLS) {
      const text = readFileSync(resolve(ROOT, rel), "utf8");
      const blocks = extractFencedBlocks(text);
      let idx = 0;
      for (const block of blocks) {
        if (block.lang === "ts" || block.lang === "typescript" || block.lang === "tsx") {
          idx += 1;
          const ext = block.lang === "tsx" ? "tsx" : "ts";
          snippets.push({
            filename: `__virtual_skill_${rel.replace(/[^a-z0-9]/gi, "_")}_${idx}.${ext}`,
            code: block.code,
          });
        }
      }
    }
    expect(snippets.length).toBeGreaterThanOrEqual(4);
    const errors = typecheckVirtualSnippets(snippets);
    expect(errors, `Skill TypeScript compile errors:\n${errors.join("\n")}`).toEqual([]);
  }, 90_000);

  it("validates every <honua-*> tag and attribute in skills/*/SKILL.md against real observedAttributes", () => {
    const allErrors: string[] = [];
    let checkedTags = 0;

    for (const rel of REQUIRED_SKILLS) {
      const text = readFileSync(resolve(ROOT, rel), "utf8");
      const blocks = extractFencedBlocks(text).filter((b) => b.lang === "html");
      for (const block of blocks) {
        const matches = block.code.match(/<honua-[a-z0-9-]+/gi) ?? [];
        checkedTags += matches.length;
        for (const err of validateHonuaHtmlBlocks(block.code)) {
          allErrors.push(`${rel}:${block.line}: ${err}`);
        }
      }
    }

    expect(checkedTags).toBeGreaterThanOrEqual(10);
    expect(allErrors, `Skill HTML attribute errors:\n${allErrors.join("\n")}`).toEqual([]);
  });
});
