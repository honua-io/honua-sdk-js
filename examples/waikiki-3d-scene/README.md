# Waikīkī & Diamond Head 3D Scene

Flagship 3D coastal skyline and solar-shadow showcase centered on Waikīkī Beach and Diamond Head (Lēʻahi), Honolulu.

## Highlights

- Pitched 3D MapLibre GL scene (`pitch: 62`, `bearing: 122`) with 46 3D extruded coastal towers and a terraced 232m 3D volcanic cone for Diamond Head (Lēʻahi).
- Live solar lighting and projected ground shadows driven by `<honua-sun-study>`.
- Named 3D camera views saved and restored via `<honua-scene-bookmarks>` + `createSceneStore()` (`@honua/app-platform/scene-workspace`).
- Themeable scene atmosphere (`<honua-basemap-control>`), layer toggles (`<honua-layer-list>`), elevation legend (`<honua-legend>`), 3D measurement (`<honua-scene-measurement>`), and shared Honua map controls (`<honua-zoom>`, `<honua-home>`, `<honua-scale-bar>`, `<honua-map-status>`).
- 100% deterministic offline-safe rendering with open-data attribution (`OpenStreetMap · Hawaii Statewide GIS · USGS 3DEP · Illustrative 3D Scene`).

## Run locally

```bash
npm run demo:waikiki-3d
```
