// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PrintMapDefinition, PrintingClient } from "../src/core/printing.js";
import {
  HONUA_PRINT_COMPLETE_EVENT,
  HONUA_PRINT_ERROR_EVENT,
  type HonuaPrintCompleteDetail,
  type HonuaPrintElement,
  createPrintingExportAdapter,
  defineHonuaPrintElement,
} from "../src/web-components/print.js";

const SAMPLE_MAP: PrintMapDefinition = {
  mapOptions: { extent: { xmin: -122.5, ymin: 37.7, xmax: -122.3, ymax: 37.8, spatialReference: { wkid: 4326 } } },
  exportOptions: { dpi: 96, outputSize: [800, 600] },
};

beforeEach(() => {
  defineHonuaPrintElement();
  document.body.replaceChildren();
});

describe("<honua-print>", () => {
  it("fails closed when unconfigured and disables submit button", async () => {
    const el = document.createElement("honua-print") as HonuaPrintElement;
    document.body.append(el);
    const submit = el.querySelector<HTMLButtonElement>('button[type="submit"]');
    expect(submit?.disabled).toBe(true);
    const errors: unknown[] = [];
    el.addEventListener(HONUA_PRINT_ERROR_EVENT, (event) => errors.push((event as CustomEvent).detail));
    await expect(el.print()).rejects.toThrow(/Configure/);
    expect(el.status).toBe("error");
    expect(errors).toHaveLength(1);
  });

  it("loads templates, executes print, populates download link, and emits completion event", async () => {
    const client = {
      listTemplates: vi.fn(async () => [
        { layoutTemplate: "MAP_ONLY", pageUnits: "inches" },
        { layoutTemplate: "Letter ANSI A Landscape", pageUnits: "inches" },
      ]),
      exportWebMap: vi.fn(async () => ({
        mode: "sync-url" as const,
        format: "PDF" as const,
        layoutTemplate: "Letter ANSI A Landscape",
        url: "https://maps.honua.example/files/out.pdf",
        messages: [],
      })),
    } as unknown as PrintingClient;

    const el = document.createElement("honua-print") as HonuaPrintElement;
    el.printingClient = client;
    el.mapDefinitionProvider = () => SAMPLE_MAP;
    document.body.append(el);

    const templates = await el.loadTemplates();
    expect(templates).toHaveLength(2);
    const completed: HonuaPrintCompleteDetail[] = [];
    el.addEventListener(HONUA_PRINT_COMPLETE_EVENT, (event) =>
      completed.push((event as CustomEvent<HonuaPrintCompleteDetail>).detail),
    );
    const result = await el.print({ layoutTemplate: "Letter ANSI A Landscape", format: "PDF", titleText: "Zone Map" });
    expect(result.mode).toBe("sync-url");
    expect(el.status).toBe("done");
    expect(completed).toHaveLength(1);
    const anchor = el.querySelector("a");
    expect(anchor?.hidden).toBe(false);
    expect(anchor?.href).toBe("https://maps.honua.example/files/out.pdf");
  });

  it("aborts in-flight print on disconnect", async () => {
    let capturedSignal: AbortSignal | undefined;
    const client = {
      exportWebMap: vi.fn(
        ({ signal }: { signal?: AbortSignal }) =>
          new Promise((_resolve, reject) => {
            capturedSignal = signal;
            signal?.addEventListener("abort", () => reject(new Error("aborted")));
          }),
      ),
    } as unknown as PrintingClient;

    const el = document.createElement("honua-print") as HonuaPrintElement;
    el.printingClient = client;
    el.mapDefinitionProvider = () => SAMPLE_MAP;
    document.body.append(el);

    const pending = el.print();
    await Promise.resolve();
    el.remove();
    expect(capturedSignal?.aborted).toBe(true);
    await expect(pending).rejects.toThrow(/aborted/);
  });

  it("bridges PrintingClient to HonuaExportAdapter via createPrintingExportAdapter", async () => {
    const client = {
      exportWebMap: vi.fn(async () => ({
        mode: "sync-bytes" as const,
        format: "PDF" as const,
        layoutTemplate: "Letter ANSI A Landscape",
        bytes: new Uint8Array([37, 80, 68, 70]),
        contentType: "application/pdf",
        filename: "report.pdf",
        messages: [],
      })),
    } as unknown as PrintingClient;

    const adapter = createPrintingExportAdapter({
      client,
      mapDefinition: () => SAMPLE_MAP,
      format: "PDF",
      layoutTemplate: "Letter ANSI A Landscape",
    });
    expect(adapter.describeCapabilities().kinds).toEqual(["print"]);
    const payload = await adapter.print?.({
      kind: "print",
      title: "Zone Map",
      provenance: {
        exportedAt: "2026-12-01T00:00:00Z",
        attribution: [],
        licenseNotices: [],
        fidelityWarnings: [],
        generator: "honua-test",
      },
      state: {} as never,
      signal: new AbortController().signal,
      mediaType: "application/pdf",
    });
    expect(payload?.mediaType).toBe("application/pdf");
    expect(payload?.bytes).toEqual(new Uint8Array([37, 80, 68, 70]));
    expect(payload?.provenanceEmbedded).toBe(true);
  });
});
