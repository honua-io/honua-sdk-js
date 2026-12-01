import { HonuaAuthError, HonuaGrpcError, HonuaHttpError } from "../core/errors.js";

const GRPC_PERMISSION_DENIED = 7;
const GRPC_UNAUTHENTICATED = 16;
const HTTP_UNAUTHORIZED = 401;
const HTTP_FORBIDDEN = 403;
const AUTHORIZATION_GRPC_CODES = new Set([GRPC_PERMISSION_DENIED, GRPC_UNAUTHENTICATED]);
/**
 * HTTP statuses, and GeoServices invalid-token / token-required codes, that mean the caller lost access.
 * 498 and 499 are read as the GeoServices token codes: an attachment or edit endpoint is never behind a
 * proxy whose 499 means "client closed request", because that status is never sent to the client.
 */
const AUTHORIZATION_STATUS_CODES = new Set([401, 403, 498, 499]);

/** Whether a thrown error means the caller's credentials do not grant the operation. */
export function isAuthorizationLossError(error: unknown): boolean {
  if (error instanceof HonuaAuthError) return true;
  if (error instanceof HonuaHttpError) return isAuthorizationLossStatus(error.statusCode);
  return error instanceof HonuaGrpcError && AUTHORIZATION_GRPC_CODES.has(error.grpcCode);
}

/** Whether a per-row edit outcome was refused for lost access. */
export function isAuthorizationLossOutcome(outcome: { readonly error?: { readonly code: number } }): boolean {
  return outcome.error !== undefined && isAuthorizationLossStatus(outcome.error.code);
}

/** The HTTP-style outcome code for a gRPC authorization failure, so per-row outcomes keep one vocabulary. */
export function grpcOutcomeCode(code: number): number {
  if (code === GRPC_UNAUTHENTICATED) return HTTP_UNAUTHORIZED;
  return code === GRPC_PERMISSION_DENIED ? HTTP_FORBIDDEN : code;
}

export function isAuthorizationLossStatus(status: number): boolean {
  return AUTHORIZATION_STATUS_CODES.has(status);
}
