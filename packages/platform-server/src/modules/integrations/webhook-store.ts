/** Webhook运输/持久接收引用；业务结果由原动作参加者持有，不另建业务执行账。 */
import { randomUUID } from "node:crypto";
import type { WebhookConnectionDefinition, WebhookEnvelope, WebhookReceipt, WebhookSubscription } from "@rental-os/core-contracts/external-webhooks";
import type { ServiceIdentityLease, ServiceOperationTarget } from "@rental-os/core-contracts/service-identities";
import type { AutomationEventEnvelope } from "@rental-os/core-contracts/platform-events";
import type { WebhookDeliveryState } from "@rental-os/platform-contracts/external-webhooks";
import type { AutomationTransaction, AutomationDatabase } from "../automation/store";
import { serviceClock } from "../service-identities/store";
export type WebhookTransaction = AutomationTransaction;
export type WebhookDatabase<Tx extends WebhookTransaction> = AutomationDatabase<Tx>;
export interface StoredWebhookConnection { id: string; tenantId: string; name: string; serviceId: string; revision: number;
  version: number; enabled: boolean | number; direction: "inbound" | "outbound"; createdAt: Date; updatedAt: Date }
export interface StoredWebhookVersion { tenantId: string; connectionId: string; version: number; definition: unknown;
  configurationHash: string; keyId: string; keysEncrypted: string; previousKeyUntil: Date | null; createdAt: Date }
export interface StoredWebhookDelivery { id: string; tenantId: string; connectionId: string; targetVersion: number;
  eventId: string; state: WebhookDeliveryState; attempt: number; claimToken: string | null; leaseUntil: Date | null;
  nextAttemptAt: Date | null; expiresAt: Date; payloadHash: string | null; lastStatus: number | null;
  reason: string; originalReceiptId: string | null; originalResult: unknown; finishedAt: Date | null; createdAt: Date }
export interface StoredWebhookReceipt { id: string; tenantId: string; connectionId: string; targetVersion: number;
  deliveryId: string; eventId: string; payloadHash: string; envelopeEncrypted: string; originalKey: string;
  state: "accepted" | "denied" | "unknown" | "succeeded" | "failed";
  dispatchedAt: Date | null; result: unknown; receivedAt: Date; finishedAt: Date | null }
export interface WebhookConnector<Tx extends WebhookTransaction> {
  readonly id: string; readonly version: number;
  readonly outbound: boolean;
  readonly inbound: boolean;
  /** 源码登记的有限事件/版本/字段目录；配置发现与运输合同共用，不能由请求扩写。 */
  readonly events: readonly WebhookSubscription[];
  /** 当前动作/事件范围由静态Core参加者解析，不从body读取权限代码。 */
  target(envelope: WebhookEnvelope, purpose: "business" | "original_receipt"): ServiceOperationTarget;
  eventTarget(event: AutomationEventEnvelope, fields: readonly string[], purpose: "business" | "original_receipt"): ServiceOperationTarget;
  project(transaction: Tx, lease: ServiceIdentityLease, event: AutomationEventEnvelope, fields: readonly string[]): Promise<WebhookEnvelope["event"]>;
  /** 使用原稳定业务键的正式参加者；入站本身不创建任意AsyncJob或新业务算法。 */
  accept(transaction: Tx, lease: ServiceIdentityLease, envelope: WebhookEnvelope, originalKey: string): Promise<void>;
  readOriginalResult(transaction: Tx, lease: ServiceIdentityLease, envelope: WebhookEnvelope, originalKey: string): Promise<Pick<WebhookReceipt, "business" | "resultReference">>;
}
export const WEBHOOK_POLICY = Object.freeze({ subscriptions: 100, backlog: 2000, batch: 20, retentionDays: 90, signatureSeconds: 300, claimSeconds: 30 });
export const webhookJson = <T>(value: unknown): T => (typeof value === "string" ? JSON.parse(value) : structuredClone(value)) as T;
export async function webhookTenant(tx: WebhookTransaction, tenantId: string, requireActive = true): Promise<void> {
  const rows = await tx.$queryRaw<Array<{ status: string }>>`SELECT "status"::text AS "status" FROM "Tenant" WHERE "id" = ${tenantId} FOR UPDATE`;
  if (rows.length !== 1 || requireActive && rows[0].status.toLowerCase() !== "active") throw new Error("webhook_tenant_unavailable");
}
export async function webhookConnection(tx: WebhookTransaction, tenantId: string, id: string, enabled = true) {
  const rows = await tx.$queryRaw<StoredWebhookConnection[]>`SELECT * FROM webhook_connections WHERE "tenantId" = ${tenantId} AND "id" = ${id} FOR UPDATE`;
  if (rows.length !== 1 || enabled && !rows[0].enabled) throw new Error("webhook_connection_unavailable");
  return rows[0];
}
export async function webhookVersion(tx: WebhookTransaction, tenantId: string, id: string, version: number) {
  const rows = await tx.$queryRaw<StoredWebhookVersion[]>`SELECT * FROM webhook_connection_versions WHERE "tenantId" = ${tenantId} AND "connectionId" = ${id} AND "version" = ${version}`;
  if (rows.length !== 1) throw new Error("webhook_version_unavailable");
  return rows[0];
}
export async function webhookAudit(tx: WebhookTransaction, tenantId: string, userId: string | null, action: string,
  id: string, values: Record<string, string | number | boolean | null>) {
  const detail = JSON.stringify({ targetType: "webhook", targetId: id, ...values });
  await tx.$executeRaw`INSERT INTO "OperationLog" ("id", "tenantId", "userId", "action", "detail", "createdAt")
    VALUES (${randomUUID()}, ${tenantId}, ${userId}, ${action}, CAST(${detail} AS JSONB), (CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC'))`;
}
export { serviceClock as webhookClock };
export type { WebhookConnectionDefinition };
