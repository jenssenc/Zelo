/** 外部客户只参加原公共数据库事务。凭据/会话沿原表，业务对象留在Core。 */
import { BadRequestException, ForbiddenException, ServiceUnavailableException } from "@nestjs/common";
import { createHmac, timingSafeEqual } from "node:crypto";
import type { Sql } from "@prisma/client/runtime/library";
import type { ExternalClientState, ExternalClientSummary, ExternalClientPolicySummary, ClientOperationReceipt } from "@rental-os/platform-contracts/external-client";
import type { PlatformAuthDataStore, PlatformAuthTransaction } from "../platform/platform-auth-data-store";
import { clientPolicy } from "./contracts";

export type ExternalClientTransaction = PlatformAuthTransaction & {
  $queryRaw<T = unknown>(query: TemplateStringsArray | Sql, ...values: unknown[]): Promise<T>;
  $executeRaw(query: TemplateStringsArray | Sql, ...values: unknown[]): Promise<number>;
};
export type ExternalClientDatabase<Tx extends ExternalClientTransaction = ExternalClientTransaction> = Omit<PlatformAuthDataStore, "$transaction"> & {
  $transaction<T>(work: (transaction: Tx) => Promise<T>, options?: { isolationLevel: "ReadCommitted" }): Promise<T>;
};
export interface ExternalAccountRow {
  userId: string; tenantId: string; phone: string; state: ExternalClientState; revision: number;
  agreementVersion: string; displayName: string; passwordHash: string; tokenVersion: number;
  identityKind: string; isActive: boolean | number; isSaasAdmin: boolean | number; isPlatformAdmin: boolean | number;
  roleId: string | null; organizationId: string | null; createdAt: Date;
  invitationHash: string | null; invitationExpiresAt: Date | null;
}
export const activeAccount = (row: ExternalAccountRow) => (row.isActive === true || row.isActive === 1)
  && ["active", "closure_pending"].includes(row.state);
