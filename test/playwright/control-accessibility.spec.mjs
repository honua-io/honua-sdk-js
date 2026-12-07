import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { build } from "esbuild";

import { ACCESSIBILITY_SCANNED_IDS as SCANNED_CONTROL_IDS } from "../../src/controls/qualification-accessibility.js";

const STATES = ["default", "open", "error", "empty"];
const THEMES = ["light", "dark"];
const WCAG_AA = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"];
/** Scanned components with nothing to operate: read-only figures, lists and readouts, and the non-visual context host. */
const READ_ONLY_CONTROLS = new Set([
  "web-components.indicator",
  "web-components.exploration",
  "web-components.legend",
  "controls.legend",
  "web-components.scale-bar",
  "web-components.attribution",
  "web-components.attachments",
  "web-components.directions",
]);
const PAGE =
  '<!doctype html><html lang="en"><head><title>Control accessibility</title></head><body><main style="font:16px system-ui;padding:16px"><h1>Control</h1></main></body></html>';

/** Each control test mounts eight state and theme variants, each on a fresh page that parses the fixture bundle. */
test.describe.configure({ timeout: 120_000 });

let script;
let mapDerivedScript;
let statesWithoutAFixture = {};
let mapDerivedIds = new Set();

async function bundleFixture(entryPoint) {
  const bundle = await build({
    entryPoints: [entryPoint],
    bundle: true,
    minify: true,
    keepNames: true,
    write: false,
    format: "iife",
    platform: "browser",
  });
  return bundle.outputFiles[0].text;
}

async function inspectFixture(browser, fixtureScript) {
  const page = await browser.newPage();
  try {
    await page.setContent(PAGE);
    await page.addScriptTag({ content: fixtureScript });
    return await page.evaluate(() => ({
      controlIds: window.honuaAccessibilityFixture.controlIds,
      statesWithoutAFixture: window.honuaAccessibilityFixture.statesWithoutAFixture,
    }));
  } finally {
    await page.close();
  }
}

test.beforeAll(async ({ browser }) => {
  [script, mapDerivedScript] = await Promise.all([
    bundleFixture("test/helpers/control-accessibility-states.ts"),
    bundleFixture("test/helpers/control-accessibility-map-derived.ts"),
  ]);
  const [mainMeta, derivedMeta] = await Promise.all([
    inspectFixture(browser, script),
    inspectFixture(browser, mapDerivedScript),
  ]);
  mapDerivedIds = new Set(derivedMeta.controlIds);
  statesWithoutAFixture = { ...mainMeta.statesWithoutAFixture, ...derivedMeta.statesWithoutAFixture };
});

function scriptFor(control) {
  return mapDerivedIds.has(control) ? mapDerivedScript : script;
}

