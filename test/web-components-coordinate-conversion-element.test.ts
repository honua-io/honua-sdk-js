// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  HONUA_COORDINATE_CHANGE_EVENT,
  type HonuaCoordinateChangeDetail,
  type HonuaCoordinateConversionElement,
  type HonuaExplorationElement,
  createHonuaCoordinateSystems,
  defineHonuaWebComponents,
} from "../src/web-components/index.js";

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function mount(attributes: Record<string, string> = {}): HonuaCoordinateConversionElement {
  const element = document.createElement("honua-coordinate-conversion") as HonuaCoordinateConversionElement;
  const defaults = { "source-crs": "EPSG:4326", "target-crs": "EPSG:3857", precision: "2" };
  for (const [name, value] of Object.entries({ ...defaults, ...attributes })) element.setAttribute(name, value);
  document.body.append(element);
  return element;
}

function part<E extends Element = HTMLElement>(element: HTMLElement, selector: string): E {
  const found = element.shadowRoot?.querySelector<E>(selector);
  if (!found) throw new Error(`missing ${selector}`);
  return found;
}

function typeAndSubmit(element: HTMLElement, text: string): void {
  const input = part<HTMLInputElement>(element, "[data-input]");
  input.value = text;
  part<HTMLFormElement>(element, "[data-form]").requestSubmit();
}

function changes(element: HTMLElement): HonuaCoordinateChangeDetail[] {
  const seen: HonuaCoordinateChangeDetail[] = [];
  element.addEventListener(HONUA_COORDINATE_CHANGE_EVENT, (event) =>
    seen.push((event as CustomEvent<HonuaCoordinateChangeDetail>).detail),
  );
  return seen;
}

function mapClick(map: HTMLElement, lngLat: readonly [number, number], type = "honua-map-click"): void {
  map.dispatchEvent(new CustomEvent(type, { bubbles: true, composed: true, detail: { lngLat } }));
}

let consoleError: ReturnType<typeof vi.spyOn>;
let consoleWarn: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  defineHonuaWebComponents();
  document.body.replaceChildren();
  consoleError = vi.spyOn(console, "error");
  consoleWarn = vi.spyOn(console, "warn");
});

afterEach(() => {
  expect(consoleError).not.toHaveBeenCalled();
  expect(consoleWarn).not.toHaveBeenCalled();
  vi.restoreAllMocks();
});

