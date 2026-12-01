/**
 * `<honua-print>` — server-backed map printing panel for Honua `PrintingTools`
 * (`Export Web Map Task` + `Get Layout Templates Info Task`), plus an export
 * adapter bridge for `<honua-print-export>`.
 */

import type {
  PrintLayoutTemplateInfo,
  PrintMapDefinition,
  PrintMapResult,
  PrintOutputFormat,
  PrintingClient,
} from "../core/printing.js";
import type { HonuaExportAdapter, HonuaExportContext, HonuaExportPayload } from "./export.js";
import {
  type HonuaPrintMessages,
  PRINT_FORMATS,
  type PrintControls,
  buildPrintControls,
  isSafeDownloadHref,
} from "./print-view.js";

export type { HonuaPrintMessages } from "./print-view.js";

const globalDom = globalThis as typeof globalThis & {
  HTMLElement?: typeof HTMLElement;
  CustomEvent?: typeof CustomEvent;
  customElements?: CustomElementRegistry;
};
const HTMLElementBase: typeof HTMLElement = globalDom.HTMLElement ?? (class {} as unknown as typeof HTMLElement);

export const HONUA_PRINT_COMPLETE_EVENT = "honua-print-complete";
export const HONUA_PRINT_ERROR_EVENT = "honua-print-error";

export type HonuaPrintStatus = "idle" | "loading-templates" | "printing" | "done" | "error";

export interface HonuaPrintCompleteDetail {
  readonly result: PrintMapResult;
}

export interface HonuaPrintErrorDetail {
  readonly error: unknown;
  readonly message: string;
}

export interface HonuaPrintOverrides {
  readonly format?: PrintOutputFormat;
  readonly layoutTemplate?: string;
  readonly titleText?: string;
  readonly mode?: "sync" | "async";
  readonly responseMode?: "url" | "bytes";
}

export interface CreatePrintingExportAdapterOptions {
  readonly client: PrintingClient;
  readonly mapDefinition: (context: HonuaExportContext) => PrintMapDefinition | Promise<PrintMapDefinition>;
  readonly format?: PrintOutputFormat;
  readonly layoutTemplate?: string;
  readonly id?: string;
}

/** Custom element for Honua Server PrintingTools layout exports (`<honua-print>`). */
export class HonuaPrintElement extends HTMLElementBase {
  public static get observedAttributes(): string[] {
    return ["label", "format", "layout-template"];
  }

  #client: PrintingClient | undefined;
  #mapProvider: (() => PrintMapDefinition | Promise<PrintMapDefinition>) | undefined;
  #templates: readonly PrintLayoutTemplateInfo[] = [];
  #messages: HonuaPrintMessages = {};
  #status: HonuaPrintStatus = "idle";
  #lastResult: PrintMapResult | undefined;
  #inFlight: AbortController | undefined;
  #generation = 0;
  #controls: PrintControls | undefined;

  public get printingClient(): PrintingClient | undefined {
    return this.#client;
  }

  public set printingClient(client: PrintingClient | undefined) {
    this.#client = client;
    this.#syncUi();
  }

  public get mapDefinitionProvider(): (() => PrintMapDefinition | Promise<PrintMapDefinition>) | undefined {
    return this.#mapProvider;
  }

  public set mapDefinitionProvider(provider: (() => PrintMapDefinition | Promise<PrintMapDefinition>) | undefined) {
    this.#mapProvider = provider;
    this.#syncUi();
  }

  public get templates(): readonly PrintLayoutTemplateInfo[] {
    return this.#templates;
  }

  public get status(): HonuaPrintStatus {
    return this.#status;
  }

  public get lastResult(): PrintMapResult | undefined {
    return this.#lastResult;
  }

  public get messages(): HonuaPrintMessages {
    return this.#messages;
  }

  public set messages(messages: HonuaPrintMessages | undefined) {
    this.#messages = messages ?? {};
    this.#mountControls();
    this.#syncUi();
  }

  public connectedCallback(): void {
    this.#mountControls();
    this.#syncUi();
  }

  public attributeChangedCallback(name: string): void {
    if (name === "label" && this.#controls) {
      const heading = this.#controls.form.querySelector("h2, legend");
      if (heading) heading.textContent = this.getAttribute("label") ?? this.#messages.heading ?? "Print map";
    }
    this.#syncSelectorsFromAttributes();
    this.#syncUi();
  }

  public disconnectedCallback(): void {
    this.cancel();
    this.#generation += 1;
  }

