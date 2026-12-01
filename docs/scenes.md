---
type: reference
title: "Scenes client"
description: "Lean, zero-UI Honua 3D scene discovery, endpoint resolution, and protected-scene asset session client over HonuaClient."
resource: "honua://capability/scene.catalog"
---
# Scenes client

`@honua/sdk-js/runtime` is a lean, zero-UI client for Honua Server's 3D scene
catalog (`/api/scenes`), runtime endpoint resolution (`/api/scenes/{id}/resolve`),
and host-bound protected-scene asset sessions. It accepts a `HonuaClient`
directly and pulls zero Cesium, MapLibre, web-component, or UI dependencies.

## Quick start

```ts doc-test=compile
import { HonuaClient } from "@honua/sdk-js/honua";
import { createSceneClient } from "@honua/sdk-js/runtime";

const client = new HonuaClient({
  baseUrl: "https://your-honua-server.example",
  apiKey: process.env.HONUA_API_KEY,
});
const scenes = createSceneClient(client);

const catalog = await scenes.listScenes();
const metadata = await scenes.getScene(catalog[0].sceneId);

const opened = await scenes.openScene(metadata.sceneId);
try {
  const tileset = await opened.fetchJson<Record<string, unknown>>("tileset.json");
  void tileset;
} finally {
  opened.close();
}
```

## Protected scenes and scoped asset sessions

When a resolved scene requires authentication or advertises a credential-free
POST acquisition affordance, `openScene()` automatically creates a
`SceneProtectedAssetSession` and acquires an active short-lived access envelope:

- Credentials remain strictly in closure memory (`toJSON()`, `toString()`, and
  errors never embed token values).
- Every `fetchAsset()` / `fetchJson()` call enforces the envelope's authorized
  origin, path prefix, and HTTP method allowlist, and refuses cross-origin
  credential leaks.
- `401` responses trigger a single-flight envelope rotation and one retry; `403`
  fails closed with `HonuaSceneAccessSessionError("forbidden")`.
- Calling `opened.close()` (or `using opened = await scenes.openScene(...)`)
  aborts in-flight asset requests and disposes the underlying session.

For custom host-managed lifecycles, pass a `HonuaClient` directly to
`createProtectedSceneAssetSession({ client, sceneId, affordance })`.
For 3D rendering adapters and Cesium integration, use
`@honua/app-platform/scene-workspace`.
