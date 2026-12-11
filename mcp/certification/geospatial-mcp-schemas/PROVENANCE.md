# Vendored geospatial-mcp JSON Schemas

These JSON Schema files are a verbatim, vendored copy of the published
machine-readable schemas from the open **geospatial-mcp** standard.

- **Source repo:** https://github.com/honua-io/geospatial-mcp
- **Source path:** `spec/schemas/`
- **Source commit:** `a482c60e18517a2ef2aa8e5d0b3630d0c25acc82`
  (head of geospatial-mcp PR #234, `refactor!: adopt the server's Map and App wire names in the standard`, 2026-12-10)
- **Schema index date:** `2026-08-12`
- **Dialect:** JSON Schema draft 2020-12

> Re-vendored for the server's Map and App rename: the standard names
> `create_map`, `create_app`, `preview_map`, `preview_app` and `refine_map`, and
> the `honua://maps/{mapId}` and `honua://apps/{appId}` resource families, match
> the reference tools `honua_create_map` and `honua_create_app` directly.
> Re-pin to the geospatial-mcp trunk commit once PR #234 merges.

## Why vendored

The MCP certification harness (`src/certification/`) must run deterministically
in CI with **zero network access and zero model/API token spend**. Vendoring the
published schemas pins the standard the Honua MCP surface is certified against to
a known, reproducible revision and removes any cross-repo fetch at certify time.

## Refreshing

To re-pin to a newer published revision, edit the **Source commit** SHA (and the
index date) above, then run `scripts/sync-schemas.sh --write` from the repo root
to re-copy `spec/schemas/` verbatim from that commit. Do not hand-edit individual
schema files; the standard is owned upstream. The `schema-sync` CI workflow
(`.github/workflows/schema-sync.yml`) runs `scripts/sync-schemas.sh` on every trunk and
`release/**` push, and on pull requests that change this tree, the script or the
workflow; it fails on any byte difference from the pinned commit.

## Index

`index.json` maps each standard tool's bare `standardName` (taxonomy.md name) to
the `referenceToolName` the reference implementation (Honua `/mcp`) advertises,
plus an `implementationStatus` (`implemented` | `known-gap`). The certifier reads
this index to decide which advertised tools to conformance-check and which
standard tools to record as known gaps.
