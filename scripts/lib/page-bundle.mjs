import { build, createServer } from "vite";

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

/** Serve an application the way `vite dev` does. */
export async function serveForDevelopment(root) {
  const server = await createServer({
    configFile: false,
    root,
    logLevel: "error",
    server: { host: "127.0.0.1", port: 0 },
  });
  await server.listen();
  return { origin: new URL(server.resolvedUrls.local[0]).origin, close: () => server.close() };
}
