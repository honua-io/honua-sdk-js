import type * as maplibregl from "maplibre-gl";

import { attachMapErrorStatus } from "../../shared/map-error-status.js";
import { type MapCameraSnapshot, bindViewportQuery, readCamera } from "../../shared/viewport-query.js";

export interface ImageryViewportBridgeHandle {
  readonly viewportQueryCount: () => number;
  readonly getCamera: () => MapCameraSnapshot;
  readonly dispose: () => void;
}

/** Wire map error status and debounced moveend viewport bbox sync without altering screenshot layout. */
export function mountImageryViewportBridge(
  map: maplibregl.Map,
  onError: (message: string) => void,
): ImageryViewportBridgeHandle {
  const detachErrors = attachMapErrorStatus(map, { onError });
  const viewport = bindViewportQuery(map, {
    debounceMs: 220,
    onViewport: ({ bbox }) => {
      const input = document.querySelector<HTMLInputElement>("#bbox-input");
      if (input) input.value = bbox.map((v) => v.toFixed(4)).join(",");
    },
  });
  return {
    viewportQueryCount: () => viewport.queryCount(),
    getCamera: () => readCamera(map),
    dispose: () => {
      viewport.dispose();
      detachErrors();
    },
  };
}
