import type { BBox, Feature, Geometry } from "geojson";
import { createEventBus, createSubscription } from "./events.js";
import { geometryIntersects } from "./filter.js";
import type { HttpTransport } from "./http.js";
import type {
  FeatureDelta,
  GeofenceEvent,
  GeofenceZoneInput,
  HonuaEvent,
  HonuaSource,
  HonuaStream,
  HonuaSubscription,
  StreamOptions,
  SubscribeOptions,
} from "./types.js";

function bboxToPolygon(bbox: BBox): Geometry {
  const [minX, minY, maxX, maxY] = bbox;
  return {
    type: "Polygon",
    coordinates: [
      [
        [minX, minY],
        [maxX, minY],
        [maxX, maxY],
        [minX, maxY],
        [minX, minY],
      ],
    ],
  };
}

function isHonuaSource(input: unknown): input is HonuaSource<any> {
  return typeof input === "object" && input !== null && typeof (input as HonuaSource<any>).query === "function";
}

function isBBox(input: unknown): input is BBox {
  return Array.isArray(input) && (input.length === 4 || input.length === 6) && typeof input[0] === "number";
}

function normalizeStaticZones(input: GeofenceZoneInput): Feature<Geometry, Record<string, unknown>>[] {
  if (isBBox(input)) {
    return [{ type: "Feature", id: "bbox-zone", geometry: bboxToPolygon(input), properties: { id: "bbox-zone" } }];
  }
  if (Array.isArray(input)) {
    return input as Feature<Geometry, Record<string, unknown>>[];
  }
  if (typeof input === "object" && input !== null && "type" in input) {
    if (input.type === "FeatureCollection") {
      return (input.features as Feature<Geometry, Record<string, unknown>>[]).slice();
    }
    if (input.type === "Feature") {
      return [input as Feature<Geometry, Record<string, unknown>>];
    }
    return [{ type: "Feature", id: "zone-0", geometry: input as Geometry, properties: { id: "zone-0" } }];
  }
  return [];
}

function zoneIdentifier(zone: Feature<Geometry, Record<string, unknown>>, index: number): string {
  if (zone.id !== undefined && zone.id !== null) return String(zone.id);
  const propId = zone.properties?.id ?? zone.properties?.zoneId ?? zone.properties?.name;
  return propId !== undefined ? String(propId) : `zone-${index}`;
}

function featureIdentifier(feature: Feature<Geometry, Record<string, unknown>>): string {
  if (feature.id !== undefined && feature.id !== null) return String(feature.id);
  const propId = feature.properties?.id ?? feature.properties?.unitId ?? feature.properties?.assetId;
  return propId !== undefined ? String(propId) : "feature-unknown";
}

interface ZoneWatcher<P extends Record<string, unknown>> {
  readonly transition: "enter" | "exit";
  readonly handler: (event: HonuaEvent<GeofenceEvent<P>>) => void;
  zones: Feature<Geometry, Record<string, unknown>>[];
  readonly insideByFeature: Map<string, Set<string>>;
}

