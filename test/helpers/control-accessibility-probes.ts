/**
 * In-page probes for the control accessibility spec: the focusable parts of
 * the mounted control (through its shadow roots), whether the focused one
 * shows a visible indicator, and WCAG 1.4.11 non-text contrast for field
 * boundaries, slider thumbs and chart bars.
 */

type Rgba = readonly [number, number, number, number];

const FOCUSABLE =
  'button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), a[href], summary, [tabindex]:not([tabindex="-1"])';
const BOUNDED_PARTS =
  'input:not([type="checkbox"]):not([type="radio"]):not([type="file"]):not([type="range"]), select, textarea, [role="slider"], [data-time-thumb]';
const NON_TEXT_MINIMUM = 3;
/** Composite widgets whose items leave the Tab order on purpose and are reached with the arrow keys. */
const COMPOSITE_WIDGETS =
  '[role="radiogroup"], [role="listbox"], [role="grid"], [role="toolbar"], [role="menu"], [role="tablist"], [role="tree"]';

export function scannedControl(): HTMLElement | null {
  return document.querySelector<HTMLElement>("[data-scanned]");
}

function shadowTree(root: ParentNode): ParentNode[] {
  const own = root instanceof Element && root.shadowRoot ? shadowTree(root.shadowRoot) : [];
  const nested = [...root.querySelectorAll("*")].flatMap((element) =>
    element.shadowRoot ? shadowTree(element.shadowRoot) : [],
  );
  return [root, ...own, ...nested];
}

function rendered(element: Element): boolean {
  return element.getClientRects().length > 0 && getComputedStyle(element).visibility !== "hidden";
}

function rovingItem(element: Element): boolean {
  return element.getAttribute("tabindex") === "-1" && element.closest(COMPOSITE_WIDGETS) !== null;
}

