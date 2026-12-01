import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import zlib from "node:zlib";

/**
 * Admin housekeeping in a real browser: confirmation dialogs, selection and bulk actions, plus axe
 * WCAG A/AA checks on the Media, Students, Question bank and Administrators pages.
 * Leaves the seeded demo students in grade 9 (other E2E specs rely on it).
 */

async function axe(page: Page, label: string) {
  const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  const serious = r.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
  expect(serious.map((v) => `${label}: ${v.id} (${v.nodes.length}) ${v.help}`)).toEqual([]);
}

function png(w: number, h: number): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const t = Buffer.from(type);
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(zlib.crc32(Buffer.concat([t, data])));
    return Buffer.concat([len, t, data, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(Buffer.alloc((w * 3 + 1) * h, 0x40))), chunk("IEND", Buffer.alloc(0))]);
}

test.beforeEach(async ({ page }) => {
  await page.context().addCookies([{ name: "ep_lang", value: "en", url: "http://localhost:3100" }]);
  await page.goto("/login");
  await page.getByLabel("Student ID or username").fill("e2e.admin");
  await page.getByLabel("Password").fill("Admin-Pass-1");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/admin$/);
});

test("media: multi-file upload, details page, bulk delete of unused images", async ({ page }) => {
  await page.goto("/admin/media?usage=unused");
  await axe(page, "media");
  const run = Date.now();
  await page.getByLabel(/^Images \(PNG/).setInputFiles([
    { name: `e2e-a-${run}.png`, mimeType: "image/png", buffer: png(9, 5 + (run % 7)) },
    { name: `e2e-b-${run}.png`, mimeType: "image/png", buffer: png(5, 9 + (run % 5)) },
  ]);
  await page.getByRole("button", { name: "Upload", exact: true }).click();
  await expect(page.getByText(/2 images uploaded/)).toBeVisible();

  // Details page: alt text editor and usage.
  await page.getByRole("link", { name: `e2e-a-${run}.png` }).click();
  await expect(page.getByRole("heading", { name: `e2e-a-${run}.png` })).toBeVisible();
  await expect(page.getByText("Not used by any question, teacher or exam.")).toBeVisible();
  await axe(page, "media details");
  await page.getByLabel("Alternative text").fill("Test diagram");
  await page.getByRole("button", { name: "Save alternative text" }).click();
  await expect(page.getByText("Saved.")).toBeVisible();
  await page.getByRole("link", { name: "Back to media" }).click();

  // Bulk delete via the confirmation dialog.
  await page.goto(`/admin/media?usage=unused&q=e2e-`);
  await page.getByLabel(`Select e2e-a-${run}.png`).check();
  await page.getByLabel(`Select e2e-b-${run}.png`).check();
  await page.getByRole("button", { name: "Delete selected (2)" }).click();
  const dialog = page.getByRole("dialog", { name: "Delete 2 images?" });
  await expect(dialog).toBeVisible();
  await axe(page, "delete dialog");
  await dialog.getByRole("button", { name: "Delete" }).click();
  await expect(page.getByText(/2 images deleted\./)).toBeVisible();
  await expect(page.getByRole("link", { name: `e2e-a-${run}.png` })).toHaveCount(0);
});

test("students: promote the filtered demo students, then move them back to grade 9", async ({ page }) => {
  await page.goto("/admin/students?q=EP9000");
  await axe(page, "students");
  await page.getByLabel("Select all on this page").check();
  await expect(page.getByText("3 selected")).toBeVisible();
  await page.getByLabel("Bulk action").selectOption("promote");
  await page.getByRole("button", { name: "Apply" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Promote to the next grade" }).click();
  await expect(page.getByText("3 students updated")).toBeVisible();
  await expect(page.locator("tbody tr td:nth-child(4)")).toHaveText(["10", "10", "10"]);

  await page.getByLabel("Select all on this page").check();
  await page.getByLabel("Bulk action").selectOption("set-grade");
  await page.getByLabel("Target grade").selectOption({ label: "Grade 9" });
  await page.getByRole("button", { name: "Apply" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Move to grade" }).click();
  await expect(page.getByText("3 students updated")).toBeVisible();
  await expect(page.locator("tbody tr td:nth-child(4)")).toHaveText(["9", "9", "9"]);
});

test("question bank views, administrators page and deleting a draft exam", async ({ page }) => {
  await page.goto("/admin/questions");
  await axe(page, "question bank");
  await page.getByRole("link", { name: "Archived" }).click();
  await expect(page).toHaveURL(/view=archived/);

  await page.goto("/admin/admins");
  await axe(page, "admins");
  const username = `e2e.helper${Date.now() % 100000}`;
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Full name").fill("E2E Helper");
  // Each row's (closed) confirmation dialog also has a password field; use the create form's one.
  await page.locator("#admin-confirm").fill("Admin-Pass-1");
  await page.getByRole("button", { name: "Add administrator" }).click();
  await expect(page.getByText("Temporary password (shown once)")).toBeVisible();
  await expect(page.getByRole("cell", { name: new RegExp(username) })).toBeVisible();

  const title = `E2E delete me ${Date.now()}`;
  await page.goto("/admin/exams/new");
  await page.getByLabel("Title").fill(title);
  await page.getByLabel("Grade", { exact: true }).selectOption({ label: "Grade 9" });
  const tomorrow = new Date(Date.now() + 86_400_000 + 5.5 * 3_600_000).toISOString().slice(0, 16);
  await page.getByLabel("Closes at (required)").fill(tomorrow);
  await page.getByRole("button", { name: "Create exam" }).click();
  await expect(page.getByRole("heading", { name: title })).toBeVisible();
  await page.getByRole("button", { name: "Delete draft" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Delete draft" }).click();
  await expect(page).toHaveURL(/\/admin\/exams$/);
  await expect(page.getByText(title)).toHaveCount(0);
});
