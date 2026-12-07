---
type: reference
title: "Workspace package boundaries and dependency graph"
description: "Canonical ownership map, acyclic package dependency graph, and incremental extraction plan replacing copied split-package closures."
---

# Workspace package boundaries and dependency graph

This document records the canonical package ownership boundaries and allowed
dependency graph for `honua-io/honua-sdk-js` (tracked in issue #1414).
The machine-checkable source of truth lives in
[`config/workspace-package-boundaries.v1.json`](../../config/workspace-package-boundaries.v1.json)
and is enforced by `npm run verify:workspace-boundaries`.

## Target acyclic dependency graph

Every package produced from this repository occupies an explicit layer in a
strictly acyclic dependency graph:

```mermaid
flowchart TD
  sdk["@honua/sdk (core SDK)"]
  geometry["@honua/geometry (leaf companion)"]
  react["@honua/react (leaf companion)"]
  compat["@honua/sdk-client-compat (companion)"]
  appPlatform["@honua/app-platform (companion)"]
  sdkJs["@honua/sdk-js (canonical umbrella)"]
  mcp["@honua/mcp-server (standalone)"]
  createApp["create-honua-app (standalone)"]

  geometry --> sdk
  react --> sdk
  compat --> sdk
  compat --> geometry
  appPlatform --> sdk
  appPlatform --> geometry
  sdkJs --> sdk
  sdkJs --> geometry
  sdkJs --> react
  sdkJs --> compat
  sdkJs --> appPlatform
  mcp --> sdkJs
  mcp --> appPlatform
```

No package may depend upward or introduce a cycle. In particular, `@honua/sdk`
is the foundation layer with **zero** workspace dependencies.

## Package ownership and extraction status

| Package | Role | Workspace boundary | Owned `src/` subtrees | Allowed workspace dependencies | Extraction state |
| --- | --- | --- | --- | --- | --- |
| `@honua/sdk` | Core SDK | `packages/sdk` (planned) | Core client, contract, discovery, query planner, cloud-native readers, MapLibre runtime/bridge, style, geocoding, routing, realtime, offline, shared helpers (`coordinates`, `widget-capabilities.ts`, `scenes`, `export`, `studio-agent`) | None | `copied-closure` |
| `@honua/geometry` | Leaf companion | [`packages/geometry/`](../../packages/geometry/package.json) | `src/geometry/` | `@honua/sdk` | `workspace-boundary` (Slice 2 proof) |
| `@honua/react` | Leaf companion | `packages/react` (planned) | `src/react/` | `@honua/sdk` | `copied-closure` |
| `@honua/sdk-client-compat` | Companion | `packages/client-compat` (planned) | `src/client-compat/`, `src/client-compat-entry.ts`, `src/portal/` | `@honua/sdk`, `@honua/geometry` | `copied-closure` |
| `@honua/app-platform` | Companion | `packages/app-platform` (planned) | `src/app/`, `src/app-controller/`, `src/app-workspace/`, `src/collaboration/`, `src/control-plane/`, `src/controls/`, `src/generated-app/`, `src/operate/`, `src/operator/`, `src/replica-sync/`, `src/scene-workspace/`, `src/share/`, `src/studio/`, `src/web-components/` | `@honua/sdk`, `@honua/geometry` | `copied-closure` |
| `@honua/sdk-js` | Umbrella SDK | `.` (root) | `src/admin/`, `src/cli/`, `src/local-install.ts`, `src/migration/`, `src/migration-entry.ts`, `src/node/` (plus re-exporting all reviewed subpaths) | `@honua/sdk`, `@honua/geometry`, `@honua/react`, `@honua/sdk-client-compat`, `@honua/app-platform` | `umbrella-root` |
| `@honua/mcp-server` | Standalone | `mcp/` | `mcp/src/` | `@honua/sdk-js`, `@honua/app-platform` | `independent-package` |
| `create-honua-app` | Standalone | `packages/create-honua-app/` | `packages/create-honua-app/` | None | `independent-package` |

## Ratchet-locked legacy cross-boundary debt

Before this boundary gate existed, seven cross-boundary imports entered
`@honua/sdk` pointing upward into companion or umbrella trees. Each is frozen in
`knownViolations` inside `config/workspace-package-boundaries.v1.json`. Any new
disallowed import fails CI immediately, and resolving an existing violation
requires removing its entry so the ratchet only tightens:

| Source module (`@honua/sdk`) | Disallowed target | Kind | Remediation |
| --- | --- | --- | --- |
| `src/analytics/server-figures.ts` | `src/studio/capability-manifest.ts` (`@honua/app-platform`) | `value` | Move shared capability-manifest constants/parser into `@honua/sdk`. |
| `src/offline/conflict-resolution.ts` | `src/replica-sync/types.ts` (`@honua/app-platform`) | `type` | Extract shared replica conflict types into `@honua/sdk`. |
| `src/offline/edit-replay.ts` | `src/replica-sync/types.ts` (`@honua/app-platform`) | `type` | Extract shared replica conflict types into `@honua/sdk`. |
| `src/offline/replay-conflict.ts` | `src/replica-sync/types.ts` (`@honua/app-platform`) | `type` | Extract shared replica conflict types into `@honua/sdk`. |
| `src/map/honua-map.ts` | `src/client-compat/url.ts` (`@honua/sdk-client-compat`) | `value` | Move shared service URL parser into `src/core/`. |
| `src/style/factory.ts` | `src/client-compat/url.ts` (`@honua/sdk-client-compat`) | `value` | Move shared service URL parser into `src/core/`. |
| `src/zarr/client.ts` | `src/admin/zarr-stores.ts` (`@honua/sdk-js`) | `value` | Move shared Zarr store descriptor helper into `src/zarr/`. |

## First leaf package boundary (`@honua/geometry`)

`@honua/geometry` is the cleanest leaf package in the graph:

- **Zero circular dependencies**: `src/geometry/` depends only on `@honua/sdk`
  (`src/core/geoservices-geojson.ts` at runtime, plus type-only imports from
  `src/core/types.ts` and `src/expr/expression.ts`).
- **Authored workspace manifest**: `packages/geometry/package.json` is registered
  in root `package.json` `workspaces`, owns the canonical metadata and
  `@turf/*` + `proj4` runtime dependency pins consumed by
  `scripts/prepare-split-packages.mjs`, and stays `"private": true` (explicitly
  tracked in `config/release-artifacts.v1.json`) until Slice 5 switches
  `publish-js-sdk.yml` off `dist/packages/honua-geometry`.
- **Independent build and test boundaries**:
  - `npm run build:workspace:geometry` compiles `packages/geometry/tsconfig.json` into `packages/geometry/dist/`.
  - `npm run test:workspace:geometry` executes `packages/geometry/vitest.config.ts`.
  - All existing `@honua/sdk-js/geometry` subpath exports, split-package tarballs,
    runtime tarball budgets, and bundle-size budgets remain unchanged.

## Incremental five-slice delivery plan

1. **Slice 1 (complete)**: Canonical boundary manifest, JSON Schema, AST-based
   cycle/ownership/import ratchet gate (`npm run verify:workspace-boundaries`),
   and this architecture reference.
2. **Slice 2 (complete for first leaf)**: npm workspace root wiring and real
   authored package boundary + independent build/test boundary for
   `@honua/geometry` under `packages/geometry/`, wired as the single metadata
   source for `scripts/prepare-split-packages.mjs` with zero breaking public
   import changes.
3. **Slice 3**: Burn down the seven `knownViolations`, then move source and tests
   package by package (`@honua/geometry`, `@honua/react`, `@honua/sdk`,
   `@honua/sdk-client-compat`, `@honua/app-platform`).
4. **Slice 4**: Independent build, pack, consumer smoke, API report, and bundle
   budget gates per workspace package.
5. **Slice 5**: Retire copied-closure assembly in
   `scripts/prepare-split-packages.mjs` and publish directly from workspace
   packages while retaining coordinated release/provenance verification in
   `config/release-artifacts.v1.json` and `publish-js-sdk.yml`.
