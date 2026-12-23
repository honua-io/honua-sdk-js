import { GRPC_WEB_TRAILER_FLAG, encodeGrpcWebFrame } from "@honua/sdk/grpc-web";

/** What a caller must learn from a refused request, whatever protocol the server answered in. */
export interface ExplainedError {
  readonly kind: string;
  readonly status: number;
  readonly serverCode?: string;
  readonly serverDetails?: readonly string[];
  readonly message: string;
  readonly retryable?: boolean;
}

export interface ErrorReply {
  /** Address or service path whose reader receives the reply. */
  readonly from: "geoservices" | "honua" | "ogc" | "wfs" | "odata" | "coverage" | "json";
  readonly httpStatus: number;
  readonly contentType: string;
  readonly body: unknown;
  readonly expected: ExplainedError;
}

const problem = "application/problem+json";
const json = "application/json";
const xml = "application/xml";

export const ERROR_REPLIES: Readonly<Record<string, ErrorReply>> = {
  "GeoServices REST refusal sent with 200": {
    from: "geoservices",
    httpStatus: 200,
    contentType: json,
    body: { error: { code: 400, message: "Unable to complete operation.", details: ["Unknown field 'zoning'"] } },
    expected: {
      kind: "validation",
      status: 400,
      serverCode: "400",
      serverDetails: ["Unknown field 'zoning'"],
      message: "Unable to complete operation: Unknown field 'zoning'",
    },
  },
  "GeoServices REST expired token sent with 200": {
    from: "geoservices",
    httpStatus: 200,
    contentType: json,
    body: { error: { code: 498, message: "Invalid token.", details: [] } },
    expected: { kind: "auth", status: 498, serverCode: "498", message: "Invalid token.", retryable: false },
  },
  "GeoServices REST missing token sent with 200": {
    from: "json",
    httpStatus: 200,
    contentType: json,
    body: { error: { code: 499, message: "Token Required" } },
    expected: { kind: "auth", status: 499, serverCode: "499", message: "Token Required", retryable: false },
  },
  "GeoServices REST overload with its own retry rule": {
    from: "geoservices",
    httpStatus: 200,
    contentType: json,
    body: { error: { code: 500, message: "Pool exhausted", retryable: true, retryAfterSeconds: 60 } },
    expected: { kind: "http", status: 500, serverCode: "500", message: "Pool exhausted", retryable: true },
  },
  "GeoServices REST error without a usable code": {
    from: "geoservices",
    httpStatus: 200,
    contentType: json,
    body: { error: { message: "Layer is offline" } },
    expected: { kind: "http", status: 500, message: "Layer is offline", retryable: false },
  },
  "service status message": {
    from: "json",
    httpStatus: 200,
    contentType: json,
    body: { status: "error", code: 404, messages: ["Service not found"] },
    expected: { kind: "not_found", status: 404, serverCode: "404", message: "Service not found" },
  },
  "problem details": {
    from: "honua",
    httpStatus: 404,
    contentType: problem,
    body: {
      type: "https://example.org/problems/layer",
      title: "Not Found",
      status: 404,
      detail: "Layer 7 does not exist in 'parks'",
      traceId: "t-1",
    },
    expected: { kind: "not_found", status: 404, message: "Not Found: Layer 7 does not exist in 'parks'" },
  },
  "problem details with field errors": {
    from: "json",
    httpStatus: 400,
    contentType: problem,
    body: { title: "Validation failed", status: 400, errors: { limit: ["Must be at most 2000"], bbox: ["Is empty"] } },
    expected: {
      kind: "validation",
      status: 400,
      serverDetails: ["limit: Must be at most 2000", "bbox: Is empty"],
      message: "Validation failed: limit: Must be at most 2000; bbox: Is empty",
    },
  },
  "problem details sent with 200": {
    from: "json",
    httpStatus: 200,
    contentType: problem,
    body: { type: "about:blank", title: "Service Unavailable", status: 503, detail: "Starting" },
    expected: { kind: "http", status: 503, message: "Service Unavailable: Starting", retryable: true },
  },
  "OGC API exception": {
    from: "ogc",
    httpStatus: 400,
    contentType: json,
    body: { code: "InvalidParameterValue", description: "Unknown parameter 'colour'" },
    expected: {
      kind: "validation",
      status: 400,
      serverCode: "InvalidParameterValue",
      message: "Unknown parameter 'colour'",
    },
  },
  "WFS exception report": {
    from: "wfs",
    httpStatus: 400,
    contentType: xml,
    body: `<?xml version="1.0"?><ows:ExceptionReport xmlns:ows="http://www.opengis.net/ows/1.1" version="2.0.0">
      <ows:Exception exceptionCode="InvalidParameterValue" locator="typeNames">
        <ows:ExceptionText>Unknown type &apos;topo:roads&apos; &amp; no default</ows:ExceptionText>
      </ows:Exception></ows:ExceptionReport>`,
    expected: {
      kind: "validation",
      status: 400,
      serverCode: "InvalidParameterValue",
      serverDetails: ["typeNames"],
      message: "Unknown type 'topo:roads' & no default: typeNames",
    },
  },
  "WFS exception report sent with 200": {
    from: "wfs",
    httpStatus: 200,
    contentType: xml,
    body: `<ExceptionReport xmlns="http://www.opengis.net/ows/1.1"><Exception exceptionCode="OperationNotSupported">GetFeature is disabled</Exception></ExceptionReport>`,
    expected: {
      kind: "capability",
      status: 501,
      serverCode: "OperationNotSupported",
      message: "GetFeature is disabled",
    },
  },
  "service exception report with two exceptions": {
    from: "json",
    httpStatus: 200,
    contentType: "application/vnd.ogc.se_xml",
    body: `<ServiceExceptionReport version="1.3.0"><ServiceException code="LayerNotDefined"><![CDATA[No layer <roads>]]></ServiceException><ServiceException>Use GetCapabilities</ServiceException></ServiceExceptionReport>`,
    expected: {
      kind: "not_found",
      status: 404,
      serverCode: "LayerNotDefined",
      serverDetails: ["Use GetCapabilities"],
      message: "No layer <roads>: Use GetCapabilities",
    },
  },
  "coverage refusal sent with 200": {
    from: "coverage",
    httpStatus: 200,
    contentType: xml,
    body: `<ows:ExceptionReport xmlns:ows="http://www.opengis.net/ows/2.0"><ows:Exception exceptionCode="InvalidSubsetting" locator="Lat"/></ows:ExceptionReport>`,
    expected: {
      kind: "validation",
      status: 400,
      serverCode: "InvalidSubsetting",
      serverDetails: ["Lat"],
      message: "InvalidSubsetting: Lat",
    },
  },
  "OData error": {
    from: "odata",
    httpStatus: 400,
    contentType: json,
    body: {
      error: {
        code: "BadFilter",
        message: "The $filter expression is not valid.",
        details: [{ code: "Syntax", target: "$filter", message: "Unexpected token at 4" }],
        innererror: { stacktrace: "at Server.Parse()" },
      },
    },
    expected: {
      kind: "validation",
      status: 400,
      serverCode: "BadFilter",
      serverDetails: ["$filter: Unexpected token at 4"],
      message: "The $filter expression is not valid: $filter: Unexpected token at 4",
    },
  },
  "OData error with a localised message sent with 200": {
    from: "odata",
    httpStatus: 200,
    contentType: json,
    body: { error: { code: "ResourceNotFound", message: { lang: "en", value: "No entity set 'Parcel'" } } },
    expected: { kind: "not_found", status: 404, serverCode: "ResourceNotFound", message: "No entity set 'Parcel'" },
  },
  "sign-in service error": {
    from: "json",
    httpStatus: 401,
    contentType: json,
    body: { error: "invalid_token", error_description: "The token expired" },
    expected: { kind: "auth", status: 401, serverCode: "invalid_token", message: "The token expired" },
  },
  "plain text": {
    from: "json",
    httpStatus: 503,
    contentType: "text/plain",
    body: "Upgrading, back at noon",
    expected: { kind: "http", status: 503, message: "Upgrading, back at noon", retryable: true },
  },
  "JSON labelled as text": {
    from: "json",
    httpStatus: 409,
    contentType: "text/plain",
    body: JSON.stringify({ message: "Version 4 is newer" }),
    expected: { kind: "conflict", status: 409, message: "Version 4 is newer" },
  },
  "HTML page from a proxy": {
    from: "json",
    httpStatus: 504,
    contentType: "text/html",
    body: "<html><body><h1>Gateway Timeout</h1></body></html>",
    expected: { kind: "timeout", status: 504, message: "HTTP 504", retryable: true },
  },
  "empty reply": {
    from: "json",
    httpStatus: 404,
    contentType: json,
    body: "",
    expected: { kind: "not_found", status: 404, message: "HTTP 404" },
  },
};

