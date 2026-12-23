import { build } from "vite";

/** Bundle a page and the packages installed next to it for production, the way an application does. */
export async function bundlePage({ entry, root, outDir }) {
  await build({
    configFile: false,
    root,
    base: "./",
    logLevel: "error",
    build: {
      outDir,
      emptyOutDir: true,
      rollupOptions: { input: entry, output: { entryFileNames: "page.js", assetFileNames: "[name][extname]" } },
    },
  });
}
