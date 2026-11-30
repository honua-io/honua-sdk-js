---
type: reference
title: "Studio Package Contracts (`@honua/app-platform/studio`)"
description: "One browser-safe import path for the Studio package families, the unified validation and preview envelopes, the capability manifest, and the publish, share and embed contracts."
resource: "https://www.npmjs.com/package/@honua/app-platform"
---
# Studio Package Contracts (`@honua/app-platform/studio`)

> **Native application path:** [gRPC for live data and edits; PMTiles, GeoParquet and COG through the CDN](native-data-paths.md). Start there for browser gRPC-Web setup, signed private URLs and regeneration after changes. OGC API and GeoServices REST examples below are compatibility workflows.

Status: experimental.

`@honua/app-platform/studio` is the single, browser-safe import path for the Studio
package families, their unified validation/preview envelopes, the capability
manifest, and the publish/share/embed contracts. It exists so Console browser
interop, MCP, QGIS, generated apps, and embeds **consume one set of
server-owned contract projections instead of forking their own package
schemas.**

```ts doc-test=compile
import {
  HONUA_QUERY_PACKAGE_FORMAT_V1,
  type HonuaStudioPackage,
  type StudioPackageValidationResponse,
  tagStudioPackage,
  toStudioValidationResponse,
} from "@honua/app-platform/studio";
```

## MCP / QGIS safety

The barrel exports **only types and pure functions** and never imports from
`operator`, `client-compat`, `web-components`, `interactions`, or `realtime` —
none of the MapLibre/DOM/Console-coupled modules. MCP servers and QGIS plugins
can import `@honua/app-platform/studio` without pulling renderer code or triggering a
build error from Console/Esri internals.

The established `map` and `app` shapes are re-exported from their leaf modules.
The distinct `dashboard` artifact is authored by the sdk-js Studio agent path;
Console and other renderers consume the validated package read-only.

The `map` family additionally has a published JSON Schema,
[`schemas/honua-map-package.v1.json`](../schemas/honua-map-package.v1.json)
(`https://honua.io/schemas/honua-map-package.v1.json`). It is the canonical
description of the artifact for JS, the CLI, MCP, and Studio alike, and it is what `validateMapDocument` is built from. `exportMapDocument` / `importMapDocument`
(`@honua/sdk-js/runtime`) move that artifact between clients without embedded
credentials or unbounded data.

The schema deliberately stops at the artifact. Lifecycle states (ephemeral
preview, mutable draft, immutable saved version, publication proposal, active
publication, superseded), content-hash identity, optimistic concurrency, and
actor/tenant/authorization fields belong to the canonical honua-server
composition contract and are never minted client-side.

## Package families and format constants

Each family is gated by a `format` constant — the canonical version string,
exactly as on `HonuaMapDocument`. A loader refuses any other value.

| Family | Format constant | Format string | Projection type | Stability |
| --- | --- | --- | --- | --- |
| query | `HONUA_QUERY_PACKAGE_FORMAT_V1` | `honua_query_package.v1` | `HonuaQueryPackage` | experimental (stub) |
| analysis | `HONUA_ANALYSIS_PACKAGE_FORMAT_V1` | `honua_analysis_package.v1` | `HonuaAnalysisPackage` | experimental (stub) |
| map | `HONUA_MAP_DOCUMENT_FORMAT_V1` | `honua_map_package.v1` | `HonuaMapDocument` | stable family, re-exported |
| dashboard | `HONUA_DASHBOARD_PACKAGE_FORMAT_V1` | `honua_dashboard_package.v1` | `HonuaDashboardPackage` | experimental, Studio-authored |
| report | `HONUA_REPORT_PACKAGE_FORMAT_V1` | `honua_report_package.v1` | `HonuaReportPackage` | experimental (stub) |
| form | `HONUA_FORM_PACKAGE_FORMAT_V1` | `honua_form_package.v1` | `HonuaFormPackage` | experimental (stub) |
| app | — (uses `HonuaGeneratedAppVersion.version`) | — | `HonuaGeneratedAppVersion` | re-exported |
| workflow | `HONUA_WORKFLOW_PACKAGE_FORMAT_V1` | `honua_workflow_package.v1` | `HonuaWorkflowPackage` | experimental (stub) |
| gp | `HONUA_GP_PACKAGE_FORMAT_V1` | `honua_gp_package.v1` | `HonuaGPPackage` | experimental (stub) |
| etl | `HONUA_ETL_PACKAGE_FORMAT_V1` | `honua_etl_package.v1` | `HonuaETLPackage` | experimental (stub) |

