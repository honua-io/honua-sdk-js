import type { HonuaEditChangeDetail, HonuaEditorMessages, HonuaEditorModel } from "../types.js";
import { HonuaElementBase, escapeHtml } from "./base.js";
import { editorStyles } from "./styles-elements.js";
import { baseStyles } from "./styles.js";

function defaultEditorModel(sourceId: string | undefined): HonuaEditorModel {
  return {
    sourceId,
    status: "idle",
    capabilities: {
      canCreate: false,
      canUpdate: false,
      canDelete: false,
      readOnly: true,
      reason: "Editing is not enabled for this source.",
    },
  };
}

export class HonuaEditorElement<T = Record<string, unknown>> extends HonuaElementBase<T, HonuaEditorMessages> {
  static get observedAttributes(): string[] {
    return [
      "for",
      "source",
      "label",
      "new-label",
      "save-label",
      "delete-label",
      "no-selection-label",
      "read-only-label",
      "editable-label",
    ];
  }

  #model: HonuaEditorModel | undefined;

  public get editorModel(): HonuaEditorModel | undefined {
    return this.#model ?? this.state?.editor;
  }

  public set editorModel(model: HonuaEditorModel | undefined) {
    this.#model = model;
    this.render();
  }

  /** Text rendered by the create action. Defaults to `"New"`. */
  public get newLabel(): string {
    return this.readStringAttribute("new-label", "New");
  }

  public set newLabel(value: string | undefined) {
    this.writeStringAttribute("new-label", value);
  }

  /** Text rendered by the save action. Defaults to `"Save"`. */
  public get saveLabel(): string {
    return this.readStringAttribute("save-label", "Save");
  }

  public set saveLabel(value: string | undefined) {
    this.writeStringAttribute("save-label", value);
  }

  /** Text rendered by the delete action. Defaults to `"Delete"`. */
  public get deleteLabel(): string {
    return this.readStringAttribute("delete-label", "Delete");
  }

  public set deleteLabel(value: string | undefined) {
    this.writeStringAttribute("delete-label", value);
  }

  /** Text rendered when no feature is selected. Defaults to `"No selection"`. */
  public get noSelectionLabel(): string {
    return this.readStringAttribute("no-selection-label", "No selection");
  }

  public set noSelectionLabel(value: string | undefined) {
    this.writeStringAttribute("no-selection-label", value);
  }

  /** Text rendered for a read-only editor without a model-supplied reason. Defaults to `"Read-only"`. */
  public get readOnlyLabel(): string {
    return this.readStringAttribute("read-only-label", "Read-only");
  }

  public set readOnlyLabel(value: string | undefined) {
    this.writeStringAttribute("read-only-label", value);
  }

  /** Text rendered for an editable editor. Defaults to `"Editable"`. */
  public get editableLabel(): string {
    return this.readStringAttribute("editable-label", "Editable");
  }

  public set editableLabel(value: string | undefined) {
    this.writeStringAttribute("editable-label", value);
  }

  protected render(): void {
    const state = this.state;
    const model = this.#model ?? state?.editor ?? defaultEditorModel(this.getAttribute("source") ?? undefined);
    const label = this.getAttribute("label") ?? "Editor";
    const statusLabel = this.messages.status?.[model.status] ?? model.status;
    const capabilityNote = model.capabilities.readOnly ? this.#readOnlyMessage(model) : this.editableLabel;
    const editable = !model.capabilities.readOnly;
    this.setShadowHtml(`
      <style>${baseStyles()}${editorStyles()}</style>
      <section class="editor" part="panel" aria-label="${escapeHtml(label)}">
        <div class="editor__bar">
          <h2>${escapeHtml(label)}</h2>
          <span data-status>${escapeHtml(statusLabel)}</span>
        </div>
        <p class="selection">${escapeHtml(state?.selection?.feature?.title ?? this.noSelectionLabel)}</p>
        <p class="muted">${escapeHtml(capabilityNote)}</p>
        <div class="editor__actions">
          <button type="button" data-action="new" ${model.capabilities.canCreate && editable ? "" : "disabled"}>${escapeHtml(this.newLabel)}</button>
          <button type="button" data-action="save" ${model.capabilities.canUpdate && editable ? "" : "disabled"}>${escapeHtml(this.saveLabel)}</button>
          <button type="button" data-action="delete" ${model.capabilities.canDelete && editable ? "" : "disabled"}>${escapeHtml(this.deleteLabel)}</button>
        </div>
      </section>
    `);
    this.#bindActions(model);
  }

  #readOnlyMessage(model: HonuaEditorModel): string {
    const reason = this.messages.readOnlyReason;
    if (typeof reason === "function") return reason(model.capabilities.reason);
    return reason ?? model.capabilities.reason ?? this.readOnlyLabel;
  }

  #bindActions(model: HonuaEditorModel): void {
    const buttons = this.shadowRoot?.querySelectorAll<HTMLButtonElement>("button[data-action]") ?? [];
    for (const button of buttons) {
      button.addEventListener("click", () => {
        void this.runEdit(button.dataset.action ?? "update", model);
      });
    }
  }

  private async runEdit(action: string, model: HonuaEditorModel): Promise<void> {
    const feature = this.state?.selection?.feature;
    const sourceId = this.getAttribute("source") ?? model.sourceId ?? feature?.sourceId;
    if (!feature || !sourceId) return;
    const operation = action === "new" ? "create" : action === "delete" ? "delete" : "update";
    const request = { sourceId, feature, operation } as const;
    const next = await (this.controller?.applyEdit?.(request) ??
      Promise.resolve({ ...model, status: "unsupported" as const }));
    this.#model = next;
    this.dispatchTypedEvent<HonuaEditChangeDetail<T>>("honua-edit-change", {
      status: next.status,
      request,
      model: next,
    });
    this.render();
  }
}
