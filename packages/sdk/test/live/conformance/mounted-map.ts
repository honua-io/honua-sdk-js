import type { MountOptions, MountedMap } from "@honua/sdk";
import type { JSHandle, Page } from "@playwright/test";
import type { Map as MapLibreMap } from "maplibre-gl";
import { trafficSettles } from "../../../../ui/test/browser/open-page.js";
import { type LayerName, environment, expected, storedIds } from "../environment.js";
import { idsHash, sourceAddress } from "../sources.js";
import { inPage } from "./browser.js";
import { type BoundingBox, type ShownSource, heldRows, sourceIsStill } from "./held-rows.js";

interface MountedSource extends ShownSource {
  readonly mounted: JSHandle<MountedMap>;
}

async function startAfresh(page: Page): Promise<void> {
  await page.reload();
  await page.waitForFunction(() => "honua" in globalThis);
}

async function whenLoaded(page: Page, shown: ShownSource, action: () => Promise<void>): Promise<void> {
  await trafficSettles(page, action);
  await sourceIsStill(page, shown);
}

async function mountLayer(page: Page, layer: LayerName, query?: MountOptions["query"]): Promise<MountedSource> {
  const { proxyUrl: baseUrl, apiKey } = environment;
  const source = sourceAddress("geoservices-rest", layer, baseUrl);
  const mount = () =>
    page.evaluateHandle(
      ([client, options]) => {
        document.body.innerHTML = '<div id="map" style="width: 800px; height: 500px"></div>';
        return honua.createHonua(client).mount("#map", options);
      },
      [{ baseUrl, apiKey }, query ? { source, query } : { source }] as const,
    );
  let mounted!: MountedSource["mounted"];
  await trafficSettles(page, async () => {
    mounted = await mount();
  });
  const shown = {
    mounted,
    map: (await mounted.evaluateHandle(({ map }) => map)) as unknown as JSHandle<MapLibreMap>,
    sourceId: await mounted.evaluate(({ sourceId }) => sourceId),
  };
  await sourceIsStill(page, shown);
  return shown;
}

async function mountGroup3(page: Page, filterSet: string | number): Promise<MountedSource> {
  if (filterSet === "at-mount") return mountLayer(page, "points_50k", { where: expected.queries.group3.where });
  const shown = await mountLayer(page, "points_50k");
  await whenLoaded(page, shown, () =>
    shown.mounted.evaluate((mounted) => mounted.setFilter(honua.filter.eq("category", "group-3"))),
  );
  return shown;
}

/** Go to the bounds, one view width away and back. */
async function visitTwice(page: Page, shown: ShownSource, bounds: BoundingBox): Promise<void> {
  await whenLoaded(page, shown, () =>
    shown.map.evaluate((map, [west, south, east, north]) => {
      map.fitBounds([west, south, east, north], { duration: 0 });
    }, bounds),
  );
  for (const direction of [1, -1]) {
    await whenLoaded(page, shown, () =>
      shown.map.evaluate((map, sign) => {
        map.panBy([sign * map.getContainer().clientWidth, 0], { duration: 0 });
      }, direction),
    );
  }
}

export const mountWithFilter = inPage(async (run, page) => {
  await run.step("default options", async () => ({
    defaultDrawnCount: (await heldRows(await mountLayer(page, "points_filtered"))).length,
  }));
  await run.step("filter", async () => {
    const { group3, group3InView } = expected.queries;
    await startAfresh(page);
    const shown = await mountGroup3(page, run.parameters.filterSet);
    await visitTwice(page, shown, group3InView.bbox);
    const matching = new Set(await storedIds("points_50k", group3.where));
    return {
      filteredViewIdsSha256: idsHash(await heldRows(shown, group3InView.bbox)),
      unmatchedCount: (await heldRows(shown)).filter(({ id }) => !matching.has(id)).length,
    };
  });
});
