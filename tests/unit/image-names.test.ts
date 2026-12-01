import { describe, expect, it, vi } from "vitest";
import { zipSync, strToU8 } from "fflate";
import { imageFileKey, resolveImageNames } from "@/server/imports/image-names";
import { QUESTION_CSV_COLUMNS, validateStagedRows, type StagedRow } from "@/server/imports/question-csv";
import { extractZipImages, ZIP_LIMITS, ZipImagesError } from "@/lib/zip-images";

const ID = "0b7f2c1e-9a4d-4c55-8e21-3f6a1b2c3d4e";
const ZIP_ID = "11111111-1111-4111-8111-111111111111";
const LIB_ID = "22222222-2222-4222-8222-222222222222";
const row = (n: number, over: Partial<Record<(typeof QUESTION_CSV_COLUMNS)[number], string>> = {}): StagedRow => {
  const r = { rowNumber: n } as StagedRow;
  for (const c of QUESTION_CSV_COLUMNS) r[c] = "";
  return Object.assign(r, { external_id: `Q${n}`, question_text: "Find x", option_a: "1", option_b: "2", option_c: "3", option_d: "4", correct_option: "A", marks: "1" }, over);
};

describe("imageFileKey", () => {
  it.each([
    ["images/parallelogram.png", "parallelogram.png"],
    ["  Images\\Sub\\Venn.PNG ", "venn.png"],
    ["pole.png", "pole.png"],
    ["images/ත්‍රිකෝණය.png", "ත්‍රිකෝණය.png"], // Sinhala vowel signs and ZWJ kept, like stored upload names
    ["images/a<b>.png", "ab.png"],
  ])("%s → %s", (cell, key) => expect(imageFileKey(cell)).toBe(key));
  it.each(["", "   ", ID, "https://img.example.com/a.png"])("ignores %j (empty, media ID or URL)", (cell) => expect(imageFileKey(cell)).toBeNull());
});

describe("resolveImageNames", () => {
  const lib = (entries: { id: string; name: string }[]) => vi.fn(async (names: string[]) => entries.filter((e) => names.includes(e.name.toLowerCase())));

  it("matches ZIP images first, by file name, ignoring folders and case", async () => {
    const findByNames = lib([{ id: LIB_ID, name: "parallelogram.png" }]);
    const rows = [row(2, { question_image_ref: "images/parallelogram.png" }), row(3, { question_image_ref: "PARALLELOGRAM.png" })];
    const r = await resolveImageNames(rows, { uploaded: new Map([["parallelogram.png", ZIP_ID]]), findByNames });
    expect(r.rows.map((x) => x.question_image_ref)).toEqual([ZIP_ID, ZIP_ID]);
    expect(findByNames).not.toHaveBeenCalled();
    expect(r.matched).toBe(1);
  });

  it("falls back to a uniquely named Media library image", async () => {
    const r = await resolveImageNames([row(2, { option_b_image_ref: "images/pole.png" })], { uploaded: new Map(), findByNames: lib([{ id: LIB_ID, name: "Pole.png" }]) });
    expect(r.rows[0]!.option_b_image_ref).toBe(LIB_ID);
    expect(r.refErrors.size).toBe(0);
  });

  it("refuses to guess when several library images share the name", async () => {
    const r = await resolveImageNames([row(2, { question_image_ref: "images/venn.png" })], {
      uploaded: new Map(),
      findByNames: lib([{ id: LIB_ID, name: "venn.png" }, { id: ID, name: "Venn.png" }]),
    });
    expect(r.rows[0]!.question_image_ref).toBe("images/venn.png");
    expect(r.refErrors.get("2:question_image_ref")).toMatch(/2 images named "venn\.png".*images ZIP/);
  });

  it("reports a missing image with a clear message that reaches the validator", async () => {
    const r = await resolveImageNames([row(2, { question_image_ref: "images/routes.png" })], { uploaded: new Map(), findByNames: lib([]) });
    const issue = validateStagedRows(r.rows, new Map(), r.refErrors)[0]!.issues[0]!;
    expect(issue.column).toBe("question_image_ref");
    expect(issue.message).toMatch(/^Image file could not be matched: no image named "routes\.png" was uploaded/);
  });

  it("leaves media IDs, URLs and empty cells alone", async () => {
    const findByNames = lib([]);
    const rows = [row(2, { question_image_ref: ID, option_a_image_ref: "https://x.example.com/a.png" })];
    const r = await resolveImageNames(rows, { uploaded: new Map(), findByNames });
    expect(r.rows[0]).toEqual(rows[0]);
    expect(findByNames).not.toHaveBeenCalled();
  });
});

describe("extractZipImages (browser side)", () => {
  const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
  const zipFile = (files: Record<string, Uint8Array>) => new File([zipSync(files) as Uint8Array<ArrayBuffer>], "imgs.zip", { type: "application/zip" });

  it("returns images with their file names, ignoring folders, system files and other types", async () => {
    const f = zipFile({ "images/parallelogram.png": PNG, "images/pole.JPG": PNG, "__MACOSX/images/._pole.JPG": PNG, "images/.DS_Store": PNG, "readme.txt": strToU8("hi") });
    const x = await extractZipImages(f, 2_000_000);
    expect(x.images.map((i) => [i.name, i.type]).sort()).toEqual([["parallelogram.png", "image/png"], ["pole.JPG", "image/jpeg"]]);
    expect(x.ignored).toEqual(["readme.txt"]);
    expect(x.images.find((i) => i.name === "parallelogram.png")!.bytes).toEqual(PNG);
  });

  it("skips images over the upload limit before decompressing them", async () => {
    const x = await extractZipImages(zipFile({ "big.png": new Uint8Array(5000), "ok.png": PNG }), 1000);
    expect(x.tooLarge).toEqual(["big.png"]);
    expect(x.images.map((i) => i.name)).toEqual(["ok.png"]);
  });

  it("refuses the same file name in two folders", async () => {
    await expect(extractZipImages(zipFile({ "a/tri.png": PNG, "b/TRI.png": PNG }), 2_000_000)).rejects.toThrow(/same file name/);
  });

  it("refuses files that are not ZIPs and ZIPs with too many images", async () => {
    await expect(extractZipImages(new File([strToU8("not a zip")], "x.zip"), 2_000_000)).rejects.toBeInstanceOf(ZipImagesError);
    const many = Object.fromEntries(Array.from({ length: ZIP_LIMITS.images + 1 }, (_, i) => [`${i}.png`, PNG]));
    await expect(extractZipImages(zipFile(many), 2_000_000)).rejects.toThrow(/more than 300 images/);
  });
});