async function mount(page, { control, state, theme }) {
  await page.setContent(PAGE);
  await page.addScriptTag({ content: scriptFor(control) });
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

test("the fixture mounts exactly the scanned controls", async ({ browser }) => {
  const [mainMeta, derivedMeta] = await Promise.all([
    inspectFixture(browser, script),
    inspectFixture(browser, mapDerivedScript),
  ]);
  const overlap = mainMeta.controlIds.filter((id) => derivedMeta.controlIds.includes(id));
  expect(overlap).toEqual([]);
  expect([...mainMeta.controlIds, ...derivedMeta.controlIds]).toEqual([...SCANNED_CONTROL_IDS]);
});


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

async function inspectionCalls(page) {
  return page.evaluate(() => [...document.querySelector("[data-scanned]").inspection.calls]);
}

test("feature inspection follows its documented key map", async ({ page }) => {
  await mount(page, { control: "web-components.feature-inspection", state: "open", theme: "light" });
  await focusDeep(page, "[data-search-index='0']");
  await page.keyboard.press("Enter");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("Home");
  await page.keyboard.press("End");
  await page.keyboard.press("Escape");
  expect(await inspectionCalls(page)).toEqual(["openSearchResult", "next", "previous", "navigate", "navigate", "close"]);
  await page.keyboard.press("/");
  expect(await page.evaluate(() => window.honuaAccessibilityFixture.focusedStop()?.key)).toContain("input[type=search]");
  await page.keyboard.type("P-2");
  await page.keyboard.press("Enter");
  expect(await inspectionCalls(page)).toEqual(expect.arrayContaining(["search"]));
  await focusDeep(page, "[data-focus-id='search-submit']");
  await page.keyboard.press("Space");
  expect((await inspectionCalls(page)).filter((call) => call === "search")).toHaveLength(2);
});

async function fieldValue(page, name) {
  return attribute(page, `[data-field='${name}']`, "value");
}

test("feature editor follows its documented key map", async ({ page }) => {
  await mount(page, { control: "web-components.feature-editor", state: "open", theme: "light" });
  await focusDeep(page, "[data-field='permit_no']");
  await page.keyboard.press("End");
  await page.keyboard.type("A");
  await page.keyboard.press("Tab");
  expect(await fieldValue(page, "permit_no")).toBe("P-1A");
  await page.keyboard.press("Control+z");
  expect(await fieldValue(page, "permit_no")).toBe("P-1");
  await page.keyboard.press("Control+Shift+z");
  expect(await fieldValue(page, "permit_no")).toBe("P-1A");
  await page.keyboard.press("Escape");
  expect(await attribute(page, "[data-status]", "textContent")).toMatch(/nothing was sent/i);
});

test("basemap switcher radios move with the arrow keys", async ({ page }) => {
  await mount(page, { control: "controls.basemap-switcher", state: "default", theme: "light" });
  await focusDeep(page, "[role='radio'][aria-checked='true']");
  await page.keyboard.press("ArrowRight");
  expect(await attribute(page, "[data-base-id='imagery']", "aria-checked")).toBe("true");
  await page.keyboard.press("End");
  expect(await attribute(page, "[data-base-id='topographic']", "aria-checked")).toBe("true");
  await page.keyboard.press("Home");
  expect(await attribute(page, "[data-base-id='streets']", "aria-checked")).toBe("true");
});

test("coordinate conversion converts a pasted coordinate on Enter and copies the result from the keyboard", async ({
  page,
  context,
}) => {
  // The clipboard needs a secure context, which a blank page is not.
  await page.route("https://controls.honua.test/", (route) => route.fulfill({ contentType: "text/html", body: PAGE }));
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: "https://controls.honua.test" });
  await page.goto("https://controls.honua.test/");
  await page.addScriptTag({ content: script });
  await page.evaluate(() => window.honuaAccessibilityFixture.mountControl("web-components.coordinate-conversion", "empty", "light"));
  await page.evaluate(() => navigator.clipboard.writeText("21.3069, -157.8583"));
  await focusDeep(page, "[data-input]");
  await page.keyboard.press("ControlOrMeta+V");
  await page.keyboard.press("Enter");
  expect(await attribute(page, "[data-output]", "textContent")).toBe("-17572705.57, 2428510.98");
  expect(await attribute(page, "[data-input]", "value")).toBe("21.3069, -157.8583");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  expect(await page.evaluate(() => window.honuaAccessibilityFixture.focusedStop()?.key)).toContain('"Copy"');
  await page.keyboard.press("Enter");
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe("-17572705.57, 2428510.98");
  expect(await attribute(page, "[data-status]", "textContent")).toBe("Copied.");
});

test("table records page related records and step through delete from the keyboard", async ({ page }) => {
  await mount(page, { control: "web-components.feature-table-records", state: "default", theme: "light" });
  await focusDeep(page, "[data-focus='next-0']");
  await page.keyboard.press("Enter");
  await expect.poll(() => attribute(page, "[data-focus='prev-0']", "disabled")).toBeNull();
  expect(await page.evaluate(() => window.honuaAccessibilityFixture.focusedStop()?.key)).toContain('"Next"');
  await focusDeep(page, "[data-focus='delete-7']");
  await page.keyboard.press("Enter");
  expect(await page.evaluate(() => window.honuaAccessibilityFixture.focusedStop()?.key)).toContain('"Keep"');
  await page.keyboard.press("Enter");
  expect(await page.evaluate(() => window.honuaAccessibilityFixture.focusedStop()?.key)).toContain('"Delete site.jpg"');
  expect(await attribute(page, "[data-delete='7']", "textContent")).toBe("Delete site.jpg");
});

