import type { HonuaActionDetail, HonuaActionPanelAction, HonuaActionPanelMessages } from "../types.js";
import { HonuaElementBase, escapeAttribute, escapeHtml, parseJsonArrayAttribute } from "./base.js";
import { bindDataAttributeClicks, renderControlPanelHtml } from "./control-panel.js";
import { actionPanelStyles } from "./styles-elements.js";

function parseActions(value: string | null): readonly HonuaActionPanelAction[] {
  return parseJsonArrayAttribute(value).flatMap((item): HonuaActionPanelAction[] => {
    if (!item || typeof item !== "object") return [];
    const candidate = item as Partial<HonuaActionPanelAction>;
    if (!candidate.id || !candidate.label) return [];
    return [
      {
        id: String(candidate.id),
        label: String(candidate.label),
        ...(candidate.disabled ? { disabled: true } : {}),
      },
    ];
  });
}

export class HonuaActionPanelElement<T = Record<string, unknown>> extends HonuaElementBase<
  T,
  HonuaActionPanelMessages
> {
  static get observedAttributes(): string[] {
    return ["for", "label", "actions"];
  }

  protected render(): void {
    const label = this.messages.label ?? this.getAttribute("label") ?? "Actions";
    const actions = parseActions(this.getAttribute("actions"));
    const status = actions.length > 0 ? "ready" : "unsupported";
    const bodyHtml =
      actions.length === 0
        ? `<p class="empty" role="status">${escapeHtml(this.messages.empty ?? "No actions are configured.")}</p>`
        : `<div class="button-stack">${actions
            .map(
              (action) =>
                `<button type="button" data-action-id="${escapeAttribute(action.id)}" ${action.disabled ? "disabled" : ""}>${escapeHtml(action.label)}</button>`,
            )
            .join("")}</div>`;
    this.setShadowHtml(
      renderControlPanelHtml({
        label,
        statusText: this.messages.status?.[status] ?? status,
        bodyHtml,
        extraStyles: actionPanelStyles(),
      }),
    );
    bindDataAttributeClicks(this.shadowRoot, "data-action-id", (actionId) => {
      const action = actions.find((candidate) => candidate.id === actionId);
      if (!action) return;
      this.dispatchTypedEvent<HonuaActionDetail>("honua-action", {
        ...action,
        status: action.disabled ? "unsupported" : "ready",
      });
    });
  }
}
