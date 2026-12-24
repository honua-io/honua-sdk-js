import { exportFeaturesCsv } from "@honua/sdk/cartography";
import type { QueryFeature } from "@honua/sdk/query";
import { expect, it } from "vitest";

/** Read CSV as RFC 4180 defines it: a quoted cell may hold any text, and two quotes in it stand for one. */
function readCsv(text: string): string[][] {
  const CELL = /(?:"((?:[^"]|"")*)"|([^",\r\n]*))(,|\r?\n|$)/y;
  const rows: string[][] = [[]];
  while (CELL.lastIndex <= text.length) {
    const start = CELL.lastIndex;
    const match = CELL.exec(text);
    if (!match) throw new Error(`Not CSV at character ${start}: ${text.slice(start, start + 20)}`);
    const [, quoted, plain, separator] = match;
    rows.at(-1)!.push(quoted?.replaceAll('""', '"') ?? plain);
    if (!separator) return rows;
    if (separator !== ",") rows.push([]);
  }
  return rows;
}

const exportNotes = (notes: readonly unknown[], column = "note") => {
  const features = notes.map(
    (note, index) =>
      ({ type: "Feature", id: index, geometry: null, properties: { [column]: note, end: index } }) as QueryFeature,
  );
  return exportFeaturesCsv(features, [column, "end"]);
};

const DIFFICULT = {
  "a quote": 'the "old" mill',
  "only quotes": '""',
  "a comma": "Mill, north",
  "a line feed": "first\nsecond",
  "a carriage return": "first\rsecond",
  "a Windows line break": "first\r\nsecond",
  "all of them": '"a",\r\n"b"',
  "outer spaces": "  Mill  ",
  "other scripts": "Hāna 水車小屋 🏭",
};

it.each(Object.entries(DIFFICULT))("reads %s in a CSV cell back unchanged", (_what, note) => {
  expect(readCsv(exportNotes([note]))).toEqual([
    ["note", "end"],
    [note, "0"],
  ]);
});

it("reads a difficult column name back unchanged", () => {
  expect(readCsv(exportNotes(["Mill"], 'note, "old"\n'))[0]).toEqual(['note, "old"\n', "end"]);
});

it.each(["=1+1", "+1 808 555 0100", "-12.5", "@mill", "\tMill", "=SUM(A1,B1)", "'0012"])(
  "writes the cell %j as it is stored, without a character in front",
  (note) => {
    const text = exportNotes([note]);
    expect(readCsv(text)[1]).toEqual([note, "0"]);
    expect(text.split("\n")[1]).toBe(note.includes(",") ? `"${note}",0` : `${note},0`);
  },
);

it("writes a missing value as an empty cell and numbers and truth values as text", () => {
  expect(readCsv(exportNotes([null, undefined, "", 0, -1.5, false])).slice(1)).toEqual([
    ["", "0"],
    ["", "1"],
    ["", "2"],
    ["0", "3"],
    ["-1.5", "4"],
    ["false", "5"],
  ]);
});

it("writes an object or a list as JSON", () => {
  const values = [{ street: "Mill, Rd", plan: { large: 2n ** 60n } }, [1, "a"], new Date("2026-01-05T08:00:00Z")];
  const [, ...cells] = readCsv(exportNotes(values)).map(([note]) => note);
  expect(cells).toEqual([
    '{"street":"Mill, Rd","plan":{"large":"1152921504606846976"}}',
    '[1,"a"]',
    "2026-01-05T08:00:00Z",
  ]);
});
