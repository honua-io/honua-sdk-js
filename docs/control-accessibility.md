---
type: reference
title: "Control accessibility"
description: "Key maps, announcements, themes and the automated WCAG 2.1 AA scan the catalog's controls pass, with the entries not yet scanned and why."
---
# Control accessibility

The 38 catalog controls the automated scan mounts meet WCAG 2.1 AA in every
state they render, in the light and dark themes, from the keyboard alone, as
far as the checks below measure. The three catalog entries it does not mount
yet are listed under [Not yet scanned](#not-yet-scanned) with the reason and
owner, and carry no such claim.

## Key maps

Nothing in these controls needs a pointer. Tab and Shift+Tab move between
their parts in document order, and every focused part shows a focus ring.

| Control | Keys |
|---|---|
| `honua-time-slider` | On the scrubber: ArrowRight or ArrowUp steps the window forward, ArrowLeft or ArrowDown back (mirrored under `dir="rtl"`), PageUp and PageDown move ten steps, Home and End jump to the first and last window. Enter or Space on Play, Pause and the step buttons; arrow keys in the speed and window-length lists. |
| `honua-swipe-control` | On the divider handle: ArrowLeft and ArrowRight (ArrowUp and ArrowDown when horizontal) move 1%, with Shift 10%; PageUp and PageDown move 10%; Home and End jump to the edges. |
| `honua-locate-control` | Enter or Space on Locate. |
| `honua-nearby` | Enter or Space on a result selects it and draws its route. |
| `honua-add-data` | Enter or Space on the file field opens the file chooser; Enter in the URL field adds it; Enter or Space on Remove drops a session layer. |
| `honua-bookmarks` | Enter or Space on a bookmark goes to it. |
| `honua-catalog-picker` | Enter in the search box searches; Space toggles a theme, format or publisher facet; Enter or Space on a result chooses it. |
| `honua-filter-builder` | Enter or Space on Add filter adds a row and focuses its field; arrow keys choose in the field, operator and value lists; in a multi-value picklist, Space and Ctrl or Shift with the arrow keys choose several values; Enter applies. |
| `honua-chart` | Enter or Space on a bar, slice or point selects it; on the selected one it clears the selection; Escape clears it from any mark. |
| `honua-feature-inspection` | `/` focuses the search box, where Enter searches; Enter or Space on a result opens it; ArrowLeft and ArrowRight step through overlapping results, Home and End jump to the first and last; Escape closes the details and returns focus to what opened them. |
| `honua-feature-editor` | Tab leaves a field with its value recorded and moves to the next one; Ctrl+Z (Cmd+Z) undoes and Ctrl+Shift+Z redoes; Escape cancels the draft without sending it; Enter or Space on the operation, sketch and action buttons. |
| `honua-feature-table` | In the grid: arrow keys move between cells, Home and End to the start and end of the row (with Ctrl, of the grid), PageUp and PageDown by a page; Enter or Space on a row selects it; Enter or Space on a column header sorts by it. |
| `honua-search` | Enter in the search box searches; with a geocoder, ArrowDown and ArrowUp move through the suggestions, Enter accepts one and Escape dismisses them; Enter or Space on a result goes to it. |
| `honua-basemap-switcher` | On the radio group: the arrow keys move and select, Home and End jump to the first and last base. |
| `honua-map`, `honua-zoom` | Enter or Space on Zoom in and Zoom out. |
| `honua-layer-list` | Space toggles a layer; arrow keys move the opacity slider; Enter or Space on Move up and Move down. |
| `honua-editor`, `honua-basemap-control`, `honua-measure-control`, `honua-sketch-control`, `honua-print-export`, `honua-map-status`, `honua-action-panel`, `honua-home`, `honua-compass`, `honua-fullscreen`, `honua-feature-pager`, `honua-data-export` | Enter or Space on each button. |
| `honua-scale-range` | Type in the minimum and maximum fields; the range applies when a field is left. |
| `honua-indicator`, `honua-legend`, `honua-scale-bar`, `honua-attribution`, `honua-attachments`, `honua-directions` | Nothing to operate: read-only figures, lists and readouts. |

## What is announced

- Names, roles and values come from native controls or full ARIA patterns:
  the time slider and swipe divider are `role="slider"` with `aria-valuenow`
  and a readable `aria-valuetext`; chart marks are toggle buttons with
  `aria-pressed`; the basemap switcher is a radio group.
- Status lines are polite live regions; failures are `role="alert"`, and a
  list of failures sits inside the alert rather than carrying the role itself.
- Figures that keep changing announce politely, not on every tick: the time
  slider's window readout is silent while playback runs and polite once it
  stops, and the indicator announces its figure at most once every two seconds
  (`POLITE_ANNOUNCEMENT_INTERVAL_MS`), always with the latest value.
- The selected chart mark is outlined, bold and labelled "Selected", and the
  shown search result in the feature inspection is bold and `aria-current`, so
  neither relies on colour alone.

## Themes

Every control draws from the `--honua-ui-*` tokens (`--honua-ui-bg`,
`--honua-ui-surface`, `--honua-ui-fg`, `--honua-ui-muted`,
`--honua-ui-border`, `--honua-ui-accent`, `--honua-ui-accent-fg`,
`--honua-ui-danger`) or uses system colour pairs (`Canvas`/`CanvasText`,
`ButtonFace`/`ButtonText`, `Field`/`FieldText`) that follow `color-scheme`.
Set the tokens once on the application container, or mount the application
there with a `theme`, and every control inside follows; see
[Theming an application](web-components.md#theming-an-application). Field
boundaries use `--honua-ui-muted`, so they keep 3:1 against the background.

The scan checks the default light tokens and a dark set (background
`#0f172a`, text `#e2e8f0`, muted `#a3b1c6`, border `#64748b`, accent
`#93c5fd`), applied once on the container the controls are mounted in; a
theme that keeps those contrast ratios keeps the controls compliant.

## The automated scan

`test/playwright/control-accessibility.spec.mjs` runs in the browser suite on
every pull request. For each scanned control it:

1. mounts the default, open, error and empty states in Chromium under the
   light and dark themes, the dark theme applied once on the container
   through `mountHonuaApplication`, and runs axe-core's WCAG 2.1 A and AA
   rules, which include text contrast. A control without one of those states
   is recorded in the fixture with the reason (for example, the map chrome
   and widget shells have no panel to open and no failure state);
2. in every state, walks Tab through the control, failing on any interactive
   part Tab never reaches (buttons, fields, links, disclosure summaries and
   other tab stops) and on any stop whose own outline or focus shadow is below
   3:1 against what is behind it. Chromium's default focus ring
   (`outline-style: auto`) is accepted without measuring: it is drawn in two
   tones, dark inside light, so one of them keeps 3:1 on any background. Items of a composite widget that leave the Tab order on
   purpose (a radio group, listbox, grid, toolbar, menu, tab list or tree,
   with `tabindex="-1"`) are reached with the arrow keys instead, which the
   key map tests drive;
3. measures non-text contrast (WCAG 1.4.11) for field boundaries, slider
   thumbs and chart bars, which must reach 3:1 against what is behind them;
4. drives the key maps above for the chart, swipe, time slider, bookmarks,
   locate, nearby, feature inspection, feature editor and basemap switcher.

The scan is the `accessibility-scan` gate of the component qualification
matrix (`config/component-qualification.v1.json`), whose summary reports how
many catalog entries pass, fail and are not yet scanned. A component's
`productionQualified` flag, there and in the reference matrix
(`config/app-platform-reference-qualification.v1.json`), covers the gates of
the component matrix only; the reference matrix's own `reference.*` gates are
a separate axis, listed in its `openGates`.
`test/controls/accessibility-scan-coverage.test.ts` fails when a catalog
entry is neither scanned nor recorded as a gap with a reason and an owner, so
a new control cannot join the catalog without passing it. To add one, give it
states in `test/helpers/control-accessibility-states.ts` (or one of the
fixture files it imports), add its catalog id to the gate's scanned ids in
`src/controls/qualification-accessibility.ts`, which the scan reads, and
regenerate the matrix with
`npm run qualification:components`.

## Not yet scanned

| Entry | Reason | Owner |
|---|---|---|
| `controls.legend` | Shares the `honua-legend` tag with the canonical kit element the scan page registers, and derives its rows from a MapLibre style the scan has no double for. | SDK maintainers, honua-io/honua-sdk-js#2830 |
| `controls.layer-list` | Shares the `honua-layer-list` tag with the canonical kit element, and derives its rows from a MapLibre style. | SDK maintainers, honua-io/honua-sdk-js#2830 |
| `web-components.measurement` | Draws on a MapLibre map; its open and result states need a map double that accepts its drawing handlers and clicks. | SDK maintainers, honua-io/honua-sdk-js#2830 |
