import { HonuaValidationError } from "./errors.js";
import { heightAndMeasure } from "./geometry-dimension.js";
import type { LayerDescription } from "./layer-description.js";
import { queryAll } from "./query/collect.js";
import { untilCancelled } from "./server-description.js";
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

/**
 * A GeoServices layer leaves the measures (M) of its shapes out of what it sends as GeoJSON, and a shape that is saved
 * without them erases them. An unchanged shape is therefore not saved, and a changed one is refused. A row without a stored shape has
 * no measures to lose.
 */
export async function keepMeasures(
  updates: readonly FeatureUpdate[] | undefined,
  { id, readObjectIdField, describe, query, signal }: MeasuredLayer,
): Promise<readonly FeatureUpdate[] | undefined> {
  const atRisk = new Set(updates?.filter(lacksMeasures));
  if (!updates || !atRisk.size || !(await untilCancelled(describe(), signal)).hasMeasures) return updates;
  const values = [...atRisk].flatMap((update) => (update.id === undefined ? [] : [update.id]));
  const field = (await untilCancelled(readObjectIdField(), signal)) ?? "OBJECTID";
  const { features } = await queryAll(
    { query } as HonuaSource<any>,
    { filter: { op: "in", field, values }, fields: [field] },
    { signal },
  );
  const shaped = features.filter(({ geometry }) => geometry);
  const shapes = new Map(shaped.map((feature) => [String(feature.id), coordinatesOf(feature)]));
  return updates.map((update) => {
    const stored = shapes.get(String(update.id));
    if (!atRisk.has(update) || stored === undefined) return update;
    if (stored === coordinatesOf(update)) return { ...update, geometry: undefined };
    throw new HonuaValidationError(
      `Source "${id}" stores measures (M), which this changed shape would erase. Give every position a height and a measure, or leave the geometry out`,
    );
  });
}