The **stub** families (query, analysis, report, form, workflow, gp, etl) have no
finalized server contract yet. Their interfaces are minimal and open-ended
(every field optional beyond `packageId`/`format`, plus `[extra: string]:
unknown`) so additive server changes never break a client. They expand once the
matching server contract lands. The `map` and generated-app (`app`) families
are established shapes; `dashboard` is a dedicated Studio-authored artifact.

Lifecycle status is shared across families via `HonuaStudioPackageStatus`
(`"Draft" | "Composing" | "Ready" | "Failed" | "Expired"`), the same union as
`HonuaMapDocumentStatus`.

### The `HonuaStudioPackage` discriminated union

`HonuaStudioPackage` is a union tagged by a client-side `packageFamily` field.
**The server wire shape does not carry `packageFamily`** — projection helpers
add it. Build a tagged value with `tagStudioPackage(family, pkg)` rather than
casting a raw wire object, then narrow on `packageFamily`:

```ts doc-test=skip reason="partial excerpt requires application host context"
const tagged = tagStudioPackage("query", rawQueryPackage);
if (tagged.packageFamily === "query") {
  // tagged is narrowed to { packageFamily: "query" } & HonuaQueryPackage
  console.log(tagged.querySpec?.where);
}
```

`STUDIO_PACKAGE_FAMILIES` enumerates every family discriminant and
`isStudioPackageFamily(value)` guards an untrusted string.

## Unified validation response

Every family returns the same `{ valid, diagnostics, pkg? }` shape through
`StudioPackageValidationResponse<T>`, so SDK, Console, MCP, and QGIS clients
consume one contract:

```ts doc-test=skip reason="partial excerpt requires application host context"
interface StudioPackageValidationResponse<T> {
  readonly valid: boolean;
  readonly diagnostics: readonly StudioPackageDiagnostic[];
  readonly pkg?: T;
}
```

The existing map-family `ValidateMapDocumentResult` is **not renamed** — it is
structurally bridged:

```ts doc-test=skip reason="partial excerpt requires application host context"
import { validateMapDocument } from "@honua/sdk-js/runtime";
import { fromMapDocumentValidation } from "@honua/app-platform/studio";

const response = fromMapDocumentValidation(validateMapDocument(rawMapDocument));
// response: StudioPackageValidationResponse<HonuaMapDocument>
```

For other families, the generic adapter takes the field name holding the
package:

```ts doc-test=skip reason="partial excerpt requires application host context"
toStudioValidationResponse<HonuaQueryPackage>(rawQueryResult, "queryPackage");
```

`HonuaMapDocumentDiagnostic` is already a structural subtype of
`StudioPackageDiagnostic` (it only adds `packageId?`), so map diagnostics flow
through unchanged. For convenience, `fromMapDocumentValidation` and
`toStudioValidationResponse` are also re-exported from `@honua/sdk-js/runtime`
(tagged `@experimental`) so existing map-package consumers can bridge from the
path they already use.

`StudioPackagePreviewResponse<T>` is the parallel envelope for previewing a
package (composed without publishing), carrying optional `artifacts` and
diagnostics.

## Capability manifest

`StudioCapabilityManifest` lets a client gate UI/tool exposure on what the
connected server actually supports:

```ts doc-test=skip reason="partial excerpt requires application host context"
import { hasCapability, getCapability } from "@honua/app-platform/studio";

if (hasCapability(manifest, "package.query")) {
  // advertise the query builder
}
```

`hasCapability` is `true` only for an advertised **and available** capability;
`getCapability` returns the entry regardless of enabled state.

Every entry preserves the server-owned `lifecycle` and `optInRequired`
governance fields. Lifecycle remains an open string so future values are not
coerced to GA; missing governance fields raise
`HonuaCapabilityManifestContractError` instead of silently defaulting.

## Publish, share, and embed

`StudioPublishRequest<T>`, `StudioPublishResponse`, and `StudioEmbedConfig`
carry the versioned publication contract for generated artifacts.
`HonuaShareRequest` / `HonuaShareResponse` are **re-exported from
`control-plane/types`** (single source of truth — not re-declared) so Console
and MCP reach the share contract from the one `@honua/app-platform/studio` path
without taking on the full control-plane client.

`StudioEmbedConfig.token` / `embedUrl` describe an **already-issued** embed
descriptor; the type does not imply a token-minting call inside the SDK.

## Generated apps

Generated apps consume published `map`, `dashboard`, `report`, and `app`
package projections from `@honua/app-platform/studio` without importing Console or
MapLibre code. `HonuaDashboardPackage` is the authored dashboard artifact;
`HonuaGeneratedAppManifest` remains a runtime hydration projection rather than
the dashboard authoring wire format. For the preview runtime, see
[`docs/generated-app-runtime.md`](./generated-app-runtime.md).

