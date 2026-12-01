import "server-only";
import type { z } from "zod";
import { db, tx } from "../db";
import { AppError } from "../http/app-error";
import { audit } from "../platform/audit";
import type { Actor } from "../auth/actor";
import { generateTemporaryPassword, hashPassword, verifyUserPassword } from "../auth/passwords";
import { insertCredentialUser } from "./accounts";
import { adminCommand, adminCreateBody, type AdminCommand } from "./schemas";
export { adminCommand, adminCreateBody };

/**
 * Administrator accounts managed from the dashboard (the first admin still comes from the CLI
 * bootstrap). Every action re-confirms the acting admin's password and is audited. Guards: nobody
 * can deactivate or reset themselves here, and the last active administrator cannot be deactivated.
 */

const ADMIN_TEMP_PASSWORD_LENGTH = 16;

async function confirmPassword(actor: Actor, adminPassword: string) {
  if (!(await verifyUserPassword(actor.userId, adminPassword)))
    throw new AppError("ACCESS_DENIED", "Your password is incorrect.", { errors: [{ path: "adminPassword", message: "Incorrect password." }] });
}

export async function listAdmins() {
  const admins = await db.user.findMany({
    where: { role: "ADMIN" },
    orderBy: { createdAt: "asc" },
    select: { id: true, username: true, name: true, disabled: true, mustChangePassword: true, createdAt: true, sessions: { orderBy: { createdAt: "desc" }, take: 1, select: { createdAt: true } } },
  });
  return admins.map(({ sessions, ...a }) => ({ ...a, lastSignInAt: sessions[0]?.createdAt ?? null }));
}

export async function createAdmin(actor: Actor, body: z.infer<typeof adminCreateBody>, requestId: string): Promise<{ userId: string; username: string; temporaryPassword: string }> {
  await confirmPassword(actor, body.adminPassword);
  const temporaryPassword = generateTemporaryPassword(ADMIN_TEMP_PASSWORD_LENGTH);
  const userId = await tx(async (t) => {
    if (await t.user.findUnique({ where: { username: body.username }, select: { id: true } }))
      throw new AppError("CONFLICT", `The username ${body.username} is already in use.`, { errors: [{ path: "username", message: "Already in use." }] });
    const id = await insertCredentialUser(t, { username: body.username, name: body.name, role: "ADMIN", password: temporaryPassword, mustChangePassword: true });
    await audit({ actorId: actor.userId, action: "admin.created", targetType: "user", targetId: id, detail: { username: body.username }, requestId }, t);
    return id;
  });
  return { userId, username: body.username, temporaryPassword };
}

export async function runAdminCommand(actor: Actor, userId: string, cmd: AdminCommand, requestId: string): Promise<{ ok: true; temporaryPassword?: string }> {
  await confirmPassword(actor, cmd.adminPassword);
  if (userId === actor.userId)
    throw new AppError("CONFLICT", cmd.action === "reset-password" ? "Use “Change password” for your own account." : "You cannot deactivate your own account.");
  switch (cmd.action) {
    case "disable":
    case "enable": {
      const disabled = cmd.action === "disable";
      await tx(async (t) => {
        // Lock every admin row so two concurrent deactivations cannot both pass the last-admin check.
        const admins = await t.$queryRaw<{ id: string; disabled: boolean }[]>`SELECT id, disabled FROM "user" WHERE role = 'ADMIN' ORDER BY id FOR UPDATE`;
        const target = admins.find((a) => a.id === userId);
        if (!target) throw new AppError("NOT_FOUND", "Administrator not found.");
        if (disabled && !admins.some((a) => a.id !== userId && !a.disabled)) throw new AppError("CONFLICT", "At least one active administrator must remain.");
        await t.user.update({ where: { id: userId }, data: { disabled } });
        if (disabled) await t.session.deleteMany({ where: { userId } });
        await audit({ actorId: actor.userId, action: disabled ? "admin.disabled" : "admin.enabled", targetType: "user", targetId: userId, requestId }, t);
      });
      return { ok: true };
    }
    case "reset-password": {
      const temporaryPassword = generateTemporaryPassword(ADMIN_TEMP_PASSWORD_LENGTH);
      const hash = await hashPassword(temporaryPassword);
      await tx(async (t) => {
        const u = await t.user.findUnique({ where: { id: userId }, select: { role: true } });
        if (!u || u.role !== "ADMIN") throw new AppError("NOT_FOUND", "Administrator not found.");
        const n = await t.account.updateMany({ where: { userId, providerId: "credential" }, data: { password: hash } });
        if (n.count !== 1) throw new AppError("CONFLICT", "Account has no password credential.");
        await t.user.update({ where: { id: userId }, data: { mustChangePassword: true } });
        await t.session.deleteMany({ where: { userId } });
        await audit({ actorId: actor.userId, action: "admin.password_reset", targetType: "user", targetId: userId, requestId }, t);
      });
      return { ok: true, temporaryPassword };
    }
  }
}
