import { expect, it } from "vitest";
import { trafficSettles } from "./open-page.js";
import { ORIGIN, openPageForEachTest } from "./page-suite.js";

const opened = openPageForEachTest();

it("waits for a page that is too busy to send its next request", async () => {
  const { page } = opened;
  const addresses: string[] = [];
  await page.route(`${ORIGIN}/late`, (route) => {
    addresses.push(route.request().url());
    return route.fulfill({ json: {} });
  });
  await trafficSettles(page, () =>
    page.evaluate(() => {
      const isBusyUntil = performance.now() + 2_000;
      setTimeout(() => {
        while (performance.now() < isBusyUntil);
        void fetch("/late");
      });
    }),
  );
  expect(addresses).toEqual([`${ORIGIN}/late`]);
});
