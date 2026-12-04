import { describe, expect, it } from "vitest";
import { type HonuaAgentJsonSchema, getHonuaAgentToolDefinition } from "../src/agent-tools/index.js";
import { validateToolArgsAgainstSchema } from "../src/agent-tools/validate-args.js";

const viewport = getHonuaAgentToolDefinition("setViewport").inputSchema;
const nestedViewport = { type: "object", properties: { viewport }, additionalProperties: false } as const;

describe("shared argument validation policies", () => {
  it.each<[HonuaAgentJsonSchema, unknown, string]>([
    [viewport, { zoom: undefined }, "zoom"],
    [{ type: "object", properties: { optional: {} } }, { optional: undefined }, "optional"],
    [nestedViewport, { viewport: { zoom: undefined } }, "viewport.zoom"],
    [nestedViewport, { viewport: { unexpected: true } }, "viewport.unexpected"],
  ])("rejects invalid declared or additional properties during proposal: %j %j", (schema, args, path) => {
    expect(validateToolArgsAgainstSchema(schema, args, "proposal")).toEqual([expect.objectContaining({ path })]);
  });

  it("admits omitted nested optional properties", () => {
    expect(validateToolArgsAgainstSchema(nestedViewport, { viewport: {} }, "proposal")).toEqual([]);
  });

  it("checks schema-valued additional properties through arrays once", () => {
    const schema: HonuaAgentJsonSchema = {
      type: "object",
      additionalProperties: { type: "array", items: nestedViewport },
    };
    expect(validateToolArgsAgainstSchema(schema, { views: [{ viewport: { zoom: undefined } }] }, "proposal")).toEqual([
      expect.objectContaining({ path: "views[0].viewport.zoom" }),
    ]);
  });

  it("bounds recursive additional-property schemas", () => {
    const schema: { type: "object"; additionalProperties?: HonuaAgentJsonSchema } = { type: "object" };
    schema.additionalProperties = schema;
    const value: Record<string, unknown> = {};
    value.child = value;
    expect(validateToolArgsAgainstSchema(schema, value, "proposal")).toEqual([]);
  });

  it("preserves the executor's optional undefined and additional-property policy", () => {
    expect(
      validateToolArgsAgainstSchema(nestedViewport, { viewport: { zoom: undefined, unexpected: true }, extra: true }),
    ).toEqual([]);
  });
});
