import type { JSHandle, Page } from "@playwright/test";
import type { GeoJSONSource, Map as MapLibreMap } from "maplibre-gl";

export type BoundingBox = readonly [number, number, number, number];

/** A source on a map in the page. */
export interface ShownSource {
  readonly map: JSHandle<MapLibreMap>;
  readonly sourceId: string;
}

export async function sourceIsStill(page: Page, shown: ShownSource): Promise<void> {
  await page.waitForFunction(({ map, sourceId }) => map.getSource(sourceId) && map.loaded() && !map.isMoving(), shown);
}

/** The rows that the map holds, or those of them inside the bounds. */
export const heldRows = ({ map, sourceId }: ShownSource, bounds?: BoundingBox): Promise<{ readonly id: number }[]> =>
  map.evaluate(
    async (shownMap, [id, box]) => {
      const data = await shownMap.getSource<GeoJSONSource>(id)!.getData();
      const features = data.type === "FeatureCollection" ? data.features : [];
      const held = features.filter(({ geometry }) => {
        if (!box || geometry.type !== "Point") return !box;
        const [x, y] = geometry.coordinates;
        return x >= box[0] && y >= box[1] && x <= box[2] && y <= box[3];
      });
      return [...new Set(held.map(({ properties }) => properties?.objectid as number))].map((rowId) => ({ id: rowId }));
    },
    [sourceId, bounds] as const,
  );
