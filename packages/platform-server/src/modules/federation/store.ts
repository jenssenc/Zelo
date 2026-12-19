/** 联邦配置/一次性流程/协议重放与原会话关联存储。只用宿主原数据库，密钥和流程私料沿SecretBox。
 * 不保存IdP access/refresh token，不从邮箱或任意claim建立User/Role。 */
import { randomUUID } from "node:crypto";
import { UnauthorizedException } from "@nestjs/common";
import type { FederationProtocol } from "@rental-os/core-contracts/federation";
import type { PlatformAuthTransaction } from "../platform/platform-auth-data-store";
import type { AutomationDatabase, AutomationTransaction } from "../automation/store";
import { serviceClock } from "../service-identities/store";

export type FederationTransaction = AutomationTransaction & PlatformAuthTransaction;
export type FederationDatabase = AutomationDatabase<FederationTransaction>;
export interface StoredFederationProvider {
  id: string; tenantId: string; name: string; protocol: FederationProtocol; enabled: number | boolean;
  revision: number; version: number; createdAt: Date; updatedAt: Date;
}
export interface StoredFederationVersion {
  tenantId: string; providerId: string; version: number; protocol: FederationProtocol; issuer: string;
  configuration: unknown; configurationHash: string; credentialsEncrypted: string;
  sessionSeconds: number; metadataExpiresAt: Date; createdAt: Date;
}
export interface StoredFederationBinding {
  id: string; tenantId: string; providerId: string; protocol: FederationProtocol; subjectHash: string;
  identityEncrypted: string; userId: string; revision: number; enabled: number | boolean;
  createdAt: Date; revokedAt: Date | null;
}
export interface StoredFederationFlow {
  id: string; tenantId: string; providerId: string; providerVersion: number; browserHash: string; stateHash: string;
  privateEncrypted: string; expiresAt: Date; consumedAt: Date | null; ticketHash: string | null;
  ticketExpiresAt: Date | null; ticketConsumedAt: Date | null; bindingId: string | null; authenticatedAt: Date | null;
}
export interface StoredFederationSession {
  sessionId: string; tenantId: string; providerId: string; providerVersion: number;
  bindingId: string; bindingRevision: number; expiresAt: Date;
}
export interface StoredFederationPolicy { tenantId: string; revision: number; passwordMode: "allowed" | "maintainers_only"; maintainers: unknown }
export const FEDERATION_POLICY = Object.freeze({ flowSeconds: 300, ticketSeconds: 60, maxProviders: 5,
  maxSocialProviders: 8, maxEnabledSocialProviders: 3, socialConfigurationDays: 180,
  maxSessionSeconds: 900, replayRetentionSeconds: 3600, metadataDays: 30 });
export const jsonValue = <T>(value: unknown): T => (typeof value === "string" ? JSON.parse(value) : structuredClone(value)) as T;
export function federationTransaction(tx: PlatformAuthTransaction): FederationTransaction {
  if (!tx || "$transaction" in tx || !("$executeRaw" in tx) || typeof tx.$executeRaw !== "function")
    throw new Error("federation_requires_original_transaction");
  return tx as FederationTransaction;
}
export async function lockFederationTenant(tx: FederationTransaction, tenantId: string): Promise<void> {
  const rows = await tx.$queryRaw<Array<{ status: string }>>`SELECT "status"::text AS "status" FROM "Tenant" WHERE "id" = ${tenantId} FOR UPDATE`;
  if (rows.length !== 1 || rows[0].status.toLowerCase() !== "active") throw new UnauthorizedException("联邦登录租户已不可用");
}
export async function federationProvider(tx: FederationTransaction, tenantId: string, id: string, active = true) {
  const rows = await tx.$queryRaw<StoredFederationProvider[]>`
    SELECT * FROM federation_providers WHERE "tenantId" = ${tenantId} AND "id" = ${id} FOR UPDATE`;
  if (rows.length !== 1 || active && !rows[0].enabled) throw new UnauthorizedException("联邦登录入口已停用");
  return rows[0];
}
export async function federationVersion(tx: FederationTransaction, tenantId: string, providerId: string, version: number) {
  const rows = await tx.$queryRaw<StoredFederationVersion[]>`SELECT * FROM federation_provider_versions
    WHERE "tenantId" = ${tenantId} AND "providerId" = ${providerId} AND "version" = ${version}`;
  if (rows.length !== 1) throw new UnauthorizedException("联邦配置版本不可用");
  const time = await serviceClock(tx);
  if (rows[0].metadataExpiresAt <= time) throw new UnauthorizedException("联邦元数据已到期，请维护者核定新版本");
  return rows[0];
}
export async function assertFederationMember(tx: FederationTransaction, tenantId: string, userId: string) {
  const rows = await tx.$queryRaw<Array<{ isActive: number | boolean; isSaasAdmin: number | boolean; mustChangePassword: number | boolean }>>`
    SELECT "isActive", "isSaasAdmin", "mustChangePassword" FROM "User" WHERE "tenantId" = ${tenantId} AND "id" = ${userId} FOR UPDATE`;
  if (rows.length !== 1 || !rows[0].isActive || rows[0].isSaasAdmin || rows[0].mustChangePassword)
    throw new UnauthorizedException("联邦绑定只接受当前已验证的租户成员");
}
export async function federationAudit(tx: FederationTransaction, tenantId: string, userId: string | null,
  action: string, targetId: string, details: Record<string, string | number | boolean | null> = {}) {
  const detail = JSON.stringify({ targetType: "federation", targetId, ...details });
  await tx.$executeRaw`INSERT INTO "OperationLog" ("id", "tenantId", "userId", "action", "detail", "createdAt")
    VALUES (${randomUUID()}, ${tenantId}, ${userId}, ${action}, CAST(${detail} AS JSONB), (CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC'))`;
}
