import type { BBox } from "geojson";
import { filter } from "../filter.js";
import type { FilterExpr, QueryFeature } from "../types.js";
import { type StoredValue, storedValueFilter } from "./stored-values.js";

export type AlertSeverity = "info" | "warning" | "high" | "critical" | "error" | "success";

export type InteractionActionType =
  | "setFilter"
  | "clearFilter"
  | "selectFeature"
  | "openDrawer"
  | "closeDrawer"
  | "notify"
  | "setViewport";

export interface InteractionRule {
  readonly id?: string;
  readonly on: string;
  readonly from?: string;
  readonly action: InteractionActionType;
  readonly ownerId?: string;
  readonly field?: string;
  readonly op?: "eq" | "neq" | "gt" | "gte" | "lt" | "lte" | "like";
  readonly value?: string | number | boolean;
  readonly label?: string;
  readonly severity?: AlertSeverity;
  readonly title?: string;
  readonly detail?: string;
}

export interface InteractionEventPayload {
  readonly type: string;
  readonly sourceId?: string;
  readonly from?: string;
  readonly feature?: QueryFeature<Record<string, unknown>> | null;
  readonly featureId?: string | null;
  readonly properties?: Readonly<Record<string, unknown>>;
  /** What the chosen category is called. */
  readonly category?: string;
  /** What the rows of the chosen category have in its field. */
  readonly storedValues?: readonly StoredValue[];
  readonly value?: unknown;
  readonly viewport?: {
    readonly bbox: BBox;
    readonly zoom: number;
    readonly center: readonly [number, number];
  };
}

export interface CompiledInteractions {
  readonly rules: readonly InteractionRule[];
  match(payload: InteractionEventPayload): readonly InteractionRule[];
}

function lookupPath(root: Record<string, unknown>, path: string): unknown {
  let cur: unknown = root;
  for (const part of path.split(".")) {
    if (cur === null || cur === undefined || typeof cur !== "object") return undefined;
    if (!Object.hasOwn(cur, part)) return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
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
  if (trimmed.startsWith("$event.")) return lookupPath(root, trimmed.slice(7));
  if (trimmed.includes("$event.")) {
    return trimmed.replace(/\$event\.([A-Za-z0-9_.-]+)/g, (_m, path: string) => String(lookupPath(root, path) ?? ""));
  }
  return template;
}

export function buildFilterFromRule(field: string, op: InteractionRule["op"], rawValue: unknown): FilterExpr | null {
  if (rawValue === undefined || rawValue === null || rawValue === "") return null;
  const val = rawValue as StoredValue;
  const kind = op ?? "eq";
  if (!/^(?:eq|neq|[gl]te?|like)$/.test(kind)) return null;
  return kind === "like" ? filter.like(field, String(val)) : filter[kind](field, val as never);
}

const CHOSEN_CATEGORY = /^\s*\$event\.(?:category|value)\s*$/;

/** The filter that a rule sets. A category stands for the stored values of its rows, not for its label. */
export function filterOfRule(
  { field = "", op = "eq", value }: InteractionRule,
  payload: InteractionEventPayload,
): FilterExpr | null {
  const stored = CHOSEN_CATEGORY.test(`${value}`) ? payload.storedValues : undefined;
  if (stored && op === "eq") return storedValueFilter(field, stored);
  if (stored && op === "neq") {
    const others = stored.map((other) => (other === null ? filter.isNotNull(field) : filter.neq(field, other)));
    // No comparison finds a row without a value, and such a row is one of the others.
    return stored.includes(null) ? filter.and(...others) : filter.or(filter.isNull(field), filter.and(...others));
  }
  return buildFilterFromRule(field, op, stored ? stored[0] : resolveEventExpression(value, payload));
}

function parseDeclarativeClause(
  clause: string,
  base: { readonly on: string; readonly from?: string },
): InteractionRule | null {
  if (clause.startsWith("filter:")) {
    const body = clause.slice(7).trim();
    const eq = body.indexOf("=");
    if (eq <= 0) return null;
    const field = body.slice(0, eq).trim();
    return {
      ...base,
      action: "setFilter",
      ownerId: `${base.from ?? "rule"}:${field}`,
      field,
      op: "eq",
      value: body.slice(eq + 1).trim(),
    };
  }
  if (clause === "clear-filter" || clause.startsWith("clear-filter:")) {
    return {
      ...base,
      action: "clearFilter",
      ownerId: clause.includes(":") ? clause.slice(clause.indexOf(":") + 1).trim() : undefined,
    };
  }
  if (/^open:?drawer$/i.test(clause)) return { ...base, action: "openDrawer" };
  if (/^close:?drawer$/i.test(clause)) return { ...base, action: "closeDrawer" };
  if (clause.startsWith("notify:")) {
    const [sev, title, ...rest] = clause.slice(7).split(":");
    return {
      ...base,
      action: "notify",
      severity: (sev?.trim() || "info") as AlertSeverity,
      title: title?.trim() || "Notification",
      detail: rest.join(":").trim() || undefined,
    };
  }
  return null;
}

export function parseDeclarativeActionString(
  eventType: string,
  actionString: string,
  from?: string,
): readonly InteractionRule[] {
  const rules: InteractionRule[] = [];
  const base = { on: eventType, from };
  for (const part of actionString.split(";")) {
    const clause = part.trim();
    if (!clause) continue;
    const rule = parseDeclarativeClause(clause, base);
    if (rule) rules.push(rule);
  }
  return rules;
}

export function compileInteractions(rules: readonly InteractionRule[]): CompiledInteractions {
  const normalized = rules.map((r, i) => ({ ...r, id: r.id ?? `rule-${i}` }));
  return {
    rules: normalized,
    match: (p) => normalized.filter((r) => (r.on === p.type || r.on === "*") && (!r.from || r.from === p.from)),
  };
}
