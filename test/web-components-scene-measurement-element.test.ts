// @vitest-environment jsdom

import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("cesium", async () => (await import("./helpers/scene-analysis-fixtures.js")).CESIUM_STUB);

import { measureScenePositions, slantDistanceMeters } from "../src/scene-workspace/index.js";
import {
  type HonuaSceneMeasurementChangeDetail,
  type HonuaSceneMeasurementElement,
  defineHonuaWebComponents,
} from "../src/web-components/index.js";
import { fakeSceneViewer, settleDrawing, shadowPart } from "./helpers/scene-analysis-fixtures.js";

const HARBOUR = { longitude: -157.858, latitude: 21.307, height: 10 };
const PIER = { longitude: -157.848, latitude: 21.307, height: 40 };
const TOWER = { longitude: -157.848, latitude: 21.317, height: 40 };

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
  vi.restoreAllMocks();
});

function mount(attributes: Record<string, string> = {}): HonuaSceneMeasurementElement {
  const element = document.createElement("honua-scene-measurement");
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
  document.body.append(element);
  return element;
}

function changes(element: HTMLElement): HonuaSceneMeasurementChangeDetail[] {
  const seen: HonuaSceneMeasurementChangeDetail[] = [];
  element.addEventListener("honua-scene-measurement-change", (event) => seen.push(event.detail));
  return seen;
}

function typePoint(
  element: HTMLElement,
  { longitude, latitude, height }: { longitude: number; latitude: number; height?: number },
) {
  shadowPart<HTMLInputElement>(element, "longitude").value = String(longitude);
  shadowPart<HTMLInputElement>(element, "latitude").value = String(latitude);
  shadowPart<HTMLInputElement>(element, "point-height").value = height === undefined ? "" : String(height);
  shadowPart<HTMLFormElement>(element, "point-form").requestSubmit();
}

it("<honua-scene-measurement>: measures typed points with the slant distance and states CRS and datum", () => {
  const element = mount({ unit: "meters" });
  const seen = changes(element);
  typePoint(element, HARBOUR);
  typePoint(element, PIER);
  const expected = slantDistanceMeters(HARBOUR, PIER);
  expect(element.measurement?.lengthMeters).toBeCloseTo(expected, 6);
  expect(shadowPart(element, "result").textContent).toBe(`${expected.toFixed(1)} m over 2 points`);
  expect(shadowPart(element, "status").getAttribute("role")).toBe("status");
  expect(shadowPart(element, "status").getAttribute("aria-atomic")).toBe("true");
  expect(shadowPart(element, "status").textContent).toContain("EPSG:4326");
  expect(shadowPart(element, "provenance").textContent).toBe(
    "Measured in the browser on EPSG:4326, heights ellipsoidal-wgs84 (assumed).",
  );
  expect(seen.at(-1)).toMatchObject({ mode: "distance", text: `${expected.toFixed(1)} m over 2 points` });
  expect(shadowPart(element, "points").children).toHaveLength(2);
});

it("<honua-scene-measurement>: adds a point from the keyboard and returns focus to the first field", () => {
  const element = mount();
  const longitude = shadowPart<HTMLInputElement>(element, "longitude");
  typePoint(element, HARBOUR);
  expect(element.positions).toEqual([HARBOUR]);
  expect(element.shadowRoot?.activeElement).toBe(longitude);
  expect(longitude.value).toBe("");
  expect(shadowPart(element, "result").textContent).toBe("Add at least 2 points to measure.");
});

it("<honua-scene-measurement>: refuses an out-of-range point with an alert and keeps the list", () => {
  const element = mount();
  typePoint(element, HARBOUR);
  typePoint(element, { longitude: 200, latitude: 21.3 });
  expect(element.positions).toEqual([HARBOUR]);
  expect(shadowPart(element, "error").getAttribute("role")).toBe("alert");
  expect(shadowPart(element, "error").textContent).toMatch(/longitude from -180 to 180/);
  expect(() => element.addPosition({ longitude: 0, latitude: 95 })).toThrow(RangeError);
});

it("<honua-scene-measurement>: never presents a measurement with missing heights as authoritative", () => {
  const element = mount({ mode: "height" });
  element.positions = [HARBOUR, { longitude: PIER.longitude, latitude: PIER.latitude }];
  const provenance = shadowPart(element, "provenance");
  expect(element.measurement?.provenance).toMatchObject({
    degraded: true,
    degradationReasons: ["height-defaulted-to-zero"],
  });
  expect(provenance.hasAttribute("data-degraded")).toBe(true);
  expect(provenance.textContent).toMatch(/Not authoritative: 1 of the points have no height/);
  expect(shadowPart(element, "result").textContent).toBe("−10.0 m over 2 points");
});

