import type * as maplibregl from "maplibre-gl";

export interface MapErrorStatusOptions {
  readonly statusElement?: HTMLElement | null;
  readonly onError?: (message: string) => void;
}

function formatMapError(event: { readonly error?: unknown }): string {
  const err = event.error;
  if (err instanceof Error && err.message.trim().length > 0) return err.message;
  if (typeof err === "string" && err.trim().length > 0) return err;
  return "Map rendering error";
}

function ensureErrorBanner(container: HTMLElement): HTMLElement {
  const existing = container.querySelector<HTMLElement>("[data-honua-map-error-banner]");
  if (existing) return existing;
  const banner = document.createElement("div");
  banner.setAttribute("role", "status");
  banner.setAttribute("aria-live", "polite");
  banner.dataset.honuaMapErrorBanner = "true";
  banner.hidden = true;
  banner.style.cssText =
    "position:absolute;left:12px;top:12px;z-index:5;padding:6px 10px;border-radius:6px;background:Canvas;color:CanvasText;border:1px solid currentColor;font:12px system-ui;max-width:calc(100% - 80px);";
  container.append(banner);
  return banner;
}

/** Surface MapLibre `error` events to an accessible `[role="status"]` banner without clobbering attribution. */
export function attachMapErrorStatus(map: maplibregl.Map, options: MapErrorStatusOptions = {}): () => void {
  const createdBanner = options.statusElement ? undefined : ensureErrorBanner(map.getContainer());
  const handler = (event: { readonly error?: unknown }): void => {
    const message = formatMapError(event);
    const target = options.statusElement ?? createdBanner;
    if (target) {
      target.textContent = `Map degraded: ${message}`;
      target.dataset.mapError = message;
      target.hidden = false;
    }
    options.onError?.(message);
  };

  map.on("error", handler);
  return () => {
    map.off("error", handler);
    createdBanner?.remove();
  };
}
