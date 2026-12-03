import fs from "node:fs";
import { mkdir, rm, symlink, writeFile } from "node:fs/promises";
import path from "node:path";

import { createServer } from "vite";
import { describe, expect, it, vi } from "vitest";

import { SampleCleanupRegistry } from "../examples/_kit/cleanup.js";
import {
  createSampleViteConfig,
  resolveContainedExport,
  resolveRuntimePeer,
  resolveRuntimePeerSubpath,
} from "../examples/_kit/vite.config.js";

type ResolvingPlugin = { name?: string; resolveId?: (source: string) => unknown };

function declaredEntrypointGuard(plugins: unknown): ResolvingPlugin | undefined {
  return (plugins as ResolvingPlugin[]).find((plugin) => plugin.name === "honua-sample-declared-entrypoints");
}

describe("shared sample kit", () => {
  it("drains cleanup registered while disposal is in flight and shares one completion", async () => {
    const registry = new SampleCleanupRegistry();
    const calls: string[] = [];
    registry.add(async () => {
      calls.push("outer");
      await Promise.resolve();
      registry.add(() => {
        calls.push("inner");
      });
    });

    const first = registry.dispose();
    const second = registry.dispose();
    expect(first).toBe(second);
    await Promise.all([first, second]);
    expect(calls).toEqual(["outer", "inner"]);
    expect(registry.disposed).toBe(true);
    expect(() => registry.add(() => undefined)).toThrow("after disposal completed");
  });

  it("runs every cleanup despite rejection and reports one aggregate failure", async () => {
    const registry = new SampleCleanupRegistry();
    const survivor = vi.fn();
    registry.add(survivor);
    registry.add(async () => {
      throw new Error("async cleanup failed");
    });
    registry.add(() => {
      throw new Error("sync cleanup failed");
    });

    await expect(registry.dispose()).rejects.toMatchObject({ errors: expect.arrayContaining([expect.any(Error)]) });
    expect(survivor).toHaveBeenCalledOnce();
    await expect(registry.dispose()).rejects.toBeInstanceOf(AggregateError);
  });

  it("protects truthful reserved Vite defines and undeclared SDK subpaths", () => {
    expect(() =>
      createSampleViteConfig(new URL("../examples/maplibre-quickstart/vite.config.ts", import.meta.url).href, {
        sdkEntrypoints: ["@honua/sdk-js"],
        define: { __HONUA_SAMPLE_SDK_MODE__: JSON.stringify("packed") },
      }),
    ).toThrow("reserved");

    const config = createSampleViteConfig(
      new URL("../examples/maplibre-quickstart/vite.config.ts", import.meta.url).href,
      { sdkEntrypoints: ["@honua/sdk-js"] },
    );
    const guard = declaredEntrypointGuard(config.plugins);
    expect(() => guard?.resolveId?.("@honua/sdk-js/private-internal")).toThrow("undeclared public SDK entrypoint");
    expect(() => guard?.resolveId?.("@honua/sdk-js")).not.toThrow();

    const subpathOnly = createSampleViteConfig(
      new URL("../examples/maplibre-quickstart/vite.config.ts", import.meta.url).href,
      { sdkEntrypoints: ["@honua/sdk-js/client-compat"] },
    );
    const subpathGuard = declaredEntrypointGuard(subpathOnly.plugins);
    expect(() => subpathGuard?.resolveId?.("@honua/sdk-js")).toThrow("undeclared public SDK entrypoint");
    expect(() => subpathGuard?.resolveId?.("@honua/sdk-js/client-compat/internal")).toThrow(
      "undeclared public SDK entrypoint",
    );
    expect(() => subpathGuard?.resolveId?.("@honua/sdk-js/client-compat")).not.toThrow();
  });

  it("resolves declared runtime peers beside packed SDK bytes", () => {
    const manifest = JSON.parse(fs.readFileSync("package.json", "utf8"));
    expect(resolveRuntimePeer(path.resolve("."), manifest, "maplibre-gl")).toBe(
      fs.realpathSync("node_modules/maplibre-gl/dist/maplibre-gl.mjs"),
    );
    expect(() => resolveRuntimePeer(path.resolve("."), manifest, "not-a-declared-peer")).toThrow(
      "not a declared SDK runtime peer",
    );
  });

  it("resolves worker queries and CSS from the declared peer while enforcing its exports", () => {
    const root = path.resolve(".");
    const manifest = JSON.parse(fs.readFileSync("package.json", "utf8"));
    for (const subpath of ["dist/maplibre-gl-worker.mjs?worker&url", "dist/maplibre-gl.css"]) {
      expect(resolveRuntimePeerSubpath(root, manifest, "maplibre-gl", `maplibre-gl/${subpath}`)).toBe(
        `${fs.realpathSync("node_modules/maplibre-gl")}/${subpath}`,
      );
    }
    expect(() => resolveRuntimePeerSubpath(root, manifest, "maplibre-gl", "maplibre-gl/src/index.ts")).toThrow();
  });

  it("supports a declared peer with legacy module/main fields", async () => {
    const root = path.resolve("test-results/sample-kit-legacy-peer");
    const peerRoot = path.join(root, "node_modules/maplibre-gl");
    await mkdir(path.join(peerRoot, "dist"), { recursive: true });
    await writeFile(path.join(root, "package.json"), "{}");
    await writeFile(
      path.join(peerRoot, "package.json"),
      JSON.stringify({ main: "dist/map.js", module: "dist/map.mjs" }),
    );
    await writeFile(path.join(peerRoot, "dist/map.js"), "module.exports = {};\n");
    await writeFile(path.join(peerRoot, "dist/map.mjs"), "export default {};\n");
    const manifest = JSON.parse(fs.readFileSync("package.json", "utf8"));
    try {
      expect(resolveRuntimePeer(root, manifest, "maplibre-gl")).toBe(path.join(peerRoot, "dist/map.mjs"));
      await writeFile(path.join(peerRoot, "package.json"), JSON.stringify({ main: "dist/map.js" }));
      expect(resolveRuntimePeer(root, manifest, "maplibre-gl")).toBe(path.join(peerRoot, "dist/map.js"));
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("rejects traversal and symlink package export targets", async () => {
    const root = path.resolve("test-results/sample-kit-export-target");
    await rm(root, { recursive: true, force: true });
    await mkdir(path.join(root, "dist"), { recursive: true });
    await writeFile(path.join(root, "outside.js"), "export {};\n");
    await symlink(path.join(root, "outside.js"), path.join(root, "dist", "linked.js"));
    try {
      expect(() => resolveContainedExport(root, "./dist/../../outside.js")).toThrow("unsafe SDK export target");
      expect(() => resolveContainedExport(root, "./dist/linked.js")).toThrow();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("starts and closes the Vite dev server without invoking build-only final-byte attestation", async () => {
    const config = createSampleViteConfig(
      new URL("../examples/maplibre-quickstart/vite.config.ts", import.meta.url).href,
      { sdkEntrypoints: ["@honua/sdk-js"] },
    );
    const server = await createServer({
      ...config,
      server: { ...config.server, host: "127.0.0.1", port: 0 },
      logLevel: "silent",
    });
    try {
      await server.listen();
    } finally {
      await server.close();
    }
  });
});