it("<honua-scene-measurement>: area needs three points and reports the spherical area", () => {
  const element = mount({ mode: "area", "area-unit": "square-meters" });
  element.positions = [HARBOUR, PIER];
  expect(shadowPart(element, "result").textContent).toBe("Add at least 3 points to measure.");
  expect(element.measurement).toBeUndefined();
  element.addPosition(TOWER);
  const area = measureScenePositions([HARBOUR, PIER, TOWER], "area").areaSquareMeters ?? 0;
  expect(shadowPart(element, "result").textContent).toBe(`${area.toFixed(1)} m² over 3 points`);
  shadowPart<HTMLSelectElement>(element, "mode").value = "distance";
  shadowPart(element, "mode").dispatchEvent(new Event("change"));
  expect(element.mode).toBe("distance");
});

it("<honua-scene-measurement>: takes the ground under the view centre from the viewer", () => {
  const element = mount();
  expect(shadowPart<HTMLButtonElement>(element, "view-centre").disabled).toBe(true);
  const viewer = fakeSceneViewer(PIER);
  element.viewer = viewer;
  shadowPart<HTMLButtonElement>(element, "view-centre").click();
  const [added] = element.positions;
  expect(added?.longitude).toBeCloseTo(PIER.longitude, 9);
  expect(added?.latitude).toBeCloseTo(PIER.latitude, 9);
  expect(added?.height).toBe(PIER.height);
  expect(viewer.camera.getPickRay).toHaveBeenCalledWith({ x: 240, y: 160 });
  viewer.ground = undefined;
  expect(element.addViewCentre()).toBeUndefined();
  expect(shadowPart(element, "error").textContent).toBe("No ground at the centre of the view to measure from.");
  expect(element.positions).toHaveLength(1);
});

it("<honua-scene-measurement>: refuses the view centre while the ground is still loading", () => {
  const element = mount();
  const viewer = fakeSceneViewer(PIER);
  element.viewer = { ...viewer, scene: { ...viewer.scene, globe: { ...viewer.scene.globe, tilesLoaded: false } } };
  expect(element.addViewCentre()).toBeUndefined();
  expect(shadowPart(element, "error").textContent).toBe("The ground is still loading; try again once it has drawn.");
  expect(viewer.scene.globe.pick).not.toHaveBeenCalled();
  expect(element.positions).toEqual([]);
});

it("<honua-scene-measurement>: draws one overlay at a time and removes it on clear, viewer swap and disconnect", async () => {
  const element = mount();
  const viewer = fakeSceneViewer();
  element.viewer = viewer;
  element.positions = [HARBOUR, PIER];
  await settleDrawing();
  expect(viewer.drawn.size).toBe(2);
  element.addPosition(TOWER);
  await settleDrawing();
  expect(viewer.drawn.size).toBe(2);
  shadowPart<HTMLButtonElement>(element, "clear").click();
  await settleDrawing();
  expect(viewer.drawn.size).toBe(0);
  element.positions = [HARBOUR, PIER];
  await settleDrawing();
  const next = fakeSceneViewer();
  element.viewer = next;
  await settleDrawing();
  expect(viewer.drawn.size).toBe(0);
  element.remove();
  expect(next.drawn.size).toBe(0);
});

it("<honua-scene-measurement>: reports a viewer that refuses the drawing and still reports the measurement", async () => {
  const element = mount();
  const seen = changes(element);
  const viewer = fakeSceneViewer();
  viewer.entities.add = () => {
    throw new Error("scene destroyed");
  };
  element.viewer = viewer;
  element.positions = [HARBOUR, PIER];
  await settleDrawing();
  expect(seen.at(-1)?.renderError).toBeInstanceOf(Error);
  expect(seen.at(-1)?.measurement?.lengthMeters).toBeGreaterThan(0);
});

