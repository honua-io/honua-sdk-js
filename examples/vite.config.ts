import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig } from "vite";

const ROOT = resolve(import.meta.dirname, "..");

interface PackageExports {
  readonly name: string;
  readonly exports: Record<string, { readonly default?: string }>;
}

function escapeRegExp(text: string): string {
  return text.replace(/[\\^$.*+?()[\]{}|/-]/g, "\\$&");
}

function sourceAliases(packageDir: string): { find: RegExp; replacement: string }[] {
  const pkg = JSON.parse(readFileSync(resolve(ROOT, packageDir, "package.json"), "utf8")) as PackageExports;
  return Object.entries(pkg.exports).flatMap(([subpath, target]) => {
    if (!target.default) return [];
    const specifier = subpath === "." ? pkg.name : `${pkg.name}/${subpath.slice(2)}`;
    const source = target.default.replace(/^\.\/dist\//, "src/").replace(/\.js$/, ".ts");
    return [
      {
        find: new RegExp(`^${escapeRegExp(specifier)}$`),
        replacement: resolve(ROOT, packageDir, source),
      },
    ];
  });
}

export default defineConfig({
  root: resolve(ROOT, "examples"),
  optimizeDeps: {
    exclude: ["maplibre-gl"],
  },
  resolve: {
    alias: [...sourceAliases("packages/sdk"), ...sourceAliases("packages/ui")],
  },
  server: {
    port: 4173,
    strictPort: false,
  },
});
