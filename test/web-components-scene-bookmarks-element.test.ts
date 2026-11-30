// @vitest-environment jsdom

import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { type SceneStore, createSceneStore } from "../src/scene-workspace/index.js";
import {
  type HonuaSceneBookmarksChangeDetail,
  type HonuaSceneBookmarksElement,
  defineHonuaWebComponents,
  sceneBookmarkId,
} from "../src/web-components/index.js";
import { shadowPart } from "./helpers/scene-analysis-fixtures.js";

const HARBOUR_VIEW = { longitude: -157.858, latitude: 21.307, height: 1200, heading: 30, pitch: -45, roll: 2 };
const RIDGE_VIEW = { longitude: -157.8, latitude: 21.33, height: 4000, heading: 270, pitch: -20, roll: 0 };
const DUSK = { currentTime: "2026-06-21T05:30:00Z", startTime: "2026-06-21T00:00:00Z", speed: 60 };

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

function harbourStore(): SceneStore {
  return createSceneStore({ camera: HARBOUR_VIEW, timeline: DUSK });
}

function mount(store?: SceneStore): HonuaSceneBookmarksElement {
  const element = document.createElement("honua-scene-bookmarks");
  element.setAttribute("projection", "EPSG:4978");
  element.setAttribute("vertical-datum", "ellipsoidal-wgs84");
  document.body.append(element);
  if (store) element.store = store;
  return element;
}

function changes(element: HTMLElement): HonuaSceneBookmarksChangeDetail[] {
  const seen: HonuaSceneBookmarksChangeDetail[] = [];
  element.addEventListener("honua-scene-bookmarks-change", (event) => seen.push(event.detail));
  return seen;
}

function saveFromKeyboard(element: HTMLElement, name: string): void {
  shadowPart<HTMLInputElement>(element, "name").value = name;
  shadowPart<HTMLFormElement>(element, "save-form").requestSubmit();
}

function listButtons(element: HTMLElement): HTMLButtonElement[] {
  return [...shadowPart(element, "list").querySelectorAll("button")];
}

it("<honua-scene-bookmarks>: saves the camera pose, projection, vertical datum and scene time", () => {
  const element = mount(harbourStore());
  const seen = changes(element);
  saveFromKeyboard(element, "Harbour at dusk");
  expect(element.bookmarks).toEqual([
    {
      id: "harbour-at-dusk",
      label: "Harbour at dusk",
      camera: HARBOUR_VIEW,
      projection: "EPSG:4978",
      verticalDatum: "ellipsoidal-wgs84",
      time: DUSK,
    },
  ]);
  expect(seen.at(-1)).toMatchObject({ action: "save", bookmark: { id: "harbour-at-dusk" } });
  expect(shadowPart(element, "status").textContent).toBe("Saved Harbour at dusk.");
  expect(listButtons(element).map((button) => button.textContent)).toEqual([
    "Go to Harbour at dusk",
    "Remove Harbour at dusk",
  ]);
  expect(shadowPart(element, "list").textContent).toContain("heading 30° · pitch -45° · roll 2°");
});

it("<honua-scene-bookmarks>: restores camera and scene time together through the store", () => {
  const store = harbourStore();
  const element = mount(store);
  element.saveView("Harbour at dusk");
  store.dispatch({ kind: "set-camera", camera: RIDGE_VIEW });
  store.dispatch({ kind: "set-timeline", timeline: { currentTime: "2026-06-21T20:00:00Z" } });
  listButtons(element)[0]?.click();
  expect(store.state.camera).toEqual(HARBOUR_VIEW);
  expect(store.state.timeline).toEqual(DUSK);
  expect(store.state.history.at(-1)).toMatchObject({ intentKind: "apply-bookmark", label: "Restored Harbour at dusk" });
  expect(shadowPart(element, "status").textContent).toBe("Restored Harbour at dusk.");
});

it("<honua-scene-bookmarks>: exports and imports bookmarks without losing any field", () => {
  const source = mount(harbourStore());
  source.saveView("Harbour at dusk");
  const exported = source.exportBookmarks();
  const target = mount();
  const seen = changes(target);
  expect(target.importBookmarks(exported)).toEqual(source.bookmarks);
  expect(target.bookmarks).toEqual(source.bookmarks);
  expect(seen.at(-1)).toMatchObject({ action: "import" });
  expect(shadowPart(target, "status").textContent).toBe("Imported 1 saved views.");
  expect(() => target.importBookmarks('[{"id":"x","label":"X","camera":{"longitude":0}}]')).toThrow(/finite/);
  expect(() => target.importBookmarks('{"id":"x"}')).toThrow(TypeError);
  expect(target.bookmarks).toEqual(source.bookmarks);
});