async function focusedCell(page) {
  return page.evaluate(() => {
    const cell = window.honuaAccessibilityFixture.scannedControl().shadowRoot.activeElement;
    return { key: cell?.getAttribute("data-cell-key"), tabindex: cell?.getAttribute("tabindex") };
  });
}

async function pressAndRead(page, key, expected) {
  await page.keyboard.press(key);
  if (expected) await expect.poll(async () => (await focusedCell(page)).key, { message: key }).toBe(expected);
  return (await focusedCell(page)).key;
}

test("the bounded feature table follows the grid key map with one tab stop and restores focus", async ({ page }) => {
  await page.setContent(PAGE);
  await page.addScriptTag({ content: script });
  await page.evaluate(() => window.honuaAccessibilityFixture.mountBoundedTable());
  await focusDeep(page, "[data-cell-key='parcels:1::OBJECTID']");
  expect(await pressAndRead(page, "ArrowDown")).toBe("parcels:2::OBJECTID");
  expect(await pressAndRead(page, "ArrowRight")).toBe("parcels:2::NAME");
  expect(await pressAndRead(page, "End")).toBe("parcels:2::ZONE");
  expect(await pressAndRead(page, "Home")).toBe("parcels:2::OBJECTID");
  expect(await pressAndRead(page, "ArrowUp")).toBe("parcels:1::OBJECTID");
  const paged = await pressAndRead(page, "PageDown");
  expect(paged, "PageDown keeps focus on a rendered cell further down").toMatch(/^parcels:(\d+)::OBJECTID$/);
  expect(paged).not.toBe("parcels:1::OBJECTID");
  expect(await pressAndRead(page, "ControlOrMeta+Home", "parcels:1::OBJECTID")).toBe("parcels:1::OBJECTID");
  expect((await focusedCell(page)).tabindex).toBe("0");
  expect(
    await page.evaluate(
      () =>
        window.honuaAccessibilityFixture.scannedControl().shadowRoot.querySelectorAll('[role="gridcell"][tabindex="0"]').length,
    ),
  ).toBe(1);
  await page.keyboard.press("Space");
  await expect.poll(() => attribute(page, "[data-row-key='parcels:1']", "aria-selected")).toBe("true");
  expect((await focusedCell(page)).key).toBe("parcels:1::OBJECTID");
  expect(await attribute(page, "[data-status]", "role")).toBe("status");
  expect(await attribute(page, "[data-status]", "aria-live")).toBe("polite");
});

test("the bounded feature table's column controls toggle from the keyboard and keep focus", async ({ page }) => {
  await page.setContent(PAGE);
  await page.addScriptTag({ content: script });
  await page.evaluate(() => window.honuaAccessibilityFixture.mountBoundedTable());
  await focusDeep(page, "[data-column-controls] summary");
  await page.keyboard.press("Enter");
  await focusDeep(page, "[data-column-field='ZONE']");
  await page.keyboard.press("Space");
  await expect.poll(() => attribute(page, "[data-column-field='ZONE']", "checked")).toBeNull();
  const focusedColumn = () =>
    page.evaluate(() => window.honuaAccessibilityFixture.scannedControl().shadowRoot.activeElement?.dataset.columnField);
  expect(await focusedColumn()).toBe("ZONE");
  expect(await attribute(page, "[data-cell-key='parcels:1::ZONE']", "role")).toBeUndefined();
  await page.keyboard.press("Space");
  await expect.poll(() => attribute(page, "[data-cell-key='parcels:1::ZONE']", "role")).toBe("gridcell");
  expect(await focusedColumn()).toBe("ZONE");
});

