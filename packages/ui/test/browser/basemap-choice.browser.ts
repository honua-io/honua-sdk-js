import type { HonuaMapElement } from "@honua/ui";
import type { Map as MapLibreMap } from "maplibre-gl";
import { expect, it } from "vitest";
import { openPageForEachTest } from "./page-suite.js";
import type {} from "./page.js";

/** What the map calls each basemap that a person can choose here. */
const STYLE_NAMES = { Paper: "honua-paper", Daylight: "positron", Dark: "dark" } as const;
type Choice = keyof typeof STYLE_NAMES;

const opened = openPageForEachTest();

async function showDashboard(theme: string, mapAttributes: string): Promise<void> {
  await opened.page.route(/\/styles\/\w+$/, (route) => {
    const name = new URL(route.request().url()).pathname.split("/").at(-1);
    return route.fulfill({ json: { version: 8, name, sources: {}, layers: [] } });
  });
  await opened.page.evaluate(
    ([themeName, attributes]) => {
      honua.registerHonuaSource("places", { id: "places", features: [] });
      document.body.innerHTML = `<honua-exploration source="places" theme="${themeName}" sync-url>
        <honua-map center="10,50" zoom="6" style="display: block; width: 800px; height: 500px" ${attributes}>
          <honua-basemap-switcher position="top-left" compact></honua-basemap-switcher>
        </honua-map>
      </honua-exploration>`;
    },
    [theme, mapAttributes] as const,
  );
}

async function choose(label: Choice): Promise<void> {
  await opened.page.locator(".honua-basemap-trigger").click();
  await opened.page.getByRole("radio", { name: label }).click();
}

const drawnStyle = () =>
  opened.page.locator("honua-map").evaluate((element) => {
    const { map } = element as Omit<HonuaMapElement, "map"> & { readonly map?: MapLibreMap };
    return map?.isStyleLoaded() ? map.getStyle().name : undefined;
  });
const markedChoice = () => opened.page.locator(".honua-basemap-tile.is-active").textContent();

async function expectBasemap(label: Choice): Promise<void> {
  await expect.poll(drawnStyle, { timeout: 10_000 }).toBe(STYLE_NAMES[label]);
  expect(await markedChoice()).toBe(label);
}

it.each([
  ["dark", 'basemap="paper"', "Paper"],
  ["dark", "", "Dark"],
  ["light", 'basemap="dark"', "Dark"],
  ["light", "", "Daylight"],
] as const)(
  "draws the basemap that a person chooses, with the theme %s and the map attributes '%s'",
  async (...given) => {
    const [theme, attributes, first] = given;
    await showDashboard(theme, attributes);
    await expectBasemap(first);
    for (const label of ["Daylight", "Dark", "Paper", "Daylight"] as const) {
      await choose(label);
      await expectBasemap(label);
    }
  },
);

it("opens a shared link with the basemap that was chosen", async () => {
  await showDashboard("dark", 'basemap="paper"');
  await choose("Daylight");
  await expectBasemap("Daylight");
  await expect.poll(() => new URL(opened.page.url()).hash).toContain("basemap=daylight");
  await showDashboard("dark", 'basemap="paper"');
  await expectBasemap("Daylight");
});

it("follows the theme until a basemap is chosen", async () => {
  const setTheme = (theme: string) =>
    opened.page.locator("honua-exploration").evaluate((element, name) => element.setAttribute("theme", name), theme);
  await showDashboard("light", "");
  await expectBasemap("Daylight");
  await setTheme("dark");
  await expectBasemap("Dark");
  await choose("Daylight");
  await expectBasemap("Daylight");
  await setTheme("light");
  await setTheme("dark");
  await expectBasemap("Daylight");
});

it("draws the chosen basemap when the data of the one before it fails in the meantime", async () => {
  const { page } = opened;
  let failData = () => {};
  const dataFails = new Promise<void>((resolve) => {
    failData = resolve;
  });
  await page.route(/\/planet$/, async (route) => {
    await dataFails;
    await route.fulfill({ status: 503 });
  });
  const isAsked = page.waitForRequest(/\/planet$/);
  await showDashboard("light", 'basemap="paper"');
  await isAsked;
  const failure = await page.locator("honua-map").evaluateHandle((element) => {
    const { map } = element as unknown as { readonly map: MapLibreMap };
    return { isReported: new Promise<void>((resolve) => void map.once("error", () => resolve())) };
  });
  await page.route(/\/styles\/positron$/, async (route) => {
    failData();
    await failure.evaluate(({ isReported }) => isReported);
    await route.fallback();
  });
  await choose("Daylight");
  await expectBasemap("Daylight");
  opened.problems.splice(0);
});
