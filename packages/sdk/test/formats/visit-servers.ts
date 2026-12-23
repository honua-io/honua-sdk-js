import { DatabaseSync } from "node:sqlite";
import { type HonuaSource, createHonua } from "@honua/sdk";
import { openGrpcLayer } from "../support/grpc-server.js";
import { VISITS } from "./visits.js";

interface StoredVisit {
  readonly id: bigint;
  readonly amount: bigint;
  readonly day: string | null;
  readonly seen: string | null;
}

/** The visits in a database that compares whole numbers and dates by its own rules. */
function openVisitDatabase() {
  const database = new DatabaseSync(":memory:");
  database.exec("CREATE TABLE visits (id INTEGER, amount INTEGER, day TEXT, seen TEXT)");
  const insert = database.prepare("INSERT INTO visits VALUES (?, ?, ?, ?)");
  for (const { id, amount, day, seen } of VISITS) insert.run(BigInt(id), BigInt(amount), day, seen);
  return (where: string): readonly StoredVisit[] => {
    const select = database.prepare(`SELECT * FROM visits WHERE ${where || "1 = 1"} ORDER BY rowid`);
    select.setReadBigInts(true);
    return select.all() as unknown as readonly StoredVisit[];
  };
}

export function openGrpcVisits(): HonuaSource {
  const select = openVisitDatabase();
  const text = (value: string | null) => (value === null ? ({ case: "nullValue", value: 0 } as const) : undefined);
  return openGrpcLayer(({ where }) => ({
    features: select(where).map(({ id, amount, day, seen }) => ({
      id,
      attributes: {
        id: { value: { case: "int64Value", value: id } },
        amount: { value: { case: "int64Value", value: amount } },
        day: { value: text(day) ?? { case: "dateValue", value: day! } },
        seen: { value: text(seen) ?? { case: "datetimeValue", value: BigInt(Date.parse(seen!)) } },
      },
    })),
  })).source;
}

/** A layer that writes dates as milliseconds, and whole numbers with all their digits. */
export function openGeoServicesVisits(): Promise<HonuaSource> {
  const select = openVisitDatabase();
  const fields = [
    { name: "id", type: "esriFieldTypeOID" },
    { name: "amount", type: "esriFieldTypeBigInteger" },
    { name: "day", type: "esriFieldTypeDateOnly" },
    { name: "seen", type: "esriFieldTypeDate" },
  ];
  const writeRow = ({ id, amount, day, seen }: StoredVisit) =>
    `{"attributes":{"id":${id},"amount":${amount},"day":${JSON.stringify(day)},"seen":${seen && Date.parse(seen)}}}`;
  const honua = createHonua({
    fetch: async (address) => {
      const rows = select(new URL(String(address)).searchParams.get("where") ?? "");
      return new Response(
        `{"objectIdFieldName":"id","fields":${JSON.stringify(fields)},"features":[${rows.map(writeRow)}]}`,
      );
    },
  });
  return honua.open("https://gis.test/rest/services/visits/FeatureServer/0");
}