  /** Fetch layout templates from `PrintingClient.listTemplates()` and populate the selector. */
  public async loadTemplates(signal?: AbortSignal): Promise<readonly PrintLayoutTemplateInfo[]> {
    if (!this.#client) {
      throw new Error("HonuaPrintElement requires a printingClient before loading templates.");
    }
    this.#status = "loading-templates";
    this.#syncUi();
    try {
      this.#templates = await this.#client.listTemplates(signal);
      this.#status = "idle";
      this.#renderTemplateOptions();
      this.#syncUi();
      return this.#templates;
    } catch (error) {
      this.#reportError(error);
      throw error;
    }
  }

  /** Execute a print export via the configured `PrintingClient` and `mapDefinitionProvider`. */
  public async print(overrides: HonuaPrintOverrides = {}): Promise<PrintMapResult> {
    if (!this.#client || !this.#mapProvider) {
      const error = new Error(this.#messages.unconfigured ?? "Configure printingClient and mapDefinitionProvider.");
      this.#reportError(error);
      throw error;
    }
    this.cancel();
    const generation = ++this.#generation;
    const controller = new AbortController();
    this.#inFlight = controller;
    this.#status = "printing";
    this.#syncUi(this.#messages.printing ?? "Generating print output…");
    try {
      const result = await this.#runPrint(overrides, controller.signal);
      if (generation !== this.#generation) return result;
      if (result.mode === "async" && result.jobStatus !== "esriJobSucceeded") {
        const details = result.messages
          .map((message) => message.description)
          .filter(Boolean)
          .join("; ");
        throw new Error(details || `Print job ended with status ${result.jobStatus}.`);
      }
      this.#inFlight = undefined;
      this.#lastResult = result;
      this.#status = "done";
      this.#syncUi(this.#messages.completed ?? "Print ready.", result);
      this.#emit<HonuaPrintCompleteDetail>(HONUA_PRINT_COMPLETE_EVENT, { result });
      return result;
    } catch (error) {
      if (generation === this.#generation) {
        this.#inFlight = undefined;
        this.#reportError(error);
      }
      throw error;
    }
  }

  /** Cancel any in-flight print request. */
  public cancel(): void {
    if (!this.#inFlight) return;
    this.#inFlight.abort();
    this.#inFlight = undefined;
    if (this.#status === "printing") {
      this.#status = "idle";
      this.#syncUi();
    }
  }

  async #runPrint(overrides: HonuaPrintOverrides, signal: AbortSignal): Promise<PrintMapResult> {
    const baseMap = await this.#mapProvider!();
    if (signal.aborted) throw new Error("Print aborted.");
    const title = overrides.titleText ?? this.#controls?.titleInput.value.trim();
    const map: PrintMapDefinition = title
      ? { ...baseMap, layoutOptions: { ...baseMap.layoutOptions, titleText: title } }
      : baseMap;
    const format = overrides.format ?? this.#selectedFormat();
    const layoutTemplate = overrides.layoutTemplate ?? this.#selectedTemplate();
    return this.#client!.exportWebMap({
      map,
      format,
      layoutTemplate,
      mode: overrides.mode,
      responseMode: overrides.responseMode,
      signal,
    });
  }

  #selectedFormat(): PrintOutputFormat {
    const candidate = (this.#controls?.formatSelect.value || this.getAttribute("format") || "PDF").toUpperCase();
    return PRINT_FORMATS.includes(candidate as PrintOutputFormat) ? (candidate as PrintOutputFormat) : "PDF";
  }