describe("<honua-coordinate-conversion>", () => {
  it("labels the field and result with each system and its axis order", () => {
    const element = mount({ label: "Coordinates" });
    expect(part(element, "section").getAttribute("aria-label")).toBe("Coordinates");
    expect(part(element, "label[for='coordinate-input']").textContent).toBe(
      "Coordinate in WGS 84 latitude, longitude (EPSG:4326), as Latitude, Longitude",
    );
    expect(part(element, "#coordinate-result-label").textContent).toBe(
      "In Web Mercator (EPSG:3857), as Easting, Northing:",
    );
    expect(part(element, "[data-status]").textContent).toBe("Enter a coordinate or pick a point on the map.");
  });

  it("converts on submit, writes notes, and enables Copy", () => {
    const element = mount();
    const seen = changes(element);
    typeAndSubmit(element, "21.3069, -157.8583");
    expect(part(element, "[data-output]").textContent).toBe("-17572705.57, 2428510.98");
    expect(part<HTMLButtonElement>(element, "[data-copy]").disabled).toBe(false);
    expect([...element.shadowRoot!.querySelectorAll("[data-notes] li")].map((li) => li.textContent)).toContain(
      "Exact conversion: the transform adds no positional error.",
    );
    expect(seen).toEqual([
      expect.objectContaining({ origin: "input", result: expect.objectContaining({ status: "converted" }) }),
    ]);
  });

  it("refuses in words and keeps no stale result", () => {
    const element = mount();
    typeAndSubmit(element, "21.3069, -157.8583");
    typeAndSubmit(element, "91, 0");
    expect(part(element, "[data-output]").textContent).toBe("");
    expect(part<HTMLButtonElement>(element, "[data-copy]").disabled).toBe(true);
    expect(part(element, "[data-refusal]").getAttribute("role")).toBe("alert");
    expect(part(element, "[data-refusal]").textContent).toContain("Values are never wrapped.");
  });

  it("refuses without a precision rather than rounding implicitly", () => {
    const element = mount();
    element.removeAttribute("precision");
    typeAndSubmit(element, "21.3, -157.8");
    expect(element.result).toMatchObject({ status: "refused", code: "precision-required" });
  });

  it("keeps the focused field and its text while a result arrives", () => {
    const map = document.createElement("div");
    map.id = "map";
    document.body.append(map);
    const element = mount({ for: "map" });
    const input = part<HTMLInputElement>(element, "[data-input]");
    input.focus();
    input.value = "21.3";
    mapClick(map, [-157.8583, 21.3069]);
    expect(element.shadowRoot?.activeElement).toBe(input);
    expect(input.value).toBe("21.3");
    element.setAttribute("label", "Relabelled");
    expect(element.shadowRoot?.activeElement).toBe(part(element, "[data-input]"));
    expect(part<HTMLInputElement>(element, "[data-input]").value).toBe("21.3");
  });

  it("reads map clicks as CRS:84 whatever source-crs says, and only from its own map", () => {
    const map = document.createElement("div");
    map.id = "map";
    const other = document.createElement("div");
    other.id = "other";
    document.body.append(map, other);
    const element = mount({ for: "map", "target-crs": "EPSG:4326", precision: "4" });
    const seen = changes(element);
    mapClick(other, [1, 2]);
    mapClick(map, [-157.8583, 21.3069]);
    expect(seen.map((detail) => detail.origin)).toEqual(["click"]);
    expect(part(element, "[data-output]").textContent).toBe("21.3069, -157.8583");
  });

  it("follows the pointer only when asked", () => {
    const map = document.createElement("div");
    map.id = "map";
    document.body.append(map);
    const element = mount({ for: "map" });
    const seen = changes(element);
    mapClick(map, [0, 0], "honua-map-hover");
    element.setAttribute("follow", "click pointer");
    mapClick(map, [0, 0], "honua-map-hover");
    expect(seen.map((detail) => detail.origin)).toEqual(["pointer"]);
  });

  it("releases the map listeners on disconnect and takes them back on reconnect", () => {
    const map = document.createElement("div");
    map.id = "map";
    document.body.append(map);
    const element = mount({ for: "map" });
    const seen = changes(element);
    element.remove();
    mapClick(map, [0, 0]);
    expect(seen).toEqual([]);
    document.body.append(element);
    mapClick(map, [0, 0]);
    expect(seen).toHaveLength(1);
  });

  it("emits exactly one change per Enter after repeated re-renders", () => {
    const element = mount();
    for (const label of ["a", "b", "c"]) element.setAttribute("label", label);
    element.systems = createHonuaCoordinateSystems();
    const seen = changes(element);
    typeAndSubmit(element, "0, 0");
    expect(seen).toHaveLength(1);
  });

  it("follows the centre of a shared extent through an exploration binding, refusing an extent with no system", async () => {
    document.body.innerHTML = `<honua-exploration id="view" sources="parcels"></honua-exploration>`;
    const element = mount({
      exploration: "view",
      follow: "center",
      "source-crs": "",
      "target-crs": "EPSG:4326",
      precision: "1",
    });
    const exploration = document.querySelector("honua-exploration") as HonuaExplorationElement;
    await flush();
    expect(exploration.boundControls).toContain(element);
    const view = exploration.context.connectView({ id: "test", role: "map" });
    view.setExtent({ xmin: -158, ymin: 21, xmax: -157, ymax: 22, spatialReference: { wkid: 4326 } });
    await flush();
    expect(part(element, "[data-output]").textContent).toBe("21.5, -157.5");
    view.setExtent({ xmin: 0, ymin: 0, xmax: 2, ymax: 2 });
    await flush();
    expect(element.result).toMatchObject({ status: "refused", code: "crs-required" });
  });

  it("copies the result and says so, and says why when the clipboard is unavailable", async () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    const element = mount();
    typeAndSubmit(element, "0, 0");
    part<HTMLButtonElement>(element, "[data-copy]").click();
    await flush();
    expect(writeText).toHaveBeenCalledWith("0.00, 0.00");
    expect(part(element, "[data-status]").textContent).toBe("Copied.");
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: undefined });
    await element.copy();
    expect(part(element, "[data-status]").textContent).toBe(
      "Copy failed (the clipboard is not available here); select the result and copy it.",
    );
  });

  it("renders every string through its messages", () => {
    const element = mount();
    element.messages = {
      label: "Koordinaten",
      inputLabel: (system) => `Koordinate in ${system}`,
      resultLabel: (system) => `In ${system}:`,
      convert: "Umrechnen",
      copy: "Kopieren",
      idle: "Koordinate eingeben.",
      refusal: (code) => `Abgelehnt: ${code}`,
    };
    expect(part(element, "h3").textContent).toBe("Koordinaten");
    expect(part(element, "[data-convert]").textContent).toBe("Umrechnen");
    expect(part(element, "[data-copy]").textContent).toBe("Kopieren");
    expect(part(element, "[data-status]").textContent).toBe("Koordinate eingeben.");
    typeAndSubmit(element, "abc");
    expect(part(element, "[data-refusal]").textContent).toBe("Abgelehnt: invalid-coordinate");
  });
});
