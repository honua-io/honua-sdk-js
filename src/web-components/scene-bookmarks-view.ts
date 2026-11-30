/** Markup and text of `<honua-scene-bookmarks>`. */

import { escapeHtml } from "../controls/element-utils.js";
import { HOST_TEXT_TOKEN } from "../controls/theme-tokens.js";
import type { SceneBookmark } from "../scene-workspace/types.js";
import { renderCspSafeShadowHtml } from "./csp-styles.js";
import { localeNumberFormat } from "./number-format.js";

/** Replaceable user-visible text. */
export interface HonuaSceneBookmarksMessages {
  readonly label?: string;
  readonly name?: string;
  readonly save?: string;
  readonly goTo?: (label: string) => string;
  readonly remove?: (label: string) => string;
  readonly empty?: string;
  readonly saved?: (label: string) => string;
  readonly applied?: (label: string) => string;
  readonly removed?: (label: string) => string;
  readonly imported?: (count: number) => string;
  /** The line under each saved view describing its camera, frame and time. */
  readonly summary?: (bookmark: SceneBookmark) => string;
  readonly noCamera?: string;
  readonly noStore?: string;
  readonly needsName?: string;
}

export interface SceneBookmarksControls {
  readonly form: HTMLFormElement;
  readonly name: HTMLInputElement;
  readonly save: HTMLButtonElement;
  readonly list: HTMLUListElement;
  readonly status: HTMLParagraphElement;
  readonly error: HTMLParagraphElement;
}

const STYLES = `
:host { display: block; ${HOST_TEXT_TOKEN} }
section, form { display: grid; gap: 0.5rem; }
h3, p, ul { margin: 0; }
ul { padding: 0; list-style: none; display: grid; gap: 0.5rem; }
li { display: grid; gap: 0.25rem; }
label { display: grid; gap: 0.25rem; }
.actions { display: flex; flex-wrap: wrap; gap: 0.5rem; }
button, input { font: inherit; }
`;

/** Render the panel skeleton; the list is filled by {@link updateSceneBookmarksList}. */
export function renderSceneBookmarksPanel(
  root: ShadowRoot,
  label: string,
  messages: HonuaSceneBookmarksMessages,
): SceneBookmarksControls {
  renderCspSafeShadowHtml(
    root,
    [
      `<style>${STYLES}</style><section part="scene-bookmarks" aria-label="${escapeHtml(label)}">`,
      `<h3 part="label">${escapeHtml(label)}</h3><form part="save-form">`,
      `<label>${escapeHtml(messages.name ?? "Bookmark name")}<input part="name" type="text" autocomplete="off"></label>`,
      `<div class="actions"><button type="submit" part="save">${escapeHtml(messages.save ?? "Save current view")}</button></div></form>`,
      `<ul part="list" aria-label="${escapeHtml(label)}"></ul>`,
      `<p part="status" role="status" aria-live="polite"></p><p part="error" role="alert"></p></section>`,
    ].join(""),
  );
  const part = <E extends Element>(name: string) => root.querySelector(`[part=${name}]`) as E;
  return {
    form: part("save-form"),
    name: part("name"),
    save: part("save"),
    list: part("list"),
    status: part("status"),
    error: part("error"),
  };
}

/** One line describing where a bookmark puts the camera, and when. */
export function sceneBookmarkSummary(bookmark: SceneBookmark, locale: string | null): string {
  const degrees = localeNumberFormat(locale, { maximumFractionDigits: 5 });
  const whole = localeNumberFormat(locale, { maximumFractionDigits: 0 });
  const { camera } = bookmark;
  const pose = [
    `${degrees.format(camera.latitude)}, ${degrees.format(camera.longitude)}`,
    `${whole.format(camera.height)} m`,
    ...(camera.heading === undefined ? [] : [`heading ${whole.format(camera.heading)}°`]),
    ...(camera.pitch === undefined ? [] : [`pitch ${whole.format(camera.pitch)}°`]),
    ...(camera.roll === undefined ? [] : [`roll ${whole.format(camera.roll)}°`]),
    ...(bookmark.projection ? [bookmark.projection] : []),
    ...(bookmark.verticalDatum ? [bookmark.verticalDatum] : []),
    ...(bookmark.time?.currentTime ? [bookmark.time.currentTime] : []),
  ];
  return pose.join(" · ");
}

/** What the list shows each bookmark with, and what its buttons do. */
export interface SceneBookmarksListView {
  readonly messages: HonuaSceneBookmarksMessages;
  readonly locale: string | null;
  readonly apply: (bookmark: SceneBookmark) => void;
  readonly remove: (bookmark: SceneBookmark) => void;
}

/** Replace the list with one go-to and one remove button per bookmark. */
export function updateSceneBookmarksList(
  controls: SceneBookmarksControls,
  bookmarks: readonly SceneBookmark[],
  view: SceneBookmarksListView,
): void {
  const document = controls.list.ownerDocument;
  if (bookmarks.length === 0) {
    const empty = document.createElement("li");
    empty.textContent = view.messages.empty ?? "No saved views yet.";
    controls.list.replaceChildren(empty);
    return;
  }
  controls.list.replaceChildren(
    ...bookmarks.map((bookmark) => {
      const item = document.createElement("li");
      const summary = document.createElement("span");
      summary.textContent = view.messages.summary?.(bookmark) ?? sceneBookmarkSummary(bookmark, view.locale);
      const buttons = document.createElement("div");
      buttons.className = "actions";
      buttons.append(
        actionButton(document, view.messages.goTo?.(bookmark.label) ?? `Go to ${bookmark.label}`, () =>
          view.apply(bookmark),
        ),
        actionButton(document, view.messages.remove?.(bookmark.label) ?? `Remove ${bookmark.label}`, () =>
          view.remove(bookmark),
        ),
      );
      item.append(buttons, summary);
      return item;
    }),
  );
}

function actionButton(document: Document, text: string, onClick: () => void): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = text;
  button.addEventListener("click", onClick);
  return button;
}
