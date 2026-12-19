import { crmPlatformData } from "./platform-data-port";
/** 本人CRM执行视图与原键控制；只调用公共execution/cancel/reconcile，不领取队列或重新派发。
 * 客户归属在同一事务锁定，读权/控制权释放前复核；控制收据与公共状态原子保存。 */
import { empty, sqltag as sql } from "@prisma/client/runtime/library";
import { z } from "zod";
import { AutomationExecutionIdSchema } from "@rental-os/core-contracts/automation/http";
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { CoreEventRegistry } from "@rental-os/core-contracts/events";
import type { CoreAutomationRegistry } from "@rental-os/core-contracts/automation";
import { combineAutomationEvents, registerPlatformEvents } from "@rental-os/core-contracts/platform-events";
import type { PlatformCoreBusinessAudit, PlatformCoreTransaction } from "@rental-os/platform-core-host";
import type { PlatformPrincipalAuthority } from "@rental-os/platform-server/principal";
import { AutomationRulesApplication, PlatformAutomationManagementAuthority, AUTOMATION_TRANSACTION_OPTIONS,
  type AutomationDatabase } from "@rental-os/platform-server/automation";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { CrmError, CrmIdSchema } from "./contracts";
import type { createCrmAutomationAuthority } from "./automation-platform";
import { CrmAutomationExecutionSummarySchema, CrmAutomationExecutionPageSchema, CrmAutomationExecutionQuerySchema,
  CrmAutomationExecutionReceiptSchema, ControlCrmAutomationExecutionSchema,
  type CrmAutomationExecutionSummary, type CrmAutomationExecutionReceipt } from "./automation-contracts";

type Resolve = (id: string) => Promise<CrmAutomationExecutionSummary>;
const json = (value: unknown): unknown => typeof value === "string" ? JSON.parse(value) : value;
export class CrmAutomationExecutionService<Tx extends PlatformCoreTransaction> {
  constructor(private readonly input: {
    database: AutomationDatabase<Tx>; principals: PlatformPrincipalAuthority<Tx>;
    authority: ReturnType<typeof createCrmAutomationAuthority<Tx>>; audit: PlatformCoreBusinessAudit<Tx>;
    events: CoreEventRegistry; actions: CoreAutomationRegistry;
    observe(tx: Tx, principal: CorePrincipal, id: string): Promise<{ customerId: string; customerName: string }>;
    workerState?: () => "disabled" | "stopped" | "running";
  }) {}

  private run<T>(principal: CorePrincipal, action: "read" | "control", purpose: "business" | "original_receipt",
    work: (tx: Tx, rules: AutomationRulesApplication<Tx>, resolve: Resolve) => Promise<T>) {
    return this.input.database.$transaction(async tx => {
      const lease = await this.input.authority.management(tx, principal, action, purpose, "0.1.36");
      // 读执行事实不要求仍可创建待办；原客户/待办读权仍在查询前及释放前分别核定。
      const readLease = await this.input.authority.delegate(tx, {
        tenantId: principal.tenantId, userId: principal.subjectId, audience: "operator"
      }, "original_receipt");
      const observed = new Map<string, { customerId: string; customerName: string }>();
      const native = { $transaction: <Result>(consume: (same: Tx) => Promise<Result>) => consume(tx) };
      const rules = new AutomationRulesApplication(native, new PlatformAutomationManagementAuthority(this.input.principals),
        combineAutomationEvents(this.input.events, registerPlatformEvents([])), this.input.actions, {
          assertDefinition: async () => { throw new CrmError("denied", "执行视图不允许创建或发布规则"); },
          assertExecution: async (same, user, id) => {
            if (same !== tx || user.tenantId !== principal.tenantId || user.id !== principal.subjectId)
              throw new CrmError("denied", "原执行必须沿本人和同一事务核对");
            observed.set(id, await this.input.observe(same, principal, id));
          }
        });
      const resolve: Resolve = async id => {
        AutomationExecutionIdSchema.parse(id);
        const actual = await rules.execution(id), source = observed.get(id);
        if (!source || actual.id !== id) throw new CrmError("denied", "执行未取得当前CRM客户范围");
        return CrmAutomationExecutionSummarySchema.parse({ id: actual.id, ruleId: actual.ruleId, ruleVersion: actual.ruleVersion,
          customerId: source.customerId, customerName: source.customerName, actionKey: actual.actionKey, state: actual.state, reason: actual.reason,
          attempt: actual.attempt, maxAttempts: actual.maxAttempts, scheduledFor: actual.scheduledFor, nextAttemptAt: actual.nextAttemptAt,
          startedAt: actual.startedAt, finishedAt: actual.finishedAt, createdAt: actual.createdAt, recovery: actual.recovery });
      };
      const result = await work(tx, rules, resolve);
      await readLease.revalidate(); await lease.revalidate();
      return result;
    }, AUTOMATION_TRANSACTION_OPTIONS);
  }

