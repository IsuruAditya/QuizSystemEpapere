import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { db, tx, type Tx } from "../db";
import { env } from "../env";
import { AppError } from "../http/app-error";
import { audit, auditMany } from "../platform/audit";
import { logger } from "../platform/logger";
import type { Actor } from "../auth/actor";
import { checkImage } from "./image-check";
import { cleanFileName } from "./file-names";
import { mediaStore, type MediaStore } from "./storage";

export type MediaKind = "TEACHER_PHOTO" | "EXAM_COVER" | "QUESTION_IMAGE";

/**
 * Upload: validate bytes first, write to storage (no DB transaction open during the network call),
 * then insert the record. Orphaned objects from a failed insert are harmless (unreferenced, private).
 */
export interface UploadInput {
  kind: MediaKind;
  bytes: Uint8Array;
  originalName: string;
  altText: string | null;
  /** Set when the image was copied from an allowlisted URL during a CSV import (ADR-010); audited. */
  sourceUrl?: string;
}

const MEDIA_SELECT = { id: true, kind: true, width: true, height: true, altText: true, contentType: true, byteSize: true } as const;

export async function uploadMedia(actor: Actor, input: UploadInput, requestId: string, store: MediaStore = mediaStore()) {
  const c = checkImage(input.bytes, env().MEDIA_MAX_BYTES);
  if (!c.ok) throw new AppError("UNSUPPORTED_MEDIA", c.message);
  const sha256 = createHash("sha256").update(input.bytes).digest("hex");
  // Re-uploading identical bytes (e.g. the same images ZIP twice) reuses the existing record.
  const existing = await db.media.findFirst({ where: { kind: input.kind, sha256 }, orderBy: { createdAt: "asc" }, select: MEDIA_SELECT });
  if (existing) return existing;
  const id = randomUUID();
  const ext = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" }[c.type];
  const key = `media/${input.kind.toLowerCase()}/${id}.${ext}`;
  await store.put(key, input.bytes, c.type);
  const m = await db.media.create({
    data: {
      id,
      kind: input.kind,
      contentType: c.type,
      byteSize: input.bytes.byteLength,
      width: c.width,
      height: c.height,
      sha256,
      storageKey: key,
      altText: input.altText?.trim() || null,
      originalName: cleanFileName(input.originalName) || null,
      uploadedById: actor.userId,
    },
    select: MEDIA_SELECT,
  });
  const detail = input.sourceUrl ? { kind: input.kind, sourceUrl: input.sourceUrl } : { kind: input.kind };
  await audit({ actorId: actor.userId, action: "media.uploaded", targetType: "media", targetId: id, detail, requestId });
  return m;
}

export async function setAltText(actor: Actor, id: string, altText: string, requestId: string) {
  const n = await db.media.updateMany({ where: { id }, data: { altText: altText.trim() || null } });
  if (n.count === 0) throw new AppError("NOT_FOUND", "Image not found.");
  await audit({ actorId: actor.userId, action: "media.alt_updated", targetType: "media", targetId: id, requestId });
}

/**
 * Authorisation for delivery (R3.14):
 * - admins: everything;
 * - teacher photos / exam covers: public (portraits shown on landing pages);
 * - question images: only students holding an attempt on an exam version that uses the image.
 */
interface ViewDecision {
  allowed: boolean;
  publicAsset: boolean;
  key: string;
  contentType: string;
}

export async function canView(id: string, actor: Pick<Actor, "userId" | "role"> | null): Promise<ViewDecision | null> {
  const m = await db.media.findUnique({ where: { id }, select: { kind: true, storageKey: true, contentType: true } });
  if (!m) return null;
  const base = { key: m.storageKey, contentType: m.contentType };
  if (m.kind !== "QUESTION_IMAGE") return { ...base, allowed: true, publicAsset: true };
  if (!actor) return { ...base, allowed: false, publicAsset: false };
  if (actor.role === "ADMIN") return { ...base, allowed: true, publicAsset: false };
  const r = await db.$queryRaw<{ ok: number }[]>`
    SELECT 1 AS ok FROM attempt a
    JOIN exam_question eq ON eq.exam_version_id = a.exam_version_id
    JOIN question_version qv ON qv.id = eq.question_version_id
    LEFT JOIN question_option qo ON qo.question_version_id = qv.id
    WHERE a.user_id = ${actor.userId} AND (qv.stem_media_id = ${id}::uuid OR qo.media_id = ${id}::uuid)
    LIMIT 1`;
  return { ...base, allowed: r.length > 0, publicAsset: false };
}