export function replyWith({ httpStatus, contentType, body }: ErrorReply): Response {
  const text = typeof body === "string" ? body : JSON.stringify(body);
  return new Response(text, { status: httpStatus, headers: { "Content-Type": contentType } });
}

/** Every gRPC status with the kind, HTTP equivalent and retry rule a caller sees. */
export const GRPC_ERRORS: readonly (readonly [number, string, string, number, boolean])[] = [
  [2, "UNKNOWN", "http", 500, false],
  [3, "INVALID_ARGUMENT", "validation", 400, false],
  [4, "DEADLINE_EXCEEDED", "timeout", 504, true],
  [5, "NOT_FOUND", "not_found", 404, false],
  [6, "ALREADY_EXISTS", "conflict", 409, false],
  [7, "PERMISSION_DENIED", "auth", 403, false],
  [8, "RESOURCE_EXHAUSTED", "rate_limit", 429, true],
  [9, "FAILED_PRECONDITION", "validation", 400, false],
  [10, "ABORTED", "conflict", 409, true],
  [11, "OUT_OF_RANGE", "validation", 400, false],
  [12, "UNIMPLEMENTED", "capability", 501, false],
  [13, "INTERNAL", "http", 500, false],
  [14, "UNAVAILABLE", "http", 503, true],
  [15, "DATA_LOSS", "http", 500, false],
  [16, "UNAUTHENTICATED", "auth", 401, false],
];

export function grpcReply(status: number, message: string): Response {
  const trailers = new TextEncoder().encode(`grpc-status: ${status}\r\ngrpc-message: ${message}\r\n`);
  return new Response(new Uint8Array(encodeGrpcWebFrame(trailers, GRPC_WEB_TRAILER_FLAG)));
}
