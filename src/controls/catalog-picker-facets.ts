import type { HonuaOgcRecordResponse } from "../core/types.js";

export type HonuaCatalogFacetKind = "theme" | "format" | "publisher";

export interface HonuaCatalogFacetValue {
  readonly value: string;
  /** Results on the current page that carry this value. */
  readonly count: number;
  readonly selected: boolean;
}

export interface HonuaCatalogFacet {
  readonly kind: HonuaCatalogFacetKind;
  readonly values: readonly HonuaCatalogFacetValue[];
}

/** Selected values per facet: a record matches when, for every facet with a selection, it carries one of them. */
export type HonuaCatalogFacetSelection = ReadonlyMap<HonuaCatalogFacetKind, ReadonlySet<string>>;

export const CATALOG_FACET_MAX_VALUES = 20;

function text(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function entries(value: unknown): readonly unknown[] {
  return Array.isArray(value) ? value : [];
}

function member(value: unknown, key: string): unknown {
  return value !== null && typeof value === "object" ? (value as Record<string, unknown>)[key] : undefined;
}

function themes(properties: Record<string, unknown>): readonly (string | undefined)[] {
  return entries(properties.themes).flatMap((theme) =>
    typeof theme === "string"
      ? [text(theme)]
      : entries(member(theme, "concepts")).map(
          (concept) => text(concept) ?? text(member(concept, "title")) ?? text(member(concept, "id")),
        ),
  );
}

function formats(properties: Record<string, unknown>): readonly (string | undefined)[] {
  return entries(properties.formats).map(
    (format) => text(format) ?? text(member(format, "name")) ?? text(member(format, "mediaType")),
  );
}

function publishers(properties: Record<string, unknown>): readonly (string | undefined)[] {
  const contacts = entries(properties.contacts)
    .filter((contact) => entries(member(contact, "roles")).includes("publisher"))
    .map((contact) => text(member(contact, "organization")) ?? text(member(contact, "name")));
  return [text(properties.publisher), ...contacts];
}

const READERS: Readonly<
  Record<HonuaCatalogFacetKind, (properties: Record<string, unknown>) => readonly (string | undefined)[]>
> = {
  theme: themes,
  format: formats,
  publisher: publishers,
};

/** The distinct theme, format or publisher values an OGC API Records record declares. */
export function catalogRecordFacetValues(
  record: HonuaOgcRecordResponse,
  kind: HonuaCatalogFacetKind,
): readonly string[] {
  const properties = record.properties;
  if (!properties) return [];
  return [...new Set(READERS[kind](properties).filter((value): value is string => value !== undefined))];
}

export function catalogFacets(
  records: readonly HonuaOgcRecordResponse[],
  kinds: readonly HonuaCatalogFacetKind[],
  selection: HonuaCatalogFacetSelection,
): readonly HonuaCatalogFacet[] {
  return kinds.map((kind) => {
    const counts = new Map<string, number>();
    for (const record of records)
      for (const value of catalogRecordFacetValues(record, kind)) counts.set(value, (counts.get(value) ?? 0) + 1);
    const selected = selection.get(kind) ?? new Set<string>();
    const shown = [...counts]
      .sort(([a, countA], [b, countB]) => countB - countA || a.localeCompare(b))
      .slice(0, CATALOG_FACET_MAX_VALUES);
    const unlisted = [...selected].filter((value) => !shown.some(([shownValue]) => shownValue === value));
    const values = [...shown, ...unlisted.map((value) => [value, counts.get(value) ?? 0] as const)].map(
      ([value, count]) => Object.freeze({ value, count, selected: selected.has(value) }),
    );
    return Object.freeze({ kind, values: Object.freeze(values) });
  });
}

/** Indexes of the records that carry a selected value of every facet that has a selection. */
export function catalogFacetMatches(
  records: readonly HonuaOgcRecordResponse[],
  selection: HonuaCatalogFacetSelection,
): readonly number[] {
  const active = [...selection].filter(([, values]) => values.size > 0);
  return records.flatMap((record, index) =>
    active.every(([kind, values]) => catalogRecordFacetValues(record, kind).some((value) => values.has(value)))
      ? [index]
      : [],
  );
}
