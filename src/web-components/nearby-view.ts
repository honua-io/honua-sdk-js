/** Markup and text of `<honua-nearby>`. */

import { escapeHtml } from "../controls/element-utils.js";
import { HOST_TEXT_TOKEN } from "../controls/theme-tokens.js";
import type { TravelTimeAreasUnavailable } from "../routing/isochrone.js";
import { renderCspSafeShadowHtml } from "./csp-styles.js";
import type { HonuaNearbyLayerResult, HonuaNearbyResult } from "./nearby-search.js";
import { localeNumberFormat } from "./number-format.js";

export type HonuaNearbyStatus = "idle" | "searching" | "ready" | "error";

/** Replaceable user-visible text. */
export interface HonuaNearbyMessages {
  readonly label?: string;
  readonly idle?: string;
  readonly searching?: string;
  readonly distanceOnly?: string;
  /** Ready text with routing, ranked by travel time. */
  readonly rankedByTravelTime?: string;
  /** Ready text with routing, ranked by straight-line distance. */
  readonly rankedByDistance?: string;
  /** Shown under a layer ranked by straight-line distance because its travel times could not be found. */
  readonly travelTimeFallback?: (layerTitle: string) => string;
  /** Appended to a result the routing provider found no route to. */
  readonly noRoute?: string;
  /** Shown when travel-time areas were asked for but the routing provider does not offer them. */
  readonly travelTimeAreasUnsupported?: string;
  /** Shown when the server's license or entitlement does not include travel-time areas. */
  readonly travelTimeAreasNotEntitled?: string;
  /** Shown when the server has no road network to compute travel-time areas over. */
  readonly travelTimeAreasNoNetwork?: string;
  /** Shown when the routing service is busy; `retryAfterSeconds` is present when the server said when to retry. */
  readonly travelTimeAreasBusy?: (retryAfterSeconds: number | undefined) => string;
  /** Shown for limits, in minutes, within which too little of the road network is reachable to draw an area. */
  readonly travelTimeAreasUnreachable?: (minutes: readonly number[]) => string;
  /** Shown when the travel-time area request failed; a refused request carries its reason as the message. */
  readonly travelTimeAreasError?: (error: unknown) => string;
  readonly empty?: string;
  readonly error?: (error: unknown) => string;
  readonly layerError?: (layerTitle: string) => string;
  readonly distance?: (meters: number) => string;
  readonly travelTime?: (seconds: number) => string;
}

/** How results are worded: caller messages and the `locale` attribute. */
export interface NearbyWording {
  readonly messages: HonuaNearbyMessages;
  readonly locale: string | null;
}

export interface NearbyView extends NearbyWording {
  readonly label: string;
  readonly status: HonuaNearbyStatus;
  readonly results: readonly HonuaNearbyLayerResult[];
  readonly error: unknown;
  /** True when a routing provider adds travel times. */
  readonly routed: boolean;
  readonly travelTimeAreas: NearbyTravelTimeAreasView;
}

/** What happened to the travel-time areas the panel asked for. */
export interface NearbyTravelTimeAreasView {
  readonly unavailable?: TravelTimeAreasUnavailable;
  readonly unreachable?: readonly number[];
  readonly error?: unknown;
}

const METERS_PER_KILOMETER = 1000;
const SECONDS_PER_MINUTE = 60;

const STYLES = `
:host { display: block; ${HOST_TEXT_TOKEN} }
section { display: grid; gap: 0.5rem; }
h3, h4, p { margin: 0; }
ol { margin: 0; padding-inline-start: 1.25rem; }
button { font: inherit; text-align: start; }
`;

/** Render the panel; `onSelect` receives the result behind a clicked button. */
export function renderNearbyPanel(
  root: ShadowRoot,
  view: NearbyView,
  onSelect: (result: HonuaNearbyResult) => void,
): void {
  const role = view.status === "error" ? "alert" : "status";
  const statusLine = `<p part="status" role="${role}" aria-live="polite">${escapeHtml(statusText(view))}</p>`;
  renderCspSafeShadowHtml(
    root,
    `<style>${STYLES}</style><section part="nearby" aria-label="${escapeHtml(view.label)}" aria-busy="${String(
      view.status === "searching",
    )}" data-status="${view.status}"><h3 part="label">${escapeHtml(view.label)}</h3>${statusLine}${travelTimeAreasLine(view)}${layerLists(view)}</section>`,
  );
  root.querySelectorAll<HTMLButtonElement>("button[data-result]").forEach((button) => {
    button.addEventListener("click", () => {
      const [layerIndex, resultIndex] = (button.dataset.result ?? "").split(":").map(Number);
      const result = view.results[layerIndex ?? -1]?.results[resultIndex ?? -1];
      if (result) onSelect(result);
    });
  });
}

function statusText(view: NearbyView): string {
  const { messages } = view;
  switch (view.status) {
    case "idle":
      return messages.idle ?? "Choose a place to see what is nearby.";
    case "searching":
      return messages.searching ?? "Searching nearby…";
    case "error":
      return messages.error?.(view.error) ?? "Nearby features could not be found.";
    case "ready":
      return readyText(view);
  }
}

