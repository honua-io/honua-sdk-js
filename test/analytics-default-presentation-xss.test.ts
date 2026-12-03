// @vitest-environment jsdom

import { describe, expect, it, vi } from "vitest";

import {
  UNBOUNDED,
  acceptHistogramArtifact,
  acceptScatterArtifact,
  analyticsArtifactIdentity,
  analyticsProvenance,
  analyticsTableModel,
  createDefaultAnalyticsPresentation,
  renderAnalyticsBrushHtml,
  renderAnalyticsTableHtml,
} from "../src/analytics/index.js";
import type { AnalyticsMeasure } from "../src/analytics/index.js";

const COUNT: AnalyticsMeasure = { field: "*", fn: "count", label: "Count", unit: "count", unitSystem: "count" };
const ACCEPTED_AT = "2026-07-25T12:00:00.000Z";

function sampleHistogram() {
  return acceptHistogramArtifact({
    identity: analyticsArtifactIdentity({
      artifactId: "hist-xss",
      sourceId: "parcels",
      planFingerprint: "sha256:fp-1",
      sequence: 1,
      acceptedAt: ACCEPTED_AT,
    }),
    provenance: analyticsProvenance({ computedBy: "server", bounds: UNBOUNDED }),
    dimension: "value",
    bins: 2,
    measure: COUNT,
    marks: [
      { key: "b0", bucket: 0, label: "0-10", value: 4, min: 0, max: 10, boundary: "inclusive-exclusive" },
      { key: "b1", bucket: 1, label: "10-20", value: 8, min: 10, max: 20, boundary: "inclusive" },
    ],
  });
}

function sampleScatter() {
  return acceptScatterArtifact({
    identity: analyticsArtifactIdentity({
      artifactId: "scat-xss",
      sourceId: "parcels",
      planFingerprint: "sha256:fp-2",
      sequence: 1,
      acceptedAt: ACCEPTED_AT,
    }),
    provenance: analyticsProvenance({ computedBy: "server", bounds: UNBOUNDED }),
    dimension: "area",
    yDimension: "price",
    measure: COUNT,
    marks: [
      { key: "p1", label: "Lot 1", x: 10, value: 100 },
      { key: "p2", label: "Lot 2", x: 20, value: 200 },
    ],
  });
}

describe("default analytics presentation className XSS hardening", () => {
  const payload = 'evil" onclick="window.__xss=1" data-x="';

  it("sanitizes malicious options.className in renderAnalyticsTableHtml", () => {
    const model = analyticsTableModel(sampleHistogram());
    const html = renderAnalyticsTableHtml(model, { selectedMarkKeys: [] }, { className: payload });

    expect(html).not.toContain("onclick");
    expect(html).not.toContain("window.__xss");
    expect(html).toContain('class="honua-analytics"');
    expect(html).toContain('class="honua-analytics__mark"');
  });

  it("sanitizes malicious className in renderAnalyticsBrushHtml for histogram and scatter", () => {
    const histHtml = renderAnalyticsBrushHtml(sampleHistogram(), { selectedMarkKeys: [] }, payload);
    const scatterHtml = renderAnalyticsBrushHtml(sampleScatter(), { selectedMarkKeys: [] }, payload);

    for (const html of [histHtml, scatterHtml]) {
      expect(html).not.toContain("onclick");
      expect(html).not.toContain("window.__xss");
    }
    expect(histHtml).toContain('class="honua-analytics__brush"');
    expect(scatterHtml).toContain('class="honua-analytics__rectangle"');
  });

  it("preserves valid custom className prefixes and mounts safely when given an injection payload", async () => {
    const model = analyticsTableModel(sampleHistogram());
    expect(renderAnalyticsTableHtml(model, { selectedMarkKeys: [] }, { className: "custom_chart-1" })).toContain(
      'class="custom_chart-1__table"',
    );

    const host = document.createElement("div");
    const emit = vi.fn();
    const adapter = createDefaultAnalyticsPresentation({ className: payload });
    const handle = await adapter.mount({
      artifact: sampleHistogram(),
      target: host,
      host: { emit },
    });

    expect(host.innerHTML).not.toContain("onclick");
    const button = host.querySelector<HTMLButtonElement>(".honua-analytics__mark");
    expect(button).toBeTruthy();
    button?.click();
    expect(emit).toHaveBeenCalledWith(expect.objectContaining({ kind: "mark-select", markKeys: ["b0"] }));
    await handle.dispose();
  });
});
