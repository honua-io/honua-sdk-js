import type {
  HonuaBookmark,
  HonuaBookmarkChangeDetail,
  HonuaBookmarksMessages,
  HonuaViewportChangeDetail,
} from "../types.js";
import { HonuaElementBase, escapeAttribute, escapeHtml, parseJsonArrayAttribute } from "./base.js";
import { bindDataAttributeClicks, renderControlPanelHtml } from "./control-panel.js";

function parseBookmarks(value: string | null): readonly HonuaBookmark[] {
  return parseJsonArrayAttribute(value).flatMap((item): HonuaBookmark[] => {
    if (!item || typeof item !== "object") return [];
    const candidate = item as Partial<HonuaBookmark>;
    if (!candidate.id || !candidate.label || !candidate.viewport) return [];
    return [{ id: String(candidate.id), label: String(candidate.label), viewport: candidate.viewport }];
  });
}

export class HonuaBookmarksElement<T = Record<string, unknown>> extends HonuaElementBase<T, HonuaBookmarksMessages> {
  static get observedAttributes(): string[] {
    return ["for", "label", "bookmarks"];
  }

  protected render(): void {
    const label = this.getAttribute("label") ?? "Bookmarks";
    const bookmarks = this.bookmarks();
    const status = bookmarks.length > 0 ? "ready" : "unsupported";
    const bodyHtml =
      bookmarks.length === 0
        ? `<p class="empty" role="status">${escapeHtml(this.messages.empty ?? "No initial view or bookmarks are available.")}</p>`
        : `<div class="button-stack">${bookmarks
            .map(
              (bookmark) =>
                `<button type="button" data-bookmark-id="${escapeAttribute(bookmark.id)}">${escapeHtml(bookmark.label)}</button>`,
            )
            .join("")}</div>`;
    this.setShadowHtml(
      renderControlPanelHtml({
        label,
        statusText: this.messages.status?.[status] ?? status,
        bodyHtml,
      }),
    );
    bindDataAttributeClicks(this.shadowRoot, "data-bookmark-id", (bookmarkId) => {
      const bookmark = this.bookmarks().find((candidate) => candidate.id === bookmarkId);
      if (bookmark) this.goToBookmark(bookmark);
    });
  }

  private bookmarks(): readonly HonuaBookmark[] {
    const configured = parseBookmarks(this.getAttribute("bookmarks"));
    const home = this.state?.mapPackage?.initialView;
    return [
      ...(home
        ? [{ id: "home", label: this.messages.homeLabel ?? "Home", viewport: home } satisfies HonuaBookmark]
        : []),
      ...configured,
    ];
  }

  private goToBookmark(bookmark: HonuaBookmark): void {
    this.controller?.setViewport(bookmark.viewport);
    this.dispatchTypedEvent<HonuaBookmarkChangeDetail>("honua-bookmark-change", {
      ...bookmark,
      status: "ready",
    });
    this.dispatchTypedEvent<HonuaViewportChangeDetail>("honua-viewport-change", bookmark.viewport);
  }
}
