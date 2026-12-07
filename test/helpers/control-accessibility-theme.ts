/**
 * Shared theme and mounting helpers for the accessibility scan bundles
 * (`control-accessibility-states.ts` and `control-accessibility-map-derived.ts`).
 */

import {
  type HonuaApplicationThemeTokens,
  mountHonuaApplication,
} from "../../src/web-components/application-context.js";
import { settle } from "./control-accessibility-data.js";

export type ControlState = "default" | "open" | "error" | "empty";
export type ControlTheme = "light" | "dark";
export type Mount = (host: HTMLElement) => Promise<HTMLElement>;

export const DARK_THEME: HonuaApplicationThemeTokens = {
  background: "#0f172a",
  surface: "#1e293b",
  foreground: "#e2e8f0",
  muted: "#a3b1c6",
  border: "#64748b",
  accent: "#93c5fd",
  accentForeground: "#0f172a",
  danger: "#fca5a5",
  colorScheme: "dark",
};

/** Apply the theme once, on the container, through the application mount path; every control inherits it. */
export async function applyTheme(theme: ControlTheme, host: HTMLElement): Promise<void> {
  document.documentElement.style.colorScheme = theme;
  document.body.style.background = theme === "dark" ? (DARK_THEME.background ?? "") : "#ffffff";
  document.body.style.color = theme === "dark" ? (DARK_THEME.foreground ?? "") : "#172033";
  if (theme === "dark") await mountHonuaApplication({ host, register: false, theme: DARK_THEME });
}

export async function mountInto(mount: Mount, theme: ControlTheme): Promise<void> {
  const host = document.querySelector<HTMLElement>("main") ?? document.body;
  host.replaceChildren();
  const element = await mount(host);
  element.setAttribute("data-scanned", "");
  await applyTheme(theme, host);
  await settle();
}
