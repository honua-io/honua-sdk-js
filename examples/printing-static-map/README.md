# Printing & Static Map Studio

Interactive cartographic print layout and static map export showcase over Honolulu:

- `PrintingClient.exportMap()` layout template, format (`PDF`, `PNG32`, `JPG`), and DPI selection.
- `<honua-print-export>` wired to live WebGL canvas PNG snapshots and viewport state export.
- `StaticMapClient.buildUrl()` updating automatically on map pan/zoom via `bindViewportQuery`.

## Run locally

```bash
npm run demo:printing-static-map
```
