import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { renderTocBodyHtml } from "@honua/sdk/cartography";
import { build } from "esbuild";
import { describe, expect, it } from "vitest";

const ROOT = resolve(import.meta.dirname, "../../..");

describe("@honua/ui package sideEffects and source-aliased bundling", () => {
  it("declares both dist and src entrypoints in sideEffects for source-aliased builds", () => {
    const pkg = JSON.parse(readFileSync(resolve(ROOT, "packages/ui/package.json"), "utf8")) as {
      readonly sideEffects?: readonly string[];
    };
    expect(pkg.sideEffects).toContain("./dist/index.js");
    expect(pkg.sideEffects).toContain("./src/index.ts");
  });

  it("preserves custom-element registration and theme injection when aliasing @honua/ui to src/index.ts", async () => {
    const result = await build({
      bundle: true,
      minify: true,
      format: "esm",
      platform: "browser",
      write: false,
      external: ["@honua/sdk", "@honua/sdk/*", "maplibre-gl", "react", "react-dom"],
      stdin: {
        contents: `import { registerHonuaSource } from "./packages/ui/src/index.ts";
registerHonuaSource("parcels", { id: "parcels", features: [] });`,
        resolveDir: ROOT,
        sourcefile: "source-aliased-entry.ts",
      },
    });
    const code = result.outputFiles[0].text;
    expect(code).toContain("customElements");
    expect(code).toContain("data-honua-ui-theme");
    expect(code).toContain("feature-table");
    expect(code).toContain("exploration");
  });
});

describe("layer-list compatibility checkboxes", () => {
  it("gives hidden layer-list compatibility checkboxes an explicit aria-label", () => {
    const html = renderTocBodyHtml(
      [
        { id: "parcels", label: "Maui Parcels", visible: true, kind: "primary" },
        { id: "roads", label: "Major Roads", visible: false, kind: "context" },
      ],
      {
        primaryCount: 12,
        icons: { eye: "E", eyeOff: "O", fit: "F", chev: "C" },
      },
    );
    expect(html).toContain('data-layer-id="parcels" checked aria-label="Hide Maui Parcels"');
    expect(html).toContain('data-layer-id="roads" aria-label="Show Major Roads"');
  });
});
