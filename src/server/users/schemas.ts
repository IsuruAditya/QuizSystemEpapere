import { z } from "zod";
import { ADMIN_USERNAME_PATTERN, EP_ID_PATTERN } from "@/lib/identifiers";
import { normalizePhone } from "@/lib/phone";

/** Student account request schemas (no database access). */
const epId = z
  .string()
  .trim()
  .transform((s) => s.toUpperCase())
  .refine((s) => EP_ID_PATTERN.test(s), "EP ID must look like EP12345 (EP followed by 3–15 letters/digits).");
const phone = z
  .string()
  .trim()
  .transform((s, ctx) => {
    if (!s) return null;
    const r = normalizePhone(s);
    if (!r.ok) {
      ctx.addIssue({ code: "custom", message: r.message });
      return z.NEVER;
    }
    return r.e164;
  });

export const studentInput = z.object({
  epId,
  fullName: z.string().trim().min(2).max(120),
  displayName: z.string().trim().min(2).max(40),
  gradeId: z.string().uuid(),
  whatsapp: phone.default(""),
  school: z.string().trim().max(120).nullish(),
  district: z.string().trim().max(60).nullish(),
});
export type StudentInput = z.infer<typeof studentInput>;
export const studentUpdate = studentInput.omit({ epId: true });

export const studentCommand = z.discriminatedUnion("action", [
  z.object({ action: z.literal("disable") }),
  z.object({ action: z.literal("enable") }),
  z.object({ action: z.literal("reset-password"), adminPassword: z.string().min(1).max(128) }),
  z.object({ action: z.literal("pseudonymise"), adminPassword: z.string().min(1).max(128) }),
]);
export type StudentCommand = z.infer<typeof studentCommand>;

const adminPassword = z.string().min(1).max(128);

/** Students list filter (shared by the list page and "apply to all matching" bulk actions). */
export const studentFilter = z.object({
  q: z.string().trim().max(60).optional(),
  gradeId: z.string().uuid().optional(),
  status: z.enum(["enabled", "disabled"]).optional(),
});
export type StudentFilter = z.infer<typeof studentFilter>;

/** Bulk account actions on selected students, or on every student matching a filter. */
export const studentBulkBody = z.object({
  target: z.union([z.object({ ids: z.array(z.string().uuid()).min(1).max(500) }), z.object({ filter: studentFilter })]),
  command: z.discriminatedUnion("action", [
    z.object({ action: z.literal("disable") }),
    z.object({ action: z.literal("enable") }),
    z.object({ action: z.literal("promote") }),
    z.object({ action: z.literal("set-grade"), gradeId: z.string().uuid() }),
    z.object({ action: z.literal("reset-password"), adminPassword }),
  ]),
});
export type StudentBulkBody = z.infer<typeof studentBulkBody>;

/** Administrator accounts. Usernames are lower-case and must not look like a student EP ID. */
export const adminCreateBody = z.object({
  username: z
    .string()
    .trim()
    .transform((s) => s.toLowerCase())
    .refine((s) => ADMIN_USERNAME_PATTERN.test(s), "Use 4–30 lower-case letters, digits, '.' or '_', starting with a letter (e.g. kasun.perera).")
    .refine((s) => !EP_ID_PATTERN.test(s.toUpperCase()), "This looks like a student EP ID; choose a name-based username."),
  name: z.string().trim().min(2).max(120),
  adminPassword,
});
export const adminCommand = z.discriminatedUnion("action", [
  z.object({ action: z.literal("disable"), adminPassword }),
  z.object({ action: z.literal("enable"), adminPassword }),
  z.object({ action: z.literal("reset-password"), adminPassword }),
]);
export type AdminCommand = z.infer<typeof adminCommand>;
