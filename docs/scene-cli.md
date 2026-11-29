---
type: guide
title: 3D scenes from the terminal
description: Import, follow, resolve and retire hosted 3D scenes with honua scene, and read the same commands from an MCP agent.
---

# 3D scenes from the terminal

`honua scene` drives the server's scene ingest, job and catalog routes. Every
verb that changes or reads server state runs a shared control-plane command, so
the terminal, an MCP agent and a direct `HonuaCommandRuntime.execute(...)` call
produce the same receipt and the same `auditKey`.

```bash
honua scene import downtown.zip --format 3d-tiles --scene-id downtown --async --wait --yes --json
honua scene status <jobId> --wait --timeout-ms 600000 --json
honua scene list --json
honua scene resolve downtown --json
honua scene retire <datasetId> --yes --json
```

- `import` accepts a `.zip` or `.3tz` tiles archive (`--format 3d-tiles`) or a
  `.glb`, `.gltf` or `.obj` model with `--longitude` and `--latitude`. The file
  extension is checked before any request is sent.
- `import` and `retire` change server state: they need `--yes`, or `--dry-run`
  to print the planned request without contacting the server.
- `status --wait` and `import --wait` poll the scene job until it is terminal or
  the `--timeout-ms` deadline (default 60 seconds) passes.
- `resolve` prints the renderer endpoints the server advertises and, for a
  protected scene, the `POST` access-session affordance. The CLI adds no
  credential of its own to them.

Resumable chunked upload and lineage are not available: the server has no
resumable upload session or lineage route yet. `honua scene upload` and
`honua scene cancel` refuse with a message instead of guessing.

## JSON output

With `--json`, every successful verb writes one document to stdout that
conforms to [`schemas/honua-scene-cli-output.v1.json`](../schemas/honua-scene-cli-output.v1.json):

| `verb` | Carries |
|---|---|
| `list` | `scenes` |
| `get` | `scene` |
| `resolve`, `retire` | `receipt` (a `honua.command.receipt.v1`) |
| `import` | `receipt`, plus `job` after `--wait` |
| `status` | `receipt`, or `job` after `--wait` |

Every document has `"format": "honua.scene-cli-output.v1"`. Compose on fields,
never on the table output:

```bash
job=$(honua scene import downtown.zip --format 3d-tiles --async --yes --json | jq -r '.receipt.output.jobId')
honua scene status "$job" --wait --json | jq -r '.job.status'
```

## Failures and exit codes

A failed `import`, `status`, `resolve` or `retire` writes one
`honua.command.error.v1` document to stderr and exits nonzero. The document
carries the `correlationId` that joins the server audit record. A usage error,
or a failed `list` or `get`, writes `{"error": "<message>"}`. The schema
describes both. A waited `import` whose job ends `failed` or `cancelled` prints
its document with that `job.status` to stdout, then exits 1 with an error on
stderr.

| Server answer | `errorKind` | Exit code |
|---|---|---|
| 401 expired or invalid credential | `authorization` | 2 |
| 403 missing role, scope or edition | `authorization` | 2 |
| 404 unknown or other-tenant scene | `validation` | 2 |
| 400 or 422, for example an unsafe archive or a digest mismatch | `validation` | 2 |
| 409 conflict | `conflict` (retryable) | 1 |
| Deadline passed while waiting | `transport` | 1 |
| Caller cancelled (an MCP or JS abort signal) | `cancelled` | 1 |

Usage errors, such as a missing `--yes` or an unsupported file extension, exit 2
before any request. The credential (`--api-key`, `HONUA_API_KEY`,
`HONUA_BEARER_TOKEN` or a saved login) is sent only as a request header; it
never appears in receipts, error documents or dry-run output.

## From an MCP agent

A host that passes `controlPlaneCommands` to `createServer` publishes the
read-only scene commands next to the shared catalog:

| Tool | Command |
|---|---|
| `honua_command_scene_job_status` | `scene.job.status` |
| `honua_command_scene_resolve` | `scene.resolve` |

Scene retirement is not an MCP tool. It removes a published scene, and the
command does not route that change through the human approval agent-made
changes require, so it stays an operator action behind `--yes`.
