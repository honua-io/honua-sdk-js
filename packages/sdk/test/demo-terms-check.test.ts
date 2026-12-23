import { expect, it } from "vitest";
import { findDemoTerms } from "../../../scripts/lib/demo-terms.mjs";

it.each([
  ["const id = p?.id ?? p?.tmk ?? p?.unitId ?? p?.assetId;", ["tmk", "unitId", "assetId"]],
  ["const alert = Boolean(properties?.inRestrictedZone);", ["inRestrictedZone"]],
  ['placeholder ?? "Search parcels, zones, IDs…"', ["parcels, zones"]],
  ["center: [-156.45, 20.82]", ["-156.45", "20.82"]],
  ["const unit = asset.id; const center = [0, 0];", []],
])("finds what a demo left in %s", (source, terms) => {
  expect(findDemoTerms(source)).toEqual(terms);
});
