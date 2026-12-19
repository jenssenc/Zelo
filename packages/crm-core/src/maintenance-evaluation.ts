/** 维护触发从当前本人销售/待办/回复与显式到期依据派生；不读取金额、不猜续约日期、不改销售事实。 */
import type { CoreHostSqlTransaction } from "@rental-os/core-host/postgres";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { CrmError } from "./contracts";
import { CrmCustomerTaskSchema } from "./customer-task-contracts";
import { CrmOpportunitySchema, CrmOpportunityCloseViewSchema } from "./opportunity-contracts";
import { CrmSegmentInputSchema } from "./segment-contracts";
import { readCrmSegmentMatches, readCrmCustomerLastContact, crmSegmentContactBasisReadable } from "./segment-evaluation";
import { PostgresCrmMaintenance } from "./maintenance-postgres";
import { CrmMaintenanceMatchSchema, type CrmMaintenanceInput, type CrmMaintenanceBasis, type CrmMaintenanceMatch } from "./maintenance-contracts";
const json = (value: unknown) => typeof value === "string" ? JSON.parse(value) : value;
const elapsed = (at: Date, from: string, days: number) => at.getTime() - Date.parse(from) >= days * 86400000;
const card = CrmOpportunitySchema.omit({ expectedAmount: true, probability: true });
export async function readCrmMaintenanceMatches(tx: CoreHostSqlTransaction, tenantId: string, ownerId: string, definition: CrmMaintenanceInput,
  at: Date, created?: { customerId: string; eventId: string; at: string }) {
  const scenario = definition.scenario;
  if (scenario.kind === "welcome" && !created) return [];
  if (scenario.kind !== "welcome" && created) throw new CrmError("denied", "定时维护不消费客户创建事件");
  const criteria = { ...definition.criteria };
  if (scenario.kind === "uncontacted" || scenario.kind === "dormant") criteria.sinceContactDays = Math.max(criteria.sinceContactDays ?? 0, scenario.days);
  const candidates = await readCrmSegmentMatches(tx, tenantId, ownerId, CrmSegmentInputSchema.parse({ name: definition.name, criteria,
    maxCustomers: definition.maxCustomers, reentry: "once_per_version" }), at, created?.customerId);
  const matches: CrmMaintenanceMatch[] = [], repository = new PostgresCrmMaintenance(tx, tenantId, ownerId);
  for (const customer of candidates) {
    const contact = scenario.kind === "renewal" ? null : criteria.sinceContactDays ? customer.lastContact
      : await readCrmCustomerLastContact(tx, tenantId, ownerId, customer.customerId, at);
    const add = (basis: CrmMaintenanceBasis) => {
      if (matches.length >= 100) throw new CrmError("state_conflict", "维护触发对象超过单次上限，请缩小范围；不保存部分结果");
      matches.push(CrmMaintenanceMatchSchema.parse({ customerId: customer.customerId, customerRevision: customer.customerRevision,
        name: customer.name, basis, basisHash: requestFingerprint(basis) }));
    };
    if (scenario.kind === "welcome") {
      const [task] = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM "crm_customer_tasks"
        WHERE "tenant_id"=${tenantId} AND "customer_id"=${customer.customerId} AND state='pending' LIMIT 1`;
      if (!contact && !task) add({ kind: "created", eventId: created!.eventId, at: created!.at });
    } else if (scenario.kind === "uncontacted" || scenario.kind === "dormant") {
      // 其他负责人活动商机只作为停发屏障，不返回其ID、阶段、标题或金额。
      const [conflict] = scenario.kind === "dormant" ? await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM "crm_opportunities"
        WHERE "tenant_id"=${tenantId} AND "customer_id"=${customer.customerId}
          AND COALESCE((value #>> '{status}'),'open')='open' LIMIT 1` : [];
      if (!conflict) add({ kind: "contact", baselineAt: customer.baselineAt, lastContact: contact });
    } else if (scenario.kind === "follow-up-due") {
      const rows = await tx.$queryRaw<Array<{ id: string; revision: number | bigint; dueAt: Date; value: unknown }>>`
        SELECT id,revision,"due_at" AS "dueAt",value FROM "crm_customer_tasks" WHERE "tenant_id"=${tenantId} AND "customer_id"=${customer.customerId}
          AND "assignee_id"=${ownerId} AND state='pending' AND "due_at"<=(CAST(${at} AS TIMESTAMPTZ) AT TIME ZONE 'UTC') ORDER BY "due_at",id LIMIT 101 FOR UPDATE`;
      if (rows.length > 100) throw new CrmError("state_conflict", "当前到期待办超过维护上限");
      for (const row of rows) {
        const task = CrmCustomerTaskSchema.parse(json(row.value));
        if (task.id !== row.id || task.revision !== Number(row.revision) || task.customerId !== customer.customerId || task.assigneeId !== ownerId
          || task.state !== "pending" || task.dueAt !== row.dueAt.toISOString()) throw new CrmError("state_conflict", "到期跟进的原待办修订不一致");
        if (!contact || contact.at <= task.updatedAt) add({ kind: "task", id: task.id, scheduleRevision: task.scheduleRevision ?? task.revision, at: task.dueAt });
      }
    } else if (scenario.kind === "opportunity-stalled" || scenario.kind === "post-win") {
      const rows = await tx.$queryRaw<Array<{ id: string; revision: number | bigint; status: string; value: unknown }>>`
        SELECT id,revision,COALESCE((value #>> '{status}'),'open') AS status,value
        FROM "crm_opportunities" WHERE "tenant_id"=${tenantId} AND "customer_id"=${customer.customerId} AND "owner_id"=${ownerId}
          AND COALESCE((value #>> '{status}'),'open')=${scenario.kind === "post-win" ? "won" : "open"}
        ORDER BY id LIMIT 101 FOR UPDATE`;
      if (rows.length > 100) throw new CrmError("state_conflict", "当前商机超过维护观察上限");
      for (const row of rows) {
        const { expectedAmount: _amount, probability: _probability, ...safe } = json(row.value), opportunity = card.parse(safe);
        if (opportunity.id !== row.id || opportunity.revision !== Number(row.revision) || opportunity.customerId !== customer.customerId
          || opportunity.ownerId !== ownerId || opportunity.status !== row.status) throw new CrmError("state_conflict", "维护商机的原主关联或修订不一致");
        if (scenario.kind === "opportunity-stalled") {
          if (opportunity.stageId === scenario.stageId && elapsed(at, opportunity.stageEnteredAt, scenario.days)
            && (!contact || contact.at <= opportunity.stageEnteredAt)) add({ kind: "stage", opportunityId: opportunity.id, stageId: opportunity.stageId,
              pipelineVersion: opportunity.pipelineVersion, at: opportunity.stageEnteredAt });
        } else {
          if (!opportunity.currentCloseId) throw new CrmError("state_conflict", "赢单缺少原关闭依据");
          const [closed] = await tx.$queryRaw<Array<{ value: unknown }>>`SELECT value FROM "crm_opportunity_close_results"
            WHERE "tenant_id"=${tenantId} AND "opportunity_id"=${opportunity.id} AND id=${opportunity.currentCloseId}
              AND (value #>> '{outcome}')='won'`;
          if (!closed) throw new CrmError("state_conflict", "原赢单快照不可核定");
          const { amount: _actual, expectedAmount: _expected, ...closeFields } = json(closed.value), close = CrmOpportunityCloseViewSchema.parse(closeFields);
          if (close.outcome !== "won" || close.id !== opportunity.currentCloseId || close.opportunityId !== opportunity.id || close.customerId !== customer.customerId)
            throw new CrmError("state_conflict", "赢单复访与原关闭快照关联不一致");
          if (elapsed(at, close.recordedAt, scenario.days) && (!contact || contact.at <= close.recordedAt))
            add({ kind: "win", opportunityId: opportunity.id, closeId: close.id, at: close.recordedAt });
        }
      }
    } else {
      for (const date of await repository.dueDates(customer.customerId)) {
        const expires = Date.parse(date.expiresAt);
        if (!date.revoked && expires - scenario.advanceDays * 86400000 <= at.getTime() && at.getTime() < expires)
          add({ kind: "renewal", id: date.id, revision: date.revision, at: date.expiresAt });
      }
    }
  }
  return matches;
}

/** 历史触发依据仍核当前来源对象；转交不能借旧触发记录继续读活动或商机。 */
export async function crmMaintenanceBasisReadable(tx: CoreHostSqlTransaction, tenantId: string, ownerId: string, customerId: string, basis: CrmMaintenanceBasis) {
  if (basis.kind === "contact") return crmSegmentContactBasisReadable(tx, tenantId, ownerId, customerId, basis.lastContact);
  if (basis.kind === "task") return Boolean((await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM "crm_customer_tasks"
    WHERE "tenant_id"=${tenantId} AND "customer_id"=${customerId} AND id=${basis.id} AND "assignee_id"=${ownerId}`).length);
  if (basis.kind === "stage" || basis.kind === "win") return Boolean((await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM "crm_opportunities"
    WHERE "tenant_id"=${tenantId} AND "customer_id"=${customerId} AND id=${basis.opportunityId} AND "owner_id"=${ownerId}`).length);
  if (basis.kind === "renewal") return Boolean((await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM "crm_maintenance_due_dates"
    WHERE "tenant_id"=${tenantId} AND "customer_id"=${customerId} AND id=${basis.id} AND "owner_id"=${ownerId}`).length);
  return true;
}
