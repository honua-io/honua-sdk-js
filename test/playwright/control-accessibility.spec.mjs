import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { build } from "esbuild";

import { SCANNED_CONTROL_IDS } from "../helpers/control-accessibility-ids.mjs";

const STATES = ["default", "open", "error", "empty"];
const THEMES = ["light", "dark"];
const WCAG_AA = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"];
/** Scanned components with nothing to operate: a read-only figure and the non-visual context host. */
const READ_ONLY_CONTROLS = new Set(["web-components.indicator", "web-components.exploration"]);
const PAGE =
  '<!doctype html><html lang="en"><head><title>Control accessibility</title></head><body><main style="font:16px system-ui;padding:16px"><h1>Control</h1></main></body></html>';

let script;
test.beforeAll(async () => {
  const bundle = await build({
    entryPoints: ["test/helpers/control-accessibility-states.ts"],
    bundle: true,
    write: false,
    format: "iife",
    platform: "browser",
  });
  script = bundle.outputFiles[0].text;
});

test.beforeEach(async ({ page }) => {
  await page.setContent(PAGE);
  await page.addScriptTag({ content: script });
  statesWithoutAFixture = await page.evaluate(() => window.honuaAccessibilityFixture.statesWithoutAFixture);
});

async function mount(page, { control, state, theme }) {
  await page.setContent(PAGE);
  await page.addScriptTag({ content: script });
  await page.evaluate((args) => window.honuaAccessibilityFixture.mountControl(...args), [control, state, theme]);
}

async function axeViolations(page) {
  const result = await new AxeBuilder({ page }).withTags(WCAG_AA).analyze();
  return result.violations.map((violation) => ({
    rule: violation.id,
    targets: violation.nodes.map((node) => node.target.join(" ")).slice(0, 3),
    summary: violation.nodes[0]?.failureSummary,
  }));
}

/** Tab from the page heading through the control; returns each stop and the parts Tab never reached. */
async function tabStops(page) {
  await page.evaluate(() => window.honuaAccessibilityFixture.resetFocus());
  const stops = [];
  for (let step = 0; step < 40; step += 1) {
    await page.keyboard.press("Tab");
    const stop = await page.evaluate(() => window.honuaAccessibilityFixture.focusedStop());
    if (!stop) break;
    if (!stops.some((seen) => seen.key === stop.key)) stops.push(stop);
  }
  const keys = stops.map((stop) => stop.key);
  const unreachable = await page.evaluate((reached) => window.honuaAccessibilityFixture.unreachable(reached), keys);
  return { stops, unreachable };
}

test("the fixture mounts exactly the scanned controls", async ({ page }) => {
  await page.setContent(PAGE);
  await page.addScriptTag({ content: script });
  expect(await page.evaluate(() => window.honuaAccessibilityFixture.controlIds)).toEqual([...SCANNED_CONTROL_IDS]);
});

let statesWithoutAFixture = {};

/** Every theme paired with every state the control has. */
function variants(control) {
  const states = STATES.filter((state) => !statesWithoutAFixture[control]?.[state]);
  return THEMES.flatMap((theme) => states.map((state) => ({ theme, state })));
}

async function axeFailures(page, variant) {
  const violations = await axeViolations(page);
  return violations.length > 0 ? [{ ...variant, violations }] : [];
}

async function keyboardFailures(page, variant) {
  const report = await tabStops(page);
  const nonText = await page.evaluate(() => window.honuaAccessibilityFixture.nonTextContrastFailures());
  const unfocused = report.stops.filter((stop) => !stop.visible);
  const operable = variant.state === "default" && !READ_ONLY_CONTROLS.has(variant.control);
  const unreached = operable && report.stops.length === 0;
  return [
    ...(report.unreachable.length > 0 ? [{ ...variant, unreachable: report.unreachable }] : []),
    ...(unreached ? [{ ...variant, stops: 0 }] : []),
    ...(unfocused.length > 0 ? [{ ...variant, focus: unfocused }] : []),
    ...(nonText.length > 0 ? [{ ...variant, nonText }] : []),
  ];
}

async function failuresAcross(page, { control, check }) {
  const failures = [];
  for (const variant of variants(control)) {
    await mount(page, { control, ...variant });
    failures.push(...(await check(page, { control, ...variant })));
  }
  return failures;
}

