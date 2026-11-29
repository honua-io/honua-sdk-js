// @vitest-environment jsdom

import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { computeSunPosition } from "../src/scene-workspace/index.js";
import {
  type HonuaSunChangeDetail,
  type HonuaSunStudyElement,
  defineHonuaWebComponents,
} from "../src/web-components/index.js";
import { HONOLULU, fakeSunMap, towers } from "./helpers/sun-study-fixtures.js";

let consoleError: ReturnType<typeof vi.spyOn>;
let consoleWarn: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  document.body.replaceChildren();
  defineHonuaWebComponents();
  consoleError = vi.spyOn(console, "error");
  consoleWarn = vi.spyOn(console, "warn");
});

afterEach(() => {
  expect(consoleError).not.toHaveBeenCalled();
  expect(consoleWarn).not.toHaveBeenCalled();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function mount(time = "12:00"): HonuaSunStudyElement {
  const element = document.createElement("honua-sun-study");
  element.setAttribute("time-zone", "Pacific/Honolulu");
  element.setAttribute("date", "2026-06-21");
  element.setAttribute("time", time);
  element.location = HONOLULU;
  document.body.append(element);
  return element;
}

function part<E extends Element = HTMLElement>(element: HTMLElement, name: string): E {
  const found = element.shadowRoot?.querySelector(`[part=${name}]`);
  if (!found) throw new Error(`missing part ${name}`);
  return found as E;
}

function changes(element: HTMLElement): HonuaSunChangeDetail[] {
  const seen: HonuaSunChangeDetail[] = [];
  element.addEventListener("honua-sun-change", (event) => seen.push(event.detail));
  return seen;
}

it("<honua-sun-study>: states the time zone and the sun for the wall-clock time at the scene", () => {
  const element = mount();
  expect(part(element, "time-zone").textContent).toBe("Times are in Pacific/Honolulu (UTC−10:00).");
  expect(element.reading?.instant).toBe("2026-06-21T22:00:00.000Z");
  const sun = computeSunPosition(new Date("2026-06-21T22:00:00Z"), HONOLULU);
  expect(element.reading?.sun).toEqual(sun);
  expect(part(element, "status").textContent).toBe(
    `Sun ${Math.round(sun.altitudeDegrees)}° above the horizon, bearing ${Math.round(sun.azimuthDegrees)}° from north.`,
  );
  expect(part(element, "status").getAttribute("role")).toBe("status");
  expect(part<HTMLInputElement>(element, "time").getAttribute("aria-valuetext")).toBe("12:00");
  expect(part(element, "sun-study").getAttribute("aria-label")).toBe("Sun and shadow study");
});

it("<honua-sun-study>: draws shadows on the map below the extrusion layer and reports them", () => {
  const element = mount();
  const seen = changes(element);
  const map = fakeSunMap();
  element.buildings = towers(4);
  element.beforeLayerId = "buildings";
  element.map = map;
  expect(seen.at(-1)).toMatchObject({ phase: "day", shadowCount: 4, quality: "shadows", timeZone: "Pacific/Honolulu" });
  expect(map.layers.get("honua-sun-study-shadows")?.beforeId).toBe("buildings");
  expect(map.setLight).toHaveBeenCalled();
});

it("<honua-sun-study>: shows night below the horizon instead of shadows", () => {
  const element = mount("00:30");
  const map = fakeSunMap();
  element.buildings = towers(2);
  element.map = map;
  expect(element.reading).toMatchObject({ phase: "night", shadowCount: 0 });
  expect(part(element, "status").textContent).toBe("Night: the sun is below the horizon, so there are no shadows.");
  expect(map.layers.has("honua-sun-study-night")).toBe(true);
  expect(map.layers.has("honua-sun-study-shadows")).toBe(false);
});

it("<honua-sun-study>: plays through the day by the step and stops at the end of the day", () => {
  vi.useFakeTimers();
  const element = mount("23:00");
  element.setAttribute("step-minutes", "30");
  element.setAttribute("play-interval-ms", "100");
  part<HTMLButtonElement>(element, "play").click();
  expect(element.playing).toBe(true);
  expect(part(element, "play").getAttribute("aria-pressed")).toBe("true");
  expect(part(element, "status").getAttribute("aria-live")).toBe("off");
  vi.advanceTimersByTime(100);
  expect(element.getAttribute("time")).toBe("23:30");
  vi.advanceTimersByTime(200);
  expect(element.getAttribute("time")).toBe("23:59");
  expect(element.playing).toBe(false);
  expect(part(element, "status").getAttribute("aria-live")).toBe("polite");
  element.play();
  expect(element.getAttribute("time")).toBe("00:00");
  element.pause();
});

it("<honua-sun-study>: the shadow quality setting turns shadows off and on", () => {
  const element = mount();
  const map = fakeSunMap();
  element.buildings = towers(1);
  element.map = map;
  const shadows = part<HTMLInputElement>(element, "shadows");
  expect(shadows.checked).toBe(true);
  shadows.checked = false;
  shadows.dispatchEvent(new Event("change"));
  expect(element.quality).toBe("light-only");
  expect(map.layers.has("honua-sun-study-shadows")).toBe(false);
  expect(map.setLight).toHaveBeenCalledTimes(2);
  shadows.checked = true;
  shadows.dispatchEvent(new Event("change"));
  expect(map.layers.has("honua-sun-study-shadows")).toBe(true);
});

it("<honua-sun-study>: date and slider inputs set the reading; a map that rejects the study is reported", () => {
  const element = mount();
  const seen = changes(element);
  const date = part<HTMLInputElement>(element, "date");
  date.value = "2026-12-21";
  date.dispatchEvent(new Event("change"));
  const slider = part<HTMLInputElement>(element, "time");
  slider.value = "480";
  slider.dispatchEvent(new Event("input"));
  expect(seen.at(-1)).toMatchObject({ isoDate: "2026-12-21", minutes: 480, instant: "2026-12-21T18:00:00.000Z" });
  element.map = {
    ...fakeSunMap(),
    setLight: () => {
      throw new Error("style is loading");
    },
  };
  expect(element.reading?.applyError).toBeInstanceOf(Error);
  expect(element.reading?.sun).toBeDefined();
});

it("<honua-sun-study>: without a location it says so", () => {
  const element = mount();
  element.location = undefined;
  expect(element.reading?.sun).toBeUndefined();
  expect(part(element, "status").textContent).toBe("Set the scene location to place the sun.");
});

it("<honua-sun-study>: renders caller messages in German", () => {
  const element = mount("00:30");
  element.setAttribute("locale", "de-DE");
  element.messages = {
    label: "Sonnenstand",
    date: "Datum",
    timeOfDay: "Uhrzeit",
    play: "Tag abspielen",
    shadows: "Schatten",
    timeZone: (zone, offset) => `Zeitzone ${zone} (${offset}).`,
    night: "Nacht.",
    day: (altitude) => `Sonnenhöhe ${altitude.toFixed(0)}°.`,
  };
  expect(part(element, "label").textContent).toBe("Sonnenstand");
  expect(part(element, "play").textContent).toBe("Tag abspielen");
  expect(part(element, "time-zone").textContent).toBe("Zeitzone Pacific/Honolulu (UTC−10:00).");
  expect(part(element, "status").textContent).toBe("Nacht.");
  element.setAttribute("time", "12:00");
  expect(part(element, "status").textContent).toMatch(/^Sonnenhöhe \d+°\.$/);
});

it("<honua-sun-study>: disconnecting stops play and clears the map; replacing the map clears the old one", () => {
  vi.useFakeTimers();
  const element = mount("06:00");
  const first = fakeSunMap();
  element.buildings = towers(1);
  element.map = first;
  const second = fakeSunMap();
  element.map = second;
  expect([...first.layers.keys()]).toEqual([]);
  element.play();
  element.remove();
  expect(element.playing).toBe(false);
  vi.advanceTimersByTime(1000);
  expect(element.getAttribute("time")).toBe("06:00");
  expect([...second.layers.keys(), ...second.sources.keys()]).toEqual([]);
});

it("<honua-sun-study>: keeps focus on the slider and binds each control once across re-renders", () => {
  vi.useFakeTimers();
  const element = mount();
  for (let index = 0; index < 5; index += 1) element.setAttribute("label", `Sun ${index}`);
  const seen = changes(element);
  const slider = part<HTMLInputElement>(element, "time");
  slider.focus();
  slider.value = "600";
  slider.dispatchEvent(new Event("input"));
  expect(seen).toHaveLength(1);
  expect(element.shadowRoot?.activeElement).toBe(slider);
  part<HTMLButtonElement>(element, "play").click();
  vi.advanceTimersByTime(250);
  expect(element.getAttribute("time")).toBe("10:15");
  expect(element.shadowRoot?.activeElement).toBe(slider);
  element.pause();
});
