import { redactHonuaExportText } from "../export-redaction.js";
import {
  HONUA_EXPORT_KINDS,
  type HonuaExportAdapter,
  type HonuaExportKind,
  type HonuaExportResult,
  type HonuaExportStatus,
  createBrowserPrintExportAdapter,
  runHonuaExport,
} from "../export.js";
import type { HonuaComponentStatus, HonuaExportDetail, HonuaPrintExportMessages } from "../types.js";
import { HonuaElementBase, escapeHtml } from "./base.js";
import { bindDataAttributeClicks, renderControlPanelHtml } from "./control-panel.js";

/** Legacy `honua-export` event `format` label for each export kind. */
const EXPORT_FORMAT_BY_KIND: Readonly<Record<HonuaExportKind, HonuaExportDetail["format"]>> = {
  print: "print",
  snapshot: "png",
  state: "json",
};

const EXPORT_KIND_BY_FORMAT: Readonly<Record<HonuaExportDetail["format"], HonuaExportKind>> = {
  print: "print",
  png: "snapshot",
  json: "state",
};

/** Maps an export outcome onto the shared component-status vocabulary. */
const EXPORT_COMPONENT_STATUS: Readonly<Record<HonuaExportStatus, HonuaComponentStatus>> = {
  ready: "ready",
  unsupported: "unsupported",
  cancelled: "idle",
  error: "error",
};

const EXPORT_LABELS: Readonly<Record<HonuaExportKind, string>> = {
  print: "Print",
  snapshot: "Snapshot",
  state: "State JSON",
};

/** The `format` → export-kind mapping, exported for callers on the legacy event shape. */
export function honuaExportKindFromFormat(format: HonuaExportDetail["format"]): HonuaExportKind {
  return EXPORT_KIND_BY_FORMAT[format];
}

/**
 * Redacted, displayable summary of the last export attempt — or, before any
 * attempt, an honest statement of what is actually available. The
 * adapter-required message is keyed on snapshot/state specifically, not on
 * "nothing is available": browser print is available with no adapter, and
 * reporting "ready to export" while two of the three buttons are inert would be
 * exactly the kind of quiet degradation issue #683 exists to remove.
 */
function exportStatusText(
  result: HonuaExportResult | undefined,
  available: ReadonlySet<HonuaExportKind>,
  messages: HonuaPrintExportMessages = {},
): string {
  if (!result) {
    if (available.has("snapshot") && available.has("state")) return messages.ready ?? "Ready to export.";
    return available.size === 0
      ? (messages.adapterRequired ?? "Assign an export adapter to enable export.")
      : (messages.adapterRequiredForSnapshotState ?? "Assign an export adapter to enable snapshot and state export.");
  }
  if (result.status === "ready") {
    const redacted =
      result.redactions.length > 0 ? ` ${result.redactions.length} value(s) were withheld as non-exportable.` : "";
    return result.sideEffectOnly
      ? `Print layout sent to the browser.${redacted}`
      : `Exported ${result.filename ?? "artifact"}.${redacted}`;
  }
  return result.message ?? `Export ${result.status}.`;
}

/** Projects a result onto the event detail, carrying only redacted fields. */
function exportDetailFromResult(result: HonuaExportResult, title: string | undefined): HonuaExportDetail {
  return {
    format: EXPORT_FORMAT_BY_KIND[result.kind],
    kind: result.kind,
    status: EXPORT_COMPONENT_STATUS[result.status],
    exportStatus: result.status,
    redactionCount: result.redactions.length,
    ...(title ? { title: redactHonuaExportText(title) } : {}),
    ...(result.message ? { message: result.message } : {}),
    ...(result.adapterId ? { adapterId: redactHonuaExportText(result.adapterId) } : {}),
    ...(result.filename ? { filename: result.filename } : {}),
    ...(result.mediaType ? { mediaType: result.mediaType } : {}),
    ...(result.bytes ? { byteLength: result.bytes.byteLength } : {}),
    ...(result.error ? { errorCode: result.error.sdkCode } : {}),
  };
}

/**
 * `<honua-print-export>` — print, snapshot, and sanitized state export.
 *
 * Assign {@link HonuaPrintExportElement.exportAdapter} to enable snapshot and
 * state export. Without an adapter both **fail closed** (issue #683): the
 * buttons render disabled with an explanation, and a programmatic
 * `requestExport()` resolves to an `unsupported` result carrying a
 * `HonuaCapabilityNotSupportedError` — never a blank image or a
 * partially-credentialed JSON document. Browser print keeps working with no
 * adapter, because `window.print()` reads no pixels and serializes no state.
 */
export class HonuaPrintExportElement<T = Record<string, unknown>> extends HonuaElementBase<
  T,
  HonuaPrintExportMessages
