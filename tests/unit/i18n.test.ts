import { describe, expect, it } from "vitest";
import { contentLang, dictionaries, t } from "@/lib/i18n/dictionaries";

describe("dictionaries", () => {
  const en = dictionaries.en as Record<string, string>;
  const si = dictionaries.si as Record<string, string>;
  const vars = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

  it("Sinhala and English have exactly the same keys and no empty values", () => {
    expect(Object.keys(si).sort()).toEqual(Object.keys(en).sort());
    expect(Object.entries(en).filter(([, v]) => !v.trim())).toEqual([]);
    expect(Object.entries(si).filter(([, v]) => !v.trim())).toEqual([]);
  });

  it("every translation uses the same {placeholders}", () => {
    const mismatched = Object.keys(en).filter((k) => JSON.stringify(vars(en[k]!)) !== JSON.stringify(vars(si[k]!)));
    expect(mismatched).toEqual([]);
  });

  it("Sinhala text is Sinhala (no untranslated English sentences)", () => {
    // Allowed Latin in Sinhala strings: brand/product names, EP IDs, units and the language names.
    const allowed = /e-Paperé|EP\d*|English|WhatsApp|CSV|ID|KB|MB/g;
    const english = Object.entries(si).filter(([, v]) => /[A-Za-z]{3,}(?:\s+[A-Za-z]{3,})+/.test(v.replace(allowed, "")));
    expect(english).toEqual([]);
  });

  it("formats placeholders", () => {
    expect(t("en")("timeLeftSr", { minutes: 5 })).toContain("5");
  });
});

describe("contentLang", () => {
  it.each([
    ["ජලයේ රසායනික සූත්‍රය කුමක්ද?", "si"],
    ["සෘජුකෝණාස්‍රයක දිග 8 cm සහ පළල 3 cm වේ.", "si"],
    ["x සඳහා විසඳන්න: $2x + 3 = 11$", "si"],
    ["Which planet is closest to the Sun?", "en"],
    ["What is $12 \\times 5$?", "en"],
    ["Choose one answer. ප්‍රශ්න සියල්ලටම පිළිතුරු සපයන්න.", undefined],
    ["රු. 2940", "si"],
    ["$\\frac{3}{4}$", undefined],
    ["", undefined],
    [null, undefined],
  ])("%j → %s", (text, lang) => expect(contentLang(text)).toBe(lang));
});
