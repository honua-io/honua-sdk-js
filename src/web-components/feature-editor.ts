/**
 * `<honua-feature-editor>` — the production-tier capability-aware editing and
 * sketch widget (issue #680, parent epic #678).
 *
 * The element is pure presentation over
 * {@link HonuaFeatureEditorWorkflow}: it renders the schema/domain/subtype
 * derived form, the geometry workflow, staged attachments, validation,
 * per-operation availability, failure and conflict state, and turns user input
 * back into workflow calls. It imports no protocol adapter, performs no
 * transport of its own, and never reports a rejected edit as a success.
 *
 * ## Wiring
 * ```ts
 * const workflow = createFeatureEditorWorkflow({ source, subtypes });
 * const editor = document.createElement("honua-feature-editor");
 * editor.workflow = workflow;          // element subscribes and renders
 * document.body.append(editor);
 * ```
 * Geometry may additionally be driven from the map through a sketch adapter
 * (`createTerraDrawEditorSketch` in `./feature-editor-sketch.js`) — the element
 * itself never needs the map.
 *
 * ## Accessibility (NFR-001)
 * The entire workflow is reachable without touching the map canvas:
 *
 * - operation, sketch-tool, undo/redo, conflict, and submit affordances are
 *   native `<button>`s in labelled `role="group"` toolbars, with `aria-pressed`
 *   for the active operation/tool and `aria-disabled` + a visible reason
 *   whenever an operation is unavailable;
 * - every field is a labelled native control with `aria-required`,
 *   `aria-invalid`, and `aria-describedby` pointing at its own error text;
 * - geometry can be entered, replaced, or cleared entirely from the keyboard
 *   through the GeoJSON geometry textarea plus **Apply geometry** / **Clear**;
 * - validation problems and service failures render in `role="alert"` regions,
 *   the workflow message in a `role="status" aria-live="polite"` region;
 * - `Escape` cancels the draft and `Ctrl`/`Cmd`+`Z` / `Shift`+`Ctrl`/`Cmd`+`Z`
 *   drive undo / redo from anywhere inside the panel;
 * - focus and text selection survive re-renders, so typing is never
 *   interrupted by an unrelated realtime change.
 *
 * @module
 */

import type { EditSketchTool } from "../contract/edit-sketch.js";
import type { CanonicalFeature } from "../contract/types.js";
import { themedCss } from "../controls/theme-tokens.js";
import type {
  HonuaApplicationContext,
  HonuaApplicationContextChangeEvent,
  HonuaApplicationDiagnostic,
} from "./application-context.js";
import { renderCspSafeShadowHtml } from "./csp-styles.js";
import type { HonuaEditorFieldControl, HonuaEditorOperation } from "./feature-editor-model.js";
import type {
  HonuaFeatureEditorCommit,
  HonuaFeatureEditorConflictChoice,
  HonuaFeatureEditorOfflineState,
  HonuaFeatureEditorPreflight,
  HonuaFeatureEditorSnapshot,
  HonuaFeatureEditorWorkflow,
} from "./feature-editor-workflow.js";
import type { HonuaFeatureEditorMessages } from "./types.js";

const globalDom = globalThis as typeof globalThis & {
  HTMLElement?: typeof HTMLElement;
  CustomEvent?: typeof CustomEvent;
  customElements?: CustomElementRegistry;
};

const HTMLElementBase: typeof HTMLElement = globalDom.HTMLElement ?? (class {} as unknown as typeof HTMLElement);

/** Detail of the `honua-feature-edit-change` event (redacted snapshot). */
export interface HonuaFeatureEditChangeDetail<T = Record<string, unknown>> {
  readonly snapshot: HonuaFeatureEditorSnapshot<T>;
}

/** Detail of the `honua-feature-edit-commit` event (submit outcome). */
export interface HonuaFeatureEditCommitDetail<T = Record<string, unknown>> {
  readonly commit: HonuaFeatureEditorCommit<T>;
}

/** Durable offline conflict choice requested by the editor presentation. */
export interface HonuaFeatureEditOfflineConflictDetail {
  readonly choice: HonuaFeatureEditorConflictChoice;
  readonly offline: HonuaFeatureEditorOfflineState;
}

/** Presentation-only field selection. Source metadata and workflow validation remain authoritative. */
export interface HonuaFeatureEditorFieldPresentation {
  /** Exact field name. Entries set visible order; unlisted controls are not rendered. */
  readonly name: string;
  /** Optional display label; it cannot change field type, domain or editability. */
  readonly label?: string;
}

const OPERATION_LABELS: Readonly<Record<HonuaEditorOperation, string>> = {
  create: "New",
  update: "Edit",
  delete: "Delete",
};

export class HonuaFeatureEditorElement<T = Record<string, unknown>> extends HTMLElementBase {
  public static get observedAttributes(): string[] {
    return ["label"];
  }

  #workflow: HonuaFeatureEditorWorkflow<T> | undefined;
  #subscription: { remove(): void } | undefined;
  #snapshot: HonuaFeatureEditorSnapshot<T> | undefined;
  #connected = false;
  #geometryDraft: string | undefined;
  #geometryError: string | undefined;
  /**
   * The shadow-root keydown listener. Held as a stored reference because it is
   * bound to the shadow root itself, which survives every `innerHTML`
   * re-render — re-adding it per render would stack one handler per render and
   * fire the shortcut N times per keystroke.
   */
  #keydownListener: ((event: Event) => void) | undefined;
  #messages: HonuaFeatureEditorMessages = {};
  #applicationContext: HonuaApplicationContext<T> | undefined;
  #fieldPresentation: readonly HonuaFeatureEditorFieldPresentation[] | undefined;

  public get messages(): HonuaFeatureEditorMessages {
    return this.#messages;
  }
  public set messages(messages: HonuaFeatureEditorMessages | undefined) {
    this.#messages = messages ?? {};
    this.render();
  }