## Versioning

Every new export is tagged `@experimental` in JSDoc and is subpath-only (not
re-exported from the root barrels), so it is outside the SDK semver contract
until the matching server contracts land. The format constants follow the
`HONUA_X_PACKAGE_FORMAT_V1 = "honua_x_package.v1"` pattern.

For `dashboard`, additive optional fields remain compatible within
`honua_dashboard_package.v1`. Removing or renaming a field, changing its
meaning, or changing requiredness requires a new format discriminator. Readers
preserve unknown properties, writers emit only explicitly supported formats,
and validators never guess, downgrade, or rewrite an unknown format. Renderer
state is derived and must not be serialized back into the authored package.

The dashboard artifact may reference the portable map artifact through
`mapPackageId`; it does not embed credentials or mint
another map representation. Publication state, stable lifecycle identity,
tenant/actor, authorization, optimistic concurrency, audit, and correlation
remain outside the package.

### Dashboard package schema and authoring helpers

The sdk-js Studio agent path is the author of `honua_dashboard_package.v1`;
Console and every other renderer are read-only consumers and own no
migrations or authoring defaults.

The canonical structure is the JSON Schema
[`schemas/honua-dashboard-package.v1.json`](../schemas/honua-dashboard-package.v1.json)
(`https://honua.io/schemas/honua-dashboard-package.v1.json`), shipped in the
package. `validateStudioPackage("dashboard", value)` runs the validator
generated from it and reports its errors under the stable codes below. The
schema rejects the server-owned lifecycle fields
(`HONUA_DASHBOARD_PACKAGE_SCHEMA_SERVER_OWNED_FIELDS`) and an embedded
`mapPackage`, and admits any other additive property.

| Code | Meaning |
|---|---|
| `missing-package-id`, `unsupported-format` | No `packageId`, or a `format` other than `honua_dashboard_package.v1` |
| `missing-dashboard-data`, `missing-dashboard-source-id` | `data` is not an object, or `data.sourceId` is blank |
| `missing-dashboard-layout`, `invalid-dashboard-layout-kind` | `layout.widgets` is not an array, or `layout.kind` is not `operations-dashboard` |
| `invalid-dashboard-widget`, `missing-dashboard-widget-id`, `invalid-dashboard-widget-kind` | A widget is not an object, has a blank id, or a kind outside `HONUA_DASHBOARD_PACKAGE_SCHEMA_WIDGET_KINDS` |
| `dashboard-lifecycle-field`, `embedded-dashboard-map-package` | A server-owned field, or an embedded map copy |
| `dashboard-schema-violation` | Any other schema rule, with the schema keyword in `detail` |

After changing the schema, run `npm run dashboard-package-schema:generate`
and commit the regenerated `src/studio/generated/dashboard-package-schema-*`
files; `npm run verify:dashboard-package-schema` and
`test/studio/dashboard-package-schema-drift.test.ts` fail while they are
stale, and the drift test also fails when the TypeScript declarations and the
schema disagree on a property or its requiredness.

Authoring and handoff:

```ts doc-test=compile
import {
  addDashboardWidget,
  createDashboardPackage,
  readDashboardPackage,
  referenceDashboardMap,
  serializeDashboardPackage,
} from "@honua/app-platform/studio";

let dashboard = createDashboardPackage({ packageId: "permits", data: { sourceId: "parcels" } });
dashboard = referenceDashboardMap(dashboard, "map-parcels-001");
dashboard = addDashboardWidget(dashboard, { id: "total", kind: "count", sourceId: "parcels" });
const bytes = serializeDashboardPackage(dashboard);

const handedOff = readDashboardPackage(bytes);
if (!handedOff.valid) console.warn(handedOff.diagnostics);
```

The helpers validate after every step and throw `HonuaDashboardPackageError`
(with the diagnostics) rather than return a package the schema rejects.
`serializeDashboardPackage` writes two-space JSON in the canonical property
order. `readDashboardPackage` is the consumer path: it returns the bytes it
was given, unchanged, beside the parsed package, so unknown additive fields
and the author's formatting survive, and an unknown format fails closed
without being rewritten. The handoff fixtures are in
`test/fixtures/studio-dashboard-package/`.

Coordinated server qualification of the dashboard family (the server schema
projection and an installed-client run against it) is not part of the SDK
contract above; it waits on the server lifecycle work.

## Cross-surface parity (MCP / QGIS)

The parity layer that makes packages portable across Console, MCP, and QGIS —
a shared `provenance` envelope, a family-agnostic `validateStudioPackage`
helper, a documented Vega-Lite chart subset, and cross-surface fixtures — is
documented in [`studio-package-parity.md`](./studio-package-parity.md).
