import { registerHonuaSource } from "@honua/ui";
import { MAUI_CONTEXT_LAYERS, MAUI_PARCEL_FEATURES } from "./data.js";

// Register the deterministic Maui County parcel dataset before <honua-exploration> hydrates
registerHonuaSource("maui-parcels", {
  id: "maui-parcels",
  features: MAUI_PARCEL_FEATURES,
  layers: MAUI_CONTEXT_LAYERS,
  colorField: "zone",
});

// Wire compact light/dark theme toggle in the top bar
const toggleBtn = document.querySelector<HTMLButtonElement>("[data-theme-toggle]");
const exploration = document.querySelector("honua-exploration");
const mapEl = document.querySelector("honua-map");
toggleBtn?.addEventListener("click", () => {
  const next = exploration?.getAttribute("theme") === "dark" ? "light" : "dark";
  exploration?.setAttribute("theme", next);
  mapEl?.setAttribute("basemap", next);
  document.documentElement.setAttribute("data-honua-theme", next);
  toggleBtn.textContent = next === "dark" ? "Light mode" : "Dark mode";
});
