/** What tells a node from its siblings: its text, or its tag, its data attributes and the value of a choice. */
const keyOf = (node: Node): string =>
  [...((node as Element).attributes ?? [])]
    .filter(({ name }) => name.startsWith("data-") || (name === "value" && node.nodeName === "OPTION"))
    .map(({ name, value }) => ` ${name}=${value}`)
    .join("")
    .concat(node.nodeName, node.nodeValue ?? "");

function paintAttributes(shown: Element, wanted: Element): void {
  for (const { name } of [...shown.attributes]) if (!wanted.hasAttribute(name)) shown.removeAttribute(name);
  for (const { name, value } of wanted.attributes) {
    if (shown.getAttribute(name) !== value) shown.setAttribute(name, value);
  }
}

/**
 * Text that the user is typing, or a slider that is being dragged, and that no handler has seen yet. A slider that only
 * has the focus was seen. A number or a date that is not complete has no value, only bad input.
 */
const isBeingEdited = (control: HTMLInputElement): boolean =>
  control.localName === "input" &&
  control.type !== "checkbox" &&
  (control.validity.badInput || control.value !== control.getAttribute("value")) &&
  control.matches(control.type === "range" ? ":active" : ":focus");

/** The attributes only give a control its first state. Its current one is in its properties. */
function givenState(control: HTMLInputElement): Partial<HTMLInputElement> {
  const { checked, value } = control;
  return control.hasAttribute("value") || control.querySelector("[selected]") ? { checked, value } : { checked };
}

/** Marks an element with the HTML that the page gave for it. What the page and the user do in it is theirs. */
export const OWN_HTML = "data-own-html";

function paintElement(shown: Element, wanted: Element, kept: Element | null): void {
  if (shown.hasAttribute(OWN_HTML)) return;
  const takesState = shown.matches("input,select") && !isBeingEdited(shown as HTMLInputElement);
  // Painting moves new choices out of `wanted`, so its state is read first.
  const state = takesState ? givenState(wanted as HTMLInputElement) : {};
  paintAttributes(shown, wanted);
  paintChildren(shown, wanted, kept);
  Object.assign(shown, state);
}

function paintChildren(parent: Node, wanted: Node, kept: Element | null): void {
  const reusable = new Map<string, ChildNode[]>();
  for (const child of parent.childNodes) {
    if (child === kept) continue;
    const alike = reusable.get(keyOf(child));
    if (alike) alike.push(child);
    else reusable.set(keyOf(child), [child]);
  }
  const children = [...wanted.childNodes].map((child) => {
    const shown = reusable.get(keyOf(child))?.shift();
    if (shown instanceof Element) paintElement(shown, child as Element, kept);
    return shown ?? child;
  });
  for (const unused of [...reusable.values()].flat()) unused.remove();
  let place = parent.firstChild;
  for (const child of children) {
    if (child === place) place = place.nextSibling;
    else parent.insertBefore(child, place);
  }
}

/** A browser reports a change when a field with new text is removed. That is not something the user did to a part. */
let isPainting = false;

/**
 * Make the content of an element what the HTML says, and leave every part that stays in place. A click, a drag, the
 * focus and the caret then outlast new data. The element `kept` belongs to someone else and stays the last one.
 */
export function paintHtml(target: Element, html: string, kept: Element | null = null): void {
  const template = document.createElement("template");
  template.innerHTML = html;
  const focused = document.activeElement as HTMLElement | null;
  const isInsidePaint = isPainting;
  isPainting = true;
  try {
    paintChildren(target, template.content, kept);
  } finally {
    isPainting = isInsidePaint;
  }
  if (focused !== document.activeElement && focused && target.contains(focused)) focused.focus({ preventScroll: true });
}

export type PartHandler<Part extends Element = HTMLElement> = (part: Part, event: Event) => void;

/** Handles the events of the parts of an element. It listens on the element, so its parts can come and go. */
export class PartListeners {
  readonly #handlers = new Map<string, PartHandler<any>>();

  constructor(readonly host: Element) {}

  /** Handle an event of every part that matches, instead of an earlier handler for the same parts. */
  on<Part extends Element = HTMLElement>(selector: string, handler: PartHandler<Part>, type = "click"): void {
    const key = `${type} ${selector}`;
    if (!this.#handlers.has(key)) {
      this.host.addEventListener(type, (event) => {
        if (isPainting) return;
        const part = (event.target as Element).closest(selector);
        if (part && this.host.contains(part) && !part.matches(":disabled")) this.#handlers.get(key)?.(part, event);
      });
    }
    this.#handlers.set(key, handler);
  }
}