function readyText(view: NearbyView): string {
  if (view.results.every((layer) => layer.results.length === 0 && layer.error === undefined)) {
    return view.messages.empty ?? "Nothing was found nearby.";
  }
  if (!view.routed) return view.messages.distanceOnly ?? "Straight-line distances; no routing provider is configured.";
  return view.results.some((layer) => layer.rankedBy === "travel-time")
    ? (view.messages.rankedByTravelTime ?? "Ranked by travel time; distances are straight-line.")
    : (view.messages.rankedByDistance ?? "Ranked by straight-line distance; times are travel time.");
}

function travelTimeAreasLine(view: NearbyView): string {
  if (view.status !== "ready") return "";
  const text = travelTimeAreasText(view.travelTimeAreas, view);
  return text === undefined ? "" : `<p part="travel-time-areas" role="status">${escapeHtml(text)}</p>`;
}

function travelTimeAreasText(areas: NearbyTravelTimeAreasView, wording: NearbyWording): string | undefined {
  const { messages } = wording;
  if (areas.unavailable) return unavailableText(areas.unavailable, messages);
  if (areas.error !== undefined)
    return (
      messages.travelTimeAreasError?.(areas.error) ??
      (areas.error instanceof RangeError ? areas.error.message : "Travel-time areas could not be computed.")
    );
  if (!areas.unreachable) return undefined;
  return (
    messages.travelTimeAreasUnreachable?.(areas.unreachable) ??
    `Too little of the road network is reachable within ${areas.unreachable
      .map((minutes) => formatMinutes(minutes, wording))
      .join(", ")} to draw an area.`
  );
}

function unavailableText(unavailable: TravelTimeAreasUnavailable, messages: HonuaNearbyMessages): string {
  switch (unavailable.status) {
    case "unsupported":
      return messages.travelTimeAreasUnsupported ?? "Travel-time areas are not available from this routing provider.";
    case "not-entitled":
      return messages.travelTimeAreasNotEntitled ?? "This server's license does not include travel-time areas.";
    case "no-network":
      return messages.travelTimeAreasNoNetwork ?? "This server has no road network to compute travel-time areas.";
    case "busy":
      return (
        messages.travelTimeAreasBusy?.(unavailable.retryAfterSeconds) ??
        (unavailable.retryAfterSeconds === undefined
          ? "The routing service is busy; try again shortly."
          : `The routing service is busy; try again in ${unavailable.retryAfterSeconds} ${
              unavailable.retryAfterSeconds === 1 ? "second" : "seconds"
            }.`)
      );
  }
}

function layerLists(view: NearbyView): string {
  if (view.status !== "ready") return "";
  return view.results.map((layer, layerIndex) => layerList(layer, layerIndex, view)).join("");
}

function layerList(layer: HonuaNearbyLayerResult, layerIndex: number, wording: NearbyWording): string {
  const heading = `<h4 part="layer-title">${escapeHtml(layer.title)}</h4>`;
  if (layer.error !== undefined) {
    const text = wording.messages.layerError?.(layer.title) ?? `${layer.title} could not be searched.`;
    return `${heading}<p part="layer-error" role="alert">${escapeHtml(text)}</p>`;
  }
  const fallback =
    layer.travelTimeError === undefined
      ? ""
      : `<p part="layer-fallback">${escapeHtml(
          wording.messages.travelTimeFallback?.(layer.title) ??
            `Travel times for ${layer.title} are unavailable, so it is ranked by straight-line distance.`,
        )}</p>`;
  const items = layer.results
    .map(
      (result, resultIndex) =>
        `<li><button type="button" part="result" data-result="${layerIndex}:${resultIndex}">${escapeHtml(
          nearbyResultLabel(result, wording),
        )}</button></li>`,
    )
    .join("");
  return `${heading}${fallback}<ol part="results">${items}</ol>`;
}

/** "Title · distance · travel time" for one result. */
export function nearbyResultLabel(result: HonuaNearbyResult, wording: NearbyWording): string {
  const parts = [result.title, formatDistance(result.distanceMeters, wording)];
  if (result.route) parts.push(formatTravelTime(result.route.durationSeconds, wording));
  if (result.unreachable) parts.push(wording.messages.noRoute ?? "no route");
  return parts.join(" · ");
}

function formatDistance(meters: number, { messages, locale }: NearbyWording): string {
  if (messages.distance) return messages.distance(meters);
  return meters < METERS_PER_KILOMETER
    ? localeNumberFormat(locale, { style: "unit", unit: "meter", maximumFractionDigits: 0 }).format(meters)
    : localeNumberFormat(locale, { style: "unit", unit: "kilometer", maximumFractionDigits: 1 }).format(
        meters / METERS_PER_KILOMETER,
      );
}

function formatTravelTime(seconds: number, wording: NearbyWording): string {
  if (wording.messages.travelTime) return wording.messages.travelTime(seconds);
  return formatMinutes(Math.max(1, Math.round(seconds / SECONDS_PER_MINUTE)), wording);
}

function formatMinutes(minutes: number, { locale }: NearbyWording): string {
  return localeNumberFormat(locale, { style: "unit", unit: "minute", maximumFractionDigits: 1 }).format(minutes);
}
