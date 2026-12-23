import type { Feature, Point } from "geojson";
import { EDIT_REQUESTS, type Fault } from "./fault-proxy.js";

/** The code of an edit whose outcome the SDK cannot know. */
export const INDETERMINATE_EDIT = "honua.edit.indeterminate";

const match = { method: "POST", path: EDIT_REQUESTS.source };
/** The server saves the edits and the client never hears about it. */
export const LOST_REPLY: Fault = { kind: "drop-response", match };
export const UNAVAILABLE_ONCE: Fault = { kind: "respond", status: 503, body: { error: { code: 503 } }, match };
/** The connection breaks before the server sees the edits. */
export const REFUSED_ONCE: Fault = { kind: "refuse", match };

export const rowNamed = (name: string): Feature<Point, Record<string, unknown>> => ({
  type: "Feature",
  geometry: { type: "Point", coordinates: [-157.8, 21.3] },
  properties: { name, status: "new", priority: 1, amount: 1 },
});
