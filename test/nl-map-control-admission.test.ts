import { describe, expect, it, vi } from "vitest";
import { createNlMapControl } from "../src/nl-map-control/index.js";

function visibilityControl(generation: unknown, overrides: Readonly<Record<string, unknown>> = {}) {
  const llm = vi.fn(async () => ({
    toolCalls: [
      {
        name: "setVisibility",
        arguments: {
          draftId: "d242c1b4-ab00-44c3-a2d1-64fe18201efe",
          generation,
          layerId: "incidents",
          visible: false,
          ...overrides,
        },
      },
    ],
  }));
  const control = createNlMapControl({
    tools: { runtime: {}, tools: ["setVisibility"] },
    llm,
    policy: { maxSelfCorrections: 0 },
  });
  return { control, llm };
}

describe("NL map control integer argument admission", () => {
  it.each(["1", null, true, 1.5, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1, 0])(
    "rejects invalid Studio generation %s during proposal",
    async (generation) => {
      const { control, llm } = visibilityControl(generation);
      await expect(control.propose("Hide incidents in the draft")).rejects.toMatchObject({
        reason: "retries-exhausted",
        issues: [expect.objectContaining({ code: "invalid-arguments" })],
      });
      expect(llm).toHaveBeenCalledTimes(1);
    },
  );

  it("admits a positive integer generation for review without executing", async () => {
    const { control } = visibilityControl(1);
    const plan = await control.propose("Hide incidents in the draft");
    expect(plan.steps[0].call).toMatchObject({ name: "setVisibility", args: { generation: 1 } });
    expect(plan.readOnly).toBe(false);
  });

  it.each([{ unexpected: true }, { layerId: "" }, { layerId: "a".repeat(201) }])(
    "preserves schema restrictions before review: %j",
    async (overrides) => {
      const { control } = visibilityControl(1, overrides);
      await expect(control.propose("Hide incidents in the draft")).rejects.toMatchObject({
        reason: "retries-exhausted",
        issues: [expect.objectContaining({ code: "invalid-arguments" })],
      });
    },
  );
});

describe("NL map control integer argument admission", () => {
  it("feeds an integer validation issue back to the model for correction", async () => {
    const invalid = visibilityControl(1.5);
    const valid = visibilityControl(1);
    const llm = vi.fn().mockImplementationOnce(invalid.llm).mockImplementationOnce(valid.llm);
    const control = createNlMapControl({
      tools: { runtime: {}, tools: ["setVisibility"] },
      llm,
      policy: { maxSelfCorrections: 1 },
    });
    const plan = await control.propose("Hide incidents in the draft");
    expect(plan.attempt).toBe(2);
    expect(plan.steps[0].call).toMatchObject({ name: "setVisibility", args: { generation: 1 } });
    expect(llm.mock.calls[1][0]).toMatchObject({
      purpose: "self-correct",
      correction: {
        issues: [expect.objectContaining({ code: "invalid-arguments", message: expect.stringContaining("integer") })],
      },
    });
  });
});

describe("NL viewport argument admission", () => {
  function viewportControl(args: Readonly<Record<string, unknown>>) {
    return createNlMapControl({
      tools: { runtime: {}, tools: ["setViewport"] },
      llm: async () => ({ toolCalls: [{ name: "setViewport", arguments: args }] }),
      policy: { maxSelfCorrections: 0 },
    });
  }

  it("rejects an explicit undefined optional viewport argument", async () => {
    await expect(viewportControl({ center: [0, 0], zoom: undefined }).propose("Center the map")).rejects.toMatchObject({
      issues: [expect.objectContaining({ code: "invalid-arguments" })],
    });
  });

  it("admits an omitted optional viewport argument", async () => {
    const plan = await viewportControl({ center: [0, 0] }).propose("Center the map");
    expect(plan.steps[0].call.args).toEqual({ center: [0, 0] });
  });
});
