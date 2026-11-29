/**
 * The `--honua-ui-*` theme tokens and the light values controls fall back to.
 *
 * Controls never declare these tokens on their own host: a declaration there
 * would beat the value inherited from the page or an application container.
 * Each use reads `var(--honua-ui-<token>, <default>)` instead, so a token set
 * on any ancestor reaches every control inside it and the default applies
 * only where nothing sets the token.
 *
 * @module
 */

export const HONUA_UI_TOKEN_DEFAULTS = Object.freeze({
  "--honua-ui-bg": "#ffffff",
  "--honua-ui-surface": "#f8fafc",
  "--honua-ui-fg": "#172033",
  "--honua-ui-muted": "#667085",
  "--honua-ui-border": "#d0d5dd",
  "--honua-ui-accent": "#1d4ed8",
  "--honua-ui-accent-fg": "#ffffff",
  "--honua-ui-danger": "#b42318",
});

/** Gives every bare `var(--honua-ui-*)` in `css` the token's default as its fallback. */
export function withThemeTokenDefaults(css: string): string {
  let themed = css;
  for (const [token, fallback] of Object.entries(HONUA_UI_TOKEN_DEFAULTS)) {
    themed = themed.replaceAll(`var(${token})`, `var(${token}, ${fallback})`);
  }
  return themed;
}

/**
 * Host declaration for controls with no colours of their own: the text token
 * when an ancestor sets it, otherwise the text colour they inherit.
 */
export const HOST_TEXT_TOKEN = "color: var(--honua-ui-fg);";

/** Template tag for control stylesheets that read the `--honua-ui-*` tokens. */
export function themedCss(strings: TemplateStringsArray, ...values: readonly unknown[]): string {
  const css = strings.reduce((joined, part, index) => `${joined}${String(values[index - 1])}${part}`);
  return withThemeTokenDefaults(css);
}
