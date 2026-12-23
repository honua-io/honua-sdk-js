import type { Feature } from "geojson";

/** A message of the server's feature stream, as text. */
export const frame = (event: string, data: object, id?: string): string =>
  `${id ? `id: ${id}\n` : ""}event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;

export const connected = frame("status", { type: "status", status: "connected" });
export const heartbeat = frame("heartbeat", { type: "heartbeat" });

/** Change number `position` of the server, on the feature with that id unless another is given. */
export function change(position: number, changed: object = {}): string {
  const envelope = {
    type: "feature-change",
    eventId: `features:${position}`,
    resumeCursor: `features:${position}`,
    objectId: position,
    operation: "delete",
    ...changed,
  };
  return frame("feature-change", envelope, `features:${position}`);
}

export const upsert = ({ id, geometry, properties }: Feature, position: number): string =>
  change(position, { objectId: id, operation: "update", geometry, attributes: properties });

export const eventReply = (...frames: string[]): Response => streamReply(frames.join(""));
export const streamReply = (body: BodyInit): Response =>
  new Response(body, { headers: { "Content-Type": "text/event-stream" } });
