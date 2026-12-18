/** 经营模块仅使用宿主原Native事务；新增表通过参数化SQL访问，不创建第二个Client。 */
import type { PlatformManagementDatabase, PlatformManagementTransaction } from "../platform/platform-management.store";
import type { SubscriptionTransaction } from "../subscription/subscription-store";
import type { CommerceChangePreview, CommercePlanPolicy, CommercePlanVersion } from "@rental-os/platform-contracts/commerce";
import type { PlatformJsonValue } from "../platform/platform-auth-data-store";
import { ServiceUnavailableException } from "@nestjs/common";
import { commercePlanDigest } from "./commerce-policy";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";

export type CommerceTransaction = PlatformManagementTransaction & SubscriptionTransaction;
export type CommerceDatabase = Omit<PlatformManagementDatabase, "$transaction"> & {
  $transaction<T>(work: (transaction: CommerceTransaction) => Promise<T>, options?: { isolationLevel: "Serializable" }): Promise<T>;
};
export type CommerceSql = Pick<CommerceTransaction, "$queryRaw" | "$executeRaw">;
export interface StoredCommercePlan {
  id: string; planCode: string; version: number; name: string; policy: PlatformJsonValue;
  policyDigest: string; publishedAt: Date; retiredAt: Date | null;
}
export interface StoredCommerceConfig {
  id: string; version: number; active: boolean | number; selfService: boolean | number;
  settings: PlatformJsonValue; sealedCredentials: string;
}
export interface StoredCommerceOnboarding {
  id: string; operationKey: string; requestHash: string; recoveryHash: string; tokenHash: string;
  verificationCiphertext: string | null;
  email: string; tenantCode: string; tenantName: string; displayName: string; planVersionId: string; configId: string;
  state: "awaiting_email" | "verified" | "completed"; delivery: "queued" | "sent" | "unknown" | "failed";
  expiresAt: Date; verifiedAt: Date | null; completedAt: Date | null; tenantId: string | null; userId: string | null; createdAt: Date;
}
export interface StoredCommerceInvoice {
  id: string; tenantId: string; operationKey: string; requestHash: string; planVersionId: string | null;
  quote: PlatformJsonValue; amountMinor: bigint; currency: string; state: string; createdBy: string;
  createdAt: Date; paidAt: Date | null; appliedAt: Date | null; subscriptionEventId: string | null;
  resolution: PlatformJsonValue | null;
}

export function commerceJson<T>(value: PlatformJsonValue): T {
  const decoded: unknown = typeof value === "string" ? JSON.parse(value) : value;
  if (!decoded || typeof decoded !== "object" || Array.isArray(decoded)) throw new ServiceUnavailableException("经营原记录内容无法核对");
  return decoded as T;
}

export function projectCommercePlan(row: StoredCommercePlan): CommercePlanVersion {
  const result = { id: row.id, planCode: row.planCode, version: row.version, name: row.name,
    policy: commerceJson<CommercePlanPolicy>(row.policy), policyDigest: row.policyDigest,
    publishedAt: row.publishedAt.toISOString(), retiredAt: row.retiredAt?.toISOString() ?? null };
  if (commercePlanDigest(result) !== result.policyDigest) throw new ServiceUnavailableException("套餐原版本摘要不一致，停止新办理并核对原记录");
  return result;
}

export async function readCommercePlan(tx: Pick<CommerceSql, "$queryRaw">, id: string): Promise<CommercePlanVersion | null> {
  const rows = await tx.$queryRaw<StoredCommercePlan[]>`SELECT "id", "planCode", "version", "name", "policy", "policyDigest", "publishedAt", "retiredAt"
    FROM commerce_plan_versions WHERE "id" = ${id}`;
  return rows[0] ? projectCommercePlan(rows[0]) : null;
}

export function invoiceQuote(row: StoredCommerceInvoice): CommerceChangePreview {
  const result = commerceJson<CommerceChangePreview>(row.quote);
  const { digest, ...contents } = result;
  if (result.price?.currency !== row.currency || result.price.amountMinor !== String(row.amountMinor)
    || result.targetPlanVersionId !== row.planVersionId || requestFingerprint(contents) !== digest)
    throw new ServiceUnavailableException("原账单金额、报价或原摘要绑定不一致");
  return result;
}