const CONTAINER_TEXT = "rgb(1, 2, 3)";

async function hostTextColours(page) {
  return page.evaluate((colour) => {
    const control = window.honuaAccessibilityFixture.scannedControl();
    const unset = getComputedStyle(control).color;
    document.querySelector("main").style.setProperty("--honua-ui-fg", colour);
    return { unset, themed: getComputedStyle(control).color };
  }, CONTAINER_TEXT);
}

async function collectMissedTextTokens(page, derivedPage) {
  const missed = [];
  for (const control of SCANNED_CONTROL_IDS.filter((id) => id !== "web-components.exploration")) {
    const target = mapDerivedIds.has(control) ? derivedPage : page;
    await mount(target, { control, state: "default", theme: "light" });
    const colours = await hostTextColours(target);
    if (colours.themed !== CONTAINER_TEXT) missed.push({ control, ...colours });
  }
  return missed;
}

test("a text token set on the container reaches every rendered control", async ({ page, context }) => {
  test.setTimeout(180_000);
  const derivedPage = await context.newPage();
  try {
    expect(await collectMissedTextTokens(page, derivedPage)).toEqual([]);
  } finally {
    await derivedPage.close();
  }
});

async function panelColours(page) {
  return page.evaluate(() => {
    const panel = window.honuaAccessibilityFixture.scannedControl().shadowRoot.querySelector(".panel");
    const style = getComputedStyle(panel);
    return { background: style.backgroundColor, border: style.borderTopColor };
  });
}

test("container tokens win over a control's defaults, which apply only where nothing sets them", async ({ page }) => {
  await mount(page, { control: "web-components.feature-editor", state: "default", theme: "light" });
  expect(await panelColours(page)).toEqual({ background: "rgb(255, 255, 255)", border: "rgb(208, 213, 221)" });
  await page.evaluate(() => {
    const main = document.querySelector("main");
    main.style.setProperty("--honua-ui-bg", "rgb(10, 20, 30)");
    main.style.setProperty("--honua-ui-border", "rgb(40, 50, 60)");
  });
  expect(await panelColours(page)).toEqual({ background: "rgb(10, 20, 30)", border: "rgb(40, 50, 60)" });
  await mount(page, { control: "web-components.feature-editor", state: "default", theme: "dark" });
  expect(await panelColours(page)).toEqual({ background: "rgb(15, 23, 42)", border: "rgb(100, 116, 139)" });
});

test("zoom slider responds to keyboard navigation keys", async ({ page }) => {
  await mount(page, { control: "web-components.zoom-slider", state: "default", theme: "light" });
  await focusDeep(page, '[role="slider"]');
  expect(await attribute(page, '[role="slider"]', "aria-valuenow")).toBe("10");
  await page.keyboard.press("ArrowUp");
  expect(await attribute(page, '[role="slider"]', "aria-valuenow")).toBe("11");
  await page.keyboard.press("PageUp");
  expect(await attribute(page, '[role="slider"]', "aria-valuenow")).toBe("15");
  await page.keyboard.press("Home");
  expect(await attribute(page, '[role="slider"]', "aria-valuenow")).toBe("0");
  await page.keyboard.press("End");
  expect(await attribute(page, '[role="slider"]', "aria-valuenow")).toBe("20");
});

test("overview map, box select, and split map operate from the keyboard", async ({ page }) => {
  await mount(page, { control: "web-components.overview-map", state: "default", theme: "light" });
  await focusDeep(page, "[data-overview-toggle]");
  await page.keyboard.press("Enter");
  expect(await attribute(page, "[data-overview-toggle]", "aria-expanded")).toBe("false");

  await mount(page, { control: "web-components.box-select", state: "default", theme: "light" });
  await focusDeep(page, "[data-box-toggle]");
  await page.keyboard.press("Enter");
  expect(await attribute(page, "[data-box-toggle]", "aria-pressed")).toBe("true");

  await mount(page, { control: "web-components.split-map", state: "default", theme: "light" });
  await focusDeep(page, "[data-split-sync]");
  await page.keyboard.press("Enter");
  expect(await attribute(page, "[data-split-sync]", "aria-pressed")).toBe("false");
});

