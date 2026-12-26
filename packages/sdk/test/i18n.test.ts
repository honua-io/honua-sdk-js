import { createTranslator, isRtlLocale, registerLocale } from "@honua/sdk/i18n";
import { expect, it } from "vitest";

it("translates English and Spanish messages with placeholder interpolation", () => {
  const en = createTranslator("en");
  expect(en.dir).toBe("ltr");
  expect(en.t("partial.first", { loaded: 50, total: 500 })).toBe("Partial: first 50 of 500 rows");
  expect(en.t("alert.more", { count: 1 })).toBe("1 more alert");

  const es = createTranslator("es-MX");
  expect(es.dir).toBe("ltr");
  expect(es.t("alert.none")).toBe("Sin alertas");
  expect(es.t("table.showing", { shown: 10, total: 100 })).toBe("Mostrando 10 de 100");
});

it("detects RTL locales and supports on-demand locale registration", () => {
  expect(isRtlLocale("ar")).toBe(true);
  expect(isRtlLocale("he-IL")).toBe(true);
  expect(isRtlLocale("en-US")).toBe(false);

  registerLocale("fr", { "alert.none": "Aucune alerte" });
  const fr = createTranslator("fr-FR");
  expect(fr.t("alert.none")).toBe("Aucune alerte");
  expect(fr.t("editor.save")).toBe("Save");

  const ar = createTranslator("ar-EG");
  expect(ar.dir).toBe("rtl");
  expect(fr.formatNumber(1234.5)).toContain("1");
  expect(enDate(ar)).toBeTruthy();
});

const enDate = (tr: ReturnType<typeof createTranslator>) =>
  tr.formatDate("2026-12-26T00:00:00Z", { year: "numeric", timeZone: "UTC" });
