import { buildVisualizationPreset } from "@honua/sdk-js/map";

const preset = buildVisualizationPreset({
  // Deliberately invalid preset kind so typecheck fails on the known-bad lane.
  kind: "raw-maplibre-step",
  field: "assessed_value",
});

process.stdout.write(`${JSON.stringify({ presetKind: preset.kind })}\n`);