it("<honua-scene-measurement>: renders replaceable text and binds each control once across re-renders", () => {
  const element = mount();
  element.messages = {
    label: "Szene messen",
    addPoint: "Punkt hinzufügen",
    needsPoints: (required) => `Mindestens ${required} Punkte hinzufügen.`,
  };
  element.setAttribute("label", "Messung");
  element.setAttribute("label", "Messung 3D");
  expect(shadowPart(element, "scene-measurement").getAttribute("aria-label")).toBe("Messung 3D");
  expect(shadowPart(element, "add-point").textContent).toBe("Punkt hinzufügen");
  typePoint(element, HARBOUR);
  expect(element.positions).toHaveLength(1);
  expect(shadowPart(element, "result").textContent).toBe("Mindestens 2 Punkte hinzufügen.");
  shadowPart<HTMLButtonElement>(element, "remove-last").click();
  expect(element.positions).toEqual([]);
});

it("<honua-scene-measurement>: refuses an area for a ring that crosses itself or goes round a pole", () => {
  const element = mount({ mode: "area" });
  const seen = changes(element);
  element.positions = [
    { longitude: 0, latitude: 0 },
    { longitude: 1, latitude: 1 },
    { longitude: 1, latitude: 0 },
    { longitude: 0, latitude: 1 },
  ];
  expect(element.measurement).toBeUndefined();
  expect(seen.at(-1)).toMatchObject({ areaProblem: "self-intersecting" });
  expect(shadowPart(element, "result").textContent).toBe("The outline crosses itself, so it has no single area.");
  element.positions = [0, 120, -120].map((longitude) => ({ longitude, latitude: 89 }));
  expect(element.areaProblem).toBe("encloses-pole");
  expect(shadowPart(element, "result").textContent).toBe(
    "The outline goes round a pole, so its area cannot be measured here.",
  );
  element.mode = "distance";
  expect(element.measurement?.lengthMeters).toBeGreaterThan(0);
});

it("<honua-scene-measurement>: a superseded drawing never touches the viewer", async () => {
  const element = mount();
  const first = fakeSceneViewer();
  element.viewer = first;
  element.positions = [HARBOUR, PIER];
  const second = fakeSceneViewer();
  element.viewer = second;
  element.positions = [HARBOUR, TOWER];
  element.remove();
  await settleDrawing();
  expect(first.entities.add).not.toHaveBeenCalled();
  expect(second.entities.add).not.toHaveBeenCalled();
});

it("<honua-scene-measurement>: keeps typed input but no view-centre pick on a viewer without a globe", () => {
  const element = mount();
  const { globe: _globe, ...sceneWithoutGlobe } = fakeSceneViewer().scene;
  element.viewer = { ...fakeSceneViewer(), scene: sceneWithoutGlobe };
  expect(shadowPart<HTMLButtonElement>(element, "view-centre").disabled).toBe(true);
  expect(element.addViewCentre()).toBeUndefined();
  typePoint(element, HARBOUR);
  expect(element.positions).toEqual([HARBOUR]);
});

it("<honua-scene-measurement>: refuses a malformed height instead of treating it as missing", () => {
  const element = mount();
  const height = shadowPart<HTMLInputElement>(element, "point-height");
  Object.defineProperty(height, "validity", { value: { badInput: true } });
  shadowPart<HTMLInputElement>(element, "longitude").value = "-157.858";
  shadowPart<HTMLInputElement>(element, "latitude").value = "21.307";
  shadowPart<HTMLFormElement>(element, "point-form").requestSubmit();
  expect(element.positions).toEqual([]);
  expect(shadowPart(element, "error").textContent).toBe("Enter the height as a number of metres, or leave it empty.");
  expect(element.shadowRoot?.activeElement).toBe(height);
});

it("<honua-scene-measurement>: moves focus to the first field when clearing disables the focused button", () => {
  const element = mount();
  element.positions = [HARBOUR];
  const clear = shadowPart<HTMLButtonElement>(element, "clear");
  clear.focus();
  clear.click();
  expect(clear.disabled).toBe(true);
  expect(element.shadowRoot?.activeElement).toBe(shadowPart(element, "longitude"));
});

it("<honua-scene-measurement>: a change queued while the overlay is being added discards that overlay", async () => {
  const element = mount();
  const seen = changes(element);
  const viewer = fakeSceneViewer();
  const add = viewer.entities.add;
  let queued = false;
  viewer.entities.add = (entity: unknown) => {
    if (!queued) queueMicrotask(() => element.clear());
    queued = true;
    return add(entity);
  };
  element.viewer = viewer;
  element.positions = [HARBOUR, PIER];
  await settleDrawing();
  expect(element.positions).toEqual([]);
  expect(viewer.drawn.size).toBe(0);
  expect(seen.some((change) => change.measurement !== undefined)).toBe(false);
});
