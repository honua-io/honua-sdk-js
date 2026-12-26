// @vitest-environment jsdom
import { createHonua } from "@honua/sdk";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { HonuaExplorationElement } from "../src/elements/exploration.js";
import { defineHonuaElements } from "../src/elements/register.js";
import { HONUA_THEME_CSS } from "../src/theme.js";

beforeEach(() => {
  defineHonuaElements();
  document.body.innerHTML = "";
});

afterEach(() => {
  document.body.innerHTML = "";
});

it("uses a caller-supplied signed-in client without disposing it on disconnect", async () => {
  const fetch = vi.fn(async () =>
    Response.json({
      type: "FeatureCollection",
      features: [
        { type: "Feature", id: 1, geometry: { type: "Point", coordinates: [0, 0] }, properties: { ok: true } },
      ],
    }),
  );
  const client = createHonua({ baseUrl: "https://auth.example", apiKey: "top-secret", fetch });
  const disposeSpy = vi.spyOn(client, "dispose");
  const el = document.createElement("honua-exploration") as HonuaExplorationElement;
  el.setAttribute("source", "parcels/0");
  el.client = client;
  document.body.appendChild(el);
  await vi.waitFor(() => {
    expect(el.context.getSnapshot().features).toHaveLength(1);
  });
  expect(new Headers((fetch.mock.calls[0]?.[1] as RequestInit | undefined)?.headers).get("X-API-Key")).toBe(
    "top-secret",
  );
  el.remove();
  expect(disposeSpy).not.toHaveBeenCalled();
  await client.dispose();
});

it("keeps the feature inspection drawer non-blocking with complementary role and non-intercepting backdrop", async () => {
  expect(HONUA_THEME_CSS).toContain(".honua-drawer-backdrop.is-open{opacity:0;pointer-events:none}");
  const el = document.createElement("honua-exploration") as HonuaExplorationElement;
  const drawer = document.createElement("honua-feature-inspection");
  el.appendChild(drawer);
  document.body.appendChild(el);
  el.context.setFeatures([
    { type: "Feature", id: 1, geometry: { type: "Point", coordinates: [0, 0] }, properties: { name: "Oak" } },
  ]);
  el.context.selectFeature(el.context.getSnapshot().features[0], { openDrawer: true });
  await vi.waitFor(() => {
    const aside = drawer.querySelector("aside.honua-drawer");
    expect(aside?.getAttribute("role")).toBe("complementary");
    expect(aside?.classList.contains("is-open")).toBe(true);
  });
});
