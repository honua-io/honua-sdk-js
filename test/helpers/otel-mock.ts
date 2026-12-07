import { create, toBinary } from "@bufbuild/protobuf";
import {
  HONUA_TELEMETRY_REQUEST_RETRIES_METRIC,
  type OtelCounter,
  type OtelHistogram,
  type OtelMeter,
  type OtelSpan,
  type OtelSpanContext,
  type OtelTracer,
  type TelemetryAttributes,
} from "../../src/core/telemetry.js";
import { FeaturePageSchema, QueryFeaturesResponseSchema } from "../../src/gen/geospatial/v1/feature_service_pb.js";
import { wireResponse } from "./grpc-wire.js";

export interface RecordedSpan {
  name: string;
  kind?: number;
  attributes: Record<string, unknown>;
  status?: { code: number; message?: string };
  exceptions: unknown[];
  ended: boolean;
}

export interface MetricSample {
  value: number;
  attributes?: TelemetryAttributes;
}

export function createSpanForRecord(record: RecordedSpan, spanContext: OtelSpanContext): OtelSpan {
  return {
    setAttribute(key, value) {
      record.attributes[key] = value;
    },
    setStatus(status) {
      record.status = status;
    },
    recordException(exception) {
      record.exceptions.push(exception);
    },
    spanContext: () => spanContext,
    end() {
      record.ended = true;
    },
  };
}

function createMockMeter() {
  const createdInstruments: string[] = [];
  const durationRecords: MetricSample[] = [];
  const errorCounts: MetricSample[] = [];
  const retryCounts: MetricSample[] = [];
  const histogram: OtelHistogram = { record: (value, attributes) => durationRecords.push({ value, attributes }) };
  const errorCounter: OtelCounter = { add: (value, attributes) => errorCounts.push({ value, attributes }) };
  const retryCounter: OtelCounter = { add: (value, attributes) => retryCounts.push({ value, attributes }) };
  const meter: OtelMeter = {
    createHistogram(name) {
      createdInstruments.push(name);
      return histogram;
    },
    createCounter(name) {
      createdInstruments.push(name);
      return name === HONUA_TELEMETRY_REQUEST_RETRIES_METRIC ? retryCounter : errorCounter;
    },
  };
  return { meter, createdInstruments, durationRecords, errorCounts, retryCounts };
}

export function createMockOtel(options: { readonly traceState?: string } = {}) {
  const spans: RecordedSpan[] = [];
  const spanContext: OtelSpanContext = {
    traceId: "4bf92f3577b34da6a3ce929d0e0e4736",
    spanId: "00f067aa0ba902b7",
    traceFlags: 1,
    ...(options.traceState ? { traceState: options.traceState } : {}),
  };
  const tracer: OtelTracer = {
    startSpan(name, spanOptions) {
      const record: RecordedSpan = {
        name,
        kind: spanOptions?.kind,
        attributes: { ...(spanOptions?.attributes ?? {}) },
        exceptions: [],
        ended: false,
      };
      spans.push(record);
      return createSpanForRecord(record, spanContext);
    },
  };
  return { tracer, spans, ...createMockMeter() };
}

function grpcFrame(bytes: Uint8Array, flags = 0): Uint8Array {
  const framed = new Uint8Array(bytes.length + 5);
  framed[0] = flags;
  new DataView(framed.buffer).setUint32(1, bytes.length);
  framed.set(bytes, 5);
  return framed;
}

function concatBytes(chunks: readonly Uint8Array[]): Uint8Array<ArrayBuffer> {
  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const combined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.length;
  }
  return combined;
}

export function grpcTrailerErrorResponse(
  code: number,
  message: string,
  extraTrailers: Readonly<Record<string, string>> = {},
): Response {
  const lines = [
    `grpc-status: ${code}`,
    `grpc-message: ${encodeURIComponent(message)}`,
    ...Object.entries(extraTrailers).map(([k, v]) => `${k}: ${v}`),
  ];
  const trailerFrame = grpcFrame(new TextEncoder().encode(`${lines.join("\r\n")}\r\n`), 128);
  return new Response(concatBytes([trailerFrame]), {
    status: 200,
    headers: { "content-type": "application/grpc-web+proto" },
  });
}

export function grpcStreamWireResponse(pages: readonly Uint8Array[], trailerLines: readonly string[]): Response {
  const frames = pages.map((page) => grpcFrame(page, 0));
  frames.push(grpcFrame(new TextEncoder().encode(`${trailerLines.join("\r\n")}\r\n`), 128));
  return new Response(concatBytes(frames), {
    status: 200,
    headers: { "content-type": "application/grpc-web+proto" },
  });
}

export function emptyGrpcQueryResponse(): Response {
  return wireResponse(
    toBinary(
      QueryFeaturesResponseSchema,
      create(QueryFeaturesResponseSchema, { objectIdFieldName: "OBJECTID", features: [] }),
    ),
  );
}

export function firstFeaturePageBytes(id: bigint, objectIdFieldName: string): Uint8Array {
  return toBinary(
    FeaturePageSchema,
    create(FeaturePageSchema, { objectIdFieldName, features: [{ id }], isLastPage: false }),
  );
}

export function finalFeaturePageBytes(id: bigint): Uint8Array {
  return toBinary(FeaturePageSchema, create(FeaturePageSchema, { features: [{ id }], isLastPage: true }));
}
