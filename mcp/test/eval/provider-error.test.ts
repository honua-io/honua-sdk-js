import { describe, expect, it } from "vitest";
import { providerErrorMessage } from "../../src/eval/drivers/provider-error.js";

describe("providerErrorMessage", () => {
  it("removes echoed API-key fragments from provider errors", () => {
    const err = new Error("401 Incorrect API key provided: sk-proj-abc1****wxyz. Find your key elsewhere.");
    expect(providerErrorMessage(err)).toBe("401 Incorrect API key provided: [redacted key]. Find your key elsewhere.");
  });

  it("keeps errors without key material unchanged", () => {
    expect(providerErrorMessage("rate limited")).toBe("rate limited");
  });
});
