---
type: reference
title: "Geoprocessing with OGC API Processes and Esri GPServer"
description: "Discover, execute, watch and cancel geoprocessing through OGC API Processes or Esri GPServer with one IJobRun contract."
resource: "honua://capability/process.geoprocessing"
---
# Geoprocessing with OGC API Processes and Esri GPServer

> **Native application path:** [gRPC for live data and edits; PMTiles, GeoParquet and COG through the CDN](native-data-paths.md). Start there for browser gRPC-Web setup, signed private URLs and regeneration after changes. OGC API and GeoServices REST examples below are compatibility workflows.

The SDK has two supported HTTP geoprocessing paths. OGC API Processes is the
server-neutral path for Honua and raw Part 1 endpoints. GeoServices GPServer is
the migration path for ArcGIS clients and teams bringing Esri task concepts.
Both adapt to the SDK's canonical `IJobRun<T>` contract, so callers use the same
`results()`, `watch()`, and `cancel()` methods.

Honua's server owns one process catalog and execution engine. OGC Processes and
GPServer are protocol adapters over it; the SDK does not federate to an external
ArcGIS Server or duplicate the server's GP translator.

## Discover and bind the process service

Processes are operation-only: discovery does not invent a protocol-neutral
`Source`. Keep the discovered service root and conformance declaration on the
handle so later calls use the advertised paths and fail closed on capability
gaps.

```ts doc-test=compile
import { HonuaClient, discoverOgcProcesses } from "@honua/sdk-js/honua";

const endpoint = "https://honua.example.com";
const client = new HonuaClient({ baseUrl: endpoint });
const discovery = await discoverOgcProcesses({ endpoint, client });

const processes = client.ogcProcesses({
  basePath: discovery.basePath,
  conformance: discovery,
  pollBudget: { deadlineMs: 60_000 },
});

const catalog = await processes.list();
const description = await processes.describe("geometry.buffer");
console.log(catalog.processes.map((process) => process.id));
console.log(description.inputs, description.outputs, description.jobControlOptions);
```

## Execute GeoJSON synchronously

`mode: "sync"` omits `Prefer`, as required by OGC API Processes Requirement 25,
and is refused before the POST unless `geometry.buffer` advertises
`sync-execute`. A synchronous response is adapted to an already-successful
`IJobRun` with no job resource or polling.

```ts doc-test=compile
import { HonuaClient } from "@honua/sdk-js/honua";

const client = new HonuaClient({ baseUrl: "https://honua.example.com" });
const processes = client.ogcProcesses();
const description = await processes.describe("geometry.buffer");
const run = await processes.execute<Record<string, unknown>>({
  processId: "geometry.buffer",
  inputs: {
    geometry: { type: "Point", coordinates: [-157.8583, 21.3069] },
    distance: 100,
  },
  mode: "sync",
  jobControlOptions: description.jobControlOptions,
});

const { outputs } = await run.results();
console.log(outputs);
```

## Execute asynchronously, observe, and cancel

`mode: "async"` sends `Prefer: respond-async`. `results()` polls under a
deadline or attempt budget; it never loops without a bound. `cancel()` is
idempotent and reports the authoritative terminal status if completion races
the dismissal request.

```ts doc-test=compile
import { HonuaClient } from "@honua/sdk-js/honua";

const client = new HonuaClient({ baseUrl: "https://honua.example.com" });
const processes = client.ogcProcesses({ pollBudget: { deadlineMs: 60_000 } });
const description = await processes.describe("geometry.buffer");
const run = await processes.execute<Record<string, unknown>>({
  processId: "geometry.buffer",
  inputs: {
    geometry: { type: "Point", coordinates: [-157.8583, 21.3069] },
    distance: 100,
  },
  mode: "async",
  jobControlOptions: description.jobControlOptions,
});

const stopWatching = run.watch((snapshot) => {
  console.log(snapshot.status, snapshot.progress?.percent);
});

try {
  const { outputs } = await run.results({ pollIntervalMs: 500, deadlineMs: 60_000 });
  console.log(outputs);
} finally {
  stopWatching();
}

const cancellation = await run.cancel();
console.log(cancellation);
```

## Run an AI-selected Buffer through GPServer

An agent can select canonical `geometry.buffer` while an Esri-oriented client
addresses the advertised `Buffer` task. The alias is name compatibility, not a
second parameter translator: read task metadata and send the task's advertised
`wkb`, `srid`, and `distance` inputs. The default Honua GP service is
`geoprocessing`, and its async result parameter is `outputFeatureLayer`.

