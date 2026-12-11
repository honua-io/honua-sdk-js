import { createHmac, timingSafeEqual } from "node:crypto";

export interface AgentPlanV1 {
  readonly schemaVersion: "1.0";
  readonly planId: string;
  readonly tool: string;
  readonly args: Readonly<Record<string, unknown>>;
  readonly dryRunSummary: string;
  readonly createdAt: string;
}

export interface AgentApprovalV1 {
  readonly schemaVersion: "1.0";
  readonly planId: string;
  readonly approvedBy: string;
  readonly expiresAt: string;
  readonly nonce: string;
  readonly signature: string;
}

export interface AgentExecutionReceiptV1 {
  readonly schemaVersion: "1.0";
  readonly planId: string;
  readonly approvalNonce: string;
  readonly status: "committed" | "rejected";
  readonly executedAt: string;
  readonly digest: string;
}

function signPayload(secret: string, payload: string): string {
  return createHmac("sha256", secret).update(payload).digest("hex");
}

export function createAgentPlan(
  planId: string,
  tool: string,
  args: Readonly<Record<string, unknown>>,
  dryRunSummary: string,
): AgentPlanV1 {
  return {
    schemaVersion: "1.0",
    planId,
    tool,
    args,
    dryRunSummary,
    createdAt: new Date().toISOString(),
  };
}

export function signAgentApproval(
  plan: AgentPlanV1,
  secret: string,
  approvedBy: string,
  ttlMs = 300_000,
): AgentApprovalV1 {
  const expiresAt = new Date(Date.now() + ttlMs).toISOString();
  const nonce = `${plan.planId}-${Date.now().toString(36)}`;
  const canonical = JSON.stringify({
    planId: plan.planId,
    tool: plan.tool,
    args: plan.args,
    approvedBy,
    expiresAt,
    nonce,
  });
  return {
    schemaVersion: "1.0",
    planId: plan.planId,
    approvedBy,
    expiresAt,
    nonce,
    signature: signPayload(secret, canonical),
  };
}

export function verifyAgentApproval(
  plan: AgentPlanV1,
  approval: AgentApprovalV1,
  secret: string,
  usedNonces: Set<string>,
): { readonly valid: boolean; readonly reason?: string } {
  if (approval.planId !== plan.planId) return { valid: false, reason: "plan-mismatch" };
  if (usedNonces.has(approval.nonce)) return { valid: false, reason: "replayed-nonce" };
  if (Date.parse(approval.expiresAt) < Date.now()) return { valid: false, reason: "expired" };
  const canonical = JSON.stringify({
    planId: plan.planId,
    tool: plan.tool,
    args: plan.args,
    approvedBy: approval.approvedBy,
    expiresAt: approval.expiresAt,
    nonce: approval.nonce,
  });
  const expected = Buffer.from(signPayload(secret, canonical), "hex");
  const actual = Buffer.from(approval.signature, "hex");
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
    return { valid: false, reason: "invalid-signature" };
  }
  usedNonces.add(approval.nonce);
  return { valid: true };
}

export function createExecutionReceipt(
  plan: AgentPlanV1,
  approval: AgentApprovalV1,
  status: "committed" | "rejected",
  secret: string,
): AgentExecutionReceiptV1 {
  const executedAt = new Date().toISOString();
  const digest = signPayload(
    secret,
    JSON.stringify({ planId: plan.planId, nonce: approval.nonce, status, executedAt }),
  );
  return {
    schemaVersion: "1.0",
    planId: plan.planId,
    approvalNonce: approval.nonce,
    status,
    executedAt,
    digest,
  };
}
