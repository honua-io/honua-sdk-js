import type { Plugin } from "vite";

const SIDE_EFFECT_SUFFIXES = [
  "/examples/shared/maplibre-vite-worker.ts",
  "/examples/shared/maplibre-vite-worker.js",
  "/test/fixtures/web-components-host/src/register-controls-legend.ts",
  "/test/fixtures/web-components-host/src/register-controls-legend.js",
];

function matchesSideEffectModule(id: string): boolean {
  const normalized = id.replace(/\\/g, "/");
  return SIDE_EFFECT_SUFFIXES.some((suffix) => normalized.endsWith(suffix));
}

/**
 * Preserves bare side-effect imports of local example/fixture helper modules
 * without listing non-published repo paths in root `package.json#sideEffects`.
 */
export function retainLocalSideEffects(): Plugin {
  return {
    name: "honua-retain-local-side-effects",
    enforce: "pre",
    async resolveId(source, importer, options) {
      if (!source.includes("maplibre-vite-worker") && !source.includes("register-controls-legend")) {
        return null;
      }
      const resolved = await this.resolve(source, importer, { ...options, skipSelf: true });
      if (resolved && matchesSideEffectModule(resolved.id)) {
        return { ...resolved, moduleSideEffects: true };
      }
      return null;
    },
  };
}
