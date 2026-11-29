/**
 * The shadow markup of the map chrome and widget shells: one labelled section
 * whose text follows the `--honua-ui-fg` token an ancestor sets.
 *
 * @module
 */

import { HOST_TEXT_TOKEN } from "../controls/theme-tokens.js";
import { renderCspSafeShadowHtml } from "./csp-styles.js";

function escapeLabel(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;");
}

/** Renders `body` (already escaped markup) inside a section named `label`. */
export function renderLabelledSection(root: ShadowRoot, label: string, body = ""): void {
  renderCspSafeShadowHtml(
    root,
    `<style>:host { ${HOST_TEXT_TOKEN} }</style><section aria-label="${escapeLabel(label)}">${body}</section>`,
  );
}
