import { expect, test } from "@playwright/test";
import { build } from "esbuild";

let script;
test.beforeAll(async () => {
  const bundle = await build({
    stdin: {
      contents: `import {defineHonuaFilterBuilder} from "./src/controls/filter-builder-element.ts"; defineHonuaFilterBuilder();`,
      resolveDir: process.cwd(),
    },
    bundle: true, write: false, format: "iife", platform: "browser",
  });
  script = bundle.outputFiles[0].text;
});

const fields = [
  { name: "acres", label: "Acres", type: "number" },
  { name: "zone", label: "Zone", type: "string", domain: [{ value: "R1", label: "Residential" }, { value: "C2", label: "Commercial" }] },
  { name: "plan", label: "Plan area", type: "string" },
];

async function mount(page, attributes = "") {
  await page.setContent(`<main style="font:16px system-ui;padding:16px"><honua-filter-builder ${attributes}></honua-filter-builder></main>`);
  await page.addScriptTag({ content: script });
  await page.evaluate((draftFields) => {
    window.changes = [];
    const control = document.querySelector("honua-filter-builder");
    control.distinctValues = async (field) => (field.name === "plan" ? ["Downtown", "Harbor"] : []);
    control.draft = { ownerId: "zoning", sourceId: "parcels", fields: draftFields, rows: [] };
    control.addEventListener("honua-filter-change", (event) => window.changes.push(event.detail));
  }, fields);
  return page.locator("honua-filter-builder");
}

test("between, picklists and in rows apply live from the keyboard with CQL2 text and JSON", async ({ page }) => {
  const control = await mount(page, 'live-apply live-apply-delay="150"');
  await control.getByRole("button", { name: "Add filter" }).focus();
  await page.keyboard.press("Enter");
  await expect(control.getByRole("combobox", { name: "Field 1" })).toBeFocused();
  await page.keyboard.press("Tab");
  const operator = control.getByRole("combobox", { name: "Operator" });
  await expect(operator).toBeFocused();
  await operator.selectOption("between");
  await expect(operator).toBeFocused();
  await control.getByRole("textbox", { name: "From" }).fill("2");
  await control.getByRole("textbox", { name: "To" }).fill("40");
  await expect(control.locator("pre")).toHaveText("acres BETWEEN 2 AND 40");
  expect(await page.evaluate(() => window.changes.at(-1).cql2Json)).toEqual({ op: "between", args: [{ property: "acres" }, 2, 40] });

  await control.getByRole("button", { name: "Add filter" }).click();
  await control.getByRole("combobox", { name: "Field 2" }).selectOption("zone");
  await expect(control.getByRole("combobox", { name: "Value" })).toHaveValue("");
  await control.getByRole("combobox", { name: "Value" }).selectOption("C2");
  await expect(control.locator("pre")).toHaveText("(acres BETWEEN 2 AND 40) AND (zone = 'C2')");

  await control.getByRole("button", { name: "Add filter" }).click();
  await control.getByRole("combobox", { name: "Field 3" }).selectOption("plan");
  await control.getByRole("combobox", { name: "Operator" }).nth(2).selectOption("in");
  const values = control.getByRole("listbox", { name: "Values" });
  await expect(values.getByRole("option")).toHaveText(["Downtown", "Harbor"]);
  await values.selectOption(["Downtown", "Harbor"]);
  await expect(control.locator("pre")).toContainText("plan IN ('Downtown', 'Harbor')");
  expect(await page.evaluate(() => window.changes.at(-1).cql2Json.args[2])).toEqual({
    op: "in",
    args: [{ property: "plan" }, ["Downtown", "Harbor"]],
  });
  await expect(control.locator("output")).toHaveText("Filters applied. Matching count not requested.");
});

test("the compact layout fits a narrow panel and keeps accessible names", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const control = await mount(page, 'layout="compact"');
  await page.evaluate(() => {
    const element = document.querySelector("honua-filter-builder");
    element.draft = { ...element.draft, rows: [{ field: "acres", operator: "between", values: ["1", "5"] }, { field: "zone", operator: "eq", value: "R1" }] };
  });
  await expect(control.getByRole("combobox", { name: "Field 1" })).toBeVisible();
  await expect(control.getByRole("textbox", { name: "To" })).toHaveValue("5");
  await expect(control.locator(".label-text").first()).toHaveCSS("position", "absolute");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(await control.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
});
