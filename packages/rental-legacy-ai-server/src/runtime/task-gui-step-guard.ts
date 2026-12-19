/** Serialize selected Rental step starts and explicit GUI control changes on
 * the existing Task row. The guard never creates work or rewrites receipts. */
import type { Prisma } from '@prisma/client';
import { createPrismaGuiFenceStore } from '@rental-os/ai-native-server/runtime/gui-takeover-fence';
import { prismaRuntime } from '@rental-os/platform-server/prisma-runtime';
import { AiTaskRepositoryError } from './task-persistence.repository';

type TaskReference = { id: string; scopeId: string };

export async function lockOriginalGuiControlTaskIn(tx: Prisma.TransactionClient, task: TaskReference) {
  const rows = await tx.$queryRaw<Array<TaskReference>>(prismaRuntime.sql`
    SELECT id, "scopeId" FROM ai_tasks WHERE "scopeId" = ${task.scopeId} AND id = ${task.id} FOR UPDATE`);
  if (rows.length !== 1 || rows[0].id !== task.id || rows[0].scopeId !== task.scopeId)
    throw new AiTaskRepositoryError('AI_ACCESS_DENIED');
}

export async function assertOriginalGuiStepDispatchIn(tx: Prisma.TransactionClient, task: TaskReference,
  tenantId: string, ownerId: string) {
  await lockOriginalGuiControlTaskIn(tx, task);
  const control = await createPrismaGuiFenceStore({ db: tx }).get(tenantId, task.id);
  if (control && (control.activeOwnerSubjectId !== ownerId || control.controlState !== 'active'))
    throw new AiTaskRepositoryError('AI_ACCESS_DENIED');
}
