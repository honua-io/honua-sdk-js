---
type: reference
title: "OpenTelemetry observability"
description: "Optional zero-overhead OpenTelemetry tracing, metrics, W3C trace context propagation, retry attributes, and failure-receipt telemetry for HTTP and gRPC-Web transports."
---

# OpenTelemetry observability

`@honua/sdk-js` supports optional, zero-overhead OpenTelemetry tracing and metrics
across both HTTP (`rest`) and native gRPC-Web (`grpc-web`) transports.

`@opentelemetry/api` is never required or bundled. When `telemetry` is omitted or
set to `false`, the client creates no spans, no metric instruments, no gRPC
telemetry interceptor, and no trace headers.

## Enabling telemetry on `HonuaClient`

Pass a `telemetry` configuration object to `HonuaClient` (from `@honua/sdk-js`,
`@honua/sdk-js/honua`, or `@honua/sdk-js/grpc-web`):

```ts doc-test=compile
import { HonuaClient, tryLoadOpenTelemetryApi } from "@honua/sdk-js/honua";

const openTelemetryApi = await tryLoadOpenTelemetryApi();

const client = new HonuaClient({
  baseUrl: "https://maps.example.test",
  transport: "grpc-web",
  telemetry: openTelemetryApi ? { openTelemetryApi } : false,
});
```

You can also pass pre-configured structural handles (`tracer`, `meter`,
`propagator`) directly without loading `@opentelemetry/api`:

```ts doc-test=compile
import { HonuaClient } from "@honua/sdk-js/honua";
import type { OtelMeter, OtelTracer } from "@honua/sdk-js/honua";

export function createInstrumentedClient(tracer: OtelTracer, meter: OtelMeter): HonuaClient {
  return new HonuaClient({
    baseUrl: "https://maps.example.test",
    transport: "grpc-web",
    telemetry: { tracer, meter },
  });
}
```

For custom Connect-RPC transports or HTTP interceptor pipelines, `@honua/sdk-js/honua`
also exports `createHonuaTelemetryInterceptor` (HTTP) and
`createHonuaGrpcTelemetryInterceptor` (gRPC-Web).

## Instrumentation scope and metrics

When `openTelemetryApi` is provided, the SDK requests a tracer and meter using the
shared `Honua.Sdk` scope name (matching `.NET` `HonuaTelemetry`, overridable via
`instrumentationName`):

| Instrument | Type | Unit | Description |
| --- | --- | --- | --- |
| `honua.client.request.duration` | Histogram | `s` | Outbound HTTP and gRPC request duration in seconds. |
| `honua.client.request.errors` | Counter | `{error}` | Terminal failed outbound HTTP and gRPC requests. |
| `honua.client.request.retries` | Counter | `{retry}` | Retry attempts performed before replaying a request. |

## Span naming, W3C propagation, and attributes

- **Span names**: `honua.<protocol>.<method>` for HTTP (for example
  `honua.featureserver.get`) and `honua.grpc.<Method>` for gRPC-Web (for example
  `honua.grpc.QueryFeatures`, `honua.grpc.QueryFeaturesStream`).
- **W3C trace context**: when `propagateTraceContext` is not `false`, outbound HTTP
  headers and gRPC-Web metadata receive `traceparent` and (when present)
  `tracestate`. Caller-supplied `traceparent` or `tracestate` values are preserved.
- **Server-streaming RPCs**: spans remain open until the stream finishes, fails, or
  the caller exits iteration early.

| Attribute | Transport | Description |
| --- | --- | --- |
| `honua.sdk.protocol` | HTTP, gRPC | Protocol family (`featureserver`, `ogc-features`, `grpc`, `spec`, …). |
| `honua.sdk.operation` | gRPC | Logical RPC method name (for example `QueryFeatures`). |
| `honua.sdk.status_code` | HTTP, gRPC | Stringified HTTP or gRPC status code (`"200"`, `"0"`, `"14"`, …). |
| `honua.sdk.retry_count` | HTTP, gRPC | Number of retry attempts performed for the request. |
| `rpc.system` | gRPC | `"grpc"`. |
| `rpc.service` | gRPC | Fully-qualified gRPC service name (`geospatial.v1.FeatureService`). |
| `rpc.method` | gRPC | RPC method name (`QueryFeatures`, `DescribeLayer`, …). |
| `rpc.grpc.status_code` | gRPC | Numeric gRPC status code (`0` for OK, `14` for UNAVAILABLE, …). |
| `error.type` | HTTP, gRPC (errors) | Canonical Honua SDK error code (for example `core.grpc.transient`) or error name. |
| `honua.failure.kind` | HTTP, gRPC (errors) | Normalized `HonuaTerminalFailureReceipt.kind` (`throttled`, `authorization`, …). |
| `honua.failure.code` | HTTP, gRPC (errors) | Machine failure code from `HonuaTerminalFailureReceipt.code`. |
| `honua.failure.retryable` | HTTP, gRPC (errors) | Boolean retryability flag from the receipt or SDK error. |
| `honua.request.id` | HTTP, gRPC (errors) | Sanitized server correlation/request ID when present. |