for (const control of SCANNED_CONTROL_IDS) {
  test(`${control} passes WCAG 2.1 AA in every state and theme`, async ({ page }) => {
    expect(await failuresAcross(page, { control, check: axeFailures })).toEqual([]);
  });

  test(`${control} is keyboard reachable with visible focus and 3:1 non-text contrast`, async ({ page }) => {
    expect(await failuresAcross(page, { control, check: keyboardFailures })).toEqual([]);
  });
}

async function focusDeep(page, selector) {
  await page.evaluate((target) => window.honuaAccessibilityFixture.focusInControl(target), selector);
}

async function attribute(page, selector, name) {
  return page.evaluate(([target, key]) => window.honuaAccessibilityFixture.attributeInControl(target, key), [
    selector,
    name,
  ]);
}

async function expectChartKeyMap(page) {
  await focusDeep(page, '[data-chart-mark="1"]');
  await page.keyboard.press("Enter");
  expect(await attribute(page, '[data-chart-mark="1"]', "aria-pressed")).toBe("true");
  await page.keyboard.press("Space");
  expect(await attribute(page, '[data-chart-mark="1"]', "aria-pressed")).toBe("false");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  expect(await attribute(page, '[data-chart-mark="1"]', "aria-pressed")).toBe("false");
  expect(await attribute(page, "[data-chart-announcement]", "textContent")).toBe("Selection cleared.");
}

test("chart marks follow the documented key map", async ({ page }) => {
  await mount(page, { control: "web-components.chart", state: "default", theme: "light" });
  await expectChartKeyMap(page);
});

async function mountChartKind(page, kind, theme) {
  await page.setContent(PAGE);
  await page.addScriptTag({ content: script });
  await page.evaluate((args) => window.honuaAccessibilityFixture.mountChartKind(...args), [kind, theme]);
}

for (const kind of ["line", "pie"]) {
  test(`a ${kind} chart passes WCAG 2.1 AA, is keyboard reachable and keeps the chart key map`, async ({ page }) => {
    const failures = [];
    for (const theme of THEMES) {
      const variant = { control: `web-components.chart (${kind})`, state: "default", theme };
      await mountChartKind(page, kind, theme);
      failures.push(...(await axeFailures(page, variant)), ...(await keyboardFailures(page, variant)));
    }
    expect(failures).toEqual([]);
    await mountChartKind(page, kind, "light");
    await expectChartKeyMap(page);
  });
}

test("swipe handle and time slider thumb move from the keyboard alone", async ({ page }) => {
  await mount(page, { control: "controls.swipe-control", state: "default", theme: "light" });
  await focusDeep(page, '[role="slider"]');
  await page.keyboard.press("Home");
  expect(await attribute(page, '[role="slider"]', "aria-valuenow")).toBe("0");
  await page.keyboard.press("ArrowRight");
  expect(await attribute(page, '[role="slider"]', "aria-valuenow")).toBe("1");

  await mount(page, { control: "web-components.time-slider", state: "default", theme: "light" });
  await focusDeep(page, '[role="slider"]');
  const before = await attribute(page, '[role="slider"]', "aria-valuenow");
  await page.keyboard.press("ArrowRight");
  expect(await attribute(page, '[role="slider"]', "aria-valuenow")).not.toBe(before);
  await page.keyboard.press("Home");
  expect(await attribute(page, '[role="slider"]', "aria-valuenow")).toBe(
    await attribute(page, '[role="slider"]', "aria-valuemin"),
  );
});

test("bookmarks, locate and nearby act on Enter", async ({ page }) => {
  for (const [control, selector, event] of [
    ["web-components.bookmarks", "button[data-bookmark-id]", "honua-bookmark-change"],
    ["web-components.locate-control", "button", "honua-locate-change"],
    ["web-components.nearby", "button", "honua-nearby-select"],
  ]) {
    await mount(page, { control, state: "default", theme: "light" });
    await page.evaluate((name) => {
      window.seen = [];
      document.addEventListener(name, (fired) => window.seen.push(fired.type));
    }, event);
    await focusDeep(page, selector);
    await page.keyboard.press("Enter");
    await expect.poll(() => page.evaluate(() => window.seen.length), { message: control }).toBeGreaterThan(0);
  }
});
