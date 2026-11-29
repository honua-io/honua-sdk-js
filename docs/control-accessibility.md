---
type: reference
title: "Control accessibility"
description: "Key maps, announcements, themes and the automated WCAG 2.1 AA scan that every newly catalogued control must pass."
---
# Control accessibility

The controls the demo lineup uses — time slider, locate, swipe, indicator,
nearby, add data, bookmarks, catalog picker, filter builder and chart — and
the `<honua-exploration>` host meet WCAG 2.1 AA in every state they render,
in the light and dark themes, from the keyboard alone.

## Key maps

Nothing in these controls needs a pointer. Tab and Shift+Tab move between
their parts in document order, and every focused part shows a focus ring.

| Control | Keys |
|---|---|
| `honua-time-slider` | On the scrubber: ArrowRight or ArrowUp steps the window forward, ArrowLeft or ArrowDown back (mirrored under `dir="rtl"`), PageUp and PageDown move ten steps, Home and End jump to the first and last window. Enter or Space on Play, Pause and the step buttons; arrow keys in the speed and window-length lists. |
| `honua-swipe-control` | On the divider handle: ArrowLeft and ArrowRight (ArrowUp and ArrowDown when horizontal) move 1%, with Shift 10%; PageUp and PageDown move 10%; Home and End jump to the edges. |
| `honua-locate-control` | Enter or Space on Locate. |
| `honua-indicator` | Nothing to operate: a read-only figure. |
| `honua-nearby` | Enter or Space on a result selects it and draws its route. |
| `honua-add-data` | Enter or Space on the file field opens the file chooser; Enter in the URL field adds it; Enter or Space on Remove drops a session layer. |
| `honua-bookmarks` | Enter or Space on a bookmark goes to it. |
| `honua-catalog-picker` | Enter in the search box searches; Space toggles a theme, format or publisher facet; Enter or Space on a result chooses it. |
| `honua-filter-builder` | Enter or Space on Add filter adds a row and focuses its field; arrow keys choose in the field, operator and value lists; in a multi-value picklist, Space and Ctrl or Shift with the arrow keys choose several values; Enter applies. |
| `honua-chart` | Enter or Space on a bar, slice or point selects it; on the selected one it clears the selection; Escape clears it from any mark. |

## What is announced

- Names, roles and values come from native controls or full ARIA patterns:
  the time slider and swipe divider are `role="slider"` with `aria-valuenow`
  and a readable `aria-valuetext`; chart marks are toggle buttons with
  `aria-pressed`.
- Status lines are polite live regions; failures are `role="alert"`.
- Figures that keep changing announce politely, not on every tick: the time
  slider's window readout is silent while playback runs and polite once it
  stops, and the indicator announces its figure at most once every two seconds
  (`POLITE_ANNOUNCEMENT_INTERVAL_MS`), always with the latest value.
- The selected chart mark is outlined, bold and labelled "Selected", so the
  selection never relies on colour alone, and each change is announced.

## Themes

Every control draws from the `--honua-ui-*` tokens (`--honua-ui-bg`,
`--honua-ui-fg`, `--honua-ui-muted`, `--honua-ui-border`, `--honua-ui-accent`,
`--honua-ui-accent-fg`), which an application context applies to each host,
or uses system colour pairs (`Canvas`/`CanvasText`, `ButtonFace`/`ButtonText`,
`Field`/`FieldText`) that follow `color-scheme`. The scan checks the default
light tokens and a dark set (background `#0f172a`, text `#e2e8f0`, muted
`#a3b1c6`, border `#64748b`, accent `#93c5fd`); a theme that keeps those
contrast ratios keeps the controls compliant.

## The automated scan

`test/playwright/control-accessibility.spec.mjs` runs in the browser suite on
every pull request. For each scanned control it:

1. mounts the default, open, error and empty states in Chromium under the
   light and dark themes, applied through `mountHonuaApplication`, and runs
   axe-core's WCAG 2.1 A and AA rules, which include text contrast (the swipe
   control and bookmarks have no failure state, which the fixture records with
   its reason);
2. in every state, walks Tab through the control, failing on any interactive
   part Tab never reaches and on any stop without a visible focus indicator of
   at least 3:1;
3. measures non-text contrast (WCAG 1.4.11) for field boundaries, slider
   thumbs and chart bars, which must reach 3:1 against what is behind them;
4. drives the key maps above for the chart, swipe, time slider, bookmarks,
   locate and nearby controls.

The scan is the `accessibility-scan` gate of the component qualification
matrix (`config/component-qualification.v1.json`).
`test/controls/accessibility-scan-coverage.test.ts` fails when a catalog
entry is neither scanned nor on the closed list of entries that predate the
scan, so a new control cannot join the catalog without passing it. To add
one, give it states in `test/helpers/control-accessibility-states.ts`, add its
catalog id to `test/helpers/control-accessibility-ids.mjs` and to the gate's
scanned ids in `src/controls/qualification.ts`, and regenerate the matrix with
`npm run qualification:components`.
