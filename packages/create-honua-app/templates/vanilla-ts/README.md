# Honua map app (vanilla TypeScript)

A Vite and TypeScript starter for the [Honua JavaScript SDK](https://github.com/honua-io/honua-sdk-js). The page is
written with the elements of `@honua/ui`: a map, a filter, a count, a legend and details of the selected area.

## Run it

```bash
npm install
npm run dev
```

The page reads `public/operations-areas.geojson`, a small file of made-up areas, so the first map needs no account, API
key or network.

## Show your own data

Point `<honua-exploration>` in `index.html` at another file, or at a Layer of a Honua Server:

```html
<honua-exploration endpoint="https://demo.honua.io" source="maui-parcels/1" layout="canvas" surface="glass">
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
| `index.html` | The page: the source of the data and the elements that show it. |
| `src/main.ts` | Loads the elements and the styles. Your own code goes here. |
| `src/map-worker.ts` | Tells the map library where its worker is. |
| `src/styles.css` | The size of the page. |
| `public/operations-areas.geojson` | The example data. Delete it when you use your own. |

## Checks

```bash
npm run typecheck
npm run build
```
