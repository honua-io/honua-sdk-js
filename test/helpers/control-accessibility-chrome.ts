/**
 * Accessibility fixture mounts for the map chrome (zoom, home, scale bar,
 * compass, fullscreen, attribution) and the widget shells (feature pager,
 * attachments, scale range, directions), each wired to a plain view object.
 */

import { append, settle } from "./control-accessibility-data.js";
import type { ControlState } from "./control-accessibility-states.js";

type Mount = (host: HTMLElement) => Promise<HTMLElement>;
type Shell = HTMLElement & Record<string, unknown>;

function view() {
  return { zoom: 12, rotation: 30, center: [-157.86, 21.3], goTo: async () => undefined };
}

/** A control given `properties` in its default state and nothing in its empty state. */
function assigned(
  tag: string,
  label: string,
  properties: () => Record<string, unknown>,
): (state: ControlState) => Mount {
  return (state) => async (host) => {
    const control = append<Shell>(host, tag, { label });
    if (state === "default") Object.assign(control, properties());
    await settle();
    return control;
  };
}

export const zoom = assigned("honua-zoom", "Zoom", () => ({ view: view() }));

export const home = assigned("honua-home", "Home", () => ({
  view: view(),
  viewpoint: { center: [-157.86, 21.3], zoom: 10 },
}));

export const scaleBar = assigned("honua-scale-bar", "Scale", () => ({ view: view() }));

export const compass = assigned("honua-compass", "Reset north", () => ({ view: view() }));

export const fullscreen = assigned("honua-fullscreen", "Fullscreen", () => ({ view: view() }));

export const attribution = assigned("honua-attribution", "Attribution", () => ({
  attributions: ["City survey", "Open data portal"],
}));

export const featurePager = assigned("honua-feature-pager", "Selected parcels", () => ({
  features: [
    { title: "Lot 1", attributes: { zone: "R1" } },
    { title: "Lot 2", attributes: { zone: "C2" } },
  ],
}));

export const attachments = assigned("honua-attachments", "Attachments", () => ({
  names: ["site-plan.pdf", "photo.jpg"],
}));

export const scaleRange = assigned("honua-scale-range", "Visible scale range", () => ({
  layer: { minScale: 50_000, maxScale: 1_000 },
}));

export const directions = assigned("honua-directions", "Directions", () => ({
  route: {
    summary: "1.2 km, 4 minutes",
    steps: [{ text: "Head north on King Street" }, { text: "Turn right onto Punchbowl Street" }],
  },
}));

const SHELL_REASON =
  "has no panel to open and no failure state: it renders the view or data the host assigns, or its empty state without them.";

/** The chrome and shell controls render only a populated and an empty state. */
export const CHROME_STATES_WITHOUT_A_FIXTURE: Readonly<Record<string, { open: string; error: string }>> =
  Object.fromEntries(
    [
      ["web-components.zoom", "The zoom control"],
      ["web-components.home", "The home control"],
      ["web-components.scale-bar", "The scale bar"],
      ["web-components.compass", "The compass"],
      ["web-components.fullscreen", "The fullscreen control"],
      ["web-components.attribution", "The attribution control"],
      ["web-components.feature-pager", "The feature pager"],
      ["web-components.attachments", "The attachments list"],
      ["web-components.scale-range", "The scale range control"],
      ["web-components.directions", "The directions list"],
    ].map(([id, name]) => [id, { open: `${name} ${SHELL_REASON}`, error: `${name} ${SHELL_REASON}` }]),
  );