export function createFeatureStream<P extends Record<string, unknown> = Record<string, unknown>>(
  sourceId: string,
  transport: HttpTransport,
  options: StreamOptions = {},
): HonuaStream<P> {
  const bus = createEventBus();
  const controller = new AbortController();
  const queue: HonuaEvent<FeatureDelta<P>>[] = [];
  const waiters: Array<(result: IteratorResult<HonuaEvent<FeatureDelta<P>>>) => void> = [];
  const watchers = new Set<ZoneWatcher<P>>();

  let closed = false;
  let lastCursor = options.cursor;
  let ws: WebSocket | undefined;
  let activeReader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  let reconnectTimer: ReturnType<typeof setTimeout> | undefined;

  if (options.signal) {
    if (options.signal.aborted) {
      closed = true;
      controller.abort();
    } else {
      options.signal.addEventListener(
        "abort",
        () => {
          void close();
        },
        { once: true },
      );
    }
  }

  function evaluateWatchers(delta: FeatureDelta<P>, cursor?: string): void {
    if (watchers.size === 0) return;

    if (delta.kind === "delete" && delta.id !== undefined) {
      const fid = String(delta.id);
      for (const watcher of watchers) {
        watcher.insideByFeature.delete(fid);
      }
      return;
    }

    const features: Feature<Geometry, P>[] =
      delta.kind === "upsert" && delta.feature
        ? [delta.feature]
        : delta.kind === "snapshot" && delta.features
          ? [...delta.features]
          : [];

    for (const feature of features) {
      const fid = featureIdentifier(feature);
      for (const watcher of watchers) {
        let inside = watcher.insideByFeature.get(fid);
        if (!inside) {
          inside = new Set<string>();
          watcher.insideByFeature.set(fid, inside);
        }
        for (let i = 0; i < watcher.zones.length; i += 1) {
          const zone = watcher.zones[i];
          const zid = zoneIdentifier(zone, i);
          const isInside = geometryIntersects(feature.geometry, zone.geometry);
          const wasInside = inside.has(zid);

          if (isInside && !wasInside) {
            inside.add(zid);
            if (watcher.transition === "enter") {
              watcher.handler({
                topic: "geofence.entered",
                time: new Date().toISOString(),
                sourceId,
                ...(cursor ? { cursor } : {}),
                data: { feature, featureId: fid, zone, zoneId: zid, transition: "enter" },
              });
            }
          } else if (!isInside && wasInside) {
            inside.delete(zid);
            if (watcher.transition === "exit") {
              watcher.handler({
                topic: "geofence.exited",
                time: new Date().toISOString(),
                sourceId,
                ...(cursor ? { cursor } : {}),
                data: { feature, featureId: fid, zone, zoneId: zid, transition: "exit" },
              });
            }
          }
        }
      }
    }
  }

  function enqueue(delta: FeatureDelta<P>, cursor?: string): void {
    if (closed) return;
    if (cursor) lastCursor = cursor;
    const topic = delta.kind === "snapshot" ? "realtime.snapshot" : "realtime.delta";
    const event = bus.emit(topic, delta as any, { sourceId, cursor: lastCursor }) as HonuaEvent<FeatureDelta<P>>;
    evaluateWatchers(delta, lastCursor);

    const waiter = waiters.shift();
    if (waiter) {
      waiter({ value: event, done: false });
    } else {
      queue.push(event);
    }
  }

  function parseWirePayload(raw: string, eventType?: string, id?: string): void {
    if (!raw.trim()) return;
    try {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      if (parsed.type === "Feature") {
        enqueue({ kind: "upsert", id: (parsed as any).id, feature: parsed as unknown as Feature<Geometry, P> }, id);
      } else if (parsed.type === "FeatureCollection" && Array.isArray(parsed.features)) {
        enqueue({ kind: "snapshot", features: parsed.features as Feature<Geometry, P>[] }, id);
      } else if (parsed.kind === "delete" || eventType === "delete") {
        enqueue({ kind: "delete", id: (parsed.id ?? id) as string | number }, id);
      } else if (parsed.kind === "upsert" && parsed.feature) {
        enqueue(
          {
            kind: "upsert",
            id: (parsed.id ?? (parsed.feature as any).id) as string | number,
            feature: parsed.feature as Feature<Geometry, P>,
          },
          (parsed.cursor as string | undefined) ?? id,
        );
      } else if (parsed.kind === "snapshot" && Array.isArray(parsed.features)) {
        enqueue(
          { kind: "snapshot", features: parsed.features as Feature<Geometry, P>[] },
          (parsed.cursor as string | undefined) ?? id,
        );
      }
    } catch (err) {
      bus.emit("realtime.error", { error: err instanceof Error ? err : new Error(String(err)) }, { sourceId });
    }
  }

  async function startSseLoop(streamUrl: string): Promise<void> {
    const maxAttempts = options.maxReconnectAttempts ?? 5;
    const baseMs = options.reconnectBaseMs ?? 500;
    let attempt = 0;

    while (!closed) {
      try {
        const headers: Record<string, string> = {
          Accept: "text/event-stream",
          ...options.headers,
        };
        if (lastCursor) headers["Last-Event-ID"] = lastCursor;

        const response = await transport.request(streamUrl, {
          headers,
          signal: controller.signal,
          timeoutMs: 0,
          retries: 0,
        });
        attempt = 0;

        if (closed || controller.signal.aborted) {
          await response.body?.cancel().catch(() => {});
          break;
        }

        if (!response.body) {
          const text = await response.text();
          processSseChunk(text);
          break;
        }

        const reader = response.body.getReader();
        activeReader = reader;
        const decoder = new TextDecoder();
        let buffer = "";
        try {
          while (!closed) {
            const { done, value } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            const frames = buffer.split(/\r?\n\r?\n/);
            buffer = frames.pop() ?? "";
            for (const frame of frames) {
              processSseChunk(frame);
            }
          }
        } finally {
          if (activeReader === reader) activeReader = undefined;
          reader.releaseLock();
        }
        if (buffer.trim() && !closed) processSseChunk(buffer);
        if (!options.reconnect) break;
      } catch (err) {
        if (closed || controller.signal.aborted) break;
        const error = err instanceof Error ? err : new Error(String(err));
        bus.emit("realtime.error", { error }, { sourceId });
        if (options.reconnect === false || attempt >= maxAttempts) break;
        attempt += 1;
        const delayMs = Math.min(10_000, baseMs * 2 ** (attempt - 1));
        bus.emit("realtime.reconnecting", { attempt, delayMs }, { sourceId });
        await new Promise<void>((resolve) => {
          if (closed || controller.signal.aborted) {
            resolve();
            return;
          }
          const onAbort = () => {
            if (reconnectTimer !== undefined) {
              clearTimeout(reconnectTimer);
              reconnectTimer = undefined;
            }
            resolve();
          };
          controller.signal.addEventListener("abort", onAbort, { once: true });
          reconnectTimer = setTimeout(() => {
            reconnectTimer = undefined;
            controller.signal.removeEventListener("abort", onAbort);
            resolve();
          }, delayMs);
        });
      }
    }
  }

  function processSseChunk(frame: string): void {
    let eventName: string | undefined;
    let eventId: string | undefined;
    const dataLines: string[] = [];
    for (const line of frame.split(/\r?\n/)) {
      if (line.startsWith(":")) continue;
      if (line.startsWith("event:")) eventName = line.slice(6).trim();
      else if (line.startsWith("id:")) eventId = line.slice(3).trim();
      else if (line.startsWith("data:")) dataLines.push(line.slice(5).trimStart());
    }
    if (dataLines.length > 0) {
      parseWirePayload(dataLines.join("\n"), eventName, eventId);
    }
  }

  function startWebSocket(wsUrl: string): void {
    if (typeof WebSocket === "undefined") return;
    const url = lastCursor
      ? `${wsUrl}${wsUrl.includes("?") ? "&" : "?"}cursor=${encodeURIComponent(lastCursor)}`
      : wsUrl;
    ws = new WebSocket(url);
    ws.addEventListener("message", (msg) => {
      if (typeof msg.data === "string") parseWirePayload(msg.data);
    });
    ws.addEventListener("error", () => {
      bus.emit("realtime.error", { error: new Error("WebSocket stream error") }, { sourceId });
    });
  }

  if (options.url && !closed) {
    const resolved = transport.resolveUrl(options.url);
    const useWs = options.transport === "websocket" || (options.transport !== "sse" && /^wss?:\/\//i.test(resolved));
    if (useWs) {
      startWebSocket(resolved);
    } else {
      void startSseLoop(resolved);
    }
  }

  async function close(): Promise<void> {
    if (closed) return;
    closed = true;
    if (reconnectTimer !== undefined) {
      clearTimeout(reconnectTimer);
      reconnectTimer = undefined;
    }
    controller.abort();
    if (activeReader) {
      const readerToCancel = activeReader;
      activeReader = undefined;
      try {
        await readerToCancel.cancel();
      } catch {
        // ignore cancel error
      }
    }
    if (ws) {
      try {
        ws.close();
      } catch {
        // ignore close error
      }
      ws = undefined;
    }
    watchers.clear();
    bus.clear();
    while (waiters.length > 0) {
      waiters.shift()?.({ value: undefined as any, done: true });
    }
  }

  function registerZoneWatcher(
    transition: "enter" | "exit",
    zonesInput: GeofenceZoneInput,
    handler: (event: HonuaEvent<GeofenceEvent<P>>) => void,
    subOpts?: SubscribeOptions,
  ): HonuaSubscription {
    const watcher: ZoneWatcher<P> = {
      transition,
      handler,
      zones: isHonuaSource(zonesInput) ? [] : normalizeStaticZones(zonesInput),
      insideByFeature: new Map(),
    };
    watchers.add(watcher);

    if (isHonuaSource(zonesInput)) {
      void zonesInput
        .query({}, { signal: subOpts?.signal ?? controller.signal })
        .then((res) => {
          watcher.zones = res.features as Feature<Geometry, Record<string, unknown>>[];
        })
        .catch((err) => {
          bus.emit("realtime.error", { error: err instanceof Error ? err : new Error(String(err)) }, { sourceId });
        });
    }

    return createSubscription(() => {
      watchers.delete(watcher);
    }, subOpts?.signal);
  }

  return {
    sourceId,

    on(topic, fn, subOpts) {
      return bus.on(`realtime.${topic}`, fn, subOpts);
    },

    onZoneEnter(zones, fn, subOpts) {
      return registerZoneWatcher("enter", zones, fn, subOpts);
    },

    onZoneExit(zones, fn, subOpts) {
      return registerZoneWatcher("exit", zones, fn, subOpts);
    },

    push(delta, cursor) {
      enqueue(delta, cursor);
    },

    close,

    async [Symbol.asyncDispose]() {
      await close();
    },

    [Symbol.asyncIterator](): AsyncIterator<HonuaEvent<FeatureDelta<P>>> {
      return {
        next(): Promise<IteratorResult<HonuaEvent<FeatureDelta<P>>>> {
          const item = queue.shift();
          if (item !== undefined) {
            return Promise.resolve({ value: item, done: false });
          }
          if (closed) {
            return Promise.resolve({ value: undefined as any, done: true });
          }
          return new Promise((resolve) => {
            waiters.push(resolve);
          });
        },
        async return() {
          await close();
          return { value: undefined as any, done: true };
        },
      };
    },
  };
}