it("<honua-scene-bookmarks>: refuses to save without a name, a store or a camera, with an alert", () => {
  const element = mount();
  expect(element.saveView("Harbour")).toBeUndefined();
  expect(shadowPart(element, "error").textContent).toBe("Attach a scene store first.");
  expect(shadowPart(element, "error").getAttribute("role")).toBe("alert");
  element.store = createSceneStore();
  expect(element.saveView("Harbour")).toBeUndefined();
  expect(shadowPart(element, "error").textContent).toBe("The scene has no camera position yet.");
  saveFromKeyboard(element, "  ");
  expect(shadowPart(element, "error").textContent).toBe("Name the view before saving it.");
  expect(element.bookmarks).toEqual([]);
  expect(shadowPart(element, "list").textContent).toBe("No saved views yet.");
});

it("<honua-scene-bookmarks>: lists the scene's own viewpoints and removes a view, returning focus to the name", () => {
  const discovered = { id: "overview", label: "Overview", camera: RIDGE_VIEW };
  const element = mount(createSceneStore({ camera: HARBOUR_VIEW, bookmarks: { overview: discovered } }));
  element.saveView("Harbour");
  expect(element.bookmarks.map((bookmark) => bookmark.id)).toEqual(["overview", "harbour"]);
  const remove = listButtons(element)[1];
  remove?.focus();
  remove?.click();
  expect(element.bookmarks.map((bookmark) => bookmark.id)).toEqual(["harbour"]);
  expect(element.shadowRoot?.activeElement).toBe(shadowPart(element, "name"));
  expect(shadowPart(element, "status").textContent).toBe("Removed Overview.");
});

it("<honua-scene-bookmarks>: binds each control once across re-renders and renders replaceable text", () => {
  const element = mount(harbourStore());
  const seen = changes(element);
  element.messages = { save: "Ansicht speichern", goTo: (label) => `Gehe zu ${label}` };
  element.setAttribute("label", "Lesezeichen");
  element.setAttribute("label", "Szenen-Lesezeichen");
  saveFromKeyboard(element, "Hafen");
  expect(seen.filter((change) => change.action === "save")).toHaveLength(1);
  expect(shadowPart(element, "save").textContent).toBe("Ansicht speichern");
  expect(listButtons(element)[0]?.textContent).toBe("Gehe zu Hafen");
  expect(shadowPart(element, "scene-bookmarks").getAttribute("aria-label")).toBe("Szenen-Lesezeichen");
});

it("sceneBookmarkId: slugs a label and keeps ids unique", () => {
  expect(sceneBookmarkId("  Harbour — at Dusk!  ", new Set())).toBe("harbour-at-dusk");
  expect(sceneBookmarkId("Harbour", new Set(["harbour", "harbour-2"]))).toBe("harbour-3");
  expect(sceneBookmarkId("ʻĀina Haina", new Set())).toBe("ʻāina-haina");
  expect(sceneBookmarkId("—", new Set())).toBe("view");
});

it("<honua-scene-bookmarks>: refuses duplicate ids and times a scene clock cannot take, leaving the list as it was", () => {
  const element = mount(harbourStore());
  element.saveView("Harbour");
  const before = element.bookmarks;
  const view = { label: "Ridge", camera: RIDGE_VIEW };
  expect(() =>
    element.importBookmarks(
      JSON.stringify([
        { id: "ridge", ...view },
        { id: "ridge", ...view },
      ]),
    ),
  ).toThrow(/appears more than once/);
  expect(() => {
    element.bookmarks = [...before, { ...before[0]!, label: "Copy" }];
  }).toThrow(RangeError);
  const badTime = { id: "ridge", ...view, time: { currentTime: "dusk" } };
  expect(() => element.importBookmarks(JSON.stringify([badTime]))).toThrow(/ISO 8601/);
  const backwards = {
    id: "ridge",
    ...view,
    time: { startTime: "2026-06-22T00:00:00Z", endTime: "2026-06-21T00:00:00Z" },
  };
  expect(() => element.importBookmarks(JSON.stringify([backwards]))).toThrow(/before time.endTime/);
  expect(element.bookmarks).toBe(before);
});

it("<honua-scene-bookmarks>: renders each view's summary through the replaceable message", () => {
  const element = mount(harbourStore());
  element.messages = { summary: (bookmark) => `Ansicht ${bookmark.label} in ${bookmark.camera.height} m Höhe` };
  element.saveView("Hafen");
  expect(shadowPart(element, "list").textContent).toContain("Ansicht Hafen in 1200 m Höhe");
});
