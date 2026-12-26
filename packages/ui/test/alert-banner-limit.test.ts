// @vitest-environment jsdom
import { createExplorationContext, defineHonuaElements } from "@honua/ui";
import { afterEach, expect, it, vi } from "vitest";

afterEach(() => {
  document.body.innerHTML = "";
});

it("shows how many alerts exceed max-items instead of hiding them silently", async () => {
  defineHonuaElements();
  document.body.innerHTML = "<honua-exploration><honua-alert-banner></honua-alert-banner></honua-exploration>";
  const exp = document.querySelector("honua-exploration")!;
  const banner = document.querySelector("honua-alert-banner")!;

  for (let i = 1; i <= 4; i += 1) {
    exp.context.notify({ severity: "warning", title: `Alert ${i}` });
  }
  await vi.waitFor(() => expect(banner.querySelectorAll(".honua-alert")).toHaveLength(3));
  expect(banner.querySelector(".honua-alert-more")?.textContent).toBe("1 more alert");

  exp.context.notify({ severity: "warning", title: "Alert 5" });
  await vi.waitFor(() => expect(banner.querySelector(".honua-alert-more")?.textContent).toBe("2 more alerts"));
});

it("retains the newest 20 alerts in ExplorationContext", () => {
  const context = createExplorationContext();
  for (let i = 1; i <= 21; i += 1) {
    context.notify({ id: `a-${i}`, severity: "info", title: `Notice ${i}` });
  }
  const { alerts } = context.getSnapshot();
  expect(alerts).toHaveLength(20);
  expect(alerts[0]?.id).toBe("a-21");
  expect(alerts.at(-1)?.id).toBe("a-2");
  context.dispose();
});