> {
  #exportAdapter: HonuaExportAdapter | undefined;
  #lastResult: HonuaExportResult | undefined;
  #inFlight: AbortController | undefined;
  /** Monotonic request generation; only the newest export may publish. */
  #exportGeneration = 0;

  static get observedAttributes(): string[] {
    return ["for", "label", "title"];
  }

  /**
   * The application-supplied export adapter. Setting it re-renders so the
   * snapshot/state affordances become enabled; clearing it re-disables them.
   */
  public get exportAdapter(): HonuaExportAdapter | undefined {
    return this.#exportAdapter;
  }

  public set exportAdapter(adapter: HonuaExportAdapter | undefined) {
    if (this.#exportAdapter === adapter) return;
    this.#exportAdapter = adapter;
    this.render();
  }

  /** The most recent export result, for callers that prefer polling to events. */
  public get lastExportResult(): HonuaExportResult | undefined {
    return this.#lastResult;
  }

  public disconnectedCallback(): void {
    this.#inFlight?.abort();
    this.#inFlight = undefined;
    this.#exportGeneration += 1;
    super.disconnectedCallback();
  }

  /** Kinds that are actually available right now, given the assigned adapter. */
  public availableExportKinds(): readonly HonuaExportKind[] {
    const adapter = this.#resolveAdapter();
    if (!adapter) return [];
    try {
      return adapter.describeCapabilities().kinds.filter((kind) => HONUA_EXPORT_KINDS.includes(kind));
    } catch {
      return [];
    }
  }

  /**
   * Runs one export. Resolves with the full result envelope (never throws) and
   * dispatches `honua-export` with a redacted projection of it.
   */
  public async requestExport(kind: HonuaExportKind): Promise<HonuaExportResult> {
    this.#inFlight?.abort();
    const controller = typeof AbortController === "function" ? new AbortController() : undefined;
    this.#inFlight = controller;
    const generation = ++this.#exportGeneration;
    const title = this.getAttribute("title") ?? this.state?.packageId ?? undefined;
    const result = await runHonuaExport<T>({
      kind,
      adapter: this.#resolveAdapter(kind),
      state: this.state,
      ...(title ? { title } : {}),
      ...(controller ? { signal: controller.signal } : {}),
    });
    if (this.#inFlight === controller) this.#inFlight = undefined;
    if (generation !== this.#exportGeneration) {
      void result.release();
      return result;
    }
    this.#lastResult = result;
    this.dispatchTypedEvent<HonuaExportDetail>("honua-export", exportDetailFromResult(result, title));
    this.render();
    return result;
  }

  /**
   * Resolves the adapter for `kind`. The built-in browser-print adapter is used
   * for `print` only when the application supplied nothing — snapshot and state
   * have no built-in fallback by design.
   */
  #resolveAdapter(kind?: HonuaExportKind): HonuaExportAdapter | undefined {
    if (this.#exportAdapter) return this.#exportAdapter;
    if (kind !== undefined && kind !== "print") return undefined;
    const printAdapter = createBrowserPrintExportAdapter();
    return printAdapter.describeCapabilities().kinds.length > 0 ? printAdapter : undefined;
  }

  protected render(): void {
    const label = this.getAttribute("label") ?? "Print and export";
    const available = new Set(this.availableExportKinds());
    const status: HonuaComponentStatus = available.size === 0 ? "unsupported" : "ready";
    const buttons = (["print", "snapshot", "state"] as const)
      .map((kind) => this.#renderExportButton(kind, available))
      .join("");
    const statusHtml = escapeHtml(exportStatusText(this.#lastResult, available, this.messages));
    this.setShadowHtml(
      renderControlPanelHtml({
        label,
        statusText: this.messages.status?.[status] ?? status,
        bodyHtml: `<div class="button-stack">${buttons}</div><p part="status" role="status" aria-live="polite">${statusHtml}</p>`,
      }),
    );
    bindDataAttributeClicks(this.shadowRoot, "data-export-kind", (kind) => {
      void this.requestExport(kind as HonuaExportKind);
    });
  }

  #renderExportButton(kind: HonuaExportKind, available: ReadonlySet<HonuaExportKind>): string {
    const enabled = available.has(kind);
    const actionLabel = this.messages.actionLabels?.[kind] ?? EXPORT_LABELS[kind];
    const title = enabled
      ? `${actionLabel} export`
      : (this.messages.unavailable?.[kind] ?? `${actionLabel} export requires an application-supplied export adapter.`);
    return `<button type="button" data-export-format="${EXPORT_FORMAT_BY_KIND[kind]}" data-export-kind="${kind}"${
      enabled ? "" : ' data-export-unavailable="true"'
    } title="${escapeHtml(title)}">${escapeHtml(actionLabel)}</button>`;
  }
}
