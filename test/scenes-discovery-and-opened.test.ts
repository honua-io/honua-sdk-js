import { describe, expect, it, vi } from "vitest";
import { HonuaHttpError } from "../src/core/errors.js";
import {
  HonuaSceneAccessSessionError,
  HonuaSceneClient,
  type SceneDiscoveryRequestExecutor,
  createSceneClient,
  normalizeScene,
  normalizeSceneResolution,
  resolveSceneTilesetUrl,
} from "../src/scenes/index.js";
import { buildOpenedScene } from "../src/scenes/opened-scene.js";

describe("src/scenes discovery, resolution, and opened scene lifecycle", () => {
  it("normalizes scene metadata and resolves tileset URLs", () => {
    const scene = normalizeScene({
      sceneId: "downtown-honolulu",
      title: "Downtown Honolulu 3D",
      format: "3d-tiles",
      protected: false,
      tilesetUrl: "https://cdn.honua.test/scenes/downtown/tileset.json",
      links: [{ rel: "tileset", href: "https://cdn.honua.test/scenes/downtown/tileset.json" }],
    });
    expect(scene.sceneId).toBe("downtown-honolulu");
    expect(scene.title).toBe("Downtown Honolulu 3D");
    expect(resolveSceneTilesetUrl(scene)).toBe("https://cdn.honua.test/scenes/downtown/tileset.json");
  });

  it("enforces scope, blocks redirects, parses JSON, and supports Symbol.dispose on public opened scenes", async () => {
    const resolution = normalizeSceneResolution({
      sceneId: "waikiki",
      protected: false,
      tilesetUrl: "https://cdn.honua.test/scenes/waikiki/tileset.json",
      endpoints: [
        {
          format: "3d-tiles",
          url: "https://cdn.honua.test/scenes/waikiki/tileset.json",
        },
      ],
    });

    const fetchFn = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/redirect.b3dm")) {
        return new Response(null, { status: 302, headers: { Location: "https://evil.example/payload" } });
      }
      if (url.endsWith("/missing.json")) {
        return new Response(JSON.stringify({ message: "Not found" }), { status: 404 });
      }
      return new Response(JSON.stringify({ asset: { version: "1.1" } }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });

    const opened = buildOpenedScene(resolution, undefined, fetchFn);
    expect(opened.isClosed).toBe(false);
    expect(opened.toString()).toContain("sceneId=waikiki");
    expect(opened.toJSON()).toMatchObject({
      sceneId: "waikiki",
      closed: false,
      protected: false,
      tilesetUrl: "https://cdn.honua.test/scenes/waikiki/tileset.json",
    });

    const tileset = await opened.fetchJson<{ asset: { version: string } }>(
      "https://cdn.honua.test/scenes/waikiki/tileset.json",
    );
    expect(tileset.asset.version).toBe("1.1");

    await expect(opened.fetchAsset("https://other-origin.example/scenes/waikiki/tile.b3dm")).rejects.toThrow(
      HonuaSceneAccessSessionError,
    );

    await expect(opened.fetchAsset("https://cdn.honua.test/scenes/waikiki/redirect.b3dm")).rejects.toMatchObject({
      code: "runtime.scene.access-session",
    });

    await expect(opened.fetchJson("https://cdn.honua.test/scenes/waikiki/missing.json")).rejects.toBeInstanceOf(
      HonuaHttpError,
    );

    opened[Symbol.dispose]();
    expect(opened.isClosed).toBe(true);
    await expect(opened.fetchAsset("https://cdn.honua.test/scenes/waikiki/tileset.json")).rejects.toThrow(
      HonuaSceneAccessSessionError,
    );
  });

  it("supports HonuaSceneClient with custom executor functions", async () => {
    const executor: SceneDiscoveryRequestExecutor = async <T = unknown>(_method: string, path: string): Promise<T> => {
      if (path === "/api/scenes") {
        return { scenes: [{ sceneId: "s1", title: "Scene One", format: "3d-tiles" }] } as T;
      }
      if (path === "/api/scenes/s1") {
        return { sceneId: "s1", title: "Scene One", format: "3d-tiles" } as T;
      }
      return {
        sceneId: "s1",
        protected: false,
        tilesetUrl: "https://cdn.honua.test/s1/tileset.json",
        endpoints: [{ format: "3d-tiles", url: "https://cdn.honua.test/s1/tileset.json" }],
      } as T;
    };

    const client = createSceneClient(executor);
    expect(client).toBeInstanceOf(HonuaSceneClient);
    const list = await client.listScenes();
    expect(list).toHaveLength(1);
    expect(list[0]?.sceneId).toBe("s1");

    const single = await client.getScene("s1");
    expect(single.title).toBe("Scene One");

    const opened = await client.openScene("s1");
    expect(opened.tilesetUrl).toBe("https://cdn.honua.test/s1/tileset.json");
    opened.close();
  });
});
