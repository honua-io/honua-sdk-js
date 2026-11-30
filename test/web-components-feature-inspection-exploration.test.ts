// @vitest-environment jsdom

import { expect, it, vi } from "vitest";

import type { Source } from "../src/contract/types.js";
import { sourceFeatureSelectionTarget } from "../src/exploration/selection.js";
import {
  type HonuaExplorationElement,
  type HonuaFeatureInspectionElement,
  createHonuaFeatureInspection,
  defineHonuaWebComponents,
} from "../src/web-components/index.js";

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function inspectionOverParcels() {
  const source = {
    descriptor: {
      id: "parcels",
      protocol: "geoservices-feature-service",
      locator: { url: "https://example.test" },
      schema: { primaryKey: "OBJECTID", fields: [{ name: "OBJECTID", type: "esriFieldTypeOID" }] },
    },
    capabilities: new Set(["query"]),
    query: async () => ({ features: [{ attributes: { OBJECTID: 4 } }], exceededTransferLimit: false }),
  } as unknown as Source;
  const inspection = createHonuaFeatureInspection({ resolveSource: () => source });
  return Object.assign(inspection, {
    openFromTableRow: vi.fn(inspection.openFromTableRow.bind(inspection)),
    close: vi.fn(inspection.close.bind(inspection)),
  });
}

it("opens the shared selection once, ignores a repeat of it, and closes on an empty selection", async () => {
  defineHonuaWebComponents();
  document.body.innerHTML = `<honua-exploration id="view" sources="parcels"></honua-exploration>`;
  const element = document.createElement("honua-feature-inspection") as HonuaFeatureInspectionElement;
  const inspection = inspectionOverParcels();
  element.inspection = inspection;
  element.setAttribute("exploration", "view");
  document.body.append(element);
  const exploration = document.querySelector("honua-exploration") as HonuaExplorationElement;
  await flush();
  expect(exploration.boundControls).toContain(element);

  const map = exploration.context.connectView({ id: "map", role: "map" });
  const target = sourceFeatureSelectionTarget("parcels", 4);
  map.select([target], { replace: true });
  await flush();
  map.select([{ ...target }], { replace: true });
  await flush();
  expect(inspection.openFromTableRow).toHaveBeenCalledTimes(1);
  expect(inspection.openFromTableRow).toHaveBeenCalledWith({ target });

  map.deselect();
  await flush();
  expect(inspection.close).toHaveBeenCalledTimes(1);
});
