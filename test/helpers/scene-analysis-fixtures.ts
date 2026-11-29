import { vi } from "vitest";

import type { SceneAnalysisPosition } from "../../src/scene-workspace/analysis-widgets.js";
import type { SceneMeasurementViewer } from "../../src/web-components/scene-measurement.js";

/** The CesiumJS slice the measurement renderer touches, as plain records. */
export const CESIUM_STUB = {
  Cartesian3: {
    fromDegrees: (longitude: number, latitude: number, height?: number) => ({ longitude, latitude, height }),
    fromDegreesArrayHeights: (coordinates: number[]) => ({ coordinates }),
  },
  Color: {
    fromCssColorString: (color: string) => ({ color }),
    LIME: { color: "lime" },
    RED: { color: "red" },
    YELLOW: { color: "yellow" },
  },
};

type SceneGlobe = NonNullable<SceneMeasurementViewer["scene"]["globe"]>;

export type FakeSceneViewer = SceneMeasurementViewer & {
  readonly scene: SceneMeasurementViewer["scene"] & { readonly globe: SceneGlobe };
  readonly drawn: Set<unknown>;
  /** The ground the centre of the view shows, or `undefined` for sky. */
  ground: SceneAnalysisPosition | undefined;
};

const DEGREES_TO_RADIANS = Math.PI / 180;

/** A viewer whose entity collection records what is drawn and whose globe answers one ground position. */
export function fakeSceneViewer(ground?: SceneAnalysisPosition): FakeSceneViewer {
  const drawn = new Set<unknown>();
  const viewer: FakeSceneViewer = {
    drawn,
    ground,
    entities: {
      add: vi.fn((entity: unknown) => {
        drawn.add(entity);
        return entity;
      }),
      remove: vi.fn((entity: unknown) => drawn.delete(entity)),
    },
    camera: { getPickRay: vi.fn((windowPosition) => ({ through: windowPosition })) },
    scene: {
      canvas: { clientWidth: 480, clientHeight: 320 },
      globe: {
        pick: vi.fn(() => (viewer.ground ? { hit: viewer.ground } : undefined)),
        ellipsoid: {
          cartesianToCartographic: (cartesian: unknown) => {
            const { hit } = cartesian as { hit: SceneAnalysisPosition };
            return {
              longitude: hit.longitude * DEGREES_TO_RADIANS,
              latitude: hit.latitude * DEGREES_TO_RADIANS,
              height: hit.height ?? 0,
            };
          },
        },
      },
    },
  };
  return viewer;
}

export function shadowPart<E extends Element = HTMLElement>(element: HTMLElement, name: string): E {
  const found = element.shadowRoot?.querySelector(`[part=${name}]`);
  if (!found) throw new Error(`missing part ${name}`);
  return found as E;
}

/** Let the lazily imported renderer settle. */
export async function settleDrawing(): Promise<void> {
  for (let turn = 0; turn < 5; turn += 1) await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
}
