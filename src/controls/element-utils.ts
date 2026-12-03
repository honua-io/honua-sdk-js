/**
 * Internal helpers shared by the controls-entry custom elements.
 *
 * Controls never import `maplibre-gl` or the SDK core, and they must load
 * safely under Node (no DOM): `globalDom` exposes the optional browser
 * globals, and `HTMLElementBase` substitutes an empty class when
 * `HTMLElement` is unavailable so element classes can still be unit-tested
 * headlessly.
 *
 * The map-wiring helpers implement the `for="<honua-map id>"` idiom shared by
 * every control: resolve the map from a sibling element exposing a `.map`
 * property, and listen for the `honua-map-ready` event (matching the
 * `web-components` entry).
 *
 * @module
 */

import { escapeAttribute, escapeHtml } from "../core/html-escape.js";

export { escapeAttribute, escapeHtml };

export const globalDom = globalThis as typeof globalThis & {
  HTMLElement?: typeof HTMLElement;
  CustomEvent?: typeof CustomEvent;
  customElements?: CustomElementRegistry;
  getComputedStyle?: typeof getComputedStyle;
  CSSStyleSheet?: typeof CSSStyleSheet;
  matchMedia?: typeof matchMedia;
};

export const HTMLElementBase: typeof HTMLElement = globalDom.HTMLElement ?? (class {} as unknown as typeof HTMLElement);

/**
 * Minimal element surface required by the wiring helpers. Real elements
 * always satisfy it; headless test stubs only need `getAttribute`.
 */
export interface HostElementLike {
  getAttribute?(name: string): string | null;
  getRootNode?(): Node;
}

/** Event target used for `honua-map-ready` listening: the element's root (document or shadow root), falling back to `document`. */
export function rootEventTarget(element: HostElementLike): EventTarget | undefined {
  const root = element.getRootNode?.();
  if (root && "addEventListener" in root) return root as EventTarget;
  return typeof document !== "undefined" ? document : undefined;
}

/**
 * Subscribes to `honua-map-ready` events on the element's root and invokes
 * `assign` with the announced map. When the element has a `for` attribute,
 * only events from the element with that id are honored. Returns a dispose
 * function, or `undefined` when no event target exists (e.g. under Node).
 */
export function listenForHonuaMapReady(
  element: HostElementLike,
  assign: (map: unknown) => void,
): (() => void) | undefined {
  const target = rootEventTarget(element);
  if (!target) return undefined;
  const listener = (event: Event) => {
    const detail = (event as CustomEvent<{ map?: unknown }>).detail;
    if (!detail?.map) return;
    const forId = typeof element.getAttribute === "function" ? element.getAttribute("for") : null;
    if (forId && (event.target as Element | null)?.id !== forId) return;
    assign(detail.map);
  };
  target.addEventListener("honua-map-ready", listener as EventListener);
  return () => target.removeEventListener("honua-map-ready", listener as EventListener);
}

/**
 * Resolves the map from the element referenced by the `for` attribute (an
 * element exposing a `.map` property, e.g. `<honua-map>`), or `undefined`
 * when the attribute is absent or the host has no map yet.
 */
export function resolveHonuaMapFromContext(element: HostElementLike): unknown {
  if (typeof element.getAttribute !== "function") return undefined;
  const forId = element.getAttribute("for");
  if (!forId) return undefined;
  const root = element.getRootNode?.() as (Document | ShadowRoot) | undefined;
  const host =
    root && "getElementById" in root
      ? root.getElementById(forId)
      : typeof document !== "undefined"
        ? document.getElementById(forId)
        : null;
  return (host as { map?: unknown } | null)?.map;
}

interface ShadowRenderRoot {
  innerHTML: string;
  adoptedStyleSheets?: CSSStyleSheet[];
}

const adoptedSheets = new WeakMap<object, CSSStyleSheet>();

function supportsAdoptedStyleSheets(root: ShadowRenderRoot): boolean {
  const StyleSheet = globalDom.CSSStyleSheet;
  if (!StyleSheet || typeof StyleSheet.prototype.replaceSync !== "function") return false;
  if (Array.isArray(root.adoptedStyleSheets)) return true;
  return typeof ShadowRoot !== "undefined" && root instanceof ShadowRoot && root.adoptedStyleSheets != null;
}

function applyAdoptedStyleSheet(root: ShadowRenderRoot, cssText: string): boolean {
  if (!supportsAdoptedStyleSheets(root)) return false;
  const StyleSheet = globalDom.CSSStyleSheet;
  if (!StyleSheet) return false;
  let sheet = adoptedSheets.get(root);
  if (!sheet) {
    sheet = new StyleSheet();
    adoptedSheets.set(root, sheet);
    root.adoptedStyleSheets = [...(root.adoptedStyleSheets ?? []), sheet];
  }
  sheet.replaceSync(cssText);
  return true;
}

function findStyleOpenTag(lower: string, html: string, start: number): number {
  let open = lower.indexOf("<style", start);
  while (open >= 0) {
    const next = html.charCodeAt(open + 6);
    if (next === 62 || next === 47 || next === 9 || next === 10 || next === 12 || next === 13 || next === 32) {
      return open;
    }
    open = lower.indexOf("<style", open + 6);
  }
  return -1;
}

function splitStyleBlocks(html: string): { markup: string; styles: string[] } {
  const lower = html.toLowerCase();
  const styles: string[] = [];
  let markup = "";
  let cursor = 0;

  while (cursor < html.length) {
    const open = findStyleOpenTag(lower, html, cursor);
    if (open < 0) {
      markup += html.slice(cursor);
      break;
    }

    const openEnd = html.indexOf(">", open + 6);
    const close = openEnd < 0 ? -1 : lower.indexOf("</style>", openEnd + 1);
    if (openEnd < 0 || close < 0) {
      markup += html.slice(cursor);
      break;
    }

    markup += html.slice(cursor, open);
    styles.push(html.slice(openEnd + 1, close));
    cursor = close + 8;
  }

  return { markup, styles };
}

/** Render controls with a constructable stylesheet when CSP-safe DOM APIs exist. */
export function renderShadowRoot(root: ShadowRenderRoot, cssText: string, markup: string): void {
  if (applyAdoptedStyleSheet(root, cssText)) {
    root.innerHTML = markup;
    return;
  }

  root.innerHTML = cssText ? `<style>${cssText}</style>${markup}` : markup;
}

/**
 * Moves static `<style>` blocks into a constructable stylesheet when the DOM
 * supports it. The inline fallback preserves headless/jsdom compatibility.
 */
export function renderCspSafeShadowHtml(root: ShadowRoot | HTMLElement, html: string): void {
  const { markup, styles } = splitStyleBlocks(html);
  if (applyAdoptedStyleSheet(root, styles.join("\n"))) {
    root.innerHTML = markup;
    return;
  }
  root.innerHTML = html;
}
