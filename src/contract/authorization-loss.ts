import { HonuaAuthError, HonuaGrpcError, HonuaHttpError } from "../core/errors.js";

/** gRPC PERMISSION_DENIED and UNAUTHENTICATED. */
const AUTHORIZATION_GRPC_CODES = new Set([7, 16]);
/** HTTP-style codes a server puts on a per-row edit outcome when the caller lost access. */
const AUTHORIZATION_OUTCOME_CODES = new Set([401, 403, 498, 499]);

/** Whether a thrown error means the caller's credentials do not grant the operation. */
export function isAuthorizationLossError(error: unknown): boolean {
  if (error instanceof HonuaAuthError) return true;
  if (error instanceof HonuaHttpError) return error.statusCode === 401 || error.statusCode === 403;
  return error instanceof HonuaGrpcError && AUTHORIZATION_GRPC_CODES.has(error.code);
}

/** Whether a per-row edit outcome was refused for lost access. */
export function isAuthorizationLossOutcome(outcome: { readonly error?: { readonly code: number } }): boolean {
  return outcome.error !== undefined && AUTHORIZATION_OUTCOME_CODES.has(outcome.error.code);
}
