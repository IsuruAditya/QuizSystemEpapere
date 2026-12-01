import "server-only";
import { isAPIError } from "better-auth/api";
import { z } from "zod";
import { db } from "../db";
import { AppError } from "../http/app-error";
import { hit, peek, reset } from "../platform/rate-limit";
import { audit } from "../platform/audit";
import { auth } from "./better-auth";
import { validateNewPassword } from "./passwords";
import { safeReturnTo } from "@/lib/return-to";

/**
 * Throttling policy (ADR-001):
 * - per account: 10 failed attempts / 15 min → RATE_LIMITED for the remainder of the window;
 * - per client IP: 600 attempts / 10 min (a whole school lab behind one NAT stays well below this).
 * Hashing cost is never reduced to make throughput targets.
 */
export const ACCOUNT_FAILURE_LIMIT = 10;
export const ACCOUNT_WINDOW_S = 15 * 60;
export const IP_LIMIT = 600;
export const IP_WINDOW_S = 10 * 60;

/** App-specific user fields returned by Better Auth (configured as additionalFields). */
const signedInUser = z.object({ id: z.string(), role: z.string().optional(), mustChangePassword: z.boolean().default(false) });

export function normalizeUsername(raw: string): string {
  return raw.trim().toLowerCase();
}

export interface LoginResult {
  headers: Headers;
  role: "ADMIN" | "STUDENT";
  mustChangePassword: boolean;
}

export async function login(input: { username: string; password: string; ip: string; headers: Headers }): Promise<LoginResult> {
  const username = normalizeUsername(input.username);
  const acctKey = `login:acct:${username}`;
  const ipKey = `login:ip:${input.ip}`;

  const a = await peek(acctKey, ACCOUNT_WINDOW_S);
  if (a.count >= ACCOUNT_FAILURE_LIMIT) throw tooMany(a.resetAt);
  const ipHit = await hit(ipKey, IP_WINDOW_S);
  if (ipHit.count > IP_LIMIT) throw tooMany(ipHit.resetAt);

  let res: Awaited<ReturnType<typeof signIn>>;
  try {
    res = await signIn(username, input.password, input.headers);
  } catch (e) {
    if (await isCredentialFailure(e, username)) {
      await hit(acctKey, ACCOUNT_WINDOW_S);
      // Same message for unknown user, wrong password and disabled account (no enumeration).
      throw new AppError("UNAUTHENTICATED", "The ID or password is incorrect.");
    }
    // Infrastructure problems (database down, timeouts) are not the student's fault: they surface as
    // "Temporary problem. Please retry." (503) and are logged, and do not count as failed sign-ins.
    throw underlyingError(e);
  }
  await reset(acctKey);
  const u = signedInUser.parse(res.response.user);
  return { headers: res.headers, role: u.role === "ADMIN" ? "ADMIN" : "STUDENT", mustChangePassword: u.mustChangePassword };
}

function signIn(username: string, password: string, headers: Headers) {
  return auth.api.signInUsername({ body: { username, password, rememberMe: true }, headers, returnHeaders: true });
}

/** Better Auth error details, read defensively (status may be a number or a name). */
function authErrorInfo(e: unknown): { status: number; code: string } | null {
  if (!isAPIError(e)) return null;
  const x = e as { statusCode?: unknown; status?: unknown; body?: { code?: unknown } };
  const status = typeof x.statusCode === "number" ? x.statusCode : typeof x.status === "number" ? x.status : 0;
  return { status, code: typeof x.body?.code === "string" ? x.body.code : "" };
}

/**
 * True when sign-in failed because of the credentials: unknown user, wrong password, invalid username
 * format, or a disabled account (the password matched but the session hook refused it). Everything
 * else is an infrastructure failure.
 */
async function isCredentialFailure(e: unknown, username: string): Promise<boolean> {
  const info = authErrorInfo(e);
  if (!info) return false;
  if (info.status === 401 || info.status === 422 || info.code === "INVALID_USERNAME_OR_PASSWORD") return true;
  if (info.code === "FAILED_TO_CREATE_SESSION") {
    const u = await db.user.findUnique({ where: { username }, select: { disabled: true } });
    return Boolean(u?.disabled);
  }
  return false;
}

/** The original error behind a Better Auth wrapper, so transient database errors are recognised (503). */
function underlyingError(e: unknown): unknown {
  return isAPIError(e) && (e as { cause?: unknown }).cause instanceof Error ? (e as { cause: Error }).cause : e;
}

function tooMany(resetAt: Date): AppError {
  const secs = Math.max(1, Math.ceil((resetAt.getTime() - Date.now()) / 1000));
  return new AppError("RATE_LIMITED", "Too many sign-in attempts. Please wait and try again.", {}, secs);
}

/** Where to send a user after sign-in: password change first, then a safe same-origin return URL or their home. */
export function postLoginPath(r: Pick<LoginResult, "role" | "mustChangePassword">, returnTo: string | undefined): string {
  const home = r.role === "ADMIN" ? "/admin" : "/student";
  const target = safeReturnTo(returnTo);
  const dest = target === "/" ? home : target;
  return r.mustChangePassword ? `/account/password?returnTo=${encodeURIComponent(dest)}` : dest;
}

export async function logout(headers: Headers): Promise<Headers> {
  const r = await auth.api.signOut({ headers, returnHeaders: true });
  return r.headers;
}

/**
 * Self-service password change (required after an admin reset). Revokes other sessions and
 * returns the auth library's Set-Cookie headers: it rotates THIS session, so the caller must forward them.
 */
export async function changePassword(input: { userId: string; current: string; next: string; headers: Headers; requestId: string }): Promise<Headers> {
  const problem = validateNewPassword(input.next);
  if (problem) throw new AppError("VALIDATION_ERROR", problem, { errors: [{ path: "newPassword", message: problem }] });
  if (input.current === input.next)
    throw new AppError("VALIDATION_ERROR", "Choose a password different from the temporary one.", {
      errors: [{ path: "newPassword", message: "Must differ from the current password." }],
    });
  let cookies: Headers;
  try {
    const r = await auth.api.changePassword({
      body: { currentPassword: input.current, newPassword: input.next, revokeOtherSessions: true },
      headers: input.headers,
      returnHeaders: true,
    });
    cookies = r.headers;
  } catch (e) {
    const info = authErrorInfo(e);
    // Only a wrong current password is reported as such; other failures surface as 503/500.
    if (!info || !(info.code === "INVALID_PASSWORD" || info.status === 400 || info.status === 401)) throw underlyingError(e);
    throw new AppError("VALIDATION_ERROR", "The current password is incorrect.", {
      errors: [{ path: "currentPassword", message: "Incorrect password." }],
    });
  }
  await db.user.update({ where: { id: input.userId }, data: { mustChangePassword: false } });
  await audit({ actorId: input.userId, action: "auth.password_changed", targetType: "user", targetId: input.userId, requestId: input.requestId });
  return cookies;
}

