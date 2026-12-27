// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type HonuaExplorationElement, defineHonuaElements } from "../src/index.js";

defineHonuaElements();

describe("honua-feature-inspection closed drawer inertness", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
  });

  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("marks closed inspection drawer inert and restores interactivity when open", async () => {
    const el = document.createElement("honua-exploration") as HonuaExplorationElement;
    const drawer = document.createElement("honua-feature-inspection");
    el.appendChild(drawer);
    document.body.appendChild(el);
    el.context.setFeatures([
      { type: "Feature", id: 1, geometry: { type: "Point", coordinates: [0, 0] }, properties: { name: "Oak" } },
    ]);

    const getAside = () => drawer.querySelector("aside.honua-drawer");
    await Promise.resolve();
    expect(getAside()?.getAttribute("aria-hidden")).toBe("true");
    expect(getAside()?.hasAttribute("inert")).toBe(true);

    el.context.selectFeature(el.context.getSnapshot().features[0], { openDrawer: true });
    await Promise.resolve();
    expect(getAside()?.getAttribute("role")).toBe("complementary");
    expect(getAside()?.getAttribute("aria-hidden")).toBe("false");
    expect(getAside()?.hasAttribute("inert")).toBe(false);

    el.context.closeDrawer();
    await Promise.resolve();
    expect(getAside()?.getAttribute("aria-hidden")).toBe("true");
    expect(getAside()?.hasAttribute("inert")).toBe(true);
  });
});
