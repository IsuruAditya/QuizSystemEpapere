import { unzipSync } from "fflate";
import { mediaApi } from "./api/admin";
import { toApiError } from "./api-client";

/**
 * Images ZIP for CSV imports (ADR-011), handled in the admin's browser:
 * the ZIP is read here and each image is uploaded through the normal media upload, so the server
 * never parses archives (no zip-bomb surface), each request stays far below Vercel's 4.5 MB body
 * limit, and every image still gets the server's magic-byte, size and dimension checks.
 * Folders inside the ZIP are ignored for matching: "images/tri.png" and "tri.png" are the same name.
 */

export const ZIP_LIMITS = { zipBytes: 100 * 1024 * 1024, images: 300, totalBytes: 200 * 1024 * 1024 } as const;
const IMAGE_TYPES: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp" };
const UPLOAD_CONCURRENCY = 3;

/** Problem with the ZIP itself (shown to the admin as is). */
export class ZipImagesError extends Error {}

export interface ZipImage {
  name: string;
  type: string;
  bytes: Uint8Array;
}

export interface ExtractedImages {
  images: ZipImage[];
  /** Files skipped because they are not PNG/JPEG/WebP (system files such as __MACOSX are not listed). */
  ignored: string[];
  /** Images larger than the upload limit (skipped before decompression). */
  tooLarge: string[];
}

const baseName = (path: string) => path.split(/[\\/]/).pop() ?? path;

/** Reads the image entries of a ZIP. Throws ZipImagesError for an unusable ZIP. */
export async function extractZipImages(file: File, maxImageBytes: number): Promise<ExtractedImages> {
  if (file.size > ZIP_LIMITS.zipBytes) throw new ZipImagesError(`The ZIP is larger than ${ZIP_LIMITS.zipBytes / 1024 / 1024} MB.`);
  const data = new Uint8Array(await file.arrayBuffer());
  const ignored: string[] = [];
  const tooLarge: string[] = [];
  let count = 0;
  let total = 0;
  let entries: Record<string, Uint8Array>;
  try {
    entries = unzipSync(data, {
      // Runs per entry before decompression, using the sizes declared in the ZIP.
      filter: (f) => {
        const name = baseName(f.name);
        if (f.name.endsWith("/") || f.name.startsWith("__MACOSX/") || name.startsWith(".") || !name) return false;
        const ext = name.split(".").pop()?.toLowerCase() ?? "";
        if (!(ext in IMAGE_TYPES)) {
          ignored.push(name);
          return false;
        }
        if (f.originalSize > maxImageBytes) {
          tooLarge.push(name);
          return false;
        }
        count += 1;
        total += f.originalSize;
        if (count > ZIP_LIMITS.images) throw new ZipImagesError(`The ZIP has more than ${ZIP_LIMITS.images} images. Split it into smaller ZIPs.`);
        if (total > ZIP_LIMITS.totalBytes) throw new ZipImagesError(`The images in the ZIP are larger than ${ZIP_LIMITS.totalBytes / 1024 / 1024} MB in total.`);
        return true;
      },
    });
  } catch (e) {
    if (e instanceof ZipImagesError) throw e;
    throw new ZipImagesError("This file could not be read as a ZIP. Create it with your computer's \"Compress\" / \"Send to → Compressed (zipped) folder\".");
  }
  const images: ZipImage[] = [];
  const seen = new Map<string, string>();
  const clashes: string[] = [];
  for (const [path, bytes] of Object.entries(entries)) {
    const name = baseName(path);
    const key = name.toLowerCase();
    if (seen.has(key)) clashes.push(`${seen.get(key)} and ${path}`);
    seen.set(key, path);
    images.push({ name, type: IMAGE_TYPES[name.split(".").pop()!.toLowerCase()]!, bytes });
  }
  if (clashes.length) throw new ZipImagesError(`The ZIP has images with the same file name in different folders: ${clashes.join("; ")}. Rename them so each name is unique.`);
  return { images, ignored, tooLarge };
}

export interface UploadedImages {
  /** File name → media ID, sent with the CSV. */
  uploaded: Record<string, string>;
  failed: { name: string; reason: string }[];
}

/** Uploads the images (3 at a time) as private question images; failures are collected, not thrown. */
export async function uploadZipImages(images: readonly ZipImage[], onProgress: (done: number, total: number) => void): Promise<UploadedImages> {
  const uploaded: Record<string, string> = {};
  const failed: UploadedImages["failed"] = [];
  const queue = [...images];
  let done = 0;
  onProgress(0, images.length);
  const worker = async () => {
    for (let img = queue.shift(); img; img = queue.shift()) {
      const fd = new FormData();
      fd.set("kind", "QUESTION_IMAGE");
      fd.set("altText", "");
      fd.set("file", new File([img.bytes as Uint8Array<ArrayBuffer>], img.name, { type: img.type }));
      try {
        uploaded[img.name] = (await mediaApi.upload(fd)).id;
      } catch (e) {
        failed.push({ name: img.name, reason: toApiError(e).problem?.title ?? "upload failed" });
      }
      onProgress(++done, images.length);
    }
  };
  await Promise.all(Array.from({ length: Math.min(UPLOAD_CONCURRENCY, images.length) }, worker));
  return { uploaded, failed };
}
