// @vitest-environment jsdom

import { readFileSync } from "node:fs";

import { beforeEach, expect, it } from "vitest";

import { HONUA_COMPONENT_CATALOG } from "../src/controls/catalog.js";
import { HONUA_EXPLORATION_BINDING_AUDIT } from "../src/controls/exploration-audit.js";
import { defineHonuaFilterBuilder } from "../src/controls/filter-builder-element.js";
import { findImperativeCrossControlUpdates } from "../src/interactions/index.js";
import {
  HONUA_EXPLORATION_CONTROL_ADAPTERS,
  type HonuaExplorationElement,
  defineHonuaWebComponents,
} from "../src/web-components/index.js";
import { explorationAuditTableLine } from "./helpers/exploration-audit-table.js";

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  defineHonuaWebComponents();
  defineHonuaFilterBuilder();
  document.body.replaceChildren();
});

it("binding audit: has one row per catalog entry and an adapter for every row that claims binding", () => {
  expect(HONUA_EXPLORATION_BINDING_AUDIT.map((row) => row.id).sort()).toEqual(
    HONUA_COMPONENT_CATALOG.map((entry) => entry.id).sort(),
  );
  for (const row of HONUA_EXPLORATION_BINDING_AUDIT) {
    const tag = HONUA_COMPONENT_CATALOG.find((entry) => entry.id === row.id)?.tag ?? "";
    const canonical = HONUA_COMPONENT_CATALOG.find((entry) => entry.id === row.id)?.canonical;
    expect(HONUA_EXPLORATION_CONTROL_ADAPTERS.has(tag) && canonical === true, row.id).toBe(row.attributeBinding);
  }
});

const GUIDE = readFileSync("docs/exploration-binding.md", "utf8");

function documentedExample(): { readonly markup: string; readonly script: string } {
  const block = GUIDE.split("## Example: a dashboard with no glue code")[1]?.split("```html")[1]?.split("```")[0] ?? "";
  const [markup = "", script = ""] = block.split('<script type="module">');
  return { markup, script: script.replace("</script>", "") };
}

it("documented example app: binds every control and compiles its interactions block", async () => {
  document.body.innerHTML = documentedExample().markup;
  const exploration = document.querySelector("honua-exploration") as HonuaExplorationElement;
  await flush();
  expect(exploration.boundControls.map((element) => element.id)).toEqual([
    "map",
    "parcel-table",
    "zone-chart",
    "parcel-filters",
    "permit-time",
  ]);
  expect(exploration.compiledInteractions?.issues).toEqual([]);
  expect(exploration.compiledInteractions?.bindings.map((binding) => binding.pair)).toEqual(["selection -> setFilter"]);
  expect(exploration.compiledInteractions?.unsupported.map((entry) => entry.interactionId)).toEqual([
    "parcel-click-selects",
  ]);
});

it("documented example app: has no handler that updates another control", () => {
  expect(documentedExample().script).toContain("chartModel");
  expect(findImperativeCrossControlUpdates(documentedExample().script)).toEqual([]);
});

it("documented example app: carries the audit table the metadata holds", () => {
  for (const row of HONUA_EXPLORATION_BINDING_AUDIT) expect(GUIDE).toContain(explorationAuditTableLine(row));
});
