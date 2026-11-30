/**
 * Routes for the scene analysis lanes: the symbology lane's model, point cloud
 * and glTF tileset as pick targets, and the scene panels bundled from source.
 *
 * The panels ship in the app-platform web-components package, not in the
 * runtime tarball the evidence page loads, so they are bundled here (as the
 * accessibility scan bundles them) and served inline; nothing is written to disk.
 *
 * @module
 */

import { build } from "esbuild";

import { SCENE_CONTROLS_MODULE } from "./cesium-scene-analysis-constants.mjs";
import { createSymbologyRoutes } from "./cesium-symbology-routes.mjs";

async function bundleSceneControls() {
  const bundle = await build({
    entryPoints: ["test/helpers/scene-controls-browser-entry.ts"],
    bundle: true,
    write: false,
    format: "esm",
    platform: "browser",
    external: ["cesium"],
  });
  return Buffer.from(bundle.outputFiles[0].text, "utf8");
}

export async function createSceneAnalysisRoutes() {
  const controls = await bundleSceneControls();
  return [
    createSymbologyRoutes(),
    {
      handle(exchange) {
        if (exchange.url.pathname !== SCENE_CONTROLS_MODULE) return false;
        exchange.send(200, controls, "text/javascript; charset=utf-8");
        return true;
      },
    },
  ];
}
