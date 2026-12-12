/** 共同计划消息只投影原项目和准确计划版本；复用原事件、收件及当前领域权威，不复制项目账。 */
import type { CoreEventEnvelope } from "@rental-os/core-contracts/events";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "./contracts";
import type { MultimodalAccess, MultimodalRepository } from "./service";
import { CommunicationEvent, type CommunicationAudience } from "./communications/contracts";
import { communicationEnvelope, communicationEventType } from "./communications/events";
import type { CommunicationContext } from "./communications/ports";
import type { ProjectPlansDependencies } from "./transport-plans/project-ports";
import type { MultimodalProjectPlansService } from "./transport-plans/project-service";
import type { MultimodalOrdersService } from "./orders/service";
type ProjectEvent = Parameters<ProjectPlansDependencies["events"]["appendIn"]>[1];
function denied(): never { throw new MultimodalError("denied", "当前原项目关系不能读取此业务消息"); }
export function projectCommunicationEvent(event: ProjectEvent): CommunicationEvent {
  if (event.record.kind !== "plan") throw new Error("项目通知须指向原共同计划");
  return CommunicationEvent.parse({ ...event, requesterUserId: null, record: { ...event.record, kind: "project_plan" } });
}
async function source(store: MultimodalRepository, event: CoreEventEnvelope) {
  if (event.object.objectType !== "project-plan" || communicationEventType(event.type) !== "project_plan_confirmed") denied();
  const revision = Number(event.object.revision);
  if (!Number.isSafeInteger(revision) || revision < 1) denied();
  const version = await store.transportPlans.projects.version("plan", event.object.objectId, revision),
    current = await store.transportPlans.projects.get("plan", event.object.objectId);
  if (!version || !current || version.tenantId !== event.tenantId || current.tenantId !== event.tenantId
    || version.projectId !== event.payload.projectId || current.projectId !== version.projectId || version.state !== "confirmed"
    || event.payload.recordId !== version.id || event.payload.revision !== version.revision || event.payload.state !== version.state) denied();
  const project = await store.orders.project(version.projectId);
  if (!project || project.tenantId !== event.tenantId) denied();
  return { version, current, project };
}
export function createProjectCommunicationSource(plans: () => MultimodalProjectPlansService, orders: () => MultimodalOrdersService) {
  return async (context: CommunicationContext, event: CoreEventEnvelope) => {
    const current = { ...context, store: context.store as MultimodalRepository, access: context.access as MultimodalAccess };
    const value = await source(current.store, event);
    if (current.principal.audience === "client") {
      const demand = await current.store.orders.get("demand", value.project.demandId);
      if (!demand || demand.requesterUserId !== value.project.requesterUserId) denied();
      await orders().assertReadIn(current, { kind: "demand", value: demand }, "customer"); return;
    }
    if (current.principal.audience !== "operator") denied();
    const workflow = plans().workflow;
    workflow.original.context(current.principal, current);
    const enterprises = new Set(value.version.approvals.map(approval => approval.enterpriseId));
    if (value.project.coordinator) enterprises.add(value.project.coordinator.enterpriseId);
    for (const enterpriseId of enterprises) {
      try {
        await workflow.original.enterprise(current, enterpriseId, "plans:read");
        await workflow.authority(current, enterpriseId, value.project.id, false, true); return;
      } catch (error) {
        if (!(error instanceof MultimodalError && ["denied", "not_found"].includes(error.code))) throw error;
      }
    }
    denied();
  };
}
export function createProjectEventSource<Tx>(input: { version: string; repository(tx: Tx, tenantId: string): MultimodalRepository }) {
  return {
    async confirm(tx: Tx, event: CoreEventEnvelope, reference: string) {
      const store = input.repository(tx, event.tenantId), original = await store.transportPlans.projects.operation(reference);
      if (original.status !== "recorded" || original.receipt.action !== "confirm_project_plan") throw new Error("项目通知缺少原确认收据");
      const receipt = original.receipt, record = receipt.records.find(item => item.kind === "plan" && item.id === event.object.objectId);
      if (!record || record.state !== "confirmed") throw new Error("项目通知缺少准确计划结果");
      const { version } = await source(store, event);
      if (version.projectId !== receipt.projectId || version.revision !== record.revision) throw new Error("项目通知与原操作版本不一致");
      const expected = communicationEnvelope(projectCommunicationEvent({ tenantId: receipt.tenantId, projectId: receipt.projectId,
        enterpriseId: receipt.enterpriseId, operationId: receipt.operationId, type: "project_plan_confirmed", record,
        occurredAt: version.updatedAt, evidence: "原项目计划确认及准确版本" }), input.version);
      if (requestFingerprint(expected) !== requestFingerprint(event)) throw new Error("项目通知与原确认事实不一致");
    },
    async recipients(tx: Tx, event: CoreEventEnvelope): Promise<Array<{ userId: string; audience: CommunicationAudience }>> {
      const store = input.repository(tx, event.tenantId), { version, project } = await source(store, event);
      const candidates: Array<{ userId: string; audience: CommunicationAudience }> = [
        { userId: project.requesterUserId, audience: "client" }, { userId: version.createdBy, audience: "operator" }
      ];
      // 只枚举该已确认版本的真实卖方；原消息入口逐人复核当前角色、合同或协调关系。
      for (const enterpriseId of new Set(version.approvals.map(approval => approval.enterpriseId)))
        for (const member of await store.members(enterpriseId)) if (member.active && ["administrator", "business", "dispatch", "operations"].includes(member.role))
          candidates.push({ userId: member.userId, audience: "operator" });
      return [...new Map(candidates.map(value => [JSON.stringify([value.userId, value.audience]), value])).values()];
    }
  };
}
