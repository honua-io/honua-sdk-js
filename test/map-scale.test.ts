import { describe, expect, it } from "vitest";

import { scaleRangeToZoomRange, scaleToZoom } from "../src/core/map-scale.js";
import { createHonuaFeatureServiceLayer } from "../src/map/maplibre-target.js";
import { convertOperationalLayer } from "../src/webmap/convert-layer.js";
import { createWarningCollector } from "../src/webmap/warnings.js";

const url = "https://gis.example.com/rest/services/Zones/FeatureServer/0";

describe("scaleToZoom", () => {
  it("uses the MapLibre 512 px zoom 0 scale", () => {
    expect(scaleToZoom(295828763.8)).toBe(0);
    expect(scaleToZoom(72223.82)).toBe(12);
  });
});

describe("scaleRangeToZoomRange", () => {
  it("maps the zoomed-out limit to minzoom and the zoomed-in limit to maxzoom", () => {
    const range = scaleRangeToZoomRange({ minScale: 100000, maxScale: 5000 });
    expect(range.minzoom).toBeLessThan(range.maxzoom as number);
  });

  it("omits a side whose scale is 0 or absent", () => {
    expect(scaleRangeToZoomRange({ minScale: 0, maxScale: 0 })).toEqual({});
    expect(Object.keys(scaleRangeToZoomRange({ minScale: 100000 }))).toEqual(["minzoom"]);
  });
});

describe("layer scale ranges", () => {
  it("leaves a feature-service layer without limits unbounded", () => {
    const { layer } = createHonuaFeatureServiceLayer({ url, minScale: 0, maxScale: 0 });
    expect(layer).not.toHaveProperty("minzoom");
    expect(layer).not.toHaveProperty("maxzoom");
  });

  it("reads WebMap scale limits from layerDefinition when the layer has none", () => {
    const { layers } = convertOperationalLayer(
      {
        id: "zones",
        url,
        layerType: "ArcGISFeatureLayer",
        layerDefinition: { minScale: 100000, maxScale: 5000 },
      },
      0,
      createWarningCollector(),
    );
    expect(layers[0]).toMatchObject({ minzoom: 11.53, maxzoom: 15.85 });
  });

  it("keeps a minScale-only WebMap layer visible when zooming in", () => {
    const { layers } = convertOperationalLayer(
      { id: "zones", url, layerType: "ArcGISFeatureLayer", minScale: 100000 },
      0,
      createWarningCollector(),
    );
    expect(layers[0]).toMatchObject({ minzoom: 11.53 });
    expect(layers[0]).not.toHaveProperty("maxzoom");
  });
});
