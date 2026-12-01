import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import zlib from "node:zlib";
import { existsSync } from "node:fs";
import path from "node:path";
import { db } from "@/server/db";
import { auth } from "@/server/auth/better-auth";
import { verifyUserPassword } from "@/server/auth/passwords";
import * as loginRoute from "@/app/api/v1/auth/login/route";
import * as mediaUploadRoute from "@/app/api/v1/admin/media/route";
import { createQuestion, listQuestions, setQuestionsArchived } from "@/server/authoring/questions";
import { createExam, defaultSettings, deleteDraftExam, publishExam, setDraftItems, unpublishExam } from "@/server/authoring/exams";
import { stageImport } from "@/server/imports/imports";
import { deleteMedia, getMediaDetail, listMedia, uploadMedia } from "@/server/media/media";
import { bulkStudentCommand, listStudents, pseudonymiseStudent } from "@/server/users/students";
import { createAdmin, listAdmins, runAdminCommand } from "@/server/users/admins";
import { adminCreateBody } from "@/server/users/schemas";
import { startAttempt } from "@/server/assessment/attempts";
import { Client } from "./http";
import { makeAdmin, makeStudent, PASSWORD, seedCatalog, truncateAll } from "./fixtures";
import type { Actor } from "@/server/auth/actor";

let cat: Awaited<ReturnType<typeof seedCatalog>>;
let admin: Actor;

/** Minimal valid RGB PNG; different sizes give different bytes (and different SHA-256). */
function png(w: number, h: number): Uint8Array {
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
  return new Uint8Array(Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(Buffer.alloc((w * 3 + 1) * h))), chunk("IEND", Buffer.alloc(0))]));
}
const up = (bytes: Uint8Array, name: string, kind: "QUESTION_IMAGE" | "TEACHER_PHOTO" | "EXAM_COVER" = "QUESTION_IMAGE") => uploadMedia(admin, { kind, bytes, originalName: name, altText: null }, "t");
const question = (stemMediaId: string | null, optionMediaId: string | null = null) =>
  createQuestion(admin, { stem: "Find x", stemMediaId, options: [{ text: "1", mediaId: optionMediaId }, { text: "2" }, { text: "3" }, { text: "4" }], correctIndex: 0, marks: 1 }, null, "t");
const draft = (title = "Draft") =>
  createExam(admin, { ...defaultSettings("PRACTICE"), title, description: "", instructions: "", gradeId: cat.g9, subjectId: cat.maths, teacherId: null, coverMediaId: null, mode: "PRACTICE", opensAt: null, closesAt: null, reviewReleaseAt: null, durationMinutes: 30 }, "t");
async function signIn(username: string, password = PASSWORD) {
  const c = new Client();
  const r = await c.call(loginRoute.POST, { path: "/api/v1/auth/login", body: { username, password } });
  return { c, r };
}

beforeAll(async () => {
  await truncateAll();
  cat = await seedCatalog();
  admin = await makeAdmin("admin.house");
});
afterEach(() => vi.restoreAllMocks());

