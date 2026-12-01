import "server-only";
import type { Actor } from "../auth/actor";
import { env } from "../env";
import { AppError } from "../http/app-error";
import { checkImageUrl, fetchRemoteImage, parseAllowedHosts, RemoteImageError, type RemoteImage } from "../media/remote-image";
import { logger } from "../platform/logger";
import { cellKey, IMAGE_REF_COLUMNS, looksLikeUrl, type StagedRow } from "./question-csv";

/**
 * Image URLs in question CSVs (ADR-010). Runs before validation, outside any database transaction
 * (network calls). Each distinct URL is downloaded once, checked like a normal upload and stored as
 * a private QUESTION_IMAGE; its cells are replaced by the new media ID, so the staged rows, the
 * preview and the commit only ever contain media IDs. Failed cells keep the URL and get a reason.
 * OFF when MEDIA_URL_IMPORT_HOSTS is empty: rows are returned unchanged and the validator explains.
 */

/** Distinct URLs handled per upload or revalidation (bounds request time: 30 × 8 s / 4 ≈ 60 s worst case). */
export const MAX_IMAGE_URLS_PER_RUN = 30;
const CONCURRENCY = 4;
const PER_IMAGE_TIMEOUT_MS = 8_000;

export interface ImageUrlDeps {
  allowedHosts: readonly string[];
  /** Download under the remote-image safeguards. */
  fetchImage(url: string): Promise<RemoteImage>;
  /** Validate and store the bytes as a private question image; returns the media ID. */
  store(image: RemoteImage, sourceUrl: string): Promise<string>;
}

export interface ResolvedImageUrls {
  rows: StagedRow[];
  refErrors: Map<string, string>;
  imported: number;
}

export function defaultImageUrlDeps(actor: Actor, requestId: string): ImageUrlDeps {
  const e = env();
  const allowedHosts = parseAllowedHosts(e.MEDIA_URL_IMPORT_HOSTS);
  return {
    allowedHosts,
    fetchImage: (url) => fetchRemoteImage(url, { allowedHosts, maxBytes: e.MEDIA_MAX_BYTES, timeoutMs: PER_IMAGE_TIMEOUT_MS }),
    store: async (img, sourceUrl) => {
      // Loaded on use: media.ts opens the database client, which pure tests of this module avoid.
      const { uploadMedia } = await import("../media/media");
      return (await uploadMedia(actor, { kind: "QUESTION_IMAGE", bytes: img.bytes, originalName: img.fileName, altText: null, sourceUrl }, requestId)).id;
    },
  };
}

export async function resolveImageUrls(rows: readonly StagedRow[], deps: ImageUrlDeps): Promise<ResolvedImageUrls> {
  const refErrors = new Map<string, string>();
  if (deps.allowedHosts.length === 0) return { rows: [...rows], refErrors, imported: 0 };

  const urls = [...new Set(rows.flatMap((r) => IMAGE_REF_COLUMNS.map((c) => r[c].trim()).filter(looksLikeUrl)))];
  const results = new Map<string, { mediaId: string } | { error: string }>();
  for (const u of urls.slice(MAX_IMAGE_URLS_PER_RUN))
    results.set(u, { error: `More than ${MAX_IMAGE_URLS_PER_RUN} different image URLs in one step. Press "Revalidate changes" to import the next batch.` });

  const queue = urls.slice(0, MAX_IMAGE_URLS_PER_RUN);
  const worker = async () => {
    for (let u = queue.shift(); u !== undefined; u = queue.shift()) results.set(u, await importOne(u, deps));
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, queue.length) }, worker));

  let imported = 0;
  const out = rows.map((r) => {
    const row = { ...r };
    for (const c of IMAGE_REF_COLUMNS) {
      const v = row[c].trim();
      const res = looksLikeUrl(v) ? results.get(v) : undefined;
      if (!res) continue;
      if ("mediaId" in res) row[c] = res.mediaId;
      else refErrors.set(cellKey(row.rowNumber, c), `Image URL could not be imported: ${res.error}`);
    }
    return row;
  });
  for (const v of results.values()) if ("mediaId" in v) imported++;
  return { rows: out, refErrors, imported };
}

async function importOne(url: string, deps: ImageUrlDeps): Promise<{ mediaId: string } | { error: string }> {
  try {
    checkImageUrl(url, deps.allowedHosts); // fast, network-free rejection with a clear reason
    const img = await deps.fetchImage(url);
    return { mediaId: await deps.store(img, url) };
  } catch (e) {
    if (e instanceof RemoteImageError) return { error: e.message };
    if (e instanceof AppError && e.code === "UNSUPPORTED_MEDIA") return { error: `the downloaded file is not a usable image. ${e.message}` };
    logger.warn("image url import failed", { host: safeHost(url), error: e instanceof Error ? e.message : String(e) });
    return { error: "the image could not be stored. Try again, or upload it under Media." };
  }
}

function safeHost(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return "invalid";
  }
}
