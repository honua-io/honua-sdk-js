/**
 * Qualification cells for the classic GIS map controls (`<honua-overview-map>`,
 * `<honua-zoom-slider>`, `<honua-box-select>`, and `<honua-split-map>`), each
 * proven by unit tests and the Chromium accessibility scan.
 *
 * @module
 */

import type { GateDeclaration } from "./qualification-panels.js";
import type { HonuaComponentQualificationGateId } from "./qualification.js";

const OVERVIEW_MAP = "web-components.overview-map";
const ZOOM_SLIDER = "web-components.zoom-slider";
const BOX_SELECT = "web-components.box-select";
const SPLIT_MAP = "web-components.split-map";
const SUITE = "test/web-components-classic-controls.test.ts";

export const CLASSIC_CONTROL_IDS: readonly string[] = [OVERVIEW_MAP, ZOOM_SLIDER, BOX_SELECT, SPLIT_MAP];

function group(ids: readonly string[], note: string): GateDeclaration {
  return { passing: [{ ids, evidence: [SUITE], note }] };
}

export const CLASSIC_CONTROL_DECLARATIONS: Readonly<
  Partial<Record<HonuaComponentQualificationGateId, GateDeclaration>>
> = {
  "screen-reader-semantics": group(
    CLASSIC_CONTROL_IDS,
    "Each control renders a labelled section with native buttons or ARIA slider semantics, pressed/expanded states, and polite status announcements asserted on the shadow tree.",
  ),
  "strict-csp": group(
    CLASSIC_CONTROL_IDS,
    "Every control renders through renderCspSafeShadowHtml and updates dynamic geometry via CSSOM properties rather than inline style attributes.",
  ),
  "zero-console-error": group(
    CLASSIC_CONTROL_IDS,
    "console.error and console.warn are spied across mount, interaction, re-render, and disposal flows; neither is called.",
  ),
  "deterministic-disposal": group(
    CLASSIC_CONTROL_IDS,
    "Both disconnectedCallback and Symbol.dispose remove every map event listener, marquee overlay, and camera sync handle with zero residual updates.",
  ),
  "duplicate-listener": group(
    CLASSIC_CONTROL_IDS,
    "Repeated attribute updates and re-renders attach one handler per shadow control and emit one event per interaction.",
  ),
};
