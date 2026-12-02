"use client";
import { api } from "../api-client";

/** Typed client calls for admin screens. Components never call fetch directly. */

export type ExamCommand = "publish" | "unpublish" | "archive" | "duplicate";

export interface ExamSettingsBody {
  title: string;
  description: string;
  instructions: string;
  gradeId: string;
  subjectId: string;
  teacherId: string | null;
  coverMediaId: string | null;
  mode: "RANKED" | "PRACTICE";
  durationMinutes: number | null;
  opensAt: string | null;
  closesAt: string | null;
  allowLateStart: boolean;
  maxAttempts: number | null;
  scoreVisibility: string;
  correctnessVisibility: string;
  answerVisibility: string;
  explanationVisibility: string;
  reviewReleaseAt: string | null;
  leaderboardVisibility: string;
}

export interface QuestionBody {
  stem: string;
  stemMediaId: string | null;
  options: { text: string | null; mediaId: string | null }[];
  correctIndex: number;
  marks: number;
  explanation: string | null;
  topic: string | null;
  difficulty: string | null;
}

export interface BankItem {
  id: string;
  versionId: string;
  stem: string;
  marks: number;
  externalId: string | null;
}

export interface StudentBody {
  epId: string;
  fullName: string;
  displayName: string;
  gradeId: string;
  whatsapp: string;
  school: string;
  district: string;
}

export interface BulkResult {
  committed: boolean;
  errorCount: number;
  results: { rowNumber: number; epId: string; errors: string[] }[];
  credentials: { epId: string; temporaryPassword: string }[];
}

export const examsApi = {
  create: (b: ExamSettingsBody) => api<{ id: string }>("/api/v1/admin/exams", { body: b }),
  update: (id: string, b: ExamSettingsBody) => api<{ ok: true }>(`/api/v1/admin/exams/${id}`, { method: "PUT", body: b }),
  // Above the server's 30 s publish transaction, so the browser never gives up while the server is still working.
  command: (id: string, c: ExamCommand) => api<{ ok: true; id?: string }>(`/api/v1/admin/exams/${id}/${c}`, { method: "POST", timeoutMs: 60_000 }),
  setQuestions: (id: string, questionVersionIds: string[]) => api<{ ok: true }>(`/api/v1/admin/exams/${id}/questions`, { method: "PUT", body: { questionVersionIds } }),
  correctKey: (id: string, b: { reason: string; adminPassword: string; changes: { examQuestionId: string; correctOptionId: string }[] }) =>
    api<{ revisionNo: number }>(`/api/v1/admin/exams/${id}/grading-corrections`, { body: b }),
  voidAttempt: (attemptId: string, b: { reason: string; grantReplacement: boolean; adminPassword: string }) => api<{ ok: true }>(`/api/v1/admin/attempts/${attemptId}/void`, { body: b }),
  remove: (id: string) => api<{ ok: true }>(`/api/v1/admin/exams/${id}`, { method: "DELETE" }),
};

export const questionsApi = {
  create: (question: QuestionBody, externalId: string | null, addToExamId: string | null) =>
    api<{ questionId: string; versionId: string; warnings: string[] }>("/api/v1/admin/questions", { body: { question, externalId, addToExamId } }),
  update: (id: string, question: QuestionBody) => api<{ questionId: string; versionId: string; warnings: string[] }>(`/api/v1/admin/questions/${id}`, { method: "PUT", body: { question } }),
  search: (q: string) => api<{ items: BankItem[] }>(`/api/v1/admin/questions?search=${encodeURIComponent(q)}&pageSize=20`),
  setArchived: (ids: string[], archived: boolean) => api<{ changed: number }>("/api/v1/admin/questions/archive", { body: { ids, archived } }),
};

export const importsApi = {
  // Client timeouts must exceed the server's own limits, or the browser reports a failure while the
  // server is still working: upload/revalidate may download image URLs (route maxDuration 120 s);
  // commit runs one transaction of at most 30 s.
  upload: <T>(form: FormData) => api<T>("/api/v1/admin/imports", { form, timeoutMs: 130_000 }),
  revalidate: <T>(id: string, rows: object[], removeRowNumbers: number[]) =>
    api<T>(`/api/v1/admin/imports/${id}`, { method: "PATCH", body: { rows, removeRowNumbers }, timeoutMs: 130_000 }),
  commit: (id: string, allowDuplicate: boolean) => api<{ questionVersionIds: string[] }>(`/api/v1/admin/imports/${id}`, { body: { action: "commit", allowDuplicate }, timeoutMs: 60_000 }),
  discard: (id: string) => api<{ ok: true }>(`/api/v1/admin/imports/${id}`, { body: { action: "discard" } }),
};

export interface DeleteMediaResult {
  deleted: { id: string; name: string | null }[];
  skipped: { id: string; name: string | null; reason: string }[];
}

export const mediaApi = {
  upload: (form: FormData) => api<{ id: string }>("/api/v1/admin/media", { form, timeoutMs: 60_000 }),
  setAlt: (id: string, altText: string) => api<{ ok: true }>("/api/v1/admin/media", { method: "PATCH", body: { id, altText } }),
  remove: (ids: string[]) => api<DeleteMediaResult>("/api/v1/admin/media/delete", { body: { ids }, timeoutMs: 60_000 }),
};

export const studentsApi = {
  create: (b: StudentBody) => api<{ epId: string; temporaryPassword: string }>("/api/v1/admin/students", { body: b }),
  update: (id: string, b: Omit<StudentBody, "epId">) => api<{ ok: true }>(`/api/v1/admin/students/${id}`, { method: "PUT", body: b }),
  command: (id: string, b: { action: "disable" | "enable" } | { action: "reset-password" | "pseudonymise"; adminPassword: string }) =>
    api<{ ok: true; temporaryPassword?: string }>(`/api/v1/admin/students/${id}`, { body: b }),
  bulk: (file: File, commit: boolean) => {
    const fd = new FormData();
    fd.set("file", file);
    fd.set("commit", commit ? "1" : "0");
    return api<BulkResult>("/api/v1/admin/students/bulk", { form: fd, timeoutMs: 90_000 });
  },
};

export type StudentFilterBody = { q?: string; gradeId?: string; status?: "enabled" | "disabled" };
export type StudentBulkCommand = { action: "disable" | "enable" | "promote" } | { action: "set-grade"; gradeId: string } | { action: "reset-password"; adminPassword: string };
export interface BulkStudentResult {
  action: StudentBulkCommand["action"];
  affected: number;
  skipped: { epId: string; reason: string }[];
  credentials: { epId: string; temporaryPassword: string }[];
}

export const studentBulkApi = {
  run: (target: { ids: string[] } | { filter: StudentFilterBody }, command: StudentBulkCommand) =>
    api<BulkStudentResult>("/api/v1/admin/students/actions", { body: { target, command }, timeoutMs: 130_000 }),
};

export type AdminCommand = { action: "disable" | "enable" | "reset-password"; adminPassword: string };
export const adminsApi = {
  create: (b: { username: string; name: string; adminPassword: string }) => api<{ userId: string; username: string; temporaryPassword: string }>("/api/v1/admin/admins", { body: b }),
  command: (id: string, b: AdminCommand) => api<{ ok: true; temporaryPassword?: string }>(`/api/v1/admin/admins/${id}`, { body: b }),
};

export const catalogApi = {
  save: (kind: string, id: string | null, data: Record<string, unknown>) => api<{ ok: true; id?: string }>(`/api/v1/admin/catalog/${kind}`, { body: { id, data } }),
};
