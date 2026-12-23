import type { Page } from "@playwright/test";

/** Move the mounted map close to a feature, wait until it is drawn, and return its place in the window. */
export function drawnFeaturePosition(page: Page): Promise<{ x: number; y: number }> {
  return page.evaluate(async () => {
    const map = mounted.map as import("maplibre-gl").Map;
    map.jumpTo({ center: [-157.8, 21.3], zoom: 15 });
    const canvas = map.getCanvas().getBoundingClientRect();
    const circles = map.getStyle().layers.filter(({ type }) => type === "circle");
    const drawn = () => map.queryRenderedFeatures({ layers: circles.map(({ id }) => id) });
    while (map.isMoving() || !drawn().length)
      await new Promise((resolve) => map.once("render", resolve).triggerRepaint());
    const [feature] = drawn();
    const { x, y } = map.project((feature.geometry as import("geojson").Point).coordinates as [number, number]);
    return { x: canvas.left + x, y: canvas.top + y };
  });
}

/** Apply every preset, then show one category. Returns the number of different styles and the rows left. */
export function restyleAndFilter(page: Page, category: string): Promise<{ styles: number; total: unknown }> {
  return page.evaluate(async (category) => {
    const map = mounted.map as import("maplibre-gl").Map;
    const styles = skills.presetsFor("category", "amount").map((preset: import("@honua/sdk").VisualizationPreset) => {
      mounted.setVisualization(preset);
      const layers = map.getStyle().layers.filter((layer) => "source" in layer && layer.source === mounted.sourceId);
      return JSON.stringify(layers);
    });
    const total = new Promise((resolve) =>
      mounted.on("layer.loaded", ({ data }) => resolve(data.loadedRows.rowsTotal)),
    );
    skills.showCategory(mounted, "category", category);
    return { styles: new Set(styles).size, total: await total };
  }, category);
}