  #selectedTemplate(): string {
    return this.#controls?.templateSelect.value || this.getAttribute("layout-template") || "MAP_ONLY";
  }

  #mountControls(): void {
    const doc = this.ownerDocument;
    if (!doc) return;
    const heading = this.getAttribute("label") ?? this.#messages.heading ?? "Print map";
    const controls = buildPrintControls(doc, heading, this.#messages);
    controls.form.addEventListener("submit", (event) => {
      event.preventDefault();
      void this.print().catch(() => undefined);
    });
    controls.cancelButton.addEventListener("click", () => this.cancel());
    this.replaceChildren(controls.form);
    this.#controls = controls;
    this.#renderTemplateOptions();
    this.#syncSelectorsFromAttributes();
  }

  #renderTemplateOptions(): void {
    const controls = this.#controls;
    const doc = this.ownerDocument;
    if (!controls || !doc) return;
    const names = this.#templates.length > 0 ? this.#templates.map((t) => t.layoutTemplate) : ["MAP_ONLY"];
    const attrTemplate = this.getAttribute("layout-template")?.trim();
    if (attrTemplate && !names.includes(attrTemplate)) names.push(attrTemplate);
    controls.templateSelect.replaceChildren(
      ...names.map((name) => {
        const option = doc.createElement("option");
        option.value = name;
        option.textContent = name;
        return option;
      }),
    );
    this.#syncSelectorsFromAttributes();
  }

  #syncSelectorsFromAttributes(): void {
    const controls = this.#controls;
    const doc = this.ownerDocument;
    if (!controls || !doc) return;
    const attrFormat = this.getAttribute("format")?.trim().toUpperCase();
    if (attrFormat && PRINT_FORMATS.includes(attrFormat as PrintOutputFormat)) {
      controls.formatSelect.value = attrFormat;
    }
    const attrTemplate = this.getAttribute("layout-template")?.trim();
    if (attrTemplate) {
      const hasOption = Array.from(controls.templateSelect.options).some((opt) => opt.value === attrTemplate);
      if (!hasOption) {
        const option = doc.createElement("option");
        option.value = attrTemplate;
        option.textContent = attrTemplate;
        controls.templateSelect.append(option);
      }
      controls.templateSelect.value = attrTemplate;
    }
  }

  #syncUi(statusText?: string, result?: PrintMapResult): void {
    const controls = this.#controls;
    if (!controls) return;
    const configured = Boolean(this.#client && this.#mapProvider);
    const busy = this.#status === "printing" || this.#status === "loading-templates";
    controls.submitButton.disabled = !configured || busy;
    controls.cancelButton.disabled = this.#status !== "printing";
    controls.statusRegion.textContent =
      statusText ??
      (configured ? "" : (this.#messages.unconfigured ?? "Configure a printing client to enable export."));
    const url = result && "url" in result ? result.url : undefined;
    if (url && isSafeDownloadHref(url)) {
      controls.downloadAnchor.href = url;
      controls.downloadAnchor.hidden = false;
    } else if (statusText !== undefined || !result) {
      controls.downloadAnchor.hidden = true;
    }
  }

  #reportError(error: unknown): void {
    this.#status = "error";
    const message = error instanceof Error ? error.message : String(error);
    if (this.#controls) {
      this.#controls.statusRegion.setAttribute("role", "alert");
      this.#controls.statusRegion.textContent = message;
      this.#controls.submitButton.disabled = !this.#client || !this.#mapProvider;
      this.#controls.cancelButton.disabled = true;
    }
    this.#emit<HonuaPrintErrorDetail>(HONUA_PRINT_ERROR_EVENT, { error, message });
  }

  #emit<TDetail>(type: string, detail: TDetail): void {
    if (!globalDom.CustomEvent || typeof this.dispatchEvent !== "function") return;
    this.dispatchEvent(new globalDom.CustomEvent(type, { bubbles: true, composed: true, detail }));
  }
}

/** Register `<honua-print>` in `registry` (defaults to `globalThis.customElements`) if not yet defined. */
export function defineHonuaPrintElement(registry: CustomElementRegistry | undefined = globalDom.customElements): void {
  if (!registry || registry.get("honua-print")) return;
  registry.define("honua-print", HonuaPrintElement);
}

/** Adapt a {@link PrintingClient} into a `<honua-print-export>` {@link HonuaExportAdapter}. */
export function createPrintingExportAdapter(options: CreatePrintingExportAdapterOptions): HonuaExportAdapter {
  const adapterId = options.id ?? "honua-printing-tools";
  const format = options.format ?? "PDF";
  const layoutTemplate = options.layoutTemplate ?? "MAP_ONLY";
  return {
    id: adapterId,
    describeCapabilities: () => ({ adapterId, kinds: ["print"], cancellable: true }),
    async print(context: HonuaExportContext): Promise<HonuaExportPayload> {
      const map = await options.mapDefinition(context);
      const outcome = await options.client.exportWebMap({
        map,
        format,
        layoutTemplate,
        responseMode: "bytes",
        signal: context.signal,
      });
      if (outcome.mode !== "sync-bytes") {
        throw new Error("Expected binary print output from sync bytes request.");
      }
      return {
        mediaType: outcome.contentType,
        bytes: outcome.bytes,
        filenameHint: outcome.filename ?? `map-print.${format === "PDF" ? "pdf" : format === "JPG" ? "jpg" : "png"}`,
        provenanceEmbedded: false,
      };
    },
  };
}