export const maskClientPhone = (value: string) => value.slice(0, Math.max(0, value.length - 8)) + "****" + value.slice(-4);
export function normalizeClientPhone(input: string): string {
  const value = input.trim();
  if (/^1[3-9]\d{9}$(?![\s\S])/.test(value)) return `+86${value}`;
  if (!/^\+[1-9]\d{7,14}$(?![\s\S])/.test(value)) throw new BadRequestException("请输入完整手机号；国际号码需包含国家码");
  return value;
}
export function clientHmac(secret: string, kind: string, value: unknown): string {
  return createHmac("sha256", secret).update(`zelo:external-client:${kind}:v1:`).update(JSON.stringify(value)).digest("hex");
}
export function equalClientHash(left: string, right: string | null): boolean {
  if (right === null || !/^[a-f0-9]{64}$/.test(left) || !/^[a-f0-9]{64}$/.test(right)) return false;
  return timingSafeEqual(Buffer.from(left, "hex"), Buffer.from(right, "hex"));
}
export async function lockClientTenant(tx: ExternalClientTransaction, tenantId: string): Promise<void> {
  const rows = await tx.$queryRaw<Array<{ id: string; status: string }>>`SELECT id,status FROM Tenant WHERE id=${tenantId} FOR UPDATE`;
  if (rows.length !== 1 || rows[0].status !== "active") throw new ForbiddenException("当前租户不可用");
}
export async function readClientPolicy(tx: ExternalClientTransaction, tenantId: string): Promise<ExternalClientPolicySummary> {
  const rows = await tx.$queryRaw<Array<{ revision: number; policy: unknown }>>`
    SELECT revision,policy FROM platform_client_policies WHERE tenantId=${tenantId} FOR UPDATE`;
  if (rows.length !== 1 || !Number.isSafeInteger(rows[0].revision) || rows[0].revision < 1)
    throw new ServiceUnavailableException("当前租户尚未配置外部客户入口");
  const parsed = clientPolicy.safeParse(rows[0].policy);
  if (!parsed.success) throw new ServiceUnavailableException("客户政策无法核定");
  return { ...parsed.data, revision: rows[0].revision };
}
export async function readExternalAccount(tx: ExternalClientTransaction, tenantId: string,
  key: { userId: string } | { phone: string }): Promise<ExternalAccountRow | undefined> {
  const rows = "userId" in key ? await tx.$queryRaw<ExternalAccountRow[]>`
    SELECT c.*,u.displayName,u.passwordHash,u.tokenVersion,u.identityKind,u.isActive,u.isSaasAdmin,u.isPlatformAdmin,u.roleId,u.organizationId
    FROM platform_customer_accounts c JOIN User u ON u.id=c.userId AND u.tenantId=c.tenantId
    WHERE c.tenantId=${tenantId} AND c.userId=${key.userId} FOR UPDATE`
    : await tx.$queryRaw<ExternalAccountRow[]>`
    SELECT c.*,u.displayName,u.passwordHash,u.tokenVersion,u.identityKind,u.isActive,u.isSaasAdmin,u.isPlatformAdmin,u.roleId,u.organizationId
    FROM platform_customer_accounts c JOIN User u ON u.id=c.userId AND u.tenantId=c.tenantId
    WHERE c.tenantId=${tenantId} AND c.phone=${key.phone} FOR UPDATE`;
  if (rows.length > 1) throw new ServiceUnavailableException("客户身份不能唯一核定");
  const row = rows[0];
  if (row && (row.identityKind !== "external" || row.isSaasAdmin || row.isPlatformAdmin || row.roleId || row.organizationId
    || !["pending", "active", "rejected", "suspended", "closure_pending", "closed"].includes(row.state)
    || !Number.isSafeInteger(row.tokenVersion) || !Number.isSafeInteger(row.revision)))
    throw new ForbiddenException("客户身份不符合外部账号约束");
  if (row) {
    const roles = await tx.$queryRaw<Array<{ roleId: string }>>`SELECT roleId FROM UserRole WHERE userId=${row.userId} FOR UPDATE`;
    if (roles.length) throw new ForbiddenException("外部客户不得绑定员工角色");
  }
  return row;
}
export function externalAccountSummary(row: ExternalAccountRow): ExternalClientSummary {
  return { id: row.userId, displayName: row.displayName, maskedPhone: maskClientPhone(row.phone), state: row.state,
    revision: row.revision, createdAt: row.createdAt.toISOString(), ...(row.invitationExpiresAt ? { invitationExpiresAt: row.invitationExpiresAt.toISOString() } : {}) };
}
export async function readClientOperation(tx: ExternalClientTransaction, tenantId: string, id: string) {
  const rows = await tx.$queryRaw<Array<{ kind: string; inputHash: string; actorId: string | null; challengeId: string | null; receipt: ClientOperationReceipt }>>`
    SELECT kind,inputHash,actorId,challengeId,receipt FROM platform_client_operations WHERE tenantId=${tenantId} AND id=${id} FOR UPDATE`;
  if (rows.length > 1) throw new ServiceUnavailableException("原客户操作不能唯一核定");
  return rows[0];
}
export async function saveClientOperation(tx: ExternalClientTransaction, tenantId: string,
  receipt: ClientOperationReceipt, inputHash: string, actorId?: string, challengeId?: string): Promise<void> {
  await tx.$executeRaw`INSERT INTO platform_client_operations (id,tenantId,kind,inputHash,actorId,challengeId,receipt,createdAt)
    VALUES (${receipt.operationId},${tenantId},${receipt.kind},${inputHash},${actorId ?? null},${challengeId ?? null},${JSON.stringify(receipt)},NOW(3))`;
  // 原操作审计只保留定位与结果，不复制号码、验证码、凭据或Core业务正文。
  await tx.$executeRaw`INSERT INTO OperationLog (id,tenantId,action,detail,createdAt)
    VALUES (UUID(),${tenantId},${`client.${receipt.kind}`},${JSON.stringify({ targetId: receipt.operationId, state: receipt.state })},NOW(3))`;
}
