/**
 * `<honua-scene-bookmarks>`: save, list, restore and remove named 3D views on a scene store. A bookmark
 * keeps the camera position, height, heading, pitch and roll, the projection and vertical datum it was
 * taken in, and the scene time, and restoring it moves the camera and the clock back together.
 */

import {
  captureSceneBookmark,
  parseSceneBookmark,
  serializeSceneBookmark,
} from "../scene-workspace/scene-bookmark-format.js";
import type { SceneBookmark, SceneStore } from "../scene-workspace/types.js";
import {
  type HonuaSceneBookmarksMessages,
  type SceneBookmarksControls,
  renderSceneBookmarksPanel,
  updateSceneBookmarksList,
} from "./scene-bookmarks-view.js";

export type { HonuaSceneBookmarksMessages } from "./scene-bookmarks-view.js";

const globalDom = globalThis as typeof globalThis & {
  HTMLElement?: typeof HTMLElement;
  CustomEvent?: typeof CustomEvent;
};
const HTMLElementBase: typeof HTMLElement = globalDom.HTMLElement ?? (class {} as unknown as typeof HTMLElement);

const RERENDER_ATTRIBUTES = new Set(["label", "locale"]);
const LETTER_OR_DIGIT = /^[\p{L}\p{N}]$/u;

export type HonuaSceneBookmarksAction = "save" | "apply" | "remove" | "import";

export interface HonuaSceneBookmarksChangeDetail {
  readonly action: HonuaSceneBookmarksAction;
  /** The bookmark saved, applied or removed. */
  readonly bookmark?: SceneBookmark;
  readonly bookmarks: readonly SceneBookmark[];
}

/** A stable id for a new bookmark: the label lower-cased, each run of characters other than letters and digits as one dash. */
export function sceneBookmarkId(label: string, taken: ReadonlySet<string>): string {
  let slug = "";
  for (const character of label.trim().toLowerCase()) {
    if (LETTER_OR_DIGIT.test(character)) slug += character;
    else if (slug !== "" && !slug.endsWith("-")) slug += "-";
  }
  const base = (slug.endsWith("-") ? slug.slice(0, -1) : slug) || "view";
  let id = base;
  for (let suffix = 2; taken.has(id); suffix++) id = `${base}-${suffix}`;
  return id;
}

/** The bookmarks unchanged, or a refusal naming the first id that appears twice. */
function uniqueBookmarks(bookmarks: readonly SceneBookmark[]): readonly SceneBookmark[] {
  const seen = new Set<string>();
  for (const { id } of bookmarks) {
    if (seen.has(id)) throw new RangeError(`Scene bookmark id "${id}" appears more than once.`);
    seen.add(id);
  }
  return bookmarks;
}

export class HonuaSceneBookmarksElement extends HTMLElementBase {
  public static get observedAttributes(): string[] {
    return ["label", "projection", "vertical-datum", "locale"];
  }

  #store: SceneStore | undefined;
  #bookmarks: readonly SceneBookmark[] = [];
  #messages: HonuaSceneBookmarksMessages = {};
  #controls: SceneBookmarksControls | undefined;

  /** Scene store the current view is read from and restored views are dispatched to. Its bookmarks join the list. */
  public get store(): SceneStore | undefined {
    return this.#store;
  }

