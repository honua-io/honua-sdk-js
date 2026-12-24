import type { Feature } from "geojson";

/** The property in which a feature on the map carries its id. The map library itself only keeps whole numbers as ids. */
export const DRAWN_ID = "__honuaId";

/** The feature as the map gets it. */
export const toDrawnFeature = <Drawn extends Feature>(feature: Drawn): Drawn => ({
  ...feature,
  properties: { ...feature.properties, ...(feature.id !== undefined && { [DRAWN_ID]: feature.id }) },
});

/** The id that a feature on the map was drawn with. Tiles of an archive and groups of features have none. */
export const drawnIdOf = (drawn: Pick<Feature, "properties"> | undefined): string | number | undefined =>
  drawn?.properties?.[DRAWN_ID];

/** Give a feature that the map found its own id and properties again. */
export function fromDrawnFeature(drawn: Feature): Feature {
  const id = drawnIdOf(drawn);
  if (id === undefined) return drawn;
  const { [DRAWN_ID]: _carried, ...properties } = drawn.properties!;
  return Object.assign(drawn, { id, properties });
}