```ts doc-test=compile
import type { IJobRun } from "@honua/sdk-js/honua";
import { HonuaClient } from "@honua/sdk-js/honua";

const client = new HonuaClient({ baseUrl: "https://honua.example.com" });
const selectedByAi = {
  canonicalProcessId: "geometry.buffer",
  esriTaskName: "Buffer",
  parameters: {
    // POINT(-122.4194 37.7749), base64-encoded WKB
    wkb: "AQEAAABQ/Bhz15pewNDVVuwv40JA",
    srid: 4326,
    // geometry.buffer is planar: EPSG:4326 distances are degrees.
    distance: 0.00025,
  },
  resultNames: ["outputFeatureLayer"] as const,
};

const runner = client.geoprocessingRunner("geoprocessing", selectedByAi.esriTaskName);
const run: IJobRun<Record<string, unknown>> = await runner.execute({
  processId: selectedByAi.canonicalProcessId,
  parameters: selectedByAi.parameters,
  resultNames: selectedByAi.resultNames,
});
const { outputs } = await run.results({ pollIntervalMs: 500, deadlineMs: 60_000 });
console.log(outputs.outputFeatureLayer);
```

This is the same `HonuaProcessRunner` abstraction used by
`client.ogcProcessRunner()`. GPServer is the compatibility path for
ArcGIS-shaped task discovery, `submitJob`, status, result, and cancellation
URLs.

The geospatial-mcp standard also defines a direct dataset-reference verb,
`honua_buffer_features`, in its opt-in `analysis` conformance profile. No Honua
surface advertises it today - not the server's `/mcp`, not
[`@honua/mcp-server`](mcp-server.md) - so an agent should reach geoprocessing
through `honua_plan_analysis` → `honua_validate_plan` → `honua_execute_plan` on
a deployment's `/mcp`, or through the runner on this page over HTTP.

## Run a process from the terminal

`honua gp execute` and `honua gp job` run against the server's OGC API -
Processes endpoint through this client. Every other `honua gp` verb (`list`,
`describe`, `run`, ...) still goes to the separately installed devkit.

```bash
honua gp execute geometry.buffer \
  --input 'geometry={"type":"Point","coordinates":[-157.8583,21.3069]}' \
  --input distance=100 --wait --timeout-ms 120000 --json
honua gp execute geometry.buffer --inputs @buffer-inputs.json --mode async --json
honua gp job status <jobId> --json
honua gp job results <jobId> --timeout-ms 120000 --json
honua gp job cancel <jobId> --yes --json
```

- Inputs come from `--inputs <json|@file>` and repeated `--input <name>=<value>`;
  a value that parses as JSON is sent as JSON. Before submitting, the CLI reads
  the process description and refuses unknown inputs and missing required
  inputs (`minOccurs` above zero) with exit code 2.
- `--mode` is gated against the process's `jobControlOptions` exactly as
  `execute()` is. Without `--wait` an asynchronous job is reported as accepted
  and the command returns; a synchronous result is printed at once.
- Waiting always has a deadline: `--timeout-ms`, or five minutes by default.

With `--json` the command prints one document that conforms to
[`schemas/honua-gp-job-output.v1.json`](../schemas/honua-gp-job-output.v1.json).
`status` is the last status the server reported; `outcome` also says whether
the CLI stopped waiting. A failed job is never reported as success:

| `outcome` | Meaning | Exit code |
|---|---|---|
| `successful` | Terminal success; `outputs` holds the actual result document | 0 |
| `accepted`, `running` | Submitted or observed without waiting | 0 |
| `failed` | Terminal failure; `error` holds the server's code and message | 1 |
| `dismissed` | Dismissed on the server (exit 0 after `job cancel`) | 1 |
| `timeout` | The deadline passed; the job keeps running on the server | 124 |
| `interrupted` | The caller pressed Ctrl-C while waiting; the job keeps running | 130 |

`job cancel` exits 0 only when the server reports the job `dismissed`. A job
that had already ended `successful` or `failed` is left as it is, and the
command exits 1.

A deadline or an interrupt never dismisses the job. Dismiss it explicitly with
`honua gp job cancel <jobId> --yes`. A server that cannot dismiss the job
answers with an error and a nonzero exit, never a reported success.

## Capability and failure behavior

- A requested execution mode missing from `jobControlOptions` raises
  `HonuaCapabilityNotSupportedError` before any POST. A description or
  process summary that omits `jobControlOptions` entirely advertises no
  mode and is refused on the same grounds — absence is never read as
  permission.
- A non-success job makes `results()` throw `HonuaJobFailedError`, preserving
  the job status, server error code, and details.
- Job polling follows same-origin `Location` and results links when advertised,
  then falls back to the Core route templates.
- Cross-origin job links and non-JSON document responses fail closed.

## Related guides

- [Fluent Spatial Analytics and Raster Geoprocessing](geoprocessing-analytics.md) — typed top-12 spatial analytics and raster/surface helpers plus multi-step `chain()` pipelines.