describe("media library", () => {
  it("identical uploads through the HTTP route reuse one record (the duplicate defect seen on the beta)", async () => {
    const { c } = await signIn("admin.house");
    const form = () => {
      const f = new FormData();
      f.set("kind", "QUESTION_IMAGE");
      f.set("altText", "");
      f.set("file", new File([png(7, 3) as Uint8Array<ArrayBuffer>], "same.png", { type: "image/png" }));
      return f;
    };
    const a = await c.call(mediaUploadRoute.POST, { path: "/api/v1/admin/media", form: form() });
    const b = await c.call(mediaUploadRoute.POST, { path: "/api/v1/admin/media", form: form() });
    expect(a.status).toBe(200);
    expect(b.json?.id).toBe(a.json?.id);
    expect(await db.media.count({ where: { originalName: "same.png" } })).toBe(1);
  });

  it("counts usage per image and filters the library by usage and name", async () => {
    const stem = await up(png(10, 1), "stem.png");
    const opt = await up(png(10, 2), "option.png");
    const free = await up(png(10, 3), "free-diagram.png");
    await question(stem.id, opt.id);
    await question(stem.id);
    const unused = await listMedia({ usage: "unused", page: 1, pageSize: 100 });
    expect(unused.items.map((m) => m.id)).toContain(free.id);
    expect(unused.items.map((m) => m.id)).not.toContain(stem.id);
    const used = await listMedia({ usage: "used", page: 1, pageSize: 100 });
    expect(used.items.find((m) => m.id === stem.id)?.usage).toEqual({ questions: 2, teachers: 0, examCovers: 0 });
    expect(used.items.find((m) => m.id === opt.id)?.usage.questions).toBe(1);
    expect((await listMedia({ search: "FREE-dia", page: 1, pageSize: 10 })).items.map((m) => m.id)).toEqual([free.id]);
    const d = await getMediaDetail(stem.id);
    expect(d?.questions).toHaveLength(2);
  });

  it("deletes only unused images (records and stored files) and reports the rest with reasons", async () => {
    const free = await up(png(11, 1), "delete-me.png");
    const inQuestion = await up(png(11, 2), "in-question.png");
    const teacherPhoto = await up(png(11, 3), "teacher.png", "TEACHER_PHOTO");
    const cover = await up(png(11, 4), "cover.png", "EXAM_COVER");
    await question(null, inQuestion.id);
    await db.teacher.create({ data: { name: "Teacher T", photoMediaId: teacherPhoto.id } });
    const e = await draft("Cover exam");
    await db.exam.update({ where: { id: e.id }, data: { coverMediaId: cover.id } });
    const key = (await db.media.findUniqueOrThrow({ where: { id: free.id }, select: { storageKey: true } })).storageKey;
    const file = path.resolve(process.env.MEDIA_LOCAL_DIR ?? ".local-media", "test", key);
    expect(existsSync(file)).toBe(true);

    const missing = "00000000-0000-4000-8000-000000000000";
    const r = await deleteMedia(admin, [free.id, inQuestion.id, teacherPhoto.id, cover.id, missing], "t");
    expect(r.deleted.map((d) => d.id)).toEqual([free.id]);
    const reasons = Object.fromEntries(r.skipped.map((s) => [s.id, s.reason]));
    expect(reasons[inQuestion.id]).toMatch(/used by 1 question/);
    expect(reasons[teacherPhoto.id]).toMatch(/teacher photo/);
    expect(reasons[cover.id]).toMatch(/exam cover/);
    expect(reasons[missing]).toMatch(/not found/);
    expect(await db.media.findUnique({ where: { id: free.id } })).toBeNull();
    expect(existsSync(file)).toBe(false);
    expect(await db.auditEvent.count({ where: { action: "media.deleted", targetId: free.id } })).toBe(1);
  });

  it("a question saved concurrently with a delete keeps its image (share lock vs delete lock)", async () => {
    const img = await up(png(12, 1), "race.png");
    const [del, q] = await Promise.allSettled([deleteMedia(admin, [img.id], "t"), question(img.id)]);
    const exists = Boolean(await db.media.findUnique({ where: { id: img.id } }));
    if (q.status === "fulfilled") {
      // The question committed with the image, so the delete must have skipped it.
      expect(exists).toBe(true);
      expect(del.status === "fulfilled" && del.value.deleted).toEqual([]);
    } else {
      // The delete won; the question was rejected because the image no longer exists.
      expect(exists).toBe(false);
    }
  });
});

