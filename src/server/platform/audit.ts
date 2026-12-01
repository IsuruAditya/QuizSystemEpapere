import "server-only";
import type { Prisma } from "@/generated/prisma/client";
import { db, type Tx } from "../db";

export interface AuditInput {
  actorId: string | null;
  action: string;
  targetType: string;
  targetId: string;
  detail?: Prisma.InputJsonValue;
  requestId?: string;
}

/**
 * Append many audit events in one statement (bulk actions: one event per affected record keeps each
 * record's history complete, without one network round trip per record).
 */
export async function auditMany(events: readonly AuditInput[], t?: Tx): Promise<void> {
  if (!events.length) return;
  await (t ?? db).auditEvent.createMany({
    data: events.map((e) => ({ actorId: e.actorId, action: e.action, targetType: e.targetType, targetId: e.targetId, detail: e.detail ?? {}, requestId: e.requestId ?? null })),
  });
}

/** Append an audit event. Pass `t` to write inside the caller's transaction (preferred for state changes). */
export async function audit(e: AuditInput, t?: Tx): Promise<void> {
  await (t ?? db).auditEvent.create({
    data: {
      actorId: e.actorId,
      action: e.action,
      targetType: e.targetType,
      targetId: e.targetId,
      detail: e.detail ?? {},
      requestId: e.requestId ?? null,
    },
  });
}