  /**
   * Ordered visible fields and labels. Undefined restores every schema control.
   * Fields absent from the current form are skipped. Omission never removes a
   * field from validation, defaults, mutation payloads or workflow preflight.
   */
  public get fieldPresentation(): readonly HonuaFeatureEditorFieldPresentation[] | undefined {
    return this.#fieldPresentation;
  }
  public set fieldPresentation(fields: readonly HonuaFeatureEditorFieldPresentation[] | undefined) {
    const seen = new Set<string>();
    const copied = fields?.map((field) => {
      if (
        typeof field.name !== "string" ||
        !field.name.trim() ||
        field.name !== field.name.trim() ||
        seen.has(field.name)
      ) {
        throw new TypeError("Editor field presentation requires unique, nonempty exact field names");
      }
      if (field.label !== undefined && (typeof field.label !== "string" || !field.label.trim())) {
        throw new TypeError("Editor field presentation labels must be nonempty strings");
      }
      seen.add(field.name);
      return Object.freeze({ name: field.name, ...(field.label !== undefined ? { label: field.label } : {}) });
    });
    this.#fieldPresentation = copied === undefined ? undefined : Object.freeze(copied);
    this.render();
  }

  /** The workflow this editor renders. Setting it re-subscribes and re-renders. */
  public get workflow(): HonuaFeatureEditorWorkflow<T> | undefined {
    return this.#workflow;
  }

  public set workflow(workflow: HonuaFeatureEditorWorkflow<T> | undefined) {
    if (this.#workflow === workflow) return;
    this.#subscription?.remove();
    this.#subscription = undefined;
    this.#workflow = workflow;
    this.#geometryDraft = undefined;
    this.#geometryError = undefined;
    this.#snapshot = workflow?.snapshot();
    // Only hold a subscription while connected; `connectedCallback` re-takes it
    // so a detached-then-reinserted element resumes updating.
    if (this.#connected) this.#subscribe();
    this.render();
  }

  /** Takes the workflow subscription, unless one is already held. */
  #subscribe(): void {
    const workflow = this.#workflow;
    if (!workflow || this.#subscription) return;
    // State may have moved on while detached; re-read before listening.
    this.#snapshot = workflow.snapshot();
    this.#subscription = workflow.subscribe((snapshot) => {
      this.#snapshot = snapshot;
      this.#publishApplicationState(snapshot);
      this.#dispatch("honua-feature-edit-change", { snapshot });
      this.render();
    });
  }

  /** Application shell context assigned and driven by `mountHonuaApplication()`. */
  public get applicationContext(): HonuaApplicationContext<T> | undefined {
    return this.#applicationContext;
  }

