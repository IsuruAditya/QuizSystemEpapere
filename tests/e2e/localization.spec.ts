import { expect, test, type Page } from "@playwright/test";

/**
 * Interface text follows the language setting; exam content is shown as written and marked with its
 * own `lang`. Fails on interface text (anything not inside an element with a different `lang`) in the
 * other language's script, and checks the browser tab title.
 */
const SI = /[\u0D80-\u0DFF]/;
const LATIN_WORDS = /[A-Za-z]{3,}(?:[^A-Za-z\n]+[A-Za-z]{2,})+/;

async function wrongScript(page: Page, lang: "si" | "en") {
  await page.addInitScript("window.__name = (f) => f;");
  const nodes = await page.evaluate(() => {
    const out: { text: string; lang: string }[] = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const el = n.parentElement!;
      const text = (n.textContent ?? "").trim();
      if (!text || el.closest("script,style,.katex") || (el.closest("dialog") && !el.closest("dialog[open]"))) continue;
      out.push({ text, lang: el.closest("[lang]")?.getAttribute("lang") ?? "" });
    }
    return out;
  });
  return nodes.filter((n) => n.lang === lang && (lang === "en" ? SI.test(n.text) : LATIN_WORDS.test(n.text))).map((n) => n.text);
}

for (const lang of ["si", "en"] as const) {
  test(`student pages are fully in ${lang === "si" ? "Sinhala" : "English"} (content excepted)`, async ({ page }) => {
    await page.context().addCookies([{ name: "ep_lang", value: lang, url: "http://localhost:3100" }]);
    await page.goto("/login");
    await expect(page).toHaveTitle(lang === "si" ? "පිවිසෙන්න · e-Paperé විභාග" : "Sign in · e-Paperé Exams");
    expect(await wrongScript(page, lang)).toEqual([]);

    await page.locator("#username").fill("EP90002");
    await page.locator("#password").fill("Student-Pass-1");
    await page.locator("main form button[type=submit]").click();
    await expect(page).toHaveURL(/\/student/);
    await expect(page).toHaveTitle(lang === "si" ? "මගේ විභාග · e-Paperé විභාග" : "My exams · e-Paperé Exams");
    expect(await wrongScript(page, lang)).toEqual([]);

    await page.locator('a[href*="/exams/demo-grade-9-science"]').first().click();
    await expect(page).toHaveTitle(lang === "si" ? "විභාගය · e-Paperé විභාග" : "Exam · e-Paperé Exams");
    expect(await wrongScript(page, lang)).toEqual([]);
    // Content keeps its own language: the (Sinhala) demo instructions are marked lang="si" in both modes.
    await expect(page.locator('span[lang="si"]', { hasText: "ප්‍රශ්න සියල්ලටම" })).toBeVisible();

    await page.goto(page.url() + "/leaderboard");
    expect(await wrongScript(page, lang)).toEqual([]);

    await page.goto("/account/password");
    await page.locator("#currentPassword").fill("Student-Pass-1");
    await page.locator("#newPassword").fill("short");
    await page.locator("#confirm").fill("short");
    await page.locator("main form button[type=submit]").click();
    await expect(page.getByText(lang === "si" ? "නව මුරපදයේ අවම වශයෙන් අක්ෂර 8ක් තිබිය යුතුය." : "The new password must be at least 8 characters.")).toBeVisible();
    expect(await wrongScript(page, lang)).toEqual([]);
  });
}
