# Compatibility and Upgrade Policy

This document defines the Semantic Versioning (SemVer), deprecation, package-surface, wire-protocol, and automated CI compatibility guarantees for `@honua/sdk-js` and the packages published from this repository (`@honua/sdk`, `@honua/react`, `@honua/app-platform`, and `@honua/mcp-server`).

## 1. Semantic Versioning Guarantees

Releases follow [Semantic Versioning 2.0.0](https://semver.org/) (`MAJOR.MINOR.PATCH`):

- **Patch releases (`x.y.Z`)**: Bug fixes, security fixes, documentation updates, and internal refactors with no breaking changes to public exports, type signatures, or wire behavior.
- **Minor releases (`x.Y.0`)**: Backward-compatible additions — new subpath entrypoints, new exports, new optional fields or options, new capabilities, and deprecation annotations for future removal.
- **Major releases (`X.0.0`)**: Breaking removals, renames, default-behavior changes, or incompatible type-signature narrowings. Every breaking change is documented with a `BREAKING CHANGE:` entry in `CHANGELOG.md` and accompanied by migration guidance.

While the SDK is in pre-1.0 development (`0.y.z`), breaking changes are still tracked explicitly through Conventional Commits (`!:` / `BREAKING CHANGE:`) and gated in CI so unintended breaking changes cannot land silently.

## 2. Public Surface Tiers

Every supported import path is classified in [`config/public-surface.json`](config/public-surface.json) across the package's curated `exports` map:

| Tier | SemVer & Upgrade Guarantee |
| --- | --- |
| **`stable`** | Full SemVer compatibility. Exported symbols, declaration kinds, and emitted `.d.ts` type surfaces are snapshotted in [`api-report/stable-api.json`](api-report/stable-api.json) and enforced on every pull request by the blocking API-surface SemVer gate (`npm run verify:api-semver`). |
| **`experimental`** | Publicly usable preview surface. May evolve across minor releases before graduating to `stable`; incompatible adjustments are called out in release notes. |
| **`deprecated`** | Scheduled for removal in a future major release. Remains functional throughout its deprecation window. |

## 3. Deprecation Policy

As a release policy before removing or renaming any `stable`-tier API in a major release (enforced during release review alongside the automated breaking-change gate in §7):

1. **Minimum 2-minor deprecation window**: The symbol or option is marked with `@deprecated` JSDoc (naming the replacement) for at least **two minor releases** prior to removal, except when an emergency security fix requires immediate removal.
2. **Runtime warn-once diagnostic**: Deprecated runtime entrypoints and options emit a single deduplicated warning per symbol per process/session (`console.warn` or structured diagnostic) without echoing credentials, tokens, or user data.
3. **Migration notes**: The replacement API and upgrade steps are documented alongside the deprecation notice and in the major release notes.

## 4. Package `exports` Encapsulation

Consumers must import exclusively from the public subpath entrypoints declared in `package.json` `exports` (for example `@honua/sdk-js`, `@honua/sdk-js/map`, `@honua/sdk-js/runtime`, `@honua/sdk-js/cloud-native`, `@honua/sdk-js/react`, and `@honua/app-platform/web-components`).

- Deep imports into `dist/src/*`, `src/*`, or unexported internal modules are unsupported and excluded from SemVer guarantees.
- Split packages (`@honua/sdk`, `@honua/react`, `@honua/app-platform`) preserve the same subpath boundaries and are verified on every release via `npm run verify:split-packages:prepared`.

## 5. Wire, Protocol, and MCP Compatibility

- **gRPC-Web (`geospatial.v1`)**: Generated protobuf contracts follow additive-only wire evolution (new optional fields, preserved field numbers, unknown-field tolerance). Contract alignment is verified against upstream schema definitions in CI.
- **Open Geospatial & Cloud-Native Protocols**: OGC API Features/Tiles/Maps/Records/Processes, STAC, WFS, WMS/WMTS, OData, GeoServices REST, PMTiles, GeoParquet, and COG adapters preserve documented query, projection, and capability-negotiation semantics across minor releases.
- **MCP Server & Peer Bridge (`@honua/mcp-server`)**: Tool names, structured input/output schemas, handoff envelopes, and typed error codes follow additive evolution within a major line. Session and contract invariants are verified in CI.

## 6. Supported Runtime Matrix

| Runtime / Tooling | Supported Floor | Source |
| --- | --- | --- |
| **Node.js** | `>= 22.12.0`, native ESM (CI pinned to `22.23.3`) | `package.json` (`engines.node`), `.nvmrc` |
| **Browsers** | Modern evergreen Chromium, Firefox, and WebKit (ES2022) | `tsconfig.json`, Playwright suites (full suite on Chromium; First Map smoke lane on Chromium, Firefox, and WebKit) |
| **TypeScript** | Strict-mode `.d.ts` declarations (`moduleResolution: "bundler"` or `"NodeNext"`) | `tsconfig.json`, `npm run typecheck` |
| **Runtime Dependencies** | Zero required runtime dependencies (`dependencies: {}`); optional peer integrations (`maplibre-gl`, `@connectrpc/connect-web`, `@bufbuild/protobuf`, `pmtiles`, `react`, etc.) are explicitly caller-supplied | `package.json` (`dependencies`, `peerDependencies`) |

## 7. Automated Compatibility Guardrails

Every pull request is gated by automated checks that enforce this policy:

- **`npm run verify:api-semver`** (`scripts/verify-api-semver.mjs`): Blocking PR gate that compares the built `dist/**/*.d.ts` `stable`-tier API surface against the PR base commit and fails non-breaking PRs on removed entrypoints, removed/renamed exports, declaration kind changes, enum removals/value changes, and AST-checked callable, interface, class, and type-alias signature breaks (including removed parameters/overloads, newly required parameters/members, and incompatible textual/union member types; deeper generic assignability remains covered by consumer typechecking and release review). Intentional breaking PRs must explicitly declare `!:` or `BREAKING CHANGE:` in PR metadata (or pass `--allow-breaking` locally).
- **`npm run verify:public-surface`**: Validates `config/public-surface.json` against `package.json` `exports` and imports every built runtime and type entrypoint.
- **`npm run verify:api-report`**: Verifies `api-report/stable-api.json` and the error-code registry against the built declarations.
- **`npm run verify:bundle-budgets` & `npm run verify:split-packages:prepared`**: Enforces tree-shaking, bundle ceilings, clean-install optional-peer isolation, and split-package surface integrity.
