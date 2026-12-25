import { HonuaHttpError } from "./errors.js";
import { operationUrl } from "./http.js";
import { loadOnce } from "./page-tracker.js";

type GetJson = (url: string) => Promise<{ readonly payload: Record<string, unknown> }>;

const CQL2_FILTER = [/\/ogcapi-features-3\/[\d.]+\/conf\/features-filter$/, /\/conf\/cql2-text$/];
const HONUA_EXTENSIONS = "//honua\\.dev/spec/ogcapi-features/";
/** The conformance classes without which a server may refuse the parameter. */
const REQUIRED_CLASSES = {
  filter: CQL2_FILTER,
  caseInsensitive: [...CQL2_FILTER, /\/conf\/case-insensitive-comparison$/],
  intersects: [...CQL2_FILTER, /\/conf\/basic-spatial-functions$/],
  within: [...CQL2_FILTER, /\/conf\/spatial-functions$/],
  contains: [...CQL2_FILTER, /\/conf\/spatial-functions$/],
  fields: [/\/conf\/properties-parameter$/],
  orderBy: [new RegExp(`/conf/sorting$|${HONUA_EXTENSIONS}`)],
  crs: [/\/ogcapi-features-2\/[\d.]+\/conf\/crs$/],
  offset: [new RegExp(HONUA_EXTENSIONS)],
} as const;
export type OgcExtension = keyof typeof REQUIRED_CLASSES;

/** The CQL2 function of each spatial relation. */
export const SPATIAL_FUNCTIONS = { intersects: "S_INTERSECTS", within: "S_WITHIN", contains: "S_CONTAINS" } as const;
const isSpatial = (option: OgcExtension): option is keyof typeof SPATIAL_FUNCTIONS => option in SPATIAL_FUNCTIONS;

const UNREADABLE_FILTER = new Set([400, 422, 501]);

/** Whether a server answered that it cannot read a filter. */
export const isUnreadableFilter = (error: unknown): boolean =>
  error instanceof HonuaHttpError && UNREADABLE_FILTER.has(error.status ?? 0);

export interface OgcExtensions {
  /** Whether the server takes an option beyond the core standard. */
  readonly supports: (option: OgcExtension) => Promise<boolean>;
}

/** Read what the server of a collection declares. A server without a declaration has only the core standard. */
async function readConformance(collectionUrl: string, getJson: GetJson): Promise<readonly string[]> {
  const url = new URL(collectionUrl);
  const root = url.pathname.split(/\/collections\//i)[0];
  if (root === url.pathname) return [];
  url.pathname = `${root}/conformance`;
  try {
    const { conformsTo } = (await getJson(url.href)).payload;
    return Array.isArray(conformsTo) ? conformsTo.map(String) : [];
  } catch (error) {
    if (error instanceof HonuaHttpError && error.status === 404) return [];
    throw error;
  }
}

interface Collection {
  readonly base: string;
  readonly getJson: GetJson;
  readonly geometryProperty?: string;
}

/**
 * Know a server by what it declares. Some leave out the spatial functions that their filters have, so a server that
 * reads CQL2 is asked once with a small filter. The core standard makes it refuse what it cannot read.
 */
export function ogcExtensions({ base, getJson, geometryProperty = "geometry" }: Collection): OgcExtensions {
  const conformance = loadOnce(() => readConformance(base, getJson));
  const declares = async (option: OgcExtension) => {
    const classes = await conformance();
    return REQUIRED_CLASSES[option].every((required) => classes.some((name) => required.test(name)));
  };
  const probe = (filter: string) =>
    loadOnce(async () => {
      const url = operationUrl(base, "items");
      for (const [key, value] of Object.entries({ filter, "filter-lang": "cql2-text", limit: "1" }))
        url.searchParams.set(key, value);
      try {
        await getJson(url.href);
        return true;
      } catch (error) {
        if (isUnreadableFilter(error)) return false;
        throw error;
      }
    });
  const answers = (name: string) => probe(`${name}(${geometryProperty},POINT(0 0))`);
  const casei = probe("CASEI('a') LIKE CASEI('a')");
  const spatial = {
    intersects: answers(SPATIAL_FUNCTIONS.intersects),
    within: answers(SPATIAL_FUNCTIONS.within),
    contains: answers(SPATIAL_FUNCTIONS.contains),
  };
  return {
    async supports(option) {
      if (await declares(option)) return true;
      if (!(await declares("filter"))) return false;
      if (option === "caseInsensitive") return casei();
      return isSpatial(option) && spatial[option]();
    },
  };
}
