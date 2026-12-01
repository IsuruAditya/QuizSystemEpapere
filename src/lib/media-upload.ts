"use client";
import { mediaApi } from "./api/admin";
import { toApiError } from "./api-client";

/**
 * Uploads several images through the normal media upload, a few at a time (one request per image,
 * so each stays far below Vercel's 4.5 MB body limit and gets the server's full image checks).
 * Failures are collected per file, never thrown. Used by the Media page and the images-ZIP import.
 */
export interface ImageFile {
  name: string;
  blob: Blob;
}
export interface UploadedImages {
  /** File name → media ID (identical bytes already in the library return the existing ID). */
  uploaded: Record<string, string>;
  failed: { name: string; reason: string }[];
}

const CONCURRENCY = 3;

export async function uploadImageFiles(
  files: readonly ImageFile[],
  opts: { kind: "QUESTION_IMAGE" | "TEACHER_PHOTO" | "EXAM_COVER"; altText?: string },
  onProgress: (done: number, total: number) => void,
): Promise<UploadedImages> {
  const uploaded: Record<string, string> = {};
  const failed: UploadedImages["failed"] = [];
  const queue = [...files];
  let done = 0;
  onProgress(0, files.length);
  const worker = async () => {
    for (let f = queue.shift(); f; f = queue.shift()) {
      const fd = new FormData();
      fd.set("kind", opts.kind);
      fd.set("altText", opts.altText ?? "");
      fd.set("file", f.blob instanceof File ? f.blob : new File([f.blob], f.name, { type: f.blob.type }));
      try {
        uploaded[f.name] = (await mediaApi.upload(fd)).id;
      } catch (e) {
        failed.push({ name: f.name, reason: toApiError(e).problem?.title ?? "upload failed" });
      }
      onProgress(++done, files.length);
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, files.length) }, worker));
  return { uploaded, failed };
}
