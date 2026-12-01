import { describe, expect, it, vi } from "vitest";
import { parseEnv } from "@/server/env";
import { AppError } from "@/server/http/app-error";
import { MAX_IMAGE_URLS_PER_RUN, resolveImageUrls, type ImageUrlDeps } from "@/server/imports/image-urls";
import { QUESTION_CSV_COLUMNS, validateStagedRows, type StagedRow } from "@/server/imports/question-csv";
import { checkImageUrl, invalidAllowedHost, isHostAllowed, isPublicAddress, parseAllowedHosts, RemoteImageError } from "@/server/media/remote-image";

const ID = "0b7f2c1e-9a4d-4c55-8e21-3f6a1b2c3d4e";
const row = (n: number, over: Partial<Record<(typeof QUESTION_CSV_COLUMNS)[number], string>> = {}): StagedRow => {
  const r = { rowNumber: n } as StagedRow;
  for (const c of QUESTION_CSV_COLUMNS) r[c] = "";
  return Object.assign(r, { external_id: `Q${n}`, question_text: "Find x", option_a: "1", option_b: "2", option_c: "3", option_d: "4", correct_option: "A", marks: "1" }, over);
};
const okImage = { bytes: new Uint8Array([1]), fileName: "x.png", finalUrl: "" };

function deps(over: Partial<ImageUrlDeps> = {}): ImageUrlDeps & { fetchImage: ReturnType<typeof vi.fn>; store: ReturnType<typeof vi.fn> } {
  let n = 0;
  return {
    allowedHosts: ["img.example.com", "*.cdn.example.org"],
    fetchImage: vi.fn(async () => okImage),
    store: vi.fn(async () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`),
    ...over,
  } as never;
}

describe("isPublicAddress (SSRF guard)", () => {
  it.each(["8.8.8.8", "1.1.1.1", "2606:4700:4700::1111", "::ffff:8.8.8.8"])("allows public %s", (a) => expect(isPublicAddress(a)).toBe(true));
  it.each([
    "10.0.0.1", "172.16.5.4", "172.31.255.255", "192.168.1.1", "127.0.0.1", "169.254.169.254", "100.64.0.1", "0.0.0.0",
    "224.0.0.1", "255.255.255.255", "198.18.0.1", "::1", "::", "fd00::1", "fe80::1", "ff02::1", "::ffff:127.0.0.1",
    "::ffff:10.0.0.1", "64:ff9b::a00:1", "2001:db8::1", "not-an-ip",
  ])("refuses non-public %s", (a) => expect(isPublicAddress(a)).toBe(false));
});

describe("allowlist", () => {
  const allowed = parseAllowedHosts(" Img.Example.com , *.cdn.example.org ");
  it("parses and lower-cases", () => expect(allowed).toEqual(["img.example.com", "*.cdn.example.org"]));
  it("matches exact hosts and subdomains of wildcard entries only", () => {
    expect(isHostAllowed("img.example.com", allowed)).toBe(true);
    expect(isHostAllowed("IMG.example.com.", allowed)).toBe(true);
    expect(isHostAllowed("a.b.cdn.example.org", allowed)).toBe(true);
    expect(isHostAllowed("cdn.example.org", allowed)).toBe(false);
    expect(isHostAllowed("evilcdn.example.org", allowed)).toBe(false);
    expect(isHostAllowed("img.example.com.evil.io", allowed)).toBe(false);
    expect(isHostAllowed("example.com", allowed)).toBe(false);
  });
  it.each(["*", "*.", "http://x.com", "x.com/path", "1.2.3.4", "*.10.0.0.1", "localhost", "a b.com"])("rejects invalid entry %s", (h) =>
    expect(invalidAllowedHost([h])).toBe(h),
  );
  it("accepts valid entries", () => expect(invalidAllowedHost(["res.cloudinary.com", "*.example.lk"])).toBeNull());
  it("env validation refuses an invalid allowlist", () => {
    const base = { DATABASE_URL: "postgresql://p:p@127.0.0.1:5432/x", BETTER_AUTH_SECRET: "x".repeat(32), CRON_SECRET: "y".repeat(32), APP_ORIGIN: "http://localhost:3000" };
    expect(parseEnv({ ...base, MEDIA_URL_IMPORT_HOSTS: "res.cloudinary.com" }).MEDIA_URL_IMPORT_HOSTS).toBe("res.cloudinary.com");
    expect(() => parseEnv({ ...base, MEDIA_URL_IMPORT_HOSTS: "*" })).toThrow(/MEDIA_URL_IMPORT_HOSTS/);
  });
});

describe("checkImageUrl", () => {
  const allowed = ["img.example.com"];
  it("accepts an https URL on an allowed host", () => expect(checkImageUrl("https://img.example.com/q/1.png", allowed).hostname).toBe("img.example.com"));
  it.each([
    ["http://img.example.com/a.png", /https/],
    ["https://user:pw@img.example.com/a.png", /user name or password/],
    ["https://img.example.com:8443/a.png", /custom port/],
    ["https://169.254.169.254/latest/meta-data", /IP address/],
    ["https://[::1]/a.png", /IP address/],
    ["https://other.example.com/a.png", /not allowed/],
    ["file:///etc/passwd", /https/],
    ["not a url", /valid URL/],
  ])("refuses %s", (u, msg) => expect(() => checkImageUrl(u, allowed)).toThrow(msg));
});

describe("resolveImageUrls", () => {
  it("does nothing when the feature is off (empty allowlist)", async () => {
    const d = deps({ allowedHosts: [] });
    const rows = [row(2, { question_image_ref: "https://img.example.com/a.png" })];
    const r = await resolveImageUrls(rows, d);
    expect(r.rows[0]!.question_image_ref).toBe("https://img.example.com/a.png");
    expect(d.fetchImage).not.toHaveBeenCalled();
    expect(validateStagedRows(r.rows, new Map(), r.refErrors)[0]!.issues[0]!.message).toMatch(/switched off/);
  });

  it("downloads each distinct URL once and replaces every cell with the new media ID", async () => {
    const d = deps();
    const url = "https://img.example.com/tri.png";
    const rows = [row(2, { question_image_ref: url }), row(3, { option_b_image_ref: ` ${url} `, option_c_image_ref: "https://x.cdn.example.org/c.webp" })];
    const r = await resolveImageUrls(rows, d);
    expect(d.fetchImage).toHaveBeenCalledTimes(2);
    expect(r.imported).toBe(2);
    expect(r.rows[0]!.question_image_ref).toMatch(/^00000000-/);
    expect(r.rows[1]!.option_b_image_ref).toBe(r.rows[0]!.question_image_ref);
    expect(r.rows[1]!.option_c_image_ref).toMatch(/^00000000-/);
    expect(r.refErrors.size).toBe(0);
    expect(d.store).toHaveBeenCalledWith(okImage, url);
  });

  it("leaves media IDs and empty cells alone", async () => {
    const d = deps();
    const r = await resolveImageUrls([row(2, { question_image_ref: ID })], d);
    expect(r.rows[0]!.question_image_ref).toBe(ID);
    expect(d.fetchImage).not.toHaveBeenCalled();
  });

  it("reports a per-cell reason and keeps the URL when a download fails", async () => {
    const d = deps({ fetchImage: vi.fn(async () => { throw new RemoteImageError("The image website answered HTTP 404."); }) });
    const url = "https://img.example.com/missing.png";
    const r = await resolveImageUrls([row(2, { option_a_image_ref: url })], d);
    expect(r.rows[0]!.option_a_image_ref).toBe(url);
    expect(r.refErrors.get("2:option_a_image_ref")).toMatch(/404/);
    const issue = validateStagedRows(r.rows, new Map(), r.refErrors)[0]!.issues.find((i) => i.column === "option_a_image_ref");
    expect(issue?.message).toMatch(/could not be imported: The image website answered HTTP 404/);
  });

  it("refuses a non-allowlisted host without any network access", async () => {
    const d = deps();
    const r = await resolveImageUrls([row(2, { question_image_ref: "https://evil.example.net/a.png" })], d);
    expect(d.fetchImage).not.toHaveBeenCalled();
    expect(r.refErrors.get("2:question_image_ref")).toMatch(/not allowed/);
  });

  it("explains files that fail the normal image checks", async () => {
    const d = deps({ store: vi.fn(async () => { throw new AppError("UNSUPPORTED_MEDIA", "Only PNG, JPEG or WebP images are accepted."); }) });
    const r = await resolveImageUrls([row(2, { question_image_ref: "https://img.example.com/a.svg" })], d);
    expect(r.refErrors.get("2:question_image_ref")).toMatch(/not a usable image\. Only PNG, JPEG or WebP/);
  });

  it(`handles at most ${MAX_IMAGE_URLS_PER_RUN} distinct URLs per step`, async () => {
    const d = deps();
    const rows = Array.from({ length: MAX_IMAGE_URLS_PER_RUN + 2 }, (_, i) => row(i + 2, { question_image_ref: `https://img.example.com/${i}.png` }));
    const r = await resolveImageUrls(rows, d);
    expect(d.fetchImage).toHaveBeenCalledTimes(MAX_IMAGE_URLS_PER_RUN);
    expect(r.refErrors.size).toBe(2);
    expect([...r.refErrors.values()][0]).toMatch(/Revalidate/);
  });

  it("gives a clear message for something that is neither a media ID nor a URL", () => {
    const v = validateStagedRows([row(2, { question_image_ref: "triangle.png" })], new Map());
    expect(v[0]!.issues[0]!.message).toMatch(/media ID from the Media library or an https:\/\/ image URL/);
  });
});