export interface DeliverableMedia {
  bytes: Uint8Array;
  contentType: string;
  publicAsset: boolean;
}

/** Delivery use case: authorise, then read. Unauthorised and missing look identical (null ? 404). */
export async function getMediaForDelivery(id: string, actor: Pick<Actor, "userId" | "role"> | null, store: MediaStore = mediaStore()): Promise<DeliverableMedia | null> {
  const v = await canView(id, actor);
  if (!v?.allowed) return null;
  const bytes = await store.get(v.key);
  return bytes ? { bytes, contentType: v.contentType, publicAsset: v.publicAsset } : null;
}

/* ───────────── Library: usage, list, details, delete ───────────── */

export interface MediaUsage {
  /** Distinct bank questions using the image in any version (old versions stay in published exams). */
  questions: number;
  teachers: number;
  examCovers: number;
}
const isUnused = (u: MediaUsage) => u.questions + u.teachers + u.examCovers === 0;
type Db = Tx | typeof db;

/** Usage of each image. Question references have no foreign key (question versions keep plain IDs). */
async function usageOf(d: Db, ids: readonly string[]): Promise<Map<string, MediaUsage>> {
  const out = new Map<string, MediaUsage>(ids.map((id) => [id, { questions: 0, teachers: 0, examCovers: 0 }]));
  if (!ids.length) return out;
  const [questions, teachers, covers] = await Promise.all([
    d.$queryRaw<{ media_id: string; n: number }[]>`
      SELECT x.media_id::text AS media_id, count(DISTINCT x.question_id)::int AS n FROM (
        SELECT stem_media_id AS media_id, question_id FROM question_version WHERE stem_media_id = ANY(${ids}::uuid[])
        UNION ALL
        SELECT o.media_id, v.question_id FROM question_option o JOIN question_version v ON v.id = o.question_version_id WHERE o.media_id = ANY(${ids}::uuid[])
      ) x GROUP BY x.media_id`,
    d.teacher.groupBy({ by: ["photoMediaId"], where: { photoMediaId: { in: [...ids] } }, _count: { _all: true } }),
    d.exam.groupBy({ by: ["coverMediaId"], where: { coverMediaId: { in: [...ids] } }, _count: { _all: true } }),
  ]);
  for (const q of questions) out.get(q.media_id)!.questions = q.n;
  for (const r of teachers) if (r.photoMediaId) out.get(r.photoMediaId)!.teachers = r._count._all;
  for (const r of covers) if (r.coverMediaId) out.get(r.coverMediaId)!.examCovers = r._count._all;
  return out;
}

/** IDs of every image referenced anywhere (for the "unused" filter; beta-scale libraries). */
async function referencedMediaIds(): Promise<string[]> {
  const r = await db.$queryRaw<{ id: string }[]>`
    SELECT stem_media_id::text AS id FROM question_version WHERE stem_media_id IS NOT NULL
    UNION SELECT media_id::text FROM question_option WHERE media_id IS NOT NULL
    UNION SELECT photo_media_id::text FROM teacher WHERE photo_media_id IS NOT NULL
    UNION SELECT cover_media_id::text FROM exam WHERE cover_media_id IS NOT NULL`;
  return r.map((x) => x.id);
}

export interface MediaFilter {
  kind?: MediaKind;
  search?: string;
  usage?: "used" | "unused";
  page: number;
  pageSize: number;
}

export async function listMedia(f: MediaFilter) {
  const used = f.usage ? await referencedMediaIds() : [];
  const where = {
    ...(f.kind ? { kind: f.kind } : {}),
    ...(f.search ? { OR: [{ originalName: { contains: f.search, mode: "insensitive" as const } }, { altText: { contains: f.search, mode: "insensitive" as const } }] } : {}),
    ...(f.usage === "used" ? { id: { in: used } } : f.usage === "unused" ? { id: { notIn: used } } : {}),
  };
  const [total, rows] = await Promise.all([
    db.media.count({ where }),
    db.media.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (f.page - 1) * f.pageSize,
      take: f.pageSize,
      select: { id: true, kind: true, altText: true, width: true, height: true, byteSize: true, contentType: true, originalName: true, createdAt: true },
    }),
  ]);
  const usage = await usageOf(db, rows.map((r) => r.id));
  return { total, items: rows.map((r) => ({ ...r, usage: usage.get(r.id)! })) };
}

