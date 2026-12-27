import { HonuaError, HonuaValidationError } from "@honua/sdk";
import { expect, it, vi } from "vitest";
import { identifyAttempt, submitEdit } from "../src/editor-submit.js";

function submitWithError(error: Error, id: string) {
  const source = {
    id: "layer-1",
    applyEdits: vi.fn(async () => {
      throw error;
    }),
  };
  return submitEdit(
    {
      operation: "create",
      featureId: id,
      edits: { adds: [{ properties: { name: "x" } }] },
      ...identifyAttempt(),
      commit: () => ({
        feature: { type: "Feature", id, geometry: null, properties: { name: "x" } },
        featureId: id,
      }),
    },
    { source, queue: null, isRetry: false },
  );
}

it("classifies statusless reply errors as unknown rather than definitively failed", async () => {
  const errors = [
    new HonuaError("The reply is larger than maxReplyBytes", { code: "honua.reply.too_large" }),
    new HonuaError("Unreadable reply", { code: "honua.reply.unreadable" }),
  ];
  for (const err of errors) {
    expect((await submitWithError(err, "offline-1-1")).outcome).toBe("unknown");
  }
});

it("still classifies validation errors without HTTP status as failed", async () => {
  expect((await submitWithError(new HonuaValidationError("Invalid geometry"), "offline-1-2")).outcome).toBe("failed");
});
