---
type: reference
title: "Admin client"
description: "Lean, zero-UI Honua Server Admin REST client covering all pinned OpenAPI operations, the typed raw escape hatch, and Zarr store registration."
resource: "honua://capability/admin.control-plane"
---
# Admin client

`@honua/sdk-js/admin` is a lean, zero-UI entrypoint for Honua Server's
`/api/v1/admin` control plane. It exports `HonuaAdminClient`, `createAdminClient`,
the typed `raw` OpenAPI escape hatch (`createAdminRawClient`), and
control-plane Zarr store registration (`createAdminZarrStoresClient`) without
pulling UI frameworks, web components, MapLibre, or Cesium.

## Quick start

```ts doc-test=compile
import { createAdminClient, createAdminRawClient } from "@honua/sdk-js/admin";

const admin = createAdminClient({
  baseUrl: "https://your-honua-server.example",
  adminKey: process.env.HONUA_ADMIN_KEY,
});

const connections = await admin.call("getConnections", {});

const raw = createAdminRawClient(admin);
if (raw.hasOperation("getConnection")) {
  const detail = await raw.call("getConnection", { path: { id: "conn-1" } });
  void detail;
}
void connections;
```

## Zarr store registration (control plane)

Zarr store registration (`/api/v1/admin/zarr-stores`) belongs to the control
plane and lives on `@honua/sdk-js/admin`, keeping `@honua/sdk-js/cloud-native` focused
on data-plane tile handoff and direct chunk reads.

```ts doc-test=compile
import { createAdminClient, createAdminZarrStoresClient } from "@honua/sdk-js/admin";

const admin = createAdminClient({
  baseUrl: "https://your-honua-server.example",
  adminKey: process.env.HONUA_ADMIN_KEY,
});
const zarrStores = createAdminZarrStoresClient(admin);

const registered = await zarrStores.register({
  layerId: 7,
  name: "Daily temperature",
  provider: "AwsS3",
  bucket: "coverage-data",
  rootPath: "temperature/daily.zarr",
});
const scanned = await zarrStores.refresh(registered.id);
const listed = await zarrStores.list(7);
await zarrStores.unregister(registered.id);
void scanned;
void listed;
```

## Security and transport guarantees

- `baseUrl` must use `https://` except for exact loopback HTTP development hosts
  (`localhost`, `127.0.0.1`, `::1`), and must not embed credentials, query
  strings, or fragments.
- Redirects are followed manually and cross-origin redirects are refused so
  admin credentials are never leaked.
- Configured credentials (`adminKey`, `apiKey`, `bearerToken`) take precedence
  over per-call headers; pluggable OIDC `auth` providers refresh once on `401`
  for retry-safe methods.
- Every pinned OpenAPI operation (`ADMIN_API_OPERATION_COUNT` = `456`) is
  callable through `HonuaAdminClient.call(...)` and `HonuaAdminRawClient.call(...)`
  with full compile-time path, query, body, and response types.
