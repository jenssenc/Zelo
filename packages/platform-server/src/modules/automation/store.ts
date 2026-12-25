/** 自动化沿唯一数据库与原 AsyncJob 保存状态/尝试/结果。新表只持有事件、不可变规则和领取/原键关联。
 * 所有SQL均为固定参数化语句；不得把此事务端口暴露给HTTP或用内存台账回退。 */
import { randomUUID } from "node:crypto";
import type { AutomationEventEnvelope } from "@rental-os/core-contracts/platform-events";
import type { AutomationRuleDefinition } from "@rental-os/core-contracts/automation";
import type { AutomationExecutionReason, AutomationExecutionState } from "@rental-os/platform-contracts/automation";
import type { PlatformEventState } from "@rental-os/platform-contracts/events";

export interface AutomationTransaction {
  $queryRaw<T = unknown>(query: TemplateStringsArray, ...values: unknown[]): PromiseLike<T>;
  $executeRaw(query: TemplateStringsArray, ...values: unknown[]): PromiseLike<number>;
}
export interface AutomationDatabase<Tx extends AutomationTransaction = AutomationTransaction> {
  $transaction<T>(work: (transaction: Tx) => Promise<T>, options?: {
    isolationLevel?: "ReadCommitted"; maxWait?: number; timeout?: number;
  }): Promise<T>;
}
export interface StoredAutomationRule {
  id: string; tenantId: string; name: string; revision: number; enabled: boolean | number;
  publishedVersion: number | null; draft: unknown; createdBy: string; updatedBy: string;
  scheduleCursor: Date | null; createdAt: Date; updatedAt: Date;
}
export interface StoredAutomationRuleVersion {
  tenantId: string; ruleId: string; version: number; definition: unknown; definitionHash: string;
  delegateUserId: string; publishedAt: Date;
}
export interface StoredAutomationEvent {
  tenantId: string; id: string; coreId: string; eventType: string; eventVersion: number;
  objectKey: string; sequenceNo: bigint | number | null; envelope: unknown; fingerprint: string;
  handoff: "business_transaction" | "original_receipt"; receiptReference: string | null;
  state: PlatformEventState; occurredAt: Date; recordedAt: Date; replayUntil: Date;
}
export interface StoredAutomationExecution {
  id: string; tenantId: string; ruleId: string; ruleVersion: number; triggerKey: string; actionKey: string;
  eventId: string | null; scheduledFor: Date | null; fence: number; claimToken: string | null; leaseUntil: Date | null;
  dispatchedAt: Date | null; reason: AutomationExecutionReason; preparationHash: string | null; approvalReference: string | null;
  status: AutomationExecutionState; attempt: number; maxAttempts: number; scheduledAt: Date | null;
  startedAt: Date | null; finishedAt: Date | null; createdAt: Date; result: unknown;
}
export interface AutomationClaim { execution: StoredAutomationExecution; token: string; fence: number; recovery: boolean }
export interface LoadedAutomationExecution {
  execution: StoredAutomationExecution; definition: AutomationRuleDefinition;
  version: StoredAutomationRuleVersion; event: AutomationEventEnvelope | null;
}
export const AUTOMATION_JOB_TYPE = "automation.execute";
export const AUTOMATION_TRANSACTION_OPTIONS = Object.freeze({ isolationLevel: "ReadCommitted" as const, maxWait: 2000, timeout: 10000 });
export const AUTOMATION_POLICY = Object.freeze({ tenantRules: 100, tenantBacklog: 2000, tenantConcurrency: 5,
  claimSeconds: 60, reconcileSeconds: 30, eventReplayDays: 7, retentionDays: 90, sourceBatch: 50, cycleLimit: 20 });