/** Every Tab stop of the scanned control, in document order per root; roving composite items are excluded. */
export function focusables(): HTMLElement[] {
  const control = scannedControl();
  if (!control) return [];
  return shadowTree(control).flatMap((root) =>
    [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((element) => rendered(element) && !rovingItem(element)),
  );
}

function deepActiveElement(): Element | null {
  let active = document.activeElement;
  while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
  return active;
}

function parseColor(value: string): Rgba | undefined {
  const numbers = value
    .match(/-?[\d.]+%?/g)
    ?.map((part) => (part.endsWith("%") ? Number.parseFloat(part) / 100 : Number(part)));
  if (!numbers || numbers.length < 3) return undefined;
  const scale = value.startsWith("color(") ? 255 : 1;
  const [r = 0, g = 0, b = 0, a = 1] = numbers;
  return [r * scale, g * scale, b * scale, a];
}

function luminance([r, g, b]: Rgba): number {
  const channel = (value: number) => {
    const c = value / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

export function contrast(first: Rgba, second: Rgba): number {
  const [light, dark] = [luminance(first), luminance(second)].sort((a, b) => b - a) as [number, number];
  return (light + 0.05) / (dark + 0.05);
}

function over(top: Rgba, bottom: Rgba): Rgba {
  const alpha = top[3];
  return [0, 1, 2]
    .map((index) => (top[index] as number) * alpha + (bottom[index] as number) * (1 - alpha))
    .concat(1) as unknown as Rgba;
}

function parentOf(element: Element): Element | null {
  return element.parentElement ?? ((element.getRootNode() as ShadowRoot).host as Element | undefined) ?? null;
}

/** The opaque colour painted behind `element`, compositing translucent layers. */
export function backgroundBehind(element: Element | null): Rgba {
  const layers: Rgba[] = [];
  for (let current = element; current; current = parentOf(current)) {
    const colour = parseColor(getComputedStyle(current).backgroundColor);
    if (!colour || colour[3] === 0) continue;
    layers.push(colour);
    if (colour[3] === 1) break;
  }
  return layers.reduceRight<Rgba>((below, layer) => over(layer, below), [255, 255, 255, 1]);
}

function focusIndicatorVisible(element: Element): boolean {
  const style = getComputedStyle(element);
  // Chromium draws an `auto` outline in two tones, dark inside light, so one keeps 3:1 on any background;
  // the computed `outline-color` reports only one of them.
  if (style.outlineStyle === "auto") return true;
  const behind = backgroundBehind(parentOf(element));
  const ring =
    style.outlineStyle !== "none" && Number.parseFloat(style.outlineWidth) >= 1 ? style.outlineColor : undefined;
  const shadow = style.boxShadow !== "none" ? style.boxShadow : undefined;
  const colour = parseColor(ring ?? shadow ?? "");
  return colour !== undefined && colour[3] > 0 && contrast(over(colour, behind), behind) >= NON_TEXT_MINIMUM;
}

function describe(element: Element): string {
  const label = element.getAttribute("aria-label") ?? element.textContent?.trim().slice(0, 30) ?? "";
  return `${element.localName}${element.getAttribute("type") ? `[type=${element.getAttribute("type")}]` : ""} "${label}"`;
}

/** The focused part of the scanned control, or `undefined` once focus has left it. */
export function focusedStop(): { readonly key: string; readonly visible: boolean } | undefined {
  const active = deepActiveElement();
  const index = active ? focusables().indexOf(active as HTMLElement) : -1;
  if (!active || index < 0) return undefined;
  return { key: `${index} ${describe(active)}`, visible: focusIndicatorVisible(active) };
}

/** Focusable parts the Tab walk never reached. */
export function unreachable(keys: readonly string[]): string[] {
  const reached = new Set(keys.map((key) => Number.parseInt(key, 10)));
  return focusables()
    .map((element, index) => (reached.has(index) ? undefined : describe(element)))
    .filter((entry): entry is string => entry !== undefined);
}

/** Move focus to a start button ahead of the control, so the next Tab enters it from the top. */
export function resetFocus(): void {
  let start = document.querySelector<HTMLButtonElement>("#scan-start");
  if (!start) {
    start = document.createElement("button");
    start.id = "scan-start";
    start.textContent = "Start";
    document.body.prepend(start);
  }
  start.focus();
}

const BORDER_SIDES = ["Top", "Right", "Bottom", "Left"] as const;

/** The element's effective opacity, through its ancestors in the same tree. */
function opacityOf(element: Element): number {
  let opacity = 1;
  for (let current: Element | null = element; current; current = current.parentElement) {
    opacity *= Number.parseFloat(getComputedStyle(current).opacity);
  }
  return opacity;
}

function paintContrast(element: Element, behind: Rgba): number {
  const style = getComputedStyle(element);
  if (opacityOf(element) < 0.5 || style.visibility === "hidden") return 1;
  const fill = parseColor(style.backgroundColor);
  const borders = BORDER_SIDES.filter(
    (side) => Number.parseFloat(style.getPropertyValue(`border-${side.toLowerCase()}-width`)) > 0,
  )
    .map((side) => parseColor(style.getPropertyValue(`border-${side.toLowerCase()}-color`)))
    .filter((colour): colour is Rgba => colour !== undefined && colour[3] > 0);
  const paints = [...(fill && fill[3] > 0 ? [fill] : []), ...borders];
  return Math.max(1, ...paints.map((paint) => contrast(over(paint, behind), behind)));
}

/** The best contrast a component keeps; for a slider, its thumb or handle, which carries the value. */
function boundaryContrast(element: Element): number {
  const behind = backgroundBehind(parentOf(element));
  const handles = element.getAttribute("role") === "slider" ? [...element.querySelectorAll("*")] : [];
  const parts = handles.length > 0 ? handles : [element];
  return Math.max(...parts.map((part) => paintContrast(part, behind)));
}

function barContrast(bar: Element): number {
  const fill = parseColor(getComputedStyle(bar, "::before").backgroundColor);
  return fill ? contrast(fill, backgroundBehind(bar)) : 1;
}

/** Field boundaries, slider thumbs and chart bars below 3:1 against what is behind them. */
export function nonTextContrastFailures(): string[] {
  const control = scannedControl();
  if (!control) return [];
  const parts = shadowTree(control).flatMap((root) => [...root.querySelectorAll(BOUNDED_PARTS)].filter(rendered));
  const bars = shadowTree(control).flatMap((root) =>
    [...root.querySelectorAll("[data-chart-mark] .bar")].filter(rendered),
  );
  return [
    ...parts.map((part) => ({ part, ratio: boundaryContrast(part) })),
    ...bars.map((part) => ({ part, ratio: barContrast(part) })),
  ]
    .filter(({ ratio }) => ratio < NON_TEXT_MINIMUM)
    .map(({ part, ratio }) => `${describe(part)} ${ratio.toFixed(2)}:1`);
}

function findInControl(selector: string): HTMLElement | null {
  const control = scannedControl();
  if (!control) return null;
  for (const root of shadowTree(control)) {
    const match = root.querySelector<HTMLElement>(selector);
    if (match) return match;
  }
  return null;
}

export function focusInControl(selector: string): void {
  findInControl(selector)?.focus();
}

export function attributeInControl(selector: string, name: string): string | null | undefined {
  const element = findInControl(selector);
  if (name === "textContent") return element?.textContent;
  if (name === "value") return (element as HTMLInputElement | null)?.value;
  return element?.getAttribute(name);
}