  public set applicationContext(context: HonuaApplicationContext<T> | undefined) {
    if (context === this.#applicationContext) return;
    this.#applicationContext = context;
    this.#applyApplicationContext();
  }

  public honuaApplicationContextConnected(context: HonuaApplicationContext<T>): void {
    this.applicationContext = context;
  }

  public honuaApplicationContextChanged(event: HonuaApplicationContextChangeEvent<T>): void {
    if (event.current !== this.#applicationContext?.snapshot) return;
    this.#applyApplicationContext(event);
  }

  public honuaApplicationContextDisconnected(context: HonuaApplicationContext<T>): void {
    if (this.#applicationContext === context) this.applicationContext = undefined;
  }

  /** Equivalent to setting `.workflow`. */
  public connect(workflow: HonuaFeatureEditorWorkflow<T>): void {
    this.workflow = workflow;
  }

  /**
   * The feature `update` / `delete` drafts open on. Hosts assign this from
   * their own selection state (table row, map click, search result); it is
   * forwarded to the workflow so per-operation availability reflects it
   * immediately. The element never reads the map.
   */
  public get selectedFeature(): CanonicalFeature<T> | undefined {
    return this.#workflow?.selection();
  }

  public set selectedFeature(feature: CanonicalFeature<T> | undefined) {
    this.#workflow?.setSelection(feature);
    const context = this.#applicationContext;
    if (!context || context.disposed) return;
    const sourceId = this.#workflow?.source.descriptor.id;
    const selection = feature && sourceId ? [{ ...feature, sourceId }] : [];
    if (!sameApplicationValue(context.snapshot.selection, selection)) context.update({ selection });
  }

  /** The last snapshot rendered. */
  public get snapshot(): HonuaFeatureEditorSnapshot<T> | undefined {
    return this.#snapshot;
  }

  /** Credential-free, transport-free review of the current draft. */
  public preflight(): HonuaFeatureEditorPreflight | undefined {
    return this.#workflow?.preflight();
  }

  public attributeChangedCallback(): void {
    this.render();
  }

  public connectedCallback(): void {
    this.#connected = true;
    if (!this.shadowRoot && typeof this.attachShadow === "function") this.attachShadow({ mode: "open" });
    this.#subscribe();
    this.#armKeyboard();
    this.render();
  }

  public disconnectedCallback(): void {
    this.#connected = false;
    this.#subscription?.remove();
    this.#subscription = undefined;
    this.#releaseKeyboard();
  }

  /**
   * Attaches the panel-wide keyboard shortcuts once per connection.
   *
   * Deliberately not part of `#bind()`: `#bind()` runs on every render and
   * re-attaches listeners to freshly created children (which the `innerHTML`
   * swap discarded), but the shadow root persists, so a listener added there
   * per render would accumulate. The handler reads `this.#workflow` at event
   * time rather than closing over it, so replacing the workflow never leaves a
   * shortcut driving the previous one.
   */
  #armKeyboard(): void {
    const root = this.shadowRoot;
    if (!root || this.#keydownListener) return;
    const listener = (event: Event): void => {
      const workflow = this.#workflow;
      if (!workflow) return;
      const keyboard = event as KeyboardEvent;
      if (keyboard.key === "Escape") {
        workflow.cancel();
        return;
      }
      if (keyboard.key === "Tab") {
        commitEditedField(workflow, keyboard.composedPath()[0]);
        return;
      }
      if ((keyboard.ctrlKey || keyboard.metaKey) && keyboard.key.toLowerCase() === "z") {
        keyboard.preventDefault();
        if (keyboard.shiftKey) workflow.redo();
        else workflow.undo();
      }
    };
    root.addEventListener("keydown", listener);
    this.#keydownListener = listener;
  }

  /** Releases the shadow-root keyboard listener. Re-armed by `connectedCallback`. */
  #releaseKeyboard(): void {
    const listener = this.#keydownListener;
    if (!listener) return;
    this.shadowRoot?.removeEventListener("keydown", listener);
    this.#keydownListener = undefined;
  }

  // ── rendering ──────────────────────────────────────────────────────────

  protected render(): void {
    const root = this.shadowRoot;
    if (!root || !this.#connected) return;
    const focus = captureFocus(root);
    renderCspSafeShadowHtml(root, this.#html());
    this.#bind(root);
    restoreFocus(root, focus);
  }

  #html(): string {
    const label = this.#messages.label ?? this.#attr("label") ?? "Feature editor";
    const snapshot = this.#snapshot;
    if (!snapshot) {
      return `
        <style>${editorStyles()}</style>
        <section class="panel" part="panel" role="region" aria-label="${escapeAttribute(label)}">
          <div class="bar"><h2>${escapeHtml(label)}</h2></div>
          ${this.#applicationPresentationHtml()}
          <p class="empty" role="status">${escapeHtml(this.#messages.noWorkflow ?? "No edit workflow is attached. Set .workflow to an editable source's workflow.")}</p>
        </section>
      `;
    }
    return `
      <style>${editorStyles()}</style>
      <section class="panel" part="panel" role="region" aria-label="${escapeAttribute(label)}">
        <div class="bar">
          <h2>${escapeHtml(label)}</h2>
          <span class="state" data-state>${escapeHtml(this.#messages.status?.[snapshot.status] ?? snapshot.status)}${snapshot.dirty ? ` • ${escapeHtml(this.#messages.unsaved ?? "unsaved")}` : ""}</span>
        </div>
        ${this.#applicationPresentationHtml()}
        ${this.#operationsHtml(snapshot, label)}
        ${this.#conflictHtml(snapshot)}
        ${this.#formHtml(snapshot)}
        ${this.#geometryHtml(snapshot, label)}
        ${this.#attachmentsHtml(snapshot)}
        ${this.#problemsHtml(snapshot)}
        <p class="status" part="status" role="status" aria-live="polite" data-status>${escapeHtml(snapshot.message)}</p>
        ${this.#actionsHtml(snapshot)}
      </section>
    `;
  }

  #applyApplicationContext(event?: HonuaApplicationContextChangeEvent<T>): void {
    const context = this.#applicationContext;
    if (!context) {
      this.removeAttribute("data-honua-status");
      this.removeAttribute("aria-disabled");
      this.render();
      return;
    }
    const snapshot = context.snapshot;
    this.setAttribute("data-honua-status", snapshot.status);
    this.setAttribute("lang", snapshot.locale.locale);
    this.setAttribute("dir", snapshot.locale.direction ?? "auto");
    this.toggleAttribute("aria-disabled", snapshot.authorization.status === "unauthorized");
    if (event?.changed.includes("authorization") || event?.changed.includes("binding")) this.#workflow?.cancel();
    if (!event || event.changed.includes("selection")) {
      const sourceId = this.#workflow?.source.descriptor.id;
      if (sourceId) this.#workflow?.setSelection(canonicalFeatureForSource<T>(snapshot.selection, sourceId));
    }
    this.render();
  }

  #publishApplicationState(snapshot: HonuaFeatureEditorSnapshot<T>): void {
    const context = this.#applicationContext;
    const workflow = this.#workflow;
    if (!context || !workflow || context.disposed || context.snapshot.authorization.status === "unauthorized") return;
    const componentId = "honua-feature-editor";
    const sourceId = workflow.source.descriptor.id;
    const edit = {
      componentId,
      sourceId,
      status: snapshot.status,
      operation: snapshot.operation,
      identity: snapshot.identity,
      dirty: snapshot.dirty,
      mutationReceipt: snapshot.mutationReceipt,
    };
    const retainEdit =
      snapshot.dirty ||
      snapshot.busy ||
      snapshot.status === "draft" ||
      snapshot.status === "queued" ||
      snapshot.status === "rejected" ||
      snapshot.status === "conflict" ||
      snapshot.mutationReceipt !== undefined;
    const edits = [
      ...context.snapshot.edits.filter((entry) => !ownedApplicationEntry(entry, componentId, sourceId)),
      ...(retainEdit ? [edit] : []),
    ];
    const editorDiagnostics: HonuaApplicationDiagnostic[] = snapshot.failures.map((failure) => ({
      code: `feature-editor-${failure.kind}`,
      message: failure.description,
      severity: "error",
      componentId,
      status: snapshot.status === "unsupported" ? "unsupported" : "failed",
    }));
    if (snapshot.conflict) {
      editorDiagnostics.push({
        code: "feature-editor-conflict",
        message: snapshot.conflict.reason,
        severity: "warning",
        componentId,
        status: "degraded",
      });
    }
    const diagnostics = [
      ...context.snapshot.diagnostics.filter((entry) => entry.componentId !== componentId),
      ...editorDiagnostics,
    ];
    const update = {
      ...(!sameApplicationValue(context.snapshot.edits, edits) ? { edits } : {}),
      ...(!sameApplicationValue(context.snapshot.diagnostics, diagnostics) ? { diagnostics } : {}),
    };
    if (Object.keys(update).length > 0) context.update(update);
  }

  #applicationPresentationHtml(): string {
    const context = this.#applicationContext;
    if (!context) return "";
    const presentation = context.statusPresentation();
    const diagnostics = context.snapshot.diagnostics.filter(
      (diagnostic) => diagnostic.componentId === undefined || diagnostic.componentId === "honua-feature-editor",
    );
    return `<div data-application-presentation>
      <p class="status" data-application-status role="${presentation.role}" aria-live="${presentation.ariaLive}" aria-busy="${String(presentation.busy)}">${escapeHtml(presentation.label)}</p>
      ${diagnostics.map((diagnostic) => `<p class="problem" role="${diagnostic.severity === "error" ? "alert" : "status"}" data-application-diagnostic="${escapeAttribute(diagnostic.code)}">${escapeHtml(diagnostic.message)}</p>`).join("")}
    </div>`;
  }

  #operationsHtml(snapshot: HonuaFeatureEditorSnapshot<T>, label: string): string {
    const buttons = snapshot.operations
      .map((availability) => {
        const active = snapshot.operation === availability.operation && snapshot.status !== "idle";
        const disabled = availability.available ? "" : ' disabled aria-disabled="true"';
        const title = availability.reason ? ` title="${escapeAttribute(availability.reason)}"` : "";
        return `<button type="button" part="operation" data-operation="${availability.operation}" aria-pressed="${String(active)}"${disabled}${title}>${escapeHtml(this.#messages.operationLabels?.[availability.operation] ?? OPERATION_LABELS[availability.operation])}</button>`;
      })
      .join("");
    const blocked = snapshot.operations.filter((availability) => !availability.available && availability.reason);
    const reasons =
      blocked.length === 0
        ? ""
        : `<ul class="reasons" data-operation-reasons>${blocked
            .map(
              (availability) =>
                `<li data-operation-reason="${availability.operation}" data-code="${escapeAttribute(availability.code ?? "")}">${escapeHtml(`${this.#messages.operationLabels?.[availability.operation] ?? OPERATION_LABELS[availability.operation]}: ${availability.reason}`)}</li>`,
            )
            .join("")}</ul>`;
    return `
      <div class="segmented" role="group" aria-label="${escapeAttribute(this.#messages.operationsLabel?.(label) ?? `${label} operations`)}">${buttons}</div>
      ${reasons}
    `;
  }

  #conflictHtml(snapshot: HonuaFeatureEditorSnapshot<T>): string {
    const conflict = snapshot.conflict;
    if (!conflict) return "";
    const detail =
      conflict.versionField && (conflict.mine !== undefined || conflict.theirs !== undefined)
        ? `<p class="muted" data-conflict-detail>${escapeHtml(
            `${conflict.versionField}: yours ${describeToken(conflict.mine)}, theirs ${describeToken(conflict.theirs)}`,
          )}</p>`
        : "";
    const choices = conflict.choices
      .map(
        (choice) =>
          `<button type="button" part="conflict" data-conflict="${choice}">${escapeHtml(this.#messages.conflictChoices?.[choice] ?? CONFLICT_LABELS[choice])}</button>`,
      )
      .join("");
    return `
      <div class="conflict" part="conflict-panel" role="group" aria-label="${escapeAttribute(this.#messages.conflictLabel ?? "Resolve conflicting change")}" data-conflict-panel>
        <p role="alert" data-conflict-reason>${escapeHtml(conflict.reason)}</p>
        ${detail}
        <div class="actions">${choices}</div>
      </div>
    `;
  }

  #formHtml(snapshot: HonuaFeatureEditorSnapshot<T>): string {
    const form = snapshot.form;
    if (!form) return "";
    if (form.controls.length === 0) {
      return `<p class="empty" role="status">${escapeHtml(this.#messages.noFields ?? "This source publishes no editable field metadata.")}</p>`;
    }
    const controls =
      this.#fieldPresentation === undefined
        ? form.controls
        : this.#fieldPresentation.flatMap((presentation) => {
            const control = form.controls.find((candidate) => candidate.name === presentation.name);
            return control ? [{ ...control, label: presentation.label ?? control.label }] : [];
          });
    return `
      <fieldset class="fields" part="fields">
        <legend>${escapeHtml(form.subtype?.name ? `Attributes — ${form.subtype.name}` : "Attributes")}</legend>
        ${controls.map((control) => this.#controlHtml(control)).join("")}
      </fieldset>
    `;
  }

  #controlHtml(control: HonuaEditorFieldControl): string {
    const id = `honua-field-${cssSafe(control.name)}`;
    const errorId = `${id}-error`;
    const invalid = control.errors.length > 0;
    const described = invalid ? ` aria-describedby="${errorId}"` : "";
    const common =
      `id="${id}" data-field="${escapeAttribute(control.name)}"` +
      `${control.required ? ' aria-required="true" required' : ""}` +
      `${invalid ? ' aria-invalid="true"' : ""}` +
      `${control.readOnly ? " disabled" : ""}${described}`;
    const value = stringValue(control.value);
    let field: string;
    if (control.kind === "select") {
      const options = [
        control.required && value === "" ? '<option value="">Select…</option>' : "",
        ...(control.choices ?? []).map(
          (choice) =>
            `<option value="${escapeAttribute(choice.value)}"${choice.value === value ? " selected" : ""}>${escapeHtml(choice.label)}</option>`,
        ),
        ...(control.required ? [] : ['<option value="">(none)</option>']),
      ].join("");
      field = `<select ${common}>${options}</select>`;
    } else if (control.kind === "checkbox") {
      field = `<input type="checkbox" ${common}${value === "true" ? " checked" : ""} />`;
    } else if (control.kind === "textarea") {
      field = `<textarea ${common}${control.maxLength ? ` maxlength="${control.maxLength}"` : ""} rows="3">${escapeHtml(value)}</textarea>`;
    } else {
      const type = control.kind === "number" ? "number" : control.kind === "text" ? "text" : control.kind;
      const bounds =
        control.kind === "number"
          ? `${control.min !== undefined ? ` min="${control.min}"` : ""}${control.max !== undefined ? ` max="${control.max}"` : ""}`
          : "";
      field = `<input type="${type}" ${common} value="${escapeAttribute(value)}"${control.maxLength ? ` maxlength="${control.maxLength}"` : ""}${bounds} />`;
    }
    const hints = [
      control.readOnly ? "read-only" : "",
      control.required ? "required" : control.nullable ? "" : "not nullable",
      control.subtypeField ? "subtype" : "",
    ].filter(Boolean);
    return `
      <div class="field" part="field">
        <label for="${id}">${escapeHtml(control.label)}${control.required ? '<span aria-hidden="true"> *</span>' : ""}</label>
        ${field}
        ${hints.length > 0 ? `<p class="hint">${escapeHtml(hints.join(" • "))}</p>` : ""}
        ${invalid ? `<p class="error" id="${errorId}" data-error-for="${escapeAttribute(control.name)}">${escapeHtml(control.errors.join(" "))}</p>` : ""}
      </div>
    `;
  }

  #geometryHtml(snapshot: HonuaFeatureEditorSnapshot<T>, label: string): string {
    const sketch = snapshot.sketch;
    if (!sketch) return "";
    const tools = sketch.tools
      .map((capability) => {
        const disabled = capability.state === "supported" ? "" : ' disabled aria-disabled="true"';
        const title = capability.reason ? ` title="${escapeAttribute(capability.reason)}"` : "";
        return `<button type="button" part="sketch-tool" data-sketch-tool="${capability.tool}" aria-pressed="${String(sketch.activeTool === capability.tool)}"${disabled}${title}>${escapeHtml(this.#messages.toolLabels?.[capability.tool] ?? toolLabel(capability.tool))}</button>`;
      })
      .join("");
    const text = this.#geometryDraft ?? (sketch.geometry ? JSON.stringify(sketch.geometry) : "");
    return `
      <fieldset class="geometry" part="geometry">
        <legend>${escapeHtml(this.#messages.geometryLabel ?? "Geometry")}</legend>
        <div class="segmented" role="group" aria-label="${escapeAttribute(this.#messages.sketchToolsLabel?.(label) ?? `${label} sketch tools`)}">${tools}</div>
        <label for="honua-geometry-json">${escapeHtml(this.#messages.geometryJsonLabel ?? "Geometry (GeoJSON)")}</label>
        <textarea id="honua-geometry-json" data-geometry-json rows="3" spellcheck="false" placeholder='{"type":"Point","coordinates":[0,0]}'>${escapeHtml(text)}</textarea>
        <div class="actions">
          <button type="button" data-action="apply-geometry">${escapeHtml(this.#messages.applyGeometry ?? "Apply geometry")}</button>
          <button type="button" data-action="clear-geometry"${sketch.geometry ? "" : " disabled"}>${escapeHtml(this.#messages.clearGeometry ?? "Clear geometry")}</button>
        </div>
        <p class="hint" data-geometry-state>${escapeHtml(geometryStateText(sketch))}</p>
        ${this.#geometryError ? `<p class="error" role="alert" data-geometry-error>${escapeHtml(this.#geometryError)}</p>` : ""}
      </fieldset>
    `;
  }

  #attachmentsHtml(snapshot: HonuaFeatureEditorSnapshot<T>): string {
    if (!snapshot.form) return "";
    if (!snapshot.attachmentsSupported) {
      return `
        <fieldset class="attachments" part="attachments">
          <legend>${escapeHtml(this.#messages.attachmentsLabel ?? "Attachments")}</legend>
          <p class="empty" role="status" data-attachments-unsupported>${escapeHtml(this.#messages.attachmentsUnsupported ?? "This source does not support attachments.")}</p>
        </fieldset>
      `;
    }
    const staged =
      snapshot.attachments.length === 0
        ? `<p class="hint">${escapeHtml(this.#messages.noAttachments ?? "No attachments staged.")}</p>`
        : `<ul class="staged" role="list">${snapshot.attachments
            .map(
              (draft) =>
                `<li role="listitem" data-attachment-index="${draft.index}" data-attachment-status="${draft.status}">${escapeHtml(
                  `${draft.name} — ${draft.status}${draft.error ? `: ${draft.error}` : ""}`,
                )}</li>`,
            )
            .join("")}</ul>`;
    return `
      <fieldset class="attachments" part="attachments">
        <legend>${escapeHtml(this.#messages.attachmentsLabel ?? "Attachments")}</legend>
        <label for="honua-attachment-file">${escapeHtml(this.#messages.addAttachment ?? "Add an attachment")}</label>
        <input type="file" id="honua-attachment-file" data-attachment-input />
        ${staged}
      </fieldset>
    `;
  }

  #problemsHtml(snapshot: HonuaFeatureEditorSnapshot<T>): string {
    const formErrors = snapshot.form?.formErrors ?? [];
    const fieldErrorCount = (snapshot.form?.controls ?? []).filter((control) => control.errors.length > 0).length;
    const visibleNames = this.#fieldPresentation && new Set(this.#fieldPresentation.map((field) => field.name));
    const omittedErrors = visibleNames
      ? (snapshot.form?.controls ?? []).filter(
          (control) => !visibleNames.has(control.name) && control.errors.length > 0,
        )
      : [];
    const validation =
      formErrors.length === 0 && fieldErrorCount === 0
        ? ""
        : `<div class="problems" role="alert" data-validation>
            <p>${escapeHtml(
              fieldErrorCount > 0
                ? (this.#messages.validation?.(fieldErrorCount) ??
                    `${fieldErrorCount} field${fieldErrorCount === 1 ? "" : "s"} need attention before this edit can be sent.`)
                : (this.#messages.validationDraft ?? "This draft cannot be sent yet."),
            )}</p>
            ${formErrors.length > 0 ? `<ul>${formErrors.map((message) => `<li>${escapeHtml(message)}</li>`).join("")}</ul>` : ""}
            ${omittedErrors.length > 0 ? `<ul>${omittedErrors.map((control) => `<li data-omitted-field-error="${escapeAttribute(control.name)}">${escapeHtml(`${control.label}: ${control.errors.join(" ")}`)}</li>`).join("")}</ul>` : ""}
          </div>`;
    const failures =
      snapshot.failures.length === 0
        ? ""
        : `<div class="problems" role="alert" data-failures><ul class="failures">${snapshot.failures
            .map(
              (failure) =>
                `<li data-failure-kind="${failure.kind}">${escapeHtml(`${failure.kind}: ${failure.description}`)}</li>`,
            )
            .join("")}</ul></div>`;
    return `${validation}${failures}`;
  }

  #actionsHtml(snapshot: HonuaFeatureEditorSnapshot<T>): string {
    const hasDraft = snapshot.form !== undefined;
    const blockedByConflict = snapshot.conflict !== undefined;
    const offlineQueued = snapshot.status === "queued";
    const submitDisabled =
      !hasDraft || snapshot.busy || offlineQueued || blockedByConflict || snapshot.form?.valid === false;
    return `
      <div class="actions" role="group" aria-label="${escapeAttribute(this.#messages.editActionsLabel ?? "Edit actions")}">
        <button type="button" part="submit" data-action="submit"${submitDisabled ? " disabled" : ""}>${escapeHtml(
          snapshot.operation === "delete"
            ? (this.#messages.deleteFeature ?? "Delete feature")
            : (this.#messages.submit ?? "Submit"),
        )}</button>
        <button type="button" data-action="retry"${snapshot.status === "rejected" && !snapshot.busy ? "" : " disabled"}>${escapeHtml(this.#messages.retry ?? "Retry")}</button>
        <button type="button" data-action="undo"${snapshot.undo.canUndo && !offlineQueued ? "" : " disabled"}>${escapeHtml(this.#messages.undo ?? "Undo")}</button>
        <button type="button" data-action="redo"${snapshot.undo.canRedo && !offlineQueued ? "" : " disabled"}>${escapeHtml(this.#messages.redo ?? "Redo")}</button>
        <button type="button" data-action="discard"${hasDraft && snapshot.dirty && !offlineQueued ? "" : " disabled"}>${escapeHtml(this.#messages.revert ?? "Revert")}</button>
        <button type="button" data-action="cancel"${hasDraft && !snapshot.busy && !offlineQueued ? "" : " disabled"}>${escapeHtml(this.#messages.cancel ?? "Cancel")}</button>
      </div>
    `;
  }

  // ── event binding ──────────────────────────────────────────────────────

  #bind(root: ShadowRoot): void {
    const workflow = this.#workflow;
    if (!workflow) return;

    root.querySelectorAll<HTMLButtonElement>("button[data-operation]").forEach((button) => {
      button.addEventListener("click", () => {
        const operation = button.dataset.operation as HonuaEditorOperation | undefined;
        if (operation) this.#dispatchOperation(operation);
      });
    });

    root.querySelectorAll<HTMLButtonElement>("button[data-conflict]").forEach((button) => {
      button.addEventListener("click", () => {
        const choice = button.dataset.conflict as HonuaFeatureEditorConflictChoice | undefined;
        if (!choice) return;
        const offline = this.#snapshot?.offline;
        if (offline?.state === "conflicted") {
          this.#dispatch("honua-feature-edit-offline-conflict", { choice, offline });
          return;
        }
        workflow.resolveConflict(choice);
      });
    });

    root.querySelectorAll<HTMLButtonElement>("button[data-sketch-tool]").forEach((button) => {
      button.addEventListener("click", () => {
        const tool = button.dataset.sketchTool as EditSketchTool | undefined;
        if (tool) workflow.startSketch(tool);
      });
    });

    root.querySelectorAll<HTMLElement>("[data-field]").forEach((input) => {
      const name = input.dataset.field;
      if (!name) return;
      input.addEventListener("change", () => {
        if (!committedBeforeTab.has(input)) workflow.setValue(name, controlValue(input));
      });
    });

    root.querySelectorAll<HTMLButtonElement>("button[data-action]").forEach((button) => {
      button.addEventListener("click", () => {
        void this.#runAction(button.dataset.action ?? "");
      });
    });

    root.querySelector<HTMLInputElement>("[data-attachment-input]")?.addEventListener("change", (event) => {
      const input = event.currentTarget as HTMLInputElement | null;
      const file = input?.files?.[0];
      if (file) workflow.stageAttachment(file, { name: file.name, contentType: file.type || undefined });
      if (input) input.value = "";
    });

    const geometry = root.querySelector<HTMLTextAreaElement>("[data-geometry-json]");
    geometry?.addEventListener("input", () => {
      this.#geometryDraft = geometry.value;
    });

    // No shadow-root-level listener here: those survive the `innerHTML` swap
    // and would stack per render. See `#armKeyboard()`.
  }

  #dispatchOperation(operation: HonuaEditorOperation): void {
    const workflow = this.#workflow;
    if (!workflow) return;
    this.#geometryDraft = undefined;
    this.#geometryError = undefined;
    // `update` / `delete` open on the workflow's recorded selection, which the
    // host feeds through `.selectedFeature` — the element never reaches into
    // the map itself.
    workflow.begin(operation);
  }

  async #runAction(action: string): Promise<void> {
    const workflow = this.#workflow;
    if (!workflow) return;
    if (action === "submit" || action === "retry") {
      const commit = action === "retry" ? await workflow.retry() : await workflow.submit();
      this.#dispatch("honua-feature-edit-commit", { commit });
      return;
    }
    if (action === "undo") {
      workflow.undo();
      this.#geometryDraft = undefined;
      return;
    }
    if (action === "redo") {
      workflow.redo();
      this.#geometryDraft = undefined;
      return;
    }
    if (action === "discard") {
      workflow.discardChanges();
      this.#geometryDraft = undefined;
      return;
    }
    if (action === "cancel") {
      workflow.cancel();
      this.#geometryDraft = undefined;
      return;
    }
    if (action === "clear-geometry") {
      this.#geometryDraft = undefined;
      this.#geometryError = undefined;
      workflow.setGeometry(this.#activeTool(), null);
      return;
    }
    if (action === "apply-geometry") this.#applyGeometryFromText();
  }

  #applyGeometryFromText(): void {
    const workflow = this.#workflow;
    if (!workflow) return;
    const text = (this.#geometryDraft ?? "").trim();
    if (text === "") {
      this.#geometryError = "Enter a GeoJSON geometry, or use Clear geometry.";
      this.render();
      return;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      this.#geometryError = "That is not valid JSON.";
      this.render();
      return;
    }
    if (!isEditableGeometry(parsed)) {
      this.#geometryError =
        'A geometry needs a GeoJSON "type" (for example {"type":"Point","coordinates":[0,0]}) or an Esri x/y, rings, or paths shape.';
      this.render();
      return;
    }
    this.#geometryError = undefined;
    this.#geometryDraft = undefined;
    workflow.setGeometry(this.#activeTool(parsed), parsed);
  }

  #activeTool(geometry?: Record<string, unknown>): EditSketchTool {
    const snapshot = this.#snapshot;
    const active = snapshot?.sketch?.activeTool;
    if (active) return active;
    const inferred = geometry ? inferSketchTool(geometry) : undefined;
    if (inferred) return inferred;
    const supported = snapshot?.sketch?.tools.find((capability) => capability.state === "supported");
    return supported?.tool ?? "point";
  }

  #dispatch(name: string, detail: unknown): void {
    if (!globalDom.CustomEvent || typeof this.dispatchEvent !== "function") return;
    this.dispatchEvent(new globalDom.CustomEvent(name, { bubbles: true, composed: true, detail }));
  }

  #attr(name: string): string | null {
    return typeof this.getAttribute === "function" ? this.getAttribute(name) : null;
  }
}

/** Registers `<honua-feature-editor>`; skipped when the tag is already defined. */
export function defineHonuaFeatureEditor(registry = globalDom.customElements): void {
  if (!registry) return;
  if (!registry.get("honua-feature-editor")) {
    registry.define("honua-feature-editor", HonuaFeatureEditorElement);
  }
}

// ── helpers ──────────────────────────────────────────────────────────────

const CONFLICT_LABELS: Readonly<Record<HonuaFeatureEditorConflictChoice, string>> = {
  "keep-mine": "Keep my changes",
  "discard-mine": "Discard my changes",
  reload: "Reload the feature",
};

function toolLabel(tool: EditSketchTool): string {
  return tool.charAt(0).toUpperCase() + tool.slice(1);
}

/**
 * Whether a parsed geometry may be handed back to the workflow.
 *
 * The contract carries protocol-shaped geometry (`Record<string, unknown>`), so
 * a GeoServices source round-trips Esri geometry, not GeoJSON. Requiring a
 * GeoJSON `type` here would make the element render a geometry in the textarea
 * that **Apply geometry** then refuses — which also strands the keyboard-only
 * geometry path (NFR-001) on every Esri-backed source.
 */
function isEditableGeometry(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const candidate = value as Record<string, unknown>;
  if (typeof candidate.type === "string") return true;
  if (typeof candidate.x === "number" && typeof candidate.y === "number") return true;
  return Array.isArray(candidate.rings) || Array.isArray(candidate.paths) || Array.isArray(candidate.points);
}

/** Best-effort tool for a geometry, across GeoJSON and Esri shapes. */
function inferSketchTool(geometry: Record<string, unknown>): EditSketchTool | undefined {
  const type = typeof geometry.type === "string" ? geometry.type.toLowerCase() : "";
  if (type.includes("polygon")) return "polygon";
  if (type.includes("line")) return "line";
  if (type.includes("point")) return "point";
  if (Array.isArray(geometry.rings)) return "polygon";
  if (Array.isArray(geometry.paths)) return "line";
  if (Array.isArray(geometry.points) || (typeof geometry.x === "number" && typeof geometry.y === "number")) {
    return "point";
  }
  return undefined;
}

function geometryStateText(sketch: NonNullable<HonuaFeatureEditorSnapshot<unknown>["sketch"]>): string {
  const snapping = sketch.snapping.enabled ? `snapping on (${sketch.snapping.tolerance}px)` : "snapping off";
  if (sketch.status === "sketching") return `Sketching with ${sketch.activeTool ?? "a tool"} — ${snapping}`;
  if (sketch.geometry === null) return `Geometry cleared — ${snapping}`;
  if (sketch.geometry === undefined) return `No geometry yet — ${snapping}`;
  return `Geometry ready — ${snapping}`;
}

function describeToken(token: unknown): string {
  if (token === undefined) return "unknown";
  if (token === null) return "none";
  return String(token);
}

function stringValue(value: unknown): string {
  if (value === undefined || value === null) return "";
  if (typeof value === "boolean") return String(value);
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

function controlValue(input: HTMLElement): string | boolean | null {
  const candidate = input as unknown as { type?: string; checked?: boolean; value?: string };
  if (candidate.type === "checkbox") return candidate.checked === true;
  return candidate.value ?? null;
}

/** Fields already recorded on Tab, whose `change` fires as the re-render replaces them. */
const committedBeforeTab = new WeakSet<HTMLElement>();

function fieldEdited(input: HTMLElement): boolean {
  const control = input as HTMLInputElement & HTMLSelectElement;
  if ((control as HTMLInputElement).type === "checkbox") return control.checked !== control.defaultChecked;
  if (control.localName === "select")
    return [...control.options].some((option) => option.selected !== option.defaultSelected);
  return control.value !== control.defaultValue;
}

/**
 * Records a field edited before Tab moves focus on. Waiting for its `change`
 * event would re-render while the browser moves focus, dropping focus out of
 * the editor; recording it first keeps Tab moving to the next field.
 */
function commitEditedField<T>(workflow: HonuaFeatureEditorWorkflow<T>, target: EventTarget | undefined): void {
  if (!(target instanceof HTMLElement) || !target.dataset.field || !fieldEdited(target)) return;
  committedBeforeTab.add(target);
  workflow.setValue(target.dataset.field, controlValue(target));
}

interface FocusMemento {
  readonly id: string;
  readonly selectionStart?: number;
  readonly selectionEnd?: number;
}

function captureFocus(root: ShadowRoot): FocusMemento | undefined {
  const active = root.activeElement as
    | (Element & { id?: string; selectionStart?: number; selectionEnd?: number })
    | null;
  if (!active?.id) return undefined;
  return {
    id: active.id,
    ...(typeof active.selectionStart === "number" ? { selectionStart: active.selectionStart } : {}),
    ...(typeof active.selectionEnd === "number" ? { selectionEnd: active.selectionEnd } : {}),
  };
}

function restoreFocus(root: ShadowRoot, memento: FocusMemento | undefined): void {
  if (!memento) return;
  const next = root.querySelector<HTMLElement & { setSelectionRange?(start: number, end: number): void }>(
    `#${cssEscape(memento.id)}`,
  );
  if (!next || typeof next.focus !== "function") return;
  next.focus();
  if (memento.selectionStart !== undefined && typeof next.setSelectionRange === "function") {
    try {
      next.setSelectionRange(memento.selectionStart, memento.selectionEnd ?? memento.selectionStart);
    } catch {
      // Controls without a text selection model (checkbox, select) throw here.
    }
  }
}

/** Field names become element ids; keep them selector-safe without a regex backtrack. */
function cssSafe(value: string): string {
  let out = "";
  for (const char of value) {
    out += /[A-Za-z0-9_-]/.test(char) ? char : "_";
  }
  return out;
}

function cssEscape(value: string): string {
  return cssSafe(value);
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function escapeAttribute(value: string): string {
  return escapeHtml(value).replace(/'/g, "&#39;");
}

function canonicalFeatureForSource<T>(
  selection: readonly unknown[],
  sourceId: string,
): CanonicalFeature<T> | undefined {
  const candidate = selection.find(
    (entry) =>
      isRecord(entry) && isRecord(entry.attributes) && (entry.sourceId === undefined || entry.sourceId === sourceId),
  );
  if (!candidate || !isRecord(candidate) || !isRecord(candidate.attributes)) return undefined;
  return {
    ...(typeof candidate.id === "string" || typeof candidate.id === "number" ? { id: candidate.id } : {}),
    attributes: candidate.attributes as T,
    ...(candidate.geometry === undefined
      ? {}
      : { geometry: (candidate.geometry as Record<string, unknown> | null) ?? null }),
  };
}

function ownedApplicationEntry(entry: unknown, componentId: string, sourceId: string): boolean {
  return isRecord(entry) && entry.componentId === componentId && entry.sourceId === sourceId;
}

function sameApplicationValue(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Structural styles, themable through the shared `--honua-ui-*` properties. */
function editorStyles(): string {
  return themedCss`
    :host {
      box-sizing: border-box;
      color: var(--honua-ui-fg);
      display: block;
      font: 14px/1.4 system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    }
    *, *::before, *::after { box-sizing: inherit; }
    .panel {
      background: var(--honua-ui-bg);
      border: 1px solid var(--honua-ui-border);
      border-radius: 8px;
      display: grid;
      gap: 10px;
      min-width: 240px;
      padding: 12px;
    }
    .bar { align-items: center; display: flex; gap: 8px; justify-content: space-between; }
    h2 { font-size: 14px; margin: 0; }
    .state { color: var(--honua-ui-muted); font-size: 12px; }
    button {
      background: var(--honua-ui-bg);
      border: 1px solid var(--honua-ui-border);
      border-radius: 6px;
      color: inherit;
      cursor: pointer;
      font: inherit;
      min-height: 32px;
      padding: 0 10px;
    }
    button:disabled { cursor: not-allowed; opacity: 0.55; }
    button[aria-pressed="true"] {
      background: var(--honua-ui-accent);
      border-color: var(--honua-ui-accent);
      color: var(--honua-ui-accent-fg);
    }
    .segmented { display: flex; flex-wrap: wrap; gap: 6px; }
    .actions { display: flex; flex-wrap: wrap; gap: 6px; }
    fieldset {
      border: 1px solid var(--honua-ui-border);
      border-radius: 6px;
      display: grid;
      gap: 8px;
      margin: 0;
      padding: 8px 10px 10px;
    }
    legend { color: var(--honua-ui-muted); font-size: 12px; padding: 0 4px; }
    label { display: block; font-size: 12px; font-weight: 600; }
    input, select, textarea {
      background: var(--honua-ui-bg);
      border: 1px solid var(--honua-ui-muted);
      border-radius: 6px;
      color: inherit;
      font: inherit;
      min-height: 32px;
      padding: 4px 8px;
      width: 100%;
    }
    input[type="checkbox"] { min-height: 0; width: auto; }
    textarea { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; resize: vertical; }
    [aria-invalid="true"] { border-color: var(--honua-ui-danger); }
    .field { display: grid; gap: 4px; }
    .hint { color: var(--honua-ui-muted); font-size: 12px; margin: 0; }
    .empty { color: var(--honua-ui-muted); margin: 0; }
    .error { color: var(--honua-ui-danger); font-size: 12px; margin: 0; }
    .status { margin: 0; }
    .reasons, .staged { display: grid; gap: 4px; font-size: 12px; list-style: none; margin: 0; padding: 0; }
    .reasons li { color: var(--honua-ui-muted); }
    .problems {
      background: rgba(180, 35, 24, 0.06);
      border: 1px solid var(--honua-ui-danger);
      border-radius: 6px;
      color: var(--honua-ui-danger);
      display: grid;
      gap: 4px;
      margin: 0;
      padding: 8px 10px;
    }
    .problems p, .problems ul { margin: 0; }
    .problems .failures { list-style: none; padding: 0; }
    .conflict {
      border: 1px solid var(--honua-ui-danger);
      border-radius: 6px;
      display: grid;
      gap: 6px;
      padding: 8px 10px;
    }
    .conflict p { margin: 0; }
    @media (max-width: 320px) {
      .panel { min-width: 0; }
      .bar { align-items: flex-start; flex-direction: column; }
      .segmented, .actions { width: 100%; }
      .segmented button, .actions button { flex: 1 1 120px; min-width: 0; }
    }
    @media (forced-colors: active), (prefers-contrast: more) {
      :host {
        forced-color-adjust: auto;
      }
      button[aria-pressed="true"] {
        background: Highlight;
        border-color: Highlight;
        color: HighlightText;
        outline: 2px solid Highlight;
        outline-offset: 1px;
      }
      button:disabled {
        border-style: dashed;
        color: GrayText;
        opacity: 1;
      }
      input, select, textarea {
        background: Canvas;
        border-color: CanvasText;
        color: CanvasText;
      }
      [aria-invalid="true"] {
        border-color: Mark;
        outline: 1px solid Mark;
      }
      .problems {
        background: Canvas;
        border-color: Mark;
        color: Mark;
      }
    }
  `;
}
