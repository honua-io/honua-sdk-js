type Attributes = Record<string, unknown>;
interface WireFeature {
  readonly attributes: Attributes;
  readonly geometry?: unknown;
}

function createLayer(initial: readonly Attributes[]) {
  const rows = new Map(initial.map((row) => [Number(row.OBJECTID), row]));
  let nextId = Math.max(0, ...rows.keys()) + 1;

  const apply = (form: URLSearchParams) => {
    const read = (name: string) => JSON.parse(form.get(name) ?? "[]") as WireFeature[];
    const addResults = read("adds").map(({ attributes }) => {
      const objectId = nextId++;
      rows.set(objectId, { ...attributes, OBJECTID: objectId });
      return { objectId, success: true };
    });
    const updateResults = read("updates").map(({ attributes }) => {
      const objectId = Number(attributes.OBJECTID);
      const success = rows.has(objectId);
      if (success) rows.set(objectId, { ...rows.get(objectId), ...attributes });
      return { objectId, success, ...(success ? {} : { error: { code: 404, description: "Row not found" } }) };
    });
    const deleteResults = (form.get("deletes")?.split(",") ?? []).map((id) => {
      return { objectId: Number(id), success: rows.delete(Number(id)) };
    });
    return { addResults, updateResults, deleteResults };
  };
  return { rows, apply };
}

/** A GeoServices layer that saves edits, remembers idempotency keys and can lose a reply after saving. */
export function createEditServer(initial: readonly Attributes[] = []) {
  const { rows, apply } = createLayer(initial);
  const receipts = new Map<string, unknown>();
  const requests: { readonly key: string | null; readonly form: URLSearchParams }[] = [];
  let lostReplies = 0;

  const fetch = async (_input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    if (init?.method !== "POST") return Response.json({ objectIdField: "OBJECTID" });
    const form = new URLSearchParams(String(init?.body));
    const key = new Headers(init?.headers).get("Idempotency-Key");
    requests.push({ key, form });
    const receipt = (key && receipts.get(key)) ?? apply(form);
    if (key) receipts.set(key, receipt);
    if (lostReplies > 0) {
      lostReplies -= 1;
      throw new TypeError("connection reset");
    }
    return Response.json(receipt);
  };
  return {
    rows,
    requests,
    fetch,
    loseReplies(count: number) {
      lostReplies = count;
    },
  };
}
