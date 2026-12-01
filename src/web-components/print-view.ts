import type { PrintOutputFormat } from "../core/printing.js";

export const PRINT_FORMATS: readonly PrintOutputFormat[] = ["PDF", "PNG32", "JPG"];

export interface HonuaPrintMessages {
  readonly heading?: string;
  readonly templateLabel?: string;
  readonly formatLabel?: string;
  readonly titleLabel?: string;
  readonly printButton?: string;
  readonly cancelButton?: string;
  readonly downloadLink?: string;
  readonly unconfigured?: string;
  readonly printing?: string;
  readonly completed?: string;
}

export interface PrintControls {
  readonly form: HTMLFormElement;
  readonly templateSelect: HTMLSelectElement;
  readonly formatSelect: HTMLSelectElement;
  readonly titleInput: HTMLInputElement;
  readonly submitButton: HTMLButtonElement;
  readonly cancelButton: HTMLButtonElement;
  readonly statusRegion: HTMLDivElement;
  readonly downloadAnchor: HTMLAnchorElement;
}

export function buildPrintControls(doc: Document, heading: string, messages: HonuaPrintMessages): PrintControls {
  const form = doc.createElement("form");
  form.setAttribute("aria-label", heading);
  const templateField = createLabeledSelect(doc, messages.templateLabel ?? "Layout template", "template");
  const formatField = createLabeledSelect(doc, messages.formatLabel ?? "Format", "format");
  for (const fmt of PRINT_FORMATS) {
    const option = doc.createElement("option");
    option.value = fmt;
    option.textContent = fmt;
    formatField.select.append(option);
  }
  const titleField = createLabeledInput(doc, messages.titleLabel ?? "Title", "title");
  const submitButton = createButton(doc, "submit", messages.printButton ?? "Export print");
  const cancelButton = createButton(doc, "button", messages.cancelButton ?? "Cancel");
  const statusRegion = doc.createElement("div");
  statusRegion.setAttribute("role", "status");
  statusRegion.setAttribute("aria-live", "polite");
  const downloadAnchor = createDownloadAnchor(doc, messages.downloadLink ?? "Download output");
  form.append(
    templateField.label,
    formatField.label,
    titleField.label,
    submitButton,
    cancelButton,
    statusRegion,
    downloadAnchor,
  );
  return {
    form,
    templateSelect: templateField.select,
    formatSelect: formatField.select,
    titleInput: titleField.input,
    submitButton,
    cancelButton,
    statusRegion,
    downloadAnchor,
  };
}

export function isSafeDownloadHref(url: string): boolean {
  if (url.startsWith("/") && !url.startsWith("//")) return true;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

function createDownloadAnchor(doc: Document, label: string): HTMLAnchorElement {
  const anchor = doc.createElement("a");
  anchor.hidden = true;
  anchor.rel = "noopener noreferrer";
  anchor.target = "_blank";
  anchor.textContent = label;
  return anchor;
}

function createLabeledSelect(doc: Document, text: string, name: string) {
  const label = doc.createElement("label");
  label.textContent = text;
  const select = doc.createElement("select");
  select.name = name;
  label.append(select);
  return { label, select };
}

function createLabeledInput(doc: Document, text: string, name: string) {
  const label = doc.createElement("label");
  label.textContent = text;
  const input = doc.createElement("input");
  input.type = "text";
  input.name = name;
  label.append(input);
  return { label, input };
}

function createButton(doc: Document, type: "submit" | "button", text: string): HTMLButtonElement {
  const button = doc.createElement("button");
  button.type = type;
  button.textContent = text;
  return button;
}