async function shadowPartTexts(page, part) {
  return page.evaluate(
    (name) =>
      [...window.honuaAccessibilityFixture.scannedControl().shadowRoot.querySelectorAll(`[part='${name}']`)].map(
        (node) => node.textContent,
      ),
    part,
  );
}

test("map-derived legend derives style rows and composes explicit sections", async ({ page }) => {
  await mount(page, { control: "controls.legend", state: "default", theme: "light" });
  expect(await shadowPartTexts(page, "label")).toEqual(["Residential", "Agricultural", "Business", "Other"]);

  await mount(page, { control: "controls.legend", state: "open", theme: "light" });
  expect(await shadowPartTexts(page, "section-title")).toEqual(["Infrastructure", "Zoning districts"]);
});

test("map-derived layer list toggles overlay visibility with Space and keeps focus", async ({ page }) => {
  await mount(page, { control: "controls.layer-list", state: "default", theme: "light" });
  await page.evaluate(() => {
    window.seen = [];
    document.addEventListener("change", (event) => {
      if (event.detail) window.seen.push(event.detail);
    });
  });
  await focusDeep(page, "input[data-overlay-id='parcels']");
  await page.keyboard.press("Space");
  expect(
    await page.evaluate(() => {
      const control = window.honuaAccessibilityFixture.scannedControl();
      const input = control.shadowRoot.querySelector("input[data-overlay-id='parcels']");
      return {
        checked: input?.checked,
        visibility: control.map.getLayoutProperty("parcels-fill", "visibility"),
        focused: control.shadowRoot.activeElement?.getAttribute("data-overlay-id"),
        events: window.seen,
      };
    }),
  ).toEqual({
    checked: false,
    visibility: "none",
    focused: "parcels",
    events: [{ id: "parcels", visible: false }],
  });
});

async function clickMeasurementVertices(page, vertices) {
  await page.evaluate((points) => {
    const control = window.honuaAccessibilityFixture.scannedControl();
    for (const [lng, lat] of points) control.map.click(lng, lat);
  }, vertices);
}

test("measurement panel switches modes, finishes, and cancels from the keyboard", async ({ page }) => {
  await mount(page, { control: "web-components.measurement", state: "default", theme: "light" });
  await focusDeep(page, "button[data-measure-mode='distance']");
  await page.keyboard.press("Enter");
  expect(await attribute(page, "button[data-measure-mode='distance']", "aria-pressed")).toBe("true");

  await clickMeasurementVertices(page, [
    [-157.858, 21.307],
    [-157.848, 21.307],
  ]);
  expect(await attribute(page, "[role='status']", "textContent")).toMatch(/Distance:/);

  await focusDeep(page, "button[data-measure-finish]");
  await page.keyboard.press("Enter");
  expect(await attribute(page, "[role='status']", "textContent")).toContain("(finished)");
  await page.keyboard.press("Escape");
  expect(await attribute(page, "[role='status']", "textContent")).toContain("Click the map");

  await focusDeep(page, "button[data-measure-mode='area']");
  await page.keyboard.press("Space");
  await clickMeasurementVertices(page, [
    [-157.86, 21.3],
    [-157.85, 21.3],
    [-157.85, 21.31],
  ]);
  expect(await attribute(page, "[role='status']", "textContent")).toMatch(/Area:/);

  await focusDeep(page, "button[data-measure-cancel]");
  await page.keyboard.press("Space");
  expect(await attribute(page, "[role='status']", "textContent")).toContain("Click the map");

  await mount(page, { control: "web-components.measurement", state: "error", theme: "light" });
  expect(await attribute(page, "[role='status']", "textContent")).toMatch(/crosses itself/i);
});
