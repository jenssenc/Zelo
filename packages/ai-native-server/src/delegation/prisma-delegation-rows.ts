/** 同一委托的原行定位与锁序在管理和事件读取之间保持一致。 */
import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import { requestFingerprint } from '@rental-os/platform-contracts/request-fingerprint';

export type Database = Pick<Prisma.TransactionClient, 'systemParameterSet' | '$queryRaw'>;
export const id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,190}$/u);
export const revision = z.number().int().positive().max(2147483647);

export function coordinates(tenantId: string, kind: 'head' | 'operation' | 'wakeup', key: string) {
  const hash = requestFingerprint([id.parse(tenantId), kind, id.parse(key)]);
  return { id: 'ai-mandate-' + hash, module: 'ai-delegation-' + kind + ':' + hash, tenantId };
}

export function json(value: unknown): Prisma.InputJsonObject {
  return JSON.parse(JSON.stringify(value));
}

type Row = { id: string; tenantId: string; module: string; versionNo: number; status: string; content: unknown };

export async function locked(tx: Database, key: ReturnType<typeof coordinates>) {
  if ('$transaction' in tx) throw Error('AI_DELEGATION_TRANSACTION_REQUIRED');
  // A current read is required even after earlier snapshot reads in the same transaction.
  const rows = await tx.$queryRaw<Row[]>`
    SELECT id, "tenantId", module, "versionNo", status, content FROM "SystemParameterSet"
    WHERE id = ${key.id} AND "tenantId" = ${key.tenantId} FOR UPDATE`;
  if (!rows.length) return null;
  const row = rows[0];
  if (rows.length !== 1 || row.id !== key.id || row.tenantId !== key.tenantId
    || row.module !== key.module || row.status !== 'effective') throw Error('AI_DELEGATION_ROW_MISMATCH');
  revision.parse(row.versionNo);
  return row;
}
