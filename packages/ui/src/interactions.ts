import { filter } from "@honua/sdk";
import type { FilterExpr } from "@honua/sdk";
import type { AlertSeverity, InteractionEventPayload, InteractionRule } from "./types.js";

type ScalarFilterValue = string | number | boolean | null;

function lookupPath(root: Record<string, unknown>, path: string): unknown {
  const parts = path.split(".");
  let current: unknown = root;
  for (const part of parts) {
    if (current === null || current === undefined || typeof current !== "object") {
      return undefined;
    }
    current = (current as Record<string, unknown>)[part];
  }
  return current;
}

export function resolveEventExpression(template: unknown, payload: InteractionEventPayload): unknown {
  if (typeof template !== "string") return template;
  const trimmed = template.trim();
  const root: Record<string, unknown> = {
    type: payload.type,
    sourceId: payload.sourceId,
    from: payload.from,
    featureId: payload.featureId ?? payload.feature?.id ?? null,
    category: payload.category,
    value: payload.value,
    properties: payload.properties ?? payload.feature?.properties ?? {},
    feature: payload.feature ?? null,
  };

  if (trimmed.startsWith("$event.")) {
    return lookupPath(root, trimmed.slice("$event.".length));
  }

  if (trimmed.includes("$event.")) {
    return trimmed.replace(/\$event\.([A-Za-z0-9_.-]+)/g, (_m, path: string) => {
      const resolved = lookupPath(root, path);
      return resolved === undefined || resolved === null ? "" : String(resolved);
    });
  }

  return template;
}

export function buildFilterFromRule(field: string, op: InteractionRule["op"], rawValue: unknown): FilterExpr | null {
  if (rawValue === undefined || rawValue === null || rawValue === "") return null;
  const value = rawValue as ScalarFilterValue;
  switch (op ?? "eq") {
    case "eq":
      return filter.eq(field, value);
    case "neq":
      return filter.neq(field, value);
    case "gt":
      return filter.gt(field, value as number | string);
    case "gte":
      return filter.gte(field, value as number | string);
    case "lt":
      return filter.lt(field, value as number | string);
    case "lte":
      return filter.lte(field, value as number | string);
    case "like":
      return filter.like(field, String(value));
    default:
      return filter.eq(field, value);
  }
}

/**
 * Parse compact inline declarative action strings used on custom elements, e.g.:
 * `on-select="filter:zone=$event.properties.zone; open:drawer"`
 * `on-select="notify:high:Zone Breach:$event.properties.unitId"`
 */
export function parseDeclarativeActionString(
  eventType: string,
  actionString: string,
  from?: string,
): readonly InteractionRule[] {
  const rules: InteractionRule[] = [];
  const clauses = actionString
    .split(";")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);

  for (const clause of clauses) {
    if (clause.startsWith("filter:")) {
      const body = clause.slice("filter:".length).trim();
      const eqIndex = body.indexOf("=");
      if (eqIndex > 0) {
        const field = body.slice(0, eqIndex).trim();
        const value = body.slice(eqIndex + 1).trim();
        rules.push({
          on: eventType,
          from,
          action: "setFilter",
          ownerId: from ? `${from}:${field}` : `rule:${field}`,
          field,
          op: "eq",
          value,
        });
      }
    } else if (clause === "clear-filter" || clause.startsWith("clear-filter:")) {
      const ownerId = clause.includes(":") ? clause.slice(clause.indexOf(":") + 1).trim() : undefined;
      rules.push({ on: eventType, from, action: "clearFilter", ownerId });
    } else if (clause === "open:drawer" || clause === "openDrawer") {
      rules.push({ on: eventType, from, action: "openDrawer" });
    } else if (clause === "close:drawer" || clause === "closeDrawer") {
      rules.push({ on: eventType, from, action: "closeDrawer" });
    } else if (clause.startsWith("notify:")) {
      const parts = clause.slice("notify:".length).split(":");
      const severity = (parts[0]?.trim() || "info") as AlertSeverity;
      const title = parts[1]?.trim() || "Notification";
      const detail = parts.slice(2).join(":").trim() || undefined;
      rules.push({ on: eventType, from, action: "notify", severity, title, detail });
    }
  }
  return rules;
}

export interface CompiledInteractions {
  readonly rules: readonly InteractionRule[];
  match(payload: InteractionEventPayload): readonly InteractionRule[];
}

export function compileInteractions(rules: readonly InteractionRule[]): CompiledInteractions {
  const normalized = rules.map((r, idx) => ({
    ...r,
    id: r.id ?? `rule-${idx}`,
  }));

  return {
    rules: normalized,
    match(payload: InteractionEventPayload): readonly InteractionRule[] {
      return normalized.filter((rule) => {
        if (rule.on !== payload.type && rule.on !== "*") return false;
        if (rule.from && payload.from && rule.from !== payload.from) return false;
        if (rule.from && !payload.from) return false;
        return true;
      });
    },
  };
}
