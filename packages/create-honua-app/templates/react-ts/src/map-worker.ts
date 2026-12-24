import { setWorkerUrl } from "maplibre-gl";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url";

// The map library draws with the help of a worker. Vite gives its address in development and in a build.
setWorkerUrl(workerUrl);