  query(principal: CorePrincipal, input: unknown) {
    const query = CrmAutomationExecutionQuerySchema.parse(input);
    if (query.before && (!Number.isFinite(Date.parse(query.before.createdAt)) || new Date(query.before.createdAt).toISOString() !== query.before.createdAt))
      throw new z.ZodError([{ code: "custom", path: ["before", "createdAt"], message: "执行游标必须保留真实原创建时刻" }]);
    return this.run(principal, "read", "business", async (tx, _rules, resolve) => {
      const before = query.before ? sql`AND (j."createdAt"<(CAST(${new Date(query.before.createdAt)} AS TIMESTAMPTZ) AT TIME ZONE 'UTC') OR
        (j."createdAt"=(CAST(${new Date(query.before.createdAt)} AS TIMESTAMPTZ) AT TIME ZONE 'UTC') AND e.id<${query.before.id}))` : empty;
      // 当前归属与本域发布委托先过滤，再分页；不返回其他负责人/其他Core的总数或队列定位。
      const candidates = await crmPlatformData(tx).readPlatformFact2<Array<{ id: string }>>([principal.tenantId, principal.subjectId, principal.subjectId, principal.subjectId, query.includeArchived, query.state, query.state, before, query.limit + 1]);
      const visible: CrmAutomationExecutionSummary[] = [];
      for (const candidate of candidates) visible.push(await resolve(candidate.id));
      const rows = visible.slice(0, query.limit), last = rows.at(-1);
      return CrmAutomationExecutionPageSchema.parse({ rows, worker: this.input.workerState?.() ?? "unavailable",
        next: visible.length > query.limit && last ? { id: last.id, createdAt: last.createdAt } : null });
    });
  }
  read(principal: CorePrincipal, id: string) {
    AutomationExecutionIdSchema.parse(id);
    return this.run(principal, "read", "original_receipt", (_tx, _rules, resolve) => resolve(id));
  }
  private async original(tx: Tx, principal: CorePrincipal, operationId: string) {
    const rows = await tx.$queryRaw<Array<{ actorId: string; executionId: string; fingerprint: string; result: unknown }>>`
      SELECT "actor_id" AS "actorId","execution_id" AS "executionId",fingerprint,result FROM "crm_automation_execution_operations"
      WHERE "tenant_id"=${principal.tenantId} AND "operation_id"=${operationId}`;
    if (!rows.length) return;
    if (rows.length !== 1 || rows[0].actorId !== principal.subjectId) throw new CrmError("denied", "原执行控制操作不在本人范围");
    const receipt = CrmAutomationExecutionReceiptSchema.parse(json(rows[0].result));
    if (receipt.operationId !== operationId || receipt.executionId !== rows[0].executionId)
      throw new CrmError("state_conflict", "原执行控制收据关联不一致");
    return { ...rows[0], receipt };
  }
  control(principal: CorePrincipal, id: string, action: "cancel" | "reconcile", input: unknown): Promise<CrmAutomationExecutionReceipt> {
    AutomationExecutionIdSchema.parse(id);
    z.enum(["cancel", "reconcile"]).parse(action);
    const command = ControlCrmAutomationExecutionSchema.parse(input);
    const fingerprint = requestFingerprint([principal.tenantId, principal.subjectId, id, action, command]);
    return this.run(principal, "control", "business", async (tx, rules, resolve) => {
      const original = await this.original(tx, principal, command.operationId);
      if (original && original.fingerprint !== fingerprint) throw new CrmError("operation_conflict", "原控制键已用于不同请求");
      const current = await resolve(id);
      if (current.actionKey !== command.actionKey || original && original.receipt.actionKey !== current.actionKey)
        throw new CrmError("operation_conflict", "执行控制必须保留原actionKey");
      if (original) return original.receipt;
      const result = action === "cancel" ? await rules.cancel(id) : await rules.reconcile(id);
      if (result.id !== id) throw new CrmError("state_conflict", "公共控制未返回同一原执行");
      const receipt = CrmAutomationExecutionReceiptSchema.parse({ operationId: command.operationId, executionId: id,
        actionKey: command.actionKey, action: action === "cancel" ? "cancel-requested" : "reconcile-requested", state: result.state });
      await tx.$executeRaw`INSERT INTO "crm_automation_execution_operations" ("tenant_id","operation_id","actor_id","execution_id",fingerprint,result)
        VALUES (${principal.tenantId},${command.operationId},${principal.subjectId},${id},${fingerprint},CAST(${JSON.stringify(receipt)} AS JSONB))`;
      await this.input.audit.recordCoreBusinessReceipt(tx, { tenantId: principal.tenantId, userId: principal.subjectId, coreId: "crm",
        targetType: "crm-automation-execution", targetId: id, operationId: command.operationId, revision: 1, fingerprint, state: receipt.action });
      return receipt;
    });
  }
  receipt(principal: CorePrincipal, operationId: string) {
    CrmIdSchema.parse(operationId);
    return this.run(principal, "read", "original_receipt", async (tx, _rules, resolve) => {
      const original = await this.original(tx, principal, operationId);
      if (!original) return { status: "unavailable" as const };
      if ((await resolve(original.executionId)).actionKey !== original.receipt.actionKey)
        throw new CrmError("state_conflict", "原控制收据与执行键不一致");
      return { status: "recorded" as const, receipt: original.receipt };
    });
  }
}
