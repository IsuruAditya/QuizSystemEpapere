import { expect, test } from "@playwright/test";
import { strToU8, zipSync } from "fflate";
import zlib from "node:zlib";

/**
 * ADR-011 in a real browser: a CSV that names image files ("images/x.png") plus an images ZIP.
 * The browser reads the ZIP (under the app's CSP), uploads each image through the media upload,
 * the CSV cells are matched by file name, and the admin preview shows the images.
 */

/** Minimal valid RGB PNG (w×h); different sizes give different bytes. */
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
  const raw = Buffer.alloc((w * 3 + 1) * h, 0x80);
  return Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

test("CSV with image file names + images ZIP: images uploaded, matched and shown in the preview", async ({ page }) => {
  const cspErrors: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error" && /Content Security Policy|Refused to/i.test(m.text())) cspErrors.push(m.text());
  });
  const title = `E2E ZIP images ${Date.now()}`;
  await page.context().addCookies([{ name: "ep_lang", value: "en", url: "http://localhost:3100" }]);
  await page.goto("/login");
  await page.getByLabel("Student ID or username").fill("e2e.admin");
  await page.getByLabel("Password").fill("Admin-Pass-1");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/admin$/);

  await page.getByRole("link", { name: "New exam" }).first().click();
  await page.getByLabel("Title").fill(title);
  await page.getByLabel("Grade", { exact: true }).selectOption({ label: "Grade 9" });
  const tomorrow = new Date(Date.now() + 86_400_000 + 5.5 * 3_600_000).toISOString().slice(0, 16);
  await page.getByLabel("Closes at (required)").fill(tomorrow);
  await page.getByRole("button", { name: "Create exam" }).click();
  await expect(page.getByRole("heading", { name: title })).toBeVisible();
  await page.getByRole("link", { name: "Import questions from CSV" }).click();

  const header = "external_id,type,question_text,option_a,option_b,option_c,option_d,correct_option,marks,explanation,topic,difficulty,question_image_ref,option_a_image_ref,option_b_image_ref,option_c_image_ref,option_d_image_ref";
  const run = Date.now();
  const csv = [
    header,
    `Z${run}-1,single_choice,රූපයේ ABCD සමාන්තරාස්‍රයේ වර්ගඵලය සොයන්න.,392 cm²,196 cm²,784 cm²,42 cm²,A,2,,,,images/parallelogram.png,,,,`,
    `Z${run}-2,single_choice,AC කණුවේ උස සොයන්න.,8 m,4 m,16 m,6 m,A,3,,,,images/pole.png,,,,`,
  ].join("\n");
  const zip = zipSync({ "images/parallelogram.png": png(12, 8), "images/pole.png": png(6, 10), "images/notes.txt": strToU8("not an image") });

  await page.getByLabel("CSV file").setInputFiles({ name: "paper.csv", mimeType: "text/csv", buffer: Buffer.from(csv, "utf8") });
  await page.getByLabel("Images ZIP (optional)").setInputFiles({ name: "images.zip", mimeType: "application/zip", buffer: Buffer.from(zip) });
  await page.getByRole("button", { name: "Upload and validate" }).click();

  await expect(page.getByText(/2 images from the ZIP uploaded/)).toBeVisible();
  await expect(page.getByText(/Skipped: notes\.txt \(not PNG, JPEG or WebP\)/)).toBeVisible();
  await expect(page.getByText(/2 rows · 2 valid · 0 error/)).toBeVisible();
  await page.getByRole("button", { name: "Add 2 questions to the draft" }).click();
  await expect(page.getByText("2 questions added to the draft exam.", { exact: false })).toBeVisible();

  await page.getByRole("link", { name: "Preview exam" }).click();
  const imgs = page.locator('img[src^="/api/v1/media/"]');
  await expect(imgs).toHaveCount(2);
  for (const img of await imgs.all()) {
    await expect.poll(() => img.evaluate((el) => (el as HTMLImageElement).complete && (el as HTMLImageElement).naturalWidth > 0)).toBe(true);
  }
  expect(cspErrors).toEqual([]);
});