describe("exam and question lifecycle", () => {
  it("deletes a never-published draft with its imports; bank questions stay", async () => {
    const q = await question(null);
    const e = await draft("To delete");
    await setDraftItems(admin, e.id, [q.versionId], "t");
    const header = "external_id,type,question_text,option_a,option_b,option_c,option_d,correct_option,marks,explanation,topic,difficulty,question_image_ref,option_a_image_ref,option_b_image_ref,option_c_image_ref,option_d_image_ref";
    await stageImport(admin, { name: "x.csv", bytes: new TextEncoder().encode(`${header}\nD1,,Q,1,2,3,4,A,1,,,,,,,,`) }, e.id, "t");
    await deleteDraftExam(admin, e.id, "t");
    expect(await db.exam.findUnique({ where: { id: e.id } })).toBeNull();
    expect(await db.importJob.count({ where: { targetExamId: e.id } })).toBe(0);
    expect(await db.question.findUnique({ where: { id: q.questionId } })).not.toBeNull();
    expect(await db.auditEvent.count({ where: { action: "exam.deleted", targetId: e.id } })).toBe(1);
  });

  it("refuses to delete published, previously published, or attempted exams", async () => {
    const q = await question(null);
    const pub = await draft("Published");
    await setDraftItems(admin, pub.id, [q.versionId], "t");
    await publishExam(admin, pub.id, "t");
    await expect(deleteDraftExam(admin, pub.id, "t")).rejects.toMatchObject({ code: "CONFLICT" });
    await unpublishExam(admin, pub.id, "t");
    await expect(deleteDraftExam(admin, pub.id, "t")).rejects.toMatchObject({ code: "CONFLICT", message: expect.stringMatching(/published before/) });
    await expect(deleteDraftExam(admin, "00000000-0000-4000-8000-000000000001", "t")).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("archives and restores questions: hidden from the bank, nothing deleted, audited", async () => {
    const a = await question(null);
    const b = await question(null);
    expect((await setQuestionsArchived(admin, [a.questionId, b.questionId], true, "t")).changed).toBe(2);
    expect((await setQuestionsArchived(admin, [a.questionId], true, "t")).changed).toBe(0); // idempotent
    const active = (await listQuestions({ page: 1, pageSize: 200 })).items.map((x) => x.id);
    expect(active).not.toContain(a.questionId);
    const archived = (await listQuestions({ archived: true, page: 1, pageSize: 200 })).items.map((x) => x.id);
    expect(archived).toEqual(expect.arrayContaining([a.questionId, b.questionId]));
    await setQuestionsArchived(admin, [a.questionId], false, "t");
    expect((await listQuestions({ page: 1, pageSize: 200 })).items.map((x) => x.id)).toContain(a.questionId);
    expect(await db.auditEvent.count({ where: { action: "question.archived", targetId: a.questionId } })).toBe(1);
    expect(await db.auditEvent.count({ where: { action: "question.restored", targetId: a.questionId } })).toBe(1);
  });
});

describe("bulk student actions", () => {
  it("disable signs out; enable restores; removed students are skipped", async () => {
    const s1 = await makeStudent(cat.g9, "Bulk One");
    const s2 = await makeStudent(cat.g9, "Bulk Two");
    const gone = await makeStudent(cat.g9, "Bulk Gone");
    await pseudonymiseStudent(admin, gone.userId, PASSWORD, "t");
    const { r: login } = await signIn(s1.username);
    expect(login.status).toBe(200);
    expect(await db.session.count({ where: { userId: s1.userId } })).toBe(1);

    const r = await bulkStudentCommand(admin, { target: { ids: [s1.userId, s2.userId, gone.userId] }, command: { action: "disable" } }, "t");
    expect(r.affected).toBe(2);
    expect(r.skipped).toEqual([{ epId: expect.any(String), reason: "removed student" }]);
    expect(await db.session.count({ where: { userId: s1.userId } })).toBe(0);
    expect((await signIn(s1.username)).r.status).toBe(401);
    await bulkStudentCommand(admin, { target: { ids: [s1.userId, s2.userId] }, command: { action: "enable" } }, "t");
    expect((await signIn(s1.username)).r.status).toBe(200);
    expect(await db.auditEvent.count({ where: { action: "student.disabled", targetId: s2.userId } })).toBe(1);
  });

  it("promotes by filter to the next grade, skipping students with no higher grade", async () => {
    const nine = await makeStudent(cat.g9, "Promote Nine");
    const ten = await makeStudent(cat.g10, "Promote Ten");
    const r = await bulkStudentCommand(admin, { target: { filter: { q: "Promote" } }, command: { action: "promote" } }, "t");
    expect(r.affected).toBe(1);
    expect(r.skipped).toEqual([{ epId: expect.any(String), reason: expect.stringMatching(/grade 11 does not exist/) }]);
    expect((await db.studentProfile.findUniqueOrThrow({ where: { userId: nine.userId } })).gradeId).toBe(cat.g10);
    expect((await db.studentProfile.findUniqueOrThrow({ where: { userId: ten.userId } })).gradeId).toBe(cat.g10);
    const ev = await db.auditEvent.findFirstOrThrow({ where: { action: "student.updated", targetId: nine.userId } });
    expect(ev.detail).toMatchObject({ gradeChanged: true, fromGrade: 9, toGrade: 10 });
    // The filter target selects exactly what the list shows.
    const listed = await listStudents({ search: "Promote", page: 1, pageSize: 50 });
    expect(listed.total).toBe(2);
    await bulkStudentCommand(admin, { target: { filter: { q: "Promote" } }, command: { action: "set-grade", gradeId: cat.g9 } }, "t");
    expect((await listStudents({ search: "Promote", gradeId: cat.g9, page: 1, pageSize: 50 })).total).toBe(2);
  });

  it("resets passwords only with the admin's password and returns working one-time passwords", async () => {
    const s = await makeStudent(cat.g9, "Reset Me");
    await expect(bulkStudentCommand(admin, { target: { ids: [s.userId] }, command: { action: "reset-password", adminPassword: "wrong" } }, "t")).rejects.toMatchObject({ code: "ACCESS_DENIED" });
    expect(await verifyUserPassword(s.userId, PASSWORD)).toBe(true);
    const r = await bulkStudentCommand(admin, { target: { ids: [s.userId] }, command: { action: "reset-password", adminPassword: PASSWORD } }, "t");
    expect(r.credentials).toHaveLength(1);
    expect(await verifyUserPassword(s.userId, r.credentials[0]!.temporaryPassword)).toBe(true);
    expect(await verifyUserPassword(s.userId, PASSWORD)).toBe(false);
    expect((await db.user.findUniqueOrThrow({ where: { id: s.userId } })).mustChangePassword).toBe(true);
  });
});

describe("administrator accounts", () => {
  it("creates admins with a one-time password; refuses taken and EP-like usernames", async () => {
    const r = await createAdmin(admin, adminCreateBody.parse({ username: "Kasun.Perera", name: "Kasun Perera", adminPassword: PASSWORD }), "t");
    expect(r.username).toBe("kasun.perera");
    expect((await signIn("kasun.perera", r.temporaryPassword)).r.status).toBe(200);
    await expect(createAdmin(admin, adminCreateBody.parse({ username: "kasun.perera", name: "Again", adminPassword: PASSWORD }), "t")).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(createAdmin(admin, adminCreateBody.parse({ username: "new.admin", name: "X Y", adminPassword: "wrong" }), "t")).rejects.toMatchObject({ code: "ACCESS_DENIED" });
    expect(adminCreateBody.safeParse({ username: "ep90001", name: "X Y", adminPassword: "p" }).success).toBe(false);
  });

  it("deactivates others but never yourself or the last active admin; reset works", async () => {
    const other = await createAdmin(admin, adminCreateBody.parse({ username: "other.admin", name: "Other Admin", adminPassword: PASSWORD }), "t");
    await expect(runAdminCommand(admin, admin.userId, { action: "disable", adminPassword: PASSWORD }, "t")).rejects.toMatchObject({ code: "CONFLICT" });
    await runAdminCommand(admin, other.userId, { action: "disable", adminPassword: PASSWORD }, "t");
    expect((await signIn("other.admin", other.temporaryPassword)).r.status).toBe(401);
    await runAdminCommand(admin, other.userId, { action: "enable", adminPassword: PASSWORD }, "t");
    const reset = await runAdminCommand(admin, other.userId, { action: "reset-password", adminPassword: PASSWORD }, "t");
    expect(await verifyUserPassword(other.userId, reset.temporaryPassword!)).toBe(true);

    // Last-admin guard: deactivate every other admin, then try to deactivate the acting one via another actor.
    const actives = (await listAdmins()).filter((a) => !a.disabled && a.id !== admin.userId);
    for (const a of actives) await runAdminCommand(admin, a.id, { action: "disable", adminPassword: PASSWORD }, "t");
    const lastResort: Actor = { ...admin, userId: actives[0]!.id };
    await db.account.updateMany({ where: { userId: actives[0]!.id }, data: { password: (await db.account.findFirstOrThrow({ where: { userId: admin.userId } })).password } });
    await expect(runAdminCommand(lastResort, admin.userId, { action: "disable", adminPassword: PASSWORD }, "t")).rejects.toMatchObject({ code: "CONFLICT", message: expect.stringMatching(/At least one active administrator/) });
    for (const a of actives) await runAdminCommand(admin, a.id, { action: "enable", adminPassword: PASSWORD }, "t");
  });
});

describe("sign-in error reporting", () => {
  it("wrong password: 401 and counted; infrastructure failure: 503, not counted, not 'incorrect'", async () => {
    const s = await makeStudent(cat.g9, "Login Errors");
    const bad = await signIn(s.username, "nope-nope");
    expect(bad.r.status).toBe(401);
    expect((await db.rateLimitBucket.findUnique({ where: { key: `login:acct:${s.username}` } }))?.count).toBe(1);

    vi.spyOn(auth.api, "signInUsername").mockRejectedValueOnce(Object.assign(new Error("Connection terminated unexpectedly"), { code: "ECONNRESET" }));
    const down = await signIn(s.username);
    expect(down.r.status).toBe(503);
    expect(down.r.json?.code).toBe("TEMPORARY_FAILURE");
    expect((await db.rateLimitBucket.findUnique({ where: { key: `login:acct:${s.username}` } }))?.count).toBe(1);
  });

  it("a disabled account with the right password still gets the generic 401 (no enumeration)", async () => {
    const s = await makeStudent(cat.g9, "Disabled Login");
    await bulkStudentCommand(admin, { target: { ids: [s.userId] }, command: { action: "disable" } }, "t");
    const r = await signIn(s.username);
    expect(r.r.status).toBe(401);
    expect(r.r.json?.code).toBe("UNAUTHENTICATED");
  });

  it("exam start still works for students after bulk changes (smoke)", async () => {
    const s = await makeStudent(cat.g9, "Smoke");
    const q = await question(null);
    const e = await draft("Smoke exam");
    await setDraftItems(admin, e.id, [q.versionId], "t");
    await publishExam(admin, e.id, "t");
    expect((await startAttempt(s, e.slug, { takeover: false })).status).toBe("IN_PROGRESS");
  });
});
