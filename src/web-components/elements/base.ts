import { renderCspSafeShadowHtml } from "../csp-styles.js";
import type { HonuaControllerReadyDetail, HonuaWebComponentController, HonuaWebComponentState } from "../types.js";

export const globalDom = globalThis as typeof globalThis & {
  HTMLElement?: typeof HTMLElement;
  CustomEvent?: typeof CustomEvent;
  customElements?: CustomElementRegistry;
};

export const HTMLElementBase: typeof HTMLElement = globalDom.HTMLElement ?? (class {} as unknown as typeof HTMLElement);

interface FocusSnapshot {
  selector: string;
  value?: string;
  selectionStart?: number;
  selectionEnd?: number;
  selectionDirection?: "forward" | "backward" | "none";
}

export abstract class HonuaElementBase<
  T = Record<string, unknown>,
  M extends object = Record<string, unknown>,
> extends HTMLElementBase {
  #controller: HonuaWebComponentController<T> | undefined;
  #unsubscribe: { remove(): void } | undefined;
  #controllerReadyListener: ((event: Event) => void) | undefined;
  #controllerReadyTarget: EventTarget | undefined;
  #messages: M = {} as M;
  protected state: HonuaWebComponentState<T> | undefined;

  public get messages(): M {
    return this.#messages;
  }

  public set messages(messages: M | undefined) {
    this.#messages = messages ?? ({} as M);
    this.render();
  }

  public attributeChangedCallback(_name?: string, _oldValue?: string | null, _newValue?: string | null): void {
    this.resolveControllerFromContext();
    this.render();
  }

  public get controller(): HonuaWebComponentController<T> | undefined {
    return this.#controller;
  }

  public set controller(controller: HonuaWebComponentController<T> | undefined) {
    if (this.#controller === controller) return;
    this.#unsubscribe?.remove();
    this.#unsubscribe = undefined;
    this.#controller = controller;
    this.state = controller?.getState();
    if (controller) {
      this.#unsubscribe = controller.subscribe((state) => {
        this.state = state;
        this.stateChanged(state);
        this.render();
      });
    }
    this.controllerChanged(controller);
    this.render();
  }

  public connectedCallback(): void {
    this.ensureShadowRoot();
    this.listenForControllerReady();
    this.resolveControllerFromContext();
    this.render();
  }

  public disconnectedCallback(): void {
    this.#unsubscribe?.remove();
    this.#unsubscribe = undefined;
    if (!this.#controllerReadyListener) return;
    this.#controllerReadyTarget?.removeEventListener("honua-controller-ready", this.#controllerReadyListener);
    this.#controllerReadyListener = undefined;
    this.#controllerReadyTarget = undefined;
  }

  protected controllerChanged(_controller: HonuaWebComponentController<T> | undefined): void {}

  protected stateChanged(_state: HonuaWebComponentState<T>): void {}

  protected ensureShadowRoot(): void {
    if (!this.shadowRoot && typeof this.attachShadow === "function") {
      this.attachShadow({ mode: "open" });
    }
  }

  protected setShadowHtml(html: string): void {
    this.ensureShadowRoot();
    const root = this.shadowRoot ?? this;
    const focus = captureFocus(root);
    renderCspSafeShadowHtml(root, html);
    restoreFocus(root, focus);
  }

  protected resolveControllerFromContext(): void {
    if (this.controller) return;
    const mapId = this.getAttribute("for");
    const root = this.getRootNode?.() as (Document | ShadowRoot) | undefined;
    const map = mapId
      ? getElementById(root, mapId)
      : typeof root?.querySelector === "function"
        ? root.querySelector("honua-map")
        : undefined;
    const controller = (map as { controller?: HonuaWebComponentController<T> } | undefined)?.controller;
    if (controller) this.controller = controller;
  }

  protected listenForControllerReady(): void {
    if (this.#controllerReadyListener) return;
    const target = this.getRootEventTarget();
    if (!target) return;
    this.#controllerReadyTarget = target;
    this.#controllerReadyListener = (event: Event) => {
      const detail = (event as CustomEvent<HonuaControllerReadyDetail<T>>).detail;
      if (!detail?.controller) return;
      const mapId = this.getAttribute("for");
      if (mapId && (event.target as Element | null)?.id !== mapId) return;
      if (!mapId && this.controller) return;
      this.controller = detail.controller;
    };
    target.addEventListener("honua-controller-ready", this.#controllerReadyListener as EventListener);
  }

  protected dispatchTypedEvent<D>(name: string, detail: D): void {
    if (!globalDom.CustomEvent || typeof this.dispatchEvent !== "function") return;
    this.dispatchEvent(new globalDom.CustomEvent(name, { bubbles: true, composed: true, detail }));
  }

  protected getRootEventTarget(): EventTarget | undefined {
    const root = this.getRootNode?.();
    if (root && "addEventListener" in root) return root as EventTarget;
    return typeof document !== "undefined" ? document : undefined;
  }

  protected readStringAttribute(name: string, fallback: string): string {
    return this.getAttribute(name) ?? fallback;
  }

  protected writeStringAttribute(name: string, value: string | undefined): void {
    if (value === undefined) this.removeAttribute(name);
    else this.setAttribute(name, value);
  }

  protected abstract render(): void;
}

export function getElementById(root: Document | ShadowRoot | undefined, id: string): Element | null {
  if (root && "getElementById" in root) return root.getElementById(id);
  return typeof document !== "undefined" ? document.getElementById(id) : null;
}

export function setSelectedText(root: Element | ShadowRoot | null | undefined, selector: string, value: string): void {
  const element = root?.querySelector?.(selector);
  if (element) element.textContent = value;
}

export function modeLabel(mode: string): string {
  return mode.charAt(0).toUpperCase() + mode.slice(1);
}

export function browserOrigin(): string {
  return typeof window !== "undefined" && window.location?.origin ? window.location.origin : "http://localhost";
}

export function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

export function escapeAttribute(value: string): string {
  return escapeHtml(value).replace(/'/g, "&#39;");
}

/** Minimal `CSS.escape` for attribute selectors. */
export function cssEscape(value: string): string {
  return value.split("\\").join("\\\\").split('"').join('\\"');
}

export function parseJsonArrayAttribute(value: string | null): readonly unknown[] {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value) as unknown;
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function parsePositiveNumberAttribute(value: string | null): number | undefined {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

function captureFocus(root: Element | ShadowRoot): FocusSnapshot | undefined {
  if (!("activeElement" in root)) return undefined;
  const active = root.activeElement;
  if (!active || !("localName" in active)) return undefined;
  const selector = focusSelector(active);
  if (!selector) return undefined;
  const textControl = isTextControl(active) ? active : undefined;
  return {
    selector,
    ...(textControl ? { value: textControl.value } : {}),
    ...(typeof textControl?.selectionStart === "number" ? { selectionStart: textControl.selectionStart } : {}),
    ...(typeof textControl?.selectionEnd === "number" ? { selectionEnd: textControl.selectionEnd } : {}),
    ...(textControl?.selectionDirection ? { selectionDirection: textControl.selectionDirection } : {}),
  };
}

function restoreFocus(root: Element | ShadowRoot, snapshot: FocusSnapshot | undefined): void {
  if (!snapshot || typeof root.querySelector !== "function") return;
  const target = root.querySelector(snapshot.selector);
  if (!target || !("focus" in target) || typeof target.focus !== "function") return;
  target.focus({ preventScroll: true });
  if (
    snapshot.value === undefined ||
    snapshot.selectionStart === undefined ||
    snapshot.selectionEnd === undefined ||
    !isTextControl(target) ||
    target.value !== snapshot.value
  ) {
    return;
  }
  target.setSelectionRange(snapshot.selectionStart, snapshot.selectionEnd, snapshot.selectionDirection ?? "none");
}

function focusSelector(element: Element): string | undefined {
  const tagName = element.localName;
  for (const name of ["id", "name"]) {
    const value = element.getAttribute(name);
    if (value) return `${tagName}[${name}="${cssAttribute(value)}"]`;
  }
  const dataAttributes = element
    .getAttributeNames()
    .filter((attribute) => attribute.startsWith("data-"))
    .sort();
  for (const name of dataAttributes) {
    const value = element.getAttribute(name);
    if (value) return `${tagName}[${name}="${cssAttribute(value)}"]`;
  }
  return undefined;
}

function isTextControl(element: Element): element is HTMLInputElement | HTMLTextAreaElement {
  return (
    (element.localName === "input" || element.localName === "textarea") &&
    "value" in element &&
    "setSelectionRange" in element
  );
}

function cssAttribute(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}
