// @vitest-environment jsdom
import { expect, it } from "vitest";
import { paintHtml } from "../src/paint.js";

const selectWith = (choices: string) => `<select>${choices}</select>`;

it("shows the choice that the HTML gives, also when that choice is new", () => {
  const host = document.createElement("div");
  paintHtml(host, selectWith('<option value="">None</option>'));
  const select = host.querySelector("select")!;
  paintHtml(host, selectWith('<option value="" selected>None</option><option value="open" selected>Open</option>'));
  expect(host.querySelector("select")).toBe(select);
  expect(select.value).toBe("open");
});
