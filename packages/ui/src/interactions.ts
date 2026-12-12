import { filter } from "@honua/sdk";
import type { FilterExpr } from "@honua/sdk";
import type { AlertSeverity, InteractionEventPayload, InteractionRule } from "./types.js";

type ScalarFilterValue = string | number | boolean | null;

function lookupPath(root: Record<string, unknown>, path: string): unknown {
  let cur: unknown = root;
  for (const part of path.split(".")) {
    if (cur === null || cur === undefined || typeof cur !== "object") return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}

export function resolveEventExpression(template: unknown, payload: InteractionEventPayload): unknown {
  if (typeof template !== "string") return template;
  const t = template.trim();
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
  if (t.startsWith("$event.")) return lookupPath(root, t.slice(7));
  if (t.includes("$event.")) {
    return t.replace(/\$event\.([A-Za-z0-9_.-]+)/g, (_m, path: string) => String(lookupPath(root, path) ?? ""));
  }
  return template;
}

export function buildFilterFromRule(field: string, op: InteractionRule["op"], rawValue: unknown): FilterExpr | null {
  if (rawValue === undefined || rawValue === null || rawValue === "") return null;
  const v = rawValue as ScalarFilterValue;
  const k = op ?? "eq";
  return k === "like" ? filter.like(field, String(v)) : filter[k](field, v as never);
}

export function parseDeclarativeActionString(
  eventType: string,
  actionString: string,
  from?: string,
): readonly InteractionRule[] {
  const rules: InteractionRule[] = [];
  for (const clause of actionString
    .split(";")
    .map((s) => s.trim())
    .filter(Boolean)) {
    if (clause.startsWith("filter:")) {
      const body = clause.slice(7).trim();
      const eq = body.indexOf("=");
      if (eq > 0) {
        const field = body.slice(0, eq).trim();
        rules.push({
          on: eventType,
          from,
          action: "setFilter",
          ownerId: from ? `${from}:${field}` : `rule:${field}`,
          field,
          op: "eq",
          value: body.slice(eq + 1).trim(),
        });
      }
    } else if (clause === "clear-filter" || clause.startsWith("clear-filter:")) {
      rules.push({
        on: eventType,
        from,
        action: "clearFilter",
        ownerId: clause.includes(":") ? clause.slice(clause.indexOf(":") + 1).trim() : undefined,
      });
    } else if (clause === "open:drawer" || clause === "openDrawer") {
      rules.push({ on: eventType, from, action: "openDrawer" });
    } else if (clause === "close:drawer" || clause === "closeDrawer") {
      rules.push({ on: eventType, from, action: "closeDrawer" });
    } else if (clause.startsWith("notify:")) {
      const [sev, title, ...rest] = clause.slice(7).split(":");
      rules.push({
        on: eventType,
        from,
        action: "notify",
        severity: (sev?.trim() || "info") as AlertSeverity,
        title: title?.trim() || "Notification",
        detail: rest.join(":").trim() || undefined,
      });
    }
  }
  return rules;
}

export interface CompiledInteractions {
  readonly rules: readonly InteractionRule[];
  match(payload: InteractionEventPayload): readonly InteractionRule[];
}

export function compileInteractions(rules: readonly InteractionRule[]): CompiledInteractions {
  const normalized = rules.map((r, i) => ({ ...r, id: r.id ?? `rule-${i}` }));
  return {
    rules: normalized,
    match: (p) => normalized.filter((r) => (r.on === p.type || r.on === "*") && (!r.from || r.from === p.from)),
  };
}