export function assertAutomationTransaction(transaction: AutomationTransaction): void {
  if (!transaction || "$transaction" in transaction || typeof transaction.$queryRaw !== "function"
    || typeof transaction.$executeRaw !== "function") throw new Error("automation_requires_original_transaction");
}
export function parseAutomationJson<T>(value: unknown): T {
  return (typeof value === "string" ? JSON.parse(value) : structuredClone(value)) as T;
}
/** 锁内确认的租户不可用与数据库/结构读取失败分别处理；不按任意错误文本判断可跳过。 */
export class AutomationTenantUnavailableError extends Error {
  constructor() { super("automation_tenant_unavailable"); }
}
export async function lockAutomationTenant(transaction: AutomationTransaction, tenantId: string, requireActive = true): Promise<void> {
  assertAutomationTransaction(transaction);
  // 先锁原 Tenant，再按锁内状态初始化控制行。已有暂停/公平位置不更新。
  const rows = await transaction.$queryRaw<Array<{ id: string }>>`
    WITH locked AS (
      SELECT "id", "status" FROM "Tenant" WHERE "id" = ${tenantId} FOR UPDATE
    ), eligible AS (
      SELECT "id" FROM locked WHERE NOT ${requireActive} OR "status" = 'active'
    ), initialized AS (
      INSERT INTO automation_tenants ("tenantId", "lastClaimedAt", "paused")
      SELECT "id", TIMESTAMP '1970-01-01 00:00:01.000', FALSE FROM eligible
      ON CONFLICT ("tenantId") DO NOTHING
    )
    SELECT "id" FROM eligible`;
  if (rows.length !== 1) throw new AutomationTenantUnavailableError();
}
export async function readAutomationExecution(transaction: AutomationTransaction, tenantId: string, id: string,
  lock = false): Promise<StoredAutomationExecution | null> {
  // 两条固定语句避免把调用者输入插成SQL；领取/最终写入仍核同一fence/token。
  const rows = lock ? await transaction.$queryRaw<StoredAutomationExecution[]>`
    SELECT e.*, j."status", j."attempt", j."maxAttempts", j."scheduledAt", j."startedAt", j."finishedAt", j."createdAt", j."result"
    FROM automation_executions e JOIN "AsyncJob" j ON j."id" = e."id" AND j."tenantId" = e."tenantId"
    WHERE e."tenantId" = ${tenantId} AND e."id" = ${id} AND j."jobType" = 'automation.execute' FOR UPDATE`
    : await transaction.$queryRaw<StoredAutomationExecution[]>`
    SELECT e.*, j."status", j."attempt", j."maxAttempts", j."scheduledAt", j."startedAt", j."finishedAt", j."createdAt", j."result"
    FROM automation_executions e JOIN "AsyncJob" j ON j."id" = e."id" AND j."tenantId" = e."tenantId"
    WHERE e."tenantId" = ${tenantId} AND e."id" = ${id} AND j."jobType" = 'automation.execute'`;
  return rows[0] ?? null;
}
export async function readAutomationVersion(transaction: AutomationTransaction, tenantId: string, ruleId: string,
  version: number): Promise<StoredAutomationRuleVersion> {
  const rows = await transaction.$queryRaw<StoredAutomationRuleVersion[]>`
    SELECT * FROM automation_rule_versions WHERE "tenantId" = ${tenantId} AND "ruleId" = ${ruleId} AND "version" = ${version}`;
  if (rows.length !== 1) throw new Error("automation_rule_version_missing");
  return rows[0];
}
/** 平台自动化事件信封唯一只读入口；Core 不得在自身事务直接拼接 automation_events 原始 SQL。 */
export async function readAutomationEventEnvelope<T = unknown>(transaction: AutomationTransaction, tenantId: string,
  id: string): Promise<T | null> {
  assertAutomationTransaction(transaction);
  const rows = await transaction.$queryRaw<Array<{ envelope: unknown }>>`
    SELECT "envelope" FROM automation_events WHERE "tenantId" = ${tenantId} AND "id" = ${id}`;
  if (rows.length !== 1) return null;
  return parseAutomationJson<T>(rows[0].envelope);
}
/** 平台自动化事件信封与指纹唯一只读入口；宿主与协同适配器禁止在模块内裸写 automation_events SQL。 */
export async function readAutomationEventRecord<T = unknown>(transaction: AutomationTransaction, tenantId: string,
  id: string): Promise<{ envelope: T; fingerprint: string } | null> {
  assertAutomationTransaction(transaction);
  const rows = await transaction.$queryRaw<Array<{ envelope: unknown; fingerprint: string }>>`
    SELECT "envelope", "fingerprint" FROM automation_events WHERE "tenantId" = ${tenantId} AND "id" = ${id}`;
  if (rows.length !== 1) return null;
  return { envelope: parseAutomationJson<T>(rows[0].envelope), fingerprint: rows[0].fingerprint };
}
export async function writeAutomationAudit(transaction: AutomationTransaction, tenantId: string, userId: string | null,
  action: string, id: string, detail: Record<string, string | number | boolean | null>): Promise<void> {
  // 不记录事件payload、动作输入、Token、原错误消息或完整业务正文。
  const json = JSON.stringify({ targetType: "automation", targetId: id, ...detail });
  await transaction.$executeRaw`INSERT INTO "OperationLog" ("id", "tenantId", "userId", "action", "detail", "createdAt")
    VALUES (${randomUUID()}, ${tenantId}, ${userId}, ${action}, CAST(${json} AS JSONB), (CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC'))`;
}
