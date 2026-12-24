# Honua map app (React and TypeScript)

A Vite, React and TypeScript starter for the [Honua JavaScript SDK](https://github.com/honua-io/honua-sdk-js). The
elements of `@honua/ui` draw the page, and `AreaSummary` reads the state they share through hooks from `@honua/ui/react`.

## Run it

```bash
npm install
npm run dev
```

The page reads `public/operations-areas.geojson`, a small file of made-up areas, so the first map needs no account, API
key or network.

## Show your own data

Point `<honua-exploration>` in `src/App.tsx` at another file, or at a Layer of a Honua Server:

```html
<honua-exploration endpoint="https://demo.honua.io" source="maui-parcels/0" layout="canvas" surface="glass">
```

The names in `field`, `fields` and `popup-fields` are columns of the data. Change them together with the source. The
elements take data that anyone may read. For a server that needs a sign-in, create a client with `createHonua` from
`@honua/sdk` and pass its Layer to `exploration.context.attachSource(...)`. Do not put a lasting key in the page: everyone
who opens it can read the key.

`basemap="none"` draws no background map. Use `paper`, `daylight`, `dark`, `terrain`, `satellite` or the address of a
style to load one from the network.

## Files

| File | Content |
| --- | --- |
| `src/App.tsx` | The page, and a component that reads its state through hooks. |
| `src/main.tsx` | The React root. |
| `src/map-worker.ts` | Tells the map library where its worker is. |
| `src/styles.css` | The size of the page. |
| `public/operations-areas.geojson` | The example data. Delete it when you use your own. |

## Checks

```bash
npm run typecheck
npm run build
```
