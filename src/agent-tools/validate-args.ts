import type { HonuaAgentJsonSchema } from "./index.js";
import { isPlainObject } from "./provider-adapters.js";

export interface AgentArgValidationIssue {
  readonly path: string;
  readonly message: string;
}

type ValidationPolicy = "executor" | "proposal";
interface ValidationContext {
  readonly path: string;
  readonly depth: number;
  readonly policy: ValidationPolicy;
}

const MAX_SCHEMA_DEPTH = 16;

function matchesJsonType(value: unknown, expected: string): boolean {
  switch (expected) {
    case "string":
      return typeof value === "string";
    case "number":
      return typeof value === "number" && Number.isFinite(value);
    case "integer":
      return typeof value === "number" && Number.isSafeInteger(value);
    case "boolean":
      return typeof value === "boolean";
    case "array":
      return Array.isArray(value);
    case "object":
      return isPlainObject(value);
    case "null":
      return value === null;
    default:
      return true;
  }
}

function checkTypeConstraint(
  schema: HonuaAgentJsonSchema,
  value: unknown,
  path: string,
): AgentArgValidationIssue | undefined {
  if (schema.type === undefined) return undefined;
  const types = Array.isArray(schema.type) ? schema.type : [schema.type];
  if (types.some((expected) => matchesJsonType(value, expected))) return undefined;
  return { path, message: `Expected ${types.join(" or ")}.` };
}

function checkScalarConstraints(schema: HonuaAgentJsonSchema, value: unknown, path: string): AgentArgValidationIssue[] {
  const issues: AgentArgValidationIssue[] = [];
  if (schema.enum && !schema.enum.includes(value)) {
    issues.push({ path, message: "Value is not in the allowed enum." });
  }
  if (typeof value === "string") {
    if (schema.minLength !== undefined && value.length < schema.minLength) {
      issues.push({ path, message: `Length must be >= ${schema.minLength}.` });
    }
    if (schema.maxLength !== undefined && value.length > schema.maxLength) {
      issues.push({ path, message: `Length must be <= ${schema.maxLength}.` });
    }
  }
  if (typeof value === "number") {
    if (schema.minimum !== undefined && value < schema.minimum) {
      issues.push({ path, message: `Value must be >= ${schema.minimum}.` });
    }
    if (schema.maximum !== undefined && value > schema.maximum) {
      issues.push({ path, message: `Value must be <= ${schema.maximum}.` });
    }
  }
  return issues;
}

function validateNode(schema: HonuaAgentJsonSchema, value: unknown, ctx: ValidationContext): AgentArgValidationIssue[] {
  if (ctx.depth > MAX_SCHEMA_DEPTH) return [];
  const typeIssue = checkTypeConstraint(schema, value, ctx.path);
  if (typeIssue) return [typeIssue];
  const issues = checkScalarConstraints(schema, value, ctx.path);
  if (Array.isArray(value) && schema.items) {
    return [
      ...issues,
      ...value.flatMap((item, index) =>
        validateNode(schema.items as HonuaAgentJsonSchema, item, {
          ...ctx,
          path: `${ctx.path}[${index}]`,
          depth: ctx.depth + 1,
        }),
      ),
    ];
  }
  if (!isPlainObject(value)) return issues;
  return [...issues, ...validateObjectProperties(schema, value, ctx)];
}

function propertyContext(ctx: ValidationContext, key: string): ValidationContext {
  const prefix = ctx.path === "$" ? "" : `${ctx.path}.`;
  return { ...ctx, path: `${prefix}${key}`, depth: ctx.depth + 1 };
}

function validateObjectProperties(
  schema: HonuaAgentJsonSchema,
  value: Record<string, unknown>,
  ctx: ValidationContext,
): AgentArgValidationIssue[] {
  const issues: AgentArgValidationIssue[] = [];
  for (const requiredKey of schema.required ?? []) {
    if (value[requiredKey] === undefined) {
      issues.push({
        path: propertyContext(ctx, requiredKey).path,
        message: `Missing required property "${requiredKey}".`,
      });
    }
  }
  const properties = schema.properties ?? {};
  for (const [key, propSchema] of Object.entries(properties)) {
    const child = value[key];
    if (child === undefined && (ctx.policy === "executor" || !Object.hasOwn(value, key))) continue;
    const childContext = propertyContext(ctx, key);
    if (child === undefined) {
      issues.push({ path: childContext.path, message: "Declared property must not be undefined." });
    } else {
      issues.push(...validateNode(propSchema, child, childContext));
    }
  }
  if (ctx.policy === "proposal") {
    issues.push(...validateAdditionalProperties(schema, value, ctx));
  }
  return issues;
}

function validateAdditionalProperties(
  schema: HonuaAgentJsonSchema,
  value: Record<string, unknown>,
  ctx: ValidationContext,
): AgentArgValidationIssue[] {
  return Object.entries(value).flatMap(([key, child]) => {
    if (Object.hasOwn(schema.properties ?? {}, key)) return [];
    const childContext = propertyContext(ctx, key);
    if (schema.additionalProperties === false) {
      return [{ path: childContext.path, message: `Unknown property "${key}".` }];
    }
    if (typeof schema.additionalProperties === "object") {
      return validateNode(schema.additionalProperties, child, childContext);
    }
    return [];
  });
}

export const SHALLOW_INTERACTION_ARGS_SCHEMA: HonuaAgentJsonSchema = {
  type: "object",
  required: ["interaction"],
  properties: { interaction: { type: "object" }, dryRun: { type: "boolean" } },
};

export function validateToolArgsAgainstSchema(
  schema: HonuaAgentJsonSchema,
  rawArgs: unknown,
  policy: ValidationPolicy = "executor",
): ReadonlyArray<AgentArgValidationIssue> {
  if (!isPlainObject(rawArgs)) {
    return [{ path: "$", message: "Tool arguments must be a plain JSON object." }];
  }
  return validateNode(schema, rawArgs, { path: "$", depth: 0, policy });
}
