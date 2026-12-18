/** 研究读取复用原主关联仓储及同事务权限。没有查询全库、读取联系点或模型/渠道调用的入口。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { PlatformCoreTransaction } from "@rental-os/platform-core-host";
import { CrmError } from "./contracts";
import { CrmAiResearchContextSchema, type CrmAiResearchToolCode,
  type CrmAiResearchContext } from "./ai-research-contracts";
import { prepareCrmAiResearchInput } from "./ai-research-input";
import type { CrmCustomerAccess, CrmCustomerExecutionRequest } from "./customer-ports";
import type { CrmLeadAccess, CrmLeadRequest } from "./lead-ports";
import { PostgresCrmRepository } from "./postgres";
import { PostgresCrmCustomerRepository } from "./customer-postgres";
import { PostgresCrmContactRepository } from "./contact-postgres";
import { lockCrmLeadParent } from "./lead-postgres";
import { readCrmManualActivityContext } from "./manual-activity-postgres";
import { readCrmCustomerTaskContext } from "./customer-task-postgres";
import { PostgresCrmLeadTasks } from "./lead-task-postgres";

type Lease = { revalidate(): Promise<void> };
export type CrmAiResearchReader<Tx extends PlatformCoreTransaction> = ReturnType<typeof createPostgresCrmAiResearch<Tx>>;
export function createPostgresCrmAiResearch<Tx extends PlatformCoreTransaction>(input: {
  authorizeAgent(tx: Tx, principal: CorePrincipal): Promise<Lease>;
  authorizeCustomer(tx: Tx, request: CrmCustomerExecutionRequest, resource: "customer" | "contact" | "activity" | "task"):
    Promise<CrmCustomerAccess & Lease>;
  authorizeLead(tx: Tx, request: CrmLeadRequest): Promise<CrmLeadAccess & Lease>;
  clock?: () => Date;
}) {
  const clock = input.clock ?? (() => new Date());
  const cannotWrite = async () => { throw new CrmError("denied", "CRM 研究工具不能写入业务事实"); };
  return Object.freeze({ async readOn(tx: Tx, principal: CorePrincipal, toolCode: CrmAiResearchToolCode,
    value: unknown): Promise<CrmAiResearchContext> {
    if (principal.audience !== "operator" || "$transaction" in tx)
      throw new CrmError("denied", "研究工具须在当前原主体的业务事务中读取");
    const prepared = prepareCrmAiResearchInput(toolCode, value), command = prepared.payload;
    const agent = await input.authorizeAgent(tx, principal), leases: Lease[] = [];
    const request: CrmCustomerExecutionRequest = { principal, action: "read", purpose: "business", mutation: false };
    const customerAccess = async (resource: "customer" | "contact" | "activity" | "task") => {
      const lease = await input.authorizeCustomer(tx, request, resource);
      if (lease.tenantId !== principal.tenantId || lease.userId !== principal.subjectId) throw new CrmError("denied", "研究主体不一致");
      leases.push(lease); return lease;
    };
    const leadAccess = async (request: CrmLeadRequest) => {
      const lease = await input.authorizeLead(tx, request);
      if (lease.tenantId !== principal.tenantId || lease.userId !== principal.subjectId) throw new CrmError("denied", "研究主体不一致");
      leases.push(lease); return lease;
    };
    const observedAt = clock().toISOString();
    const source = (objectType: string, objectId: string, revision: number, subject = { objectType, objectId }) => ({
      reference: { coreId: "crm", tenantId: principal.tenantId, objectType, objectId },
      // 联系人ID在企业关系内定位；来源键须同时包含主关联，不能凭同名Person或局部ID串读。
      subject: { coreId: "crm", tenantId: principal.tenantId, ...subject }, revision, observedAt });
    const selected = <T extends { id: string; revision: number }>(record: T | undefined, selection: { id: string; expectedRevision: number }): T => {
      if (!record || record.id !== selection.id) throw new CrmError("not_found", "选定研究资料已不可读取");
      if (record.revision !== selection.expectedRevision) throw new CrmError("revision_conflict", "选定研究资料已变化，请重新核定范围");
      return record;
    };
    let profile: CrmAiResearchContext["profile"], target: { objectType: "customer" | "lead"; objectId: string };
    const contacts: CrmAiResearchContext["contacts"] = [], activities: CrmAiResearchContext["activities"] = [],
      tasks: CrmAiResearchContext["tasks"] = [], leadTasks: CrmAiResearchContext["leadTasks"] = [];
    if ("customerId" in command) {
      await customerAccess("customer");
      await new PostgresCrmRepository(tx, principal.tenantId, cannotWrite).lockSettings();
      // 不跟随旧ID映射：转交、合并或归档后，旧计划/记忆须重新选择当前来源。
      const customer = selected(await new PostgresCrmCustomerRepository(tx, principal.tenantId, cannotWrite)
        .customer(command.customerId, principal.subjectId), { id: command.customerId, expectedRevision: command.expectedRevision });
      if (customer.archived || customer.tenantId !== principal.tenantId || customer.ownerId !== principal.subjectId)
        throw new CrmError("not_found", "当前客户不在本人可研究范围");
      const { name, kind, sourceId, lifecycle, region, industry, tags } = customer;
      profile = { kind: "customer", source: source("customer", customer.id, customer.revision),
        fields: { name, kind, sourceId, lifecycle, region, industry, tags } };
      target = { objectType: "customer", objectId: customer.id };
      if (command.contacts.length) {
        await customerAccess("contact");
        if (customer.kind !== "organization") throw new CrmError("state_conflict", "个人客户没有企业联系人关系");
        const repository = new PostgresCrmContactRepository(tx, principal.tenantId, cannotWrite);
        for (const selection of [...command.contacts].sort((a, b) => a.id.localeCompare(b.id))) {
          const record = selected((await repository.contact(customer.id, selection.id))?.relation, selection);
          if (record.endedAt) throw new CrmError("not_found", "联系人关系已结束");
          const { displayName, title, role } = record;
          contacts.push({ source: source("contact", record.id, record.revision, target), fields: { displayName, title, role } });
        }
      }
      if (command.tasks.length) {
        await customerAccess("task");
        for (const selection of [...command.tasks].sort((a, b) => a.id.localeCompare(b.id))) {
          const record = selected(await readCrmCustomerTaskContext(tx, principal.tenantId, customer.id, principal.subjectId, selection.id), selection);
          const { title, dueAt, state } = record;
          tasks.push({ source: source("customer-task", record.id, record.revision, target), fields: { title, dueAt, state } });
        }
      }
    } else {
      await leadAccess({ principal, action: "read", purpose: "business" });
      const lead = selected(await lockCrmLeadParent(tx, principal.tenantId, principal.subjectId, command.leadId, false, false),
        { id: command.leadId, expectedRevision: command.expectedRevision });
      const { name, kind, sourceId, state, demand, nextContactAt } = lead;
      profile = { kind: "lead", source: source("lead", lead.id, lead.revision), fields: { name, kind, sourceId, state, demand, nextContactAt } };
      target = { objectType: "lead", objectId: lead.id };
      if (command.tasks.length) {
        await leadAccess({ principal, action: "read", purpose: "business", task: { action: "read" } });
        const repository = new PostgresCrmLeadTasks(tx, principal.tenantId, lead.id, principal.subjectId, async () => lead, cannotWrite);
        for (const selection of [...command.tasks].sort((a, b) => a.id.localeCompare(b.id))) {
          const record = selected(await repository.read(selection.id), selection), { title, dueAt, state } = record;
          leadTasks.push({ source: source("lead-task", record.id, record.revision, target), fields: { title, dueAt, state } });
        }
      }
    }
    if (command.activities.length) {
      if (target.objectType === "customer") await customerAccess("activity");
      else await leadAccess({ principal, action: "read", purpose: "business", activity: { action: "read" } });
      for (const selection of [...command.activities].sort((a, b) => a.id.localeCompare(b.id))) {
        const record = selected(await readCrmManualActivityContext(tx, principal.tenantId, target, selection.id), selection);
        if (record.revoked) throw new CrmError("not_found", "活动已撤销，不能用作当前研究依据");
        const { kind, occurredAt, summary } = record;
        activities.push({ source: source("activity", record.id, record.revision, target), fields: { kind, occurredAt, summary } });
      }
    }
    const result = CrmAiResearchContextSchema.parse({ toolCode, toolVersion: prepared.toolVersion,
      dataTrust: "untrusted_business_data", profile, contacts, activities, tasks, leadTasks });
    for (const lease of leases) await lease.revalidate();
    await agent.revalidate();
    return result;
  } });
}
