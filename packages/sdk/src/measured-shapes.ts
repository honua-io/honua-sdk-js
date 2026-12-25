import { type HonuaError, HonuaValidationError, isTokenRefusal } from "./errors.js";
import { heightAndMeasure } from "./geometry-dimension.js";
import type { LayerDescription } from "./layer-description.js";
import { queryAll } from "./query/collect.js";
import { isRefusal, untilCancelled } from "./server-description.js";
import type { FeatureUpdate, HonuaSource } from "./types.js";

interface MeasuredLayer {
  readonly id: string;
  readonly readObjectIdField: () => Promise<string | undefined>;
  readonly describe: () => Promise<LayerDescription>;
  readonly query: HonuaSource<any>["query"];
  readonly signal?: AbortSignal;
}

const coordinatesOf = ({ geometry }: Pick<FeatureUpdate, "geometry">): string =>
  JSON.stringify(geometry, ["type", "coordinates"]);

const lacksMeasures = ({ geometry }: FeatureUpdate): boolean => !!geometry && !heightAndMeasure(geometry).hasM;

/** The ID of a row, which a reply or an edit can also hold among the attributes only. */
const rowId = ({ id, properties }: Pick<FeatureUpdate, "id" | "properties">, field: string): unknown =>
  id ?? Object.entries(properties ?? {}).find(([name]) => name.toLowerCase() === field.toLowerCase())?.[1];

/** Whether the shapes of a layer have measures. A layer that does not say can have them. */
async function hasMeasures({ id, describe, signal }: MeasuredLayer): Promise<boolean | undefined> {
  try {
    return (await untilCancelled(describe(), signal)).hasMeasures;
  } catch (cause) {
    if (!isRefusal(cause) || isTokenRefusal((cause as HonuaError).status)) throw cause;
    throw new HonuaValidationError(
      `Source "${id}" refuses to describe its layer, so it is not known whether this shape would erase measures (M). Give every position a height and a measure, or leave the geometry out`,
      { code: "honua.edit.measures_unknown", cause },
    );
  }
}

/**
 * A GeoServices layer leaves the measures (M) of its shapes out of what it sends as GeoJSON, and a shape that is saved
 * without them erases them. An unchanged shape is therefore not saved, and a changed one is refused. A row without a stored shape has
 * no measures to lose.
 */
export async function keepMeasures(
  updates: readonly FeatureUpdate[] | undefined,
  layer: MeasuredLayer,
): Promise<readonly FeatureUpdate[] | undefined> {
  const { id, readObjectIdField, query, signal } = layer;
  const atRisk = new Set(updates?.filter(lacksMeasures));
  if (!updates || !atRisk.size || !(await hasMeasures(layer))) return updates;
  const field = (await untilCancelled(readObjectIdField(), signal)) ?? "OBJECTID";
  const values = [...atRisk].flatMap((update) => (rowId(update, field) ?? []) as string | number);
  const { features } = await queryAll(
    { query } as HonuaSource<any>,
    { filter: { op: "in", field, values }, fields: [field] },
    { signal },
  );
  const shaped = features.filter(({ geometry }) => geometry);
  const shapes = new Map(shaped.map((feature) => [String(rowId(feature, field)), coordinatesOf(feature)]));
  return updates.map((update) => {
    const stored = shapes.get(String(rowId(update, field)));
    if (!atRisk.has(update) || stored === undefined) return update;
    if (stored === coordinatesOf(update)) return { ...update, geometry: undefined };
    throw new HonuaValidationError(
      `Source "${id}" stores measures (M), which this changed shape would erase. Give every position a height and a measure, or leave the geometry out`,
    );
  });
}
