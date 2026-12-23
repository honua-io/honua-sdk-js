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

/** An input or a select on the page. Its attributes only give it a first value. Its current one is a property. */
class ShownControl {
  constructor(readonly control: HTMLInputElement) {}

  /** Text that the user is typing, or a slider that is being dragged, and that no handler has seen yet. */
  isBeingEdited(): boolean {
    const { control } = this;
    return (
      control.localName === "input" &&
      control.type !== "checkbox" &&
      control.value !== control.getAttribute("value") &&
      control.matches(":focus")
    );
  }

  take(wanted: HTMLInputElement): void {
    this.control.checked = wanted.checked;
    const isGiven = wanted.hasAttribute("value") || wanted.querySelector("[selected]") !== null;
    if (isGiven && this.control.value !== wanted.value) this.control.value = wanted.value;
  }
}

function paintElement(shown: Element, wanted: Element, kept: Element | null): void {
  const control = shown.matches("input,select") ? new ShownControl(shown as HTMLInputElement) : null;
  const keepsValue = control?.isBeingEdited();
  paintAttributes(shown, wanted);
  paintChildren(shown, wanted, kept);
  if (!keepsValue) control?.take(wanted as HTMLInputElement);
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

/**
 * Make the content of an element what the HTML says, and leave every part that stays in place. A click, a drag, the
 * focus and the caret then outlast new data. The element `kept` belongs to someone else and stays the last one.
 */
export function paintHtml(target: Element, html: string, kept: Element | null = null): void {
  const template = document.createElement("template");
  template.innerHTML = html;
  const focused = document.activeElement as HTMLElement | null;
  paintChildren(target, template.content, kept);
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
        const part = (event.target as Element).closest(selector);
        if (part && this.host.contains(part) && !part.matches(":disabled")) this.#handlers.get(key)?.(part, event);
      });
    }
    this.#handlers.set(key, handler);
  }
}
