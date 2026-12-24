const CORE = ["limit", "bbox", "datetime"];
const PART_3 = "http://www.opengis.net/spec/ogcapi-features-3/1.0/conf";
const CQL2 = "http://www.opengis.net/spec/cql2/1.0/conf";

export const CORE_CLASSES = ["http://www.opengis.net/spec/ogcapi-features-1/1.0/conf/core"];
export const FILTER_CLASSES = [
  ...CORE_CLASSES,
  `${PART_3}/filter`,
  `${PART_3}/features-filter`,
  `${CQL2}/cql2-text`,
  `${CQL2}/basic-spatial-functions`,
];
export const COLLECTION = "https://ogc.test/api/collections/roads";

const row = (id: number, name: string, x: number) => ({
  type: "Feature",
  id,
  geometry: { type: "Point", coordinates: [x, 10] },
  properties: { name, lanes: id },
});
export const ROADS = [row(1, "Ala Moana", 1), row(2, "Beretania", 2), row(3, "Kapiolani", 3)];

interface ServerOptions {
  readonly classes?: readonly string[];
  /** Parameters the server takes besides those of the core standard. */
  readonly extensions?: readonly string[];
  readonly pageSize?: number;
  /** Functions that the server takes in a filter, whether or not it declares them. */
  readonly functions?: readonly string[];
  /** Status of the answer to a filter that the server cannot read. */
  readonly refusal?: number;
  /** Coordinate system that the replies name. */
  readonly contentCrs?: string;
}

function itemsReply(url: URL, pageSize: number): Response {
  const params = url.searchParams;
  const [minX, , maxX] = params.get("bbox")?.split(",").map(Number) ?? [
    Number.NEGATIVE_INFINITY,
    0,
    Number.POSITIVE_INFINITY,
  ];
  const matched = ROADS.filter(({ geometry }) => geometry.coordinates[0] >= minX && geometry.coordinates[0] <= maxX);
  const start = Number(params.get("cursor") ?? 0);
  const size = Math.min(Number(params.get("limit") ?? pageSize), pageSize);
  const next = new URL(url);
  next.searchParams.set("cursor", String(start + size));
  return Response.json({
    type: "FeatureCollection",
    features: matched.slice(start, start + size),
    numberMatched: matched.length,
    links: start + size < matched.length ? [{ rel: "next", href: next.href }] : [],
  });
}

/** An OGC API Features server that refuses, as the standard asks, every parameter it does not define. */
export function strictOgcServer(options: ServerOptions = {}) {
  const {
    classes = CORE_CLASSES,
    extensions = [],
    pageSize = 2,
    functions = ["S_INTERSECTS"],
    refusal = 400,
    contentCrs,
  } = options;
  const requests: URL[] = [];
  const known = new Set([...CORE, "cursor", ...extensions]);
  const fetch = async (input: RequestInfo | URL): Promise<Response> => {
    const url = new URL(String(input));
    requests.push(url);
    const unknown = [...url.searchParams.keys()].filter((name) => !known.has(name));
    if (unknown.length) return Response.json({ title: "Unknown parameter", detail: unknown.join() }, { status: 400 });
    const [unread] = [...(url.searchParams.get("filter") ?? "").matchAll(/\b(S_\w+)\(/g)].filter(
      ([, name]) => !functions.includes(name),
    );
    if (unread) return Response.json({ title: "Invalid filter", detail: unread[1] }, { status: refusal });
    if (url.pathname === "/api/conformance") return Response.json({ conformsTo: classes });
    if (url.pathname.endsWith("/items")) {
      const reply = itemsReply(url, pageSize);
      if (contentCrs) reply.headers.set("Content-Crs", `<${contentCrs}>`);
      return reply;
    }
    return Response.json({ id: "roads", title: "Roads", extent: { spatial: { bbox: [[1, 10, 3, 10]] } } });
  };
  const itemRequests = () => requests.filter(({ pathname }) => pathname.endsWith("/items"));
  return { fetch, requests, itemRequests };
}
