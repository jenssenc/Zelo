/** 在宿主原事务内调用线索/联系点/待办和分配用例；只用当前操作者，不伪造目标销售会话。 */
import { HttpException } from "@nestjs/common";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { CrmError } from "./contracts";
import type { CrmLeadExecution } from "./lead-ports";
import { CrmLeadService } from "./lead-service";
import { CrmLeadContactPointService } from "./lead-contact-point-service";
import { createCrmLeadContactPointExecution } from "./lead-contact-point-postgres";
import { CrmLeadTaskService } from "./lead-task-service";
import type { CrmDuplicatePage, CrmDuplicateQuery } from "./duplicate-contracts";
import { CrmAcquisitionAdmissionOptionsSchema, CrmAcquisitionAdmissionResultSchema,
  type CrmAcquisitionAdmissionIntent, type CrmAcquisitionAdmissionResult } from "./acquisition-admission-contracts";
import type { CrmCustomerAccessCandidateQuerySchema, CrmCustomerAccessCandidatesSchema } from "./customer-access-contracts";
import type { z } from "zod";

export interface CrmAcquisitionLeadParticipant {
  options(principal: CorePrincipal): Promise<z.infer<typeof CrmAcquisitionAdmissionOptionsSchema>>;
  candidates(principal: CorePrincipal, query: z.infer<typeof CrmCustomerAccessCandidateQuerySchema>): Promise<z.infer<typeof CrmCustomerAccessCandidatesSchema>>;
  prepare(principal: CorePrincipal, intent: CrmAcquisitionAdmissionIntent): Promise<boolean>;
  duplicates(principal: CorePrincipal, query: CrmDuplicateQuery): Promise<CrmDuplicatePage>;
  suspect(query: CrmDuplicateQuery): Promise<boolean>;
  create(principal: CorePrincipal, candidateId: string, intent: CrmAcquisitionAdmissionIntent): Promise<CrmAcquisitionAdmissionResult>;
  revalidate(): Promise<void>;
}
const receiverUnavailable = (error: unknown) => error instanceof CrmError && ["denied", "not_found"].includes(error.code)
  || error instanceof HttpException && [403, 404].includes(error.getStatus());
export function createCrmAcquisitionLeadParticipant(input: { execution: CrmLeadExecution; clock: () => Date;
  duplicates: CrmAcquisitionLeadParticipant["duplicates"]; suspect: CrmAcquisitionLeadParticipant["suspect"];
  revalidate: CrmAcquisitionLeadParticipant["revalidate"] }): CrmAcquisitionLeadParticipant {
  const options = new CrmLeadService(input.execution, input.clock);
  return {
    async options(principal) { const value = await options.options(principal);
      return CrmAcquisitionAdmissionOptionsSchema.parse({ timeZone: value.timeZone, sources: value.sources, canAssign: value.assign }); },
    candidates(principal, query) { return input.execution.run({ principal, action: "assign", purpose: "business", taskDisposition: true }, unit => unit.candidates(query)); },
    async prepare(principal, intent) {
      await input.execution.run({ principal, action: "create", purpose: "business" }, async unit => {
        if (!await unit.sourceActive(intent.sourceId)) throw new CrmError("state_conflict", "请选择当前有效线索来源");
      });
      if (intent.verification.fields.email || intent.verification.fields.phone)
        await input.execution.run({ principal, action: "update", purpose: "business", contactPoint: { action: "create", wideDenial: false } }, async (_unit, access) => {
          if (!access.contactPointsAvailable) throw new CrmError("denied", "当前主体尚不能接纳线索联系方式");
        });
      await input.execution.run({ principal, action: "read", purpose: "business", task: { action: "create" } }, async (_unit, access) => {
        if (!access.leadTasksAvailable) throw new CrmError("denied", "当前主体尚不能接纳线索待办");
      });
      // 只将目标成员自己的拒绝转为待分配；操作者授权与原事务最终复验仍由执行器抛出。
      return input.execution.run({ principal, action: intent.ownerId === principal.subjectId ? "read" : "assign", purpose: "business" }, async unit => {
        try { await unit.member(intent.ownerId, true); return true; }
        catch (error) { if (receiverUnavailable(error)) return false; throw error; }
      });
    },
    duplicates: input.duplicates, suspect: input.suspect, revalidate: input.revalidate,
    async create(principal, candidateId, intent) {
      const id = (step: string) => { const value = requestFingerprint([principal.tenantId, principal.subjectId, candidateId, intent.operationId, "acquisition-admission", step]);
        return `${value.slice(0,8)}-${value.slice(8,12)}-${value.slice(12,16)}-${value.slice(16,20)}-${value.slice(20,32)}`; };
      const leads = new CrmLeadService(input.execution, input.clock, () => id("lead")), fields = intent.verification.fields;
      const lead = await leads.create(principal, { operationId: id("lead-create"), name: fields.name, kind: fields.kind,
        demand: fields.demand, sourceId: intent.sourceId, nextContactAt: intent.task.dueAt });
      const points: CrmAcquisitionAdmissionResult["points"] = [];
      for (const kind of ["email", "phone"] as const) if (fields[kind]) {
        const service = new CrmLeadContactPointService(createCrmLeadContactPointExecution(input.execution), input.clock, () => id(`point-${kind}`));
        const receipt = await service.create(principal, lead.leadId, { operationId: id(`point-${kind}-create`), kind, value: fields[kind],
          source: `CRM acquisition ${candidateId}; verified report ${intent.verification.reportId}` });
        points.push({ kind, receipt });
      }
      const tasks = new CrmLeadTaskService(input.execution, input.clock, () => id("task"));
      const task = await tasks.create(principal, lead.leadId, { ...intent.task, operationId: id("task-create") });
      const assignment = intent.ownerId === principal.subjectId ? undefined : await leads.assign(principal, lead.leadId, {
        operationId: id("lead-assign"), expectedRevision: lead.revision, ownerId: intent.ownerId, reason: intent.reason,
        taskPlan: [{ taskId: task.taskId, expectedRevision: task.revision, action: "transfer", reason: intent.reason }]
      });
      return CrmAcquisitionAdmissionResultSchema.parse({ ownerId: intent.ownerId, lead, points, task,
        ...(assignment ? { assignment } : {}), admittedAt: input.clock().toISOString() });
    }
  };
}