/** One image with everything that uses it (admin details page). */
export async function getMediaDetail(id: string) {
  const m = await db.media.findUnique({
    where: { id },
    select: {
      id: true, kind: true, altText: true, width: true, height: true, byteSize: true, contentType: true, originalName: true, createdAt: true, sha256: true,
      teachers: { select: { id: true, name: true } },
      examCovers: { select: { id: true, title: true, status: true } },
    },
  });
  if (!m) return null;
  const qids = await db.$queryRaw<{ question_id: string }[]>`
    SELECT DISTINCT question_id::text AS question_id FROM (
      SELECT question_id FROM question_version WHERE stem_media_id = ${id}::uuid
      UNION ALL
      SELECT v.question_id FROM question_option o JOIN question_version v ON v.id = o.question_version_id WHERE o.media_id = ${id}::uuid
    ) x LIMIT 200`;
  const questions = await db.question.findMany({
    where: { id: { in: qids.map((q) => q.question_id) } },
    select: { id: true, externalId: true, archived: true, versions: { orderBy: { versionNo: "desc" }, take: 1, select: { stem: true } } },
  });
  const usage: MediaUsage = { questions: qids.length, teachers: m.teachers.length, examCovers: m.examCovers.length };
  return {
    ...m,
    usage,
    questions: questions.map((q) => ({ id: q.id, externalId: q.externalId, archived: q.archived, stem: q.versions[0]?.stem ?? "" })),
  };
}

export interface DeleteMediaResult {
  deleted: { id: string; name: string | null }[];
  skipped: { id: string; name: string | null; reason: string }[];
}

const usageReason = (u: MediaUsage) =>
  [u.questions && `used by ${u.questions} question${u.questions === 1 ? "" : "s"}`, u.teachers && "a teacher photo", u.examCovers && "an exam cover"].filter(Boolean).join(", ");

/**
 * Delete images that nothing uses (single or bulk). The rows are locked and usage re-checked in the
 * same transaction; question writes take a share lock on the images they reference (mediaFacts), so
 * an image cannot be deleted while a question that uses it is being saved. Files are removed from
 * storage after the commit; a failed file removal leaves an unreachable object and is logged.
 */
export async function deleteMedia(actor: Actor, ids: readonly string[], requestId: string, store: MediaStore = mediaStore()): Promise<DeleteMediaResult> {
  const unique = [...new Set(ids)];
  const result = await tx(async (t) => {
    const rows = await t.$queryRaw<{ id: string; storage_key: string; original_name: string | null }[]>`
      SELECT id::text AS id, storage_key, original_name FROM media WHERE id = ANY(${unique}::uuid[]) ORDER BY id FOR UPDATE`;
    const usage = await usageOf(t, rows.map((r) => r.id));
    const deletable = rows.filter((r) => isUnused(usage.get(r.id)!));
    const skipped = rows.filter((r) => !isUnused(usage.get(r.id)!)).map((r) => ({ id: r.id, name: r.original_name, reason: usageReason(usage.get(r.id)!) }));
    const missing = unique.filter((id) => !rows.some((r) => r.id === id)).map((id) => ({ id, name: null, reason: "not found (already deleted?)" }));
    if (deletable.length) {
      await t.media.deleteMany({ where: { id: { in: deletable.map((r) => r.id) } } });
      await auditMany(deletable.map((r) => ({ actorId: actor.userId, action: "media.deleted", targetType: "media", targetId: r.id, detail: { name: r.original_name }, requestId })), t);
    }
    return { deletable, skipped: [...skipped, ...missing] };
  });
  for (const r of result.deletable) {
    try {
      await store.delete(r.storage_key);
    } catch (e) {
      logger.warn("media file removal failed after record deletion", { mediaId: r.id, error: e instanceof Error ? e.message : String(e) });
    }
  }
  return { deleted: result.deletable.map((r) => ({ id: r.id, name: r.original_name })), skipped: result.skipped };
}
