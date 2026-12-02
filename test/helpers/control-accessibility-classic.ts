/**
 * Accessibility fixture mounts for the 4 classic GIS controls:
 * `<honua-overview-map>`, `<honua-zoom-slider>`, `<honua-box-select>`,
 * and `<honua-split-map>`.
 */

import { append, settle } from "./control-accessibility-data.js";
import type { ControlState } from "./control-accessibility-states.js";

type Mount = (host: HTMLElement) => Promise<HTMLElement>;
type ControlElement = HTMLElement & Record<string, unknown>;

function overviewMapFixture(state: ControlState): Mount {
  return async (host) => {
    const el = append<ControlElement>(host, "honua-overview-map", { label: "Overview map" });
    if (state === "empty") return el;
    let center: [number, number] = [-157.86, 21.3];
    el.map = {
      getBounds: () => ({ getWest: () => -158.1, getSouth: () => 21.1, getEast: () => -157.6, getNorth: () => 21.5 }),
      getCenter: () => ({ lng: center[0], lat: center[1] }),
      getZoom: () => 11,
      jumpTo: ({ center: next }: { center: [number, number] }) => {
        center = next;
      },
      on: () => undefined,
      off: () => undefined,
    };
    if (state === "open") el.setAttribute("collapsed", "");
    await settle();
    return el;
  };
}

function zoomSliderFixture(state: ControlState): Mount {
  return async (host) => {
    const attrs: Record<string, string> = {
      label: "Zoom level",
      min: "0",
      max: "20",
      step: "1",
      value: state === "open" ? "14" : "10",
      ...(state === "open" ? { orientation: "horizontal" } : {}),
    };
    const el = append<ControlElement>(host, "honua-zoom-slider", attrs);
    if (state !== "empty") {
      let zoom = state === "open" ? 14 : 10;
      el.map = {
        getZoom: () => zoom,
        getMinZoom: () => 0,
        getMaxZoom: () => 20,
        setZoom: (next: number) => {
          zoom = next;
        },
        on: () => undefined,
        off: () => undefined,
      };
    }
    await settle();
    return el;
  };
}

function boxSelectFixture(state: ControlState): Mount {
  return async (host) => {
    const container = append<HTMLDivElement>(host, "div");
    const el = append<ControlElement>(host, "honua-box-select", { label: "Box select" });
    if (state === "empty") return el;
    el.map = {
      getContainer: () => container,
      unproject: ([x, y]: [number, number]) => ({ lng: -158 + x * 0.01, lat: 22 - y * 0.01 }),
      queryRenderedFeatures: () => [],
      fitBounds: () => undefined,
    };
    if (state === "open") el.shadowRoot?.querySelector<HTMLButtonElement>("[data-box-toggle]")?.click();
    await settle();
    return el;
  };
}

function splitMapStub(zoom: number) {
  let current = { center: [-157.86, 21.3] as [number, number], zoom };
  return {
    getCenter: () => ({ lng: current.center[0], lat: current.center[1] }),
    getZoom: () => current.zoom,
    getBearing: () => 0,
    getPitch: () => 0,
    jumpTo: (patch: { center?: [number, number]; zoom?: number }) => {
      current = { center: patch.center ?? current.center, zoom: patch.zoom ?? current.zoom };
    },
    on: () => undefined,
    off: () => undefined,
  };
}

function splitMapFixture(state: ControlState): Mount {
  return async (host) => {
    const el = append<ControlElement>(host, "honua-split-map", {
      label: "Split comparison",
      "primary-label": "Baseline",
      "secondary-label": "Current",
      ...(state === "open" ? { sync: "off" } : {}),
    });
    if (state !== "empty") {
      (el as unknown as { connect(a: unknown, b: unknown): void }).connect(splitMapStub(12), splitMapStub(12));
    }
    await settle();
    return el;
  };
}

export const CLASSIC_SCANNED_CONTROLS: Readonly<Record<string, (state: ControlState) => Mount>> = {
  "web-components.overview-map": overviewMapFixture,
  "web-components.zoom-slider": zoomSliderFixture,
  "web-components.box-select": boxSelectFixture,
  "web-components.split-map": splitMapFixture,
};

const NO_ERROR_REASON =
  "has no failure state: it renders its connected map state or its idle/empty state when no map is attached.";

export const CLASSIC_STATES_WITHOUT_A_FIXTURE: Readonly<Record<string, { error: string }>> = {
  "web-components.overview-map": { error: `The overview map ${NO_ERROR_REASON}` },
  "web-components.zoom-slider": { error: `The zoom slider ${NO_ERROR_REASON}` },
  "web-components.box-select": { error: `The box select control ${NO_ERROR_REASON}` },
  "web-components.split-map": { error: `The split map control ${NO_ERROR_REASON}` },
};
