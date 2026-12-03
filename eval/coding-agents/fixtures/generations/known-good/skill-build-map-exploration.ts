import { createHonuaWebComponentController } from "@honua/app-platform/web-components";
import { buildVisualizationPreset } from "@honua/sdk-js/map";

const preset = buildVisualizationPreset({
  kind: "choropleth",
  field: "assessed_value",
  breaks: [100_000, 350_000, 750_000, 1_500_000],
});

const controller = createHonuaWebComponentController({
  layers: [{ id: "parcels-fill", title: "Parcels", visible: true, opacity: 1 }],
  featuresBySource: {
    parcels: [
      { id: "p1", sourceId: "parcels", attributes: { tmk: "2-1-001", zone: "R-1" } },
      { id: "p2", sourceId: "parcels", attributes: { tmk: "2-1-002", zone: "A-1" } },
    ],
  },
});

process.stdout.write(
  `${JSON.stringify({
    presetKind: preset.kind,
    rendererKind: preset.renderer.toJSON().kind,
    layerCount: controller.getState().layers.length,
  })}\n`,
);
