import { HonuaError, HonuaValidationError } from "@honua/sdk";
import { describe, expect, it, vi } from "vitest";
import { identifyAttempt, submitEdit } from "../src/editor-submit.js";

describe("deep audit PR1 — editor-submit statusless reply error classification", () => {
  it("classifies statusless reply errors as unknown rather than definitively failed", async () => {
    const errors = [
      new HonuaError("The reply is larger than maxReplyBytes", { code: "honua.reply.too_large" }),
      new HonuaError("Unreadable reply", { code: "honua.reply.unreadable" }),
    ];
    for (const err of errors) {
      const source = {
        id: "layer-1",
        applyEdits: vi.fn(async () => {
          throw err;
        }),
      };
      const result = await submitEdit(
        {
          operation: "create",
          featureId: "offline-1-1",
          edits: { adds: [{ properties: { name: "x" } }] },
          ...identifyAttempt(),
          commit: () => ({
            feature: { type: "Feature", id: "1", geometry: null, properties: { name: "x" } },
            featureId: "1",
          }),
        },
        { source, queue: null, isRetry: false },
      );
      expect(result.outcome).toBe("unknown");
    }
  });

  it("still classifies validation errors without HTTP status as failed", async () => {
    const source = {
      id: "layer-1",
      applyEdits: vi.fn(async () => {
        throw new HonuaValidationError("Invalid geometry");
      }),
    };
    const result = await submitEdit(
      {
        operation: "create",
        featureId: "offline-1-2",
        edits: { adds: [{ properties: { name: "x" } }] },
        ...identifyAttempt(),
        commit: () => ({
          feature: { type: "Feature", id: "2", geometry: null, properties: { name: "x" } },
          featureId: "2",
        }),
      },
      { source, queue: null, isRetry: false },
    );
    expect(result.outcome).toBe("failed");
  });
});