  public set store(store: SceneStore | undefined) {
    this.#store = store;
    const known = new Set(this.#bookmarks.map((bookmark) => bookmark.id));
    const fromStore = Object.values(store?.state.bookmarks ?? {}).filter((bookmark) => !known.has(bookmark.id));
    this.#setBookmarks([...this.#bookmarks, ...fromStore]);
  }

  public get bookmarks(): readonly SceneBookmark[] {
    return this.#bookmarks;
  }

  /** Replace the list; each entry is validated as a scene bookmark and ids must be unique. */
  public set bookmarks(bookmarks: readonly SceneBookmark[]) {
    this.#setBookmarks(uniqueBookmarks(bookmarks.map((bookmark) => parseSceneBookmark(bookmark))));
  }

  public get messages(): HonuaSceneBookmarksMessages {
    return this.#messages;
  }

  public set messages(messages: HonuaSceneBookmarksMessages | undefined) {
    this.#messages = messages ?? {};
    this.#render();
  }

  /** Save the store's current view under `label`; returns the bookmark, or `undefined` (with an alert) when there is no view yet. */
  public saveView(label: string): SceneBookmark | undefined {
    const name = label.trim();
    const refusal = this.#saveRefusal(name);
    if (refusal !== undefined || !this.#store) return this.#refuse(refusal ?? "");
    const projection = this.getAttribute("projection");
    const verticalDatum = this.getAttribute("vertical-datum");
    const bookmark = captureSceneBookmark(this.#store.state, {
      id: sceneBookmarkId(name, new Set(this.#bookmarks.map((saved) => saved.id))),
      label: name,
      ...(projection ? { projection } : {}),
      ...(verticalDatum ? { verticalDatum } : {}),
    });
    this.#setBookmarks([...this.#bookmarks, bookmark]);
    this.#report("save", bookmark, this.#messages.saved?.(name) ?? `Saved ${name}.`);
    return bookmark;
  }

  /** Restore a saved view: camera pose and scene time move together through the store. */
  public applyBookmark(id: string): SceneBookmark | undefined {
    const bookmark = this.#bookmarks.find((saved) => saved.id === id);
    if (!bookmark) return undefined;
    if (!this.#store) return this.#refuse(this.#messages.noStore ?? "Attach a scene store first.");
    this.#store.dispatch({
      kind: "apply-bookmark",
      bookmark,
      source: "workspace",
      historyLabel: `Restored ${bookmark.label}`,
    });
    this.#report("apply", bookmark, this.#messages.applied?.(bookmark.label) ?? `Restored ${bookmark.label}.`);
    return bookmark;
  }

  public removeBookmark(id: string): void {
    const bookmark = this.#bookmarks.find((saved) => saved.id === id);
    if (!bookmark) return;
    this.#setBookmarks(this.#bookmarks.filter((saved) => saved.id !== id));
    this.#report("remove", bookmark, this.#messages.removed?.(bookmark.label) ?? `Removed ${bookmark.label}.`);
    this.#controls?.name.focus();
  }

  /** The list as a JSON array of serialized scene bookmarks. */
  public exportBookmarks(): string {
    return `[${this.#bookmarks.map(serializeSceneBookmark).join(",")}]`;
  }

  /** Add bookmarks from a JSON array; an entry with a known id replaces it. Every entry is validated first. */
  public importBookmarks(json: string): readonly SceneBookmark[] {
    const parsed: unknown = JSON.parse(json);
    if (!Array.isArray(parsed)) throw new TypeError("Scene bookmarks must be a JSON array.");
    const imported = uniqueBookmarks(parsed.map((entry) => parseSceneBookmark(entry)));
    const replaced = new Set(imported.map((bookmark) => bookmark.id));
    this.#setBookmarks([...this.#bookmarks.filter((saved) => !replaced.has(saved.id)), ...imported]);
    const count = imported.length;
    this.#report("import", undefined, this.#messages.imported?.(count) ?? `Imported ${count} saved views.`);
    return imported;
  }

  public connectedCallback(): void {
    this.#render();
  }

  public disconnectedCallback(): void {
    this.#controls = undefined;
  }

  public attributeChangedCallback(name: string): void {
    if (RERENDER_ATTRIBUTES.has(name)) this.#render();
  }

  #setBookmarks(bookmarks: readonly SceneBookmark[]): void {
    this.#bookmarks = Object.freeze([...bookmarks]);
    this.#updateList();
  }

  #render(): void {
    if (!this.isConnected) return;
    if (!this.shadowRoot) this.attachShadow({ mode: "open" });
    if (!this.shadowRoot) return;
    const label = this.getAttribute("label") ?? this.#messages.label ?? "Scene bookmarks";
    this.#controls = renderSceneBookmarksPanel(this.shadowRoot, label, this.#messages);
    const { form, name } = this.#controls;
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      if (this.saveView(name.value)) form.reset();
    });
    this.#updateList();
  }

  #updateList(): void {
    if (!this.#controls) return;
    updateSceneBookmarksList(this.#controls, this.#bookmarks, {
      messages: this.#messages,
      locale: this.getAttribute("locale"),
      apply: (bookmark) => this.applyBookmark(bookmark.id),
      remove: (bookmark) => this.removeBookmark(bookmark.id),
    });
  }

  #saveRefusal(name: string): string | undefined {
    if (name === "") return this.#messages.needsName ?? "Name the view before saving it.";
    if (!this.#store) return this.#messages.noStore ?? "Attach a scene store first.";
    if (!this.#store.state.camera) return this.#messages.noCamera ?? "The scene has no camera position yet.";
    return undefined;
  }

  #refuse(message: string): undefined {
    if (this.#controls) this.#controls.error.textContent = message;
    return undefined;
  }

  #report(action: HonuaSceneBookmarksAction, bookmark: SceneBookmark | undefined, message: string): void {
    if (this.#controls) {
      this.#controls.error.textContent = "";
      this.#controls.status.textContent = message;
    }
    if (!globalDom.CustomEvent || typeof this.dispatchEvent !== "function") return;
    const detail: HonuaSceneBookmarksChangeDetail = {
      action,
      bookmarks: this.#bookmarks,
      ...(bookmark ? { bookmark } : {}),
    };
    this.dispatchEvent(
      new globalDom.CustomEvent("honua-scene-bookmarks-change", { bubbles: true, composed: true, detail }),
    );
  }
}

declare global {
  interface HTMLElementEventMap {
    "honua-scene-bookmarks-change": CustomEvent<HonuaSceneBookmarksChangeDetail>;
  }
}
