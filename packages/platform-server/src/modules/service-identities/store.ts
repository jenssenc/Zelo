/** 服务凭据账只保存不可逆摘要；审计沿 OperationLog，数据库来自原宿主。
 * 当前租户/身份/凭据行锁与原业务事务共用，不用内存身份或凭据缓存回退。 */
import { randomUUID } from "node:crypto";
import type { ServiceOperationScope } from "@rental-os/core-contracts/service-identities";
import type { AutomationDatabase, AutomationTransaction } from "../automation/store";
export type ServiceIdentityTransaction = AutomationTransaction;
export type ServiceIdentityDatabase<Tx extends ServiceIdentityTransaction> = AutomationDatabase<Tx>;
export interface StoredServiceIdentity {
  id: string; tenantId: string; name: string; ownerUserId: string; revision: number; scopes: unknown;
  expiresAt: Date; revokedAt: Date | null; createdAt: Date; updatedAt: Date;
}
export interface StoredServiceCredential {
  id: string; tenantId: string; serviceId: string; tokenHash: string; expiresAt: Date;
  revokedAt: Date | null; createdAt: Date; lastUsedAt: Date | null;
}
export const SERVICE_IDENTITY_POLICY = Object.freeze({ maxDays: 90, maxCredentials: 2, pageSize: 50, maxPerTenant: 100 });
export async function serviceClock(tx: ServiceIdentityTransaction): Promise<Date> {
  const rows = await tx.$queryRaw<Array<{ now: Date }>>`SELECT (CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC') AS "now"`;
  if (!(rows[0]?.now instanceof Date) || !Number.isFinite(rows[0].now.getTime())) throw new Error("service_clock_unavailable");
  return rows[0].now;
}
export async function serviceIdentityRow(tx: ServiceIdentityTransaction, tenantId: string, id: string): Promise<StoredServiceIdentity> {
  const rows = await tx.$queryRaw<StoredServiceIdentity[]>`
    SELECT * FROM service_identities WHERE "tenantId" = ${tenantId} AND "id" = ${id} FOR UPDATE`;
  if (rows.length !== 1) throw new Error("service_identity_unavailable");
  return rows[0];
}
export function serviceScopes(row: StoredServiceIdentity): ServiceOperationScope[] {
  return typeof row.scopes === "string" ? JSON.parse(row.scopes) : structuredClone(row.scopes) as ServiceOperationScope[];
}
export async function serviceAudit(tx: ServiceIdentityTransaction, tenantId: string, userId: string | null,
  action: string, id: string, detail: Record<string, string | number | boolean | null>): Promise<void> {
  const body = JSON.stringify({ targetType: "service_identity", targetId: id, ...detail });
  await tx.$executeRaw`INSERT INTO "OperationLog" ("id", "tenantId", "userId", "action", "detail", "createdAt")
    VALUES (${randomUUID()}, ${tenantId}, ${userId}, ${action}, CAST(${body} AS JSONB), (CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC'))`;
}
