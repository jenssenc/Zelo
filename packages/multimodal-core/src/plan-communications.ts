/** 计划与双边委托的消息参加者；重建原收据的准确版本，收件和读取沿原计划权威，不输出客户或整单金额。 */
import type { CoreEventEnvelope } from "@rental-os/core-contracts/events";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "./contracts";
import type { MultimodalAccess, MultimodalRepository } from "./service";
import { CommunicationEvent, type CommunicationAudience } from "./communications/contracts";
import { communicationEnvelope, communicationEventType } from "./communications/events";
import type { CommunicationContext } from "./communications/ports";
import { PlanRecordSchema } from "./transport-plans/contracts";
import type { PlansContext } from "./transport-plans/ports";
import type { MultimodalTransportPlansService } from "./transport-plans/service";
const denied = (): never => { throw new MultimodalError("denied", "当前原运输关系不能读取此业务消息"); };
async function currentRecord(store: MultimodalRepository, event: CoreEventEnvelope) {
  const kind = event.object.objectType;
  if (kind !== "plan" && kind !== "reverse-plan" && kind !== "commission") throw new Error("计划消息缺少登记对象类型");
  const recordKind = kind === "reverse-plan" ? "reverse_plan" : kind;
  const value = await store.transportPlans.get(recordKind, event.object.objectId);
  if (!value || value.tenantId !== event.tenantId || value.enterpriseId !== event.payload.enterpriseId || value.orderId !== event.payload.orderId) denied();
  return PlanRecordSchema.parse({ kind: recordKind, value });
}
export function createPlanCommunicationSource(service: () => MultimodalTransportPlansService) {
  return async (context: CommunicationContext, event: CoreEventEnvelope) => {
    if (context.principal.audience !== "operator") denied();
    const current: PlansContext = { ...context, store: context.store as MultimodalRepository, access: context.access as MultimodalAccess };
    const record = await currentRecord(current.store as MultimodalRepository, event);
    try { await service().assertReadIn(current, record, record.value.enterpriseId, "owner"); return; }
    catch (error) { if (!(error instanceof MultimodalError && ["denied", "not_found"].includes(error.code))) throw error; }
    if (record.kind !== "commission" || !record.value.supplierEnterpriseId || record.value.supplierEnterpriseId !== event.payload.supplierEnterpriseId) denied();
    await service().assertReadIn(current, record, record.kind === "commission" ? record.value.supplierEnterpriseId! : "", "supplier");
  };
}
export function createPlanEventSource<Tx>(input: { version: string; repository(tx: Tx, tenantId: string): MultimodalRepository }) {
  const types: Record<string, CommunicationEvent["type"]> = { confirm_plan: "plan_confirmed", confirm_reverse_plan: "reverse_plan_confirmed", issue_commission: "commission_issued",
    respond_commission: "commission_responded", cancel_commission: "commission_cancel_requested" };
  return {
    async confirm(tx: Tx, event: CoreEventEnvelope, reference: string) {
      const store = input.repository(tx, event.tenantId), original = await store.transportPlans.operation(reference);
      if (original.status !== "recorded") throw new Error("计划消息缺少原操作收据");
      const receipt = original.receipt, record = receipt.records[0], type = types[receipt.action];
      if (!type || communicationEventType(event.type) !== type || record.kind !== "plan" && record.kind !== "reverse_plan" && record.kind !== "commission") throw new Error("计划消息与原动作类型不符");
      const value = await store.transportPlans.version(record.kind, record.id, record.revision);
      if (!value || value.tenantId !== receipt.tenantId || value.orderId !== receipt.orderId || value.state !== record.state) throw new Error("计划消息缺少准确业务版本");
      if (record.kind === "reverse_plan") {
        const reverse = PlanRecordSchema.parse({ kind: record.kind, value });
        if (reverse.kind !== "reverse_plan" || receipt.action !== "confirm_reverse_plan" || receipt.operationId !== reference || receipt.tenantId !== event.tenantId
          || reverse.value.id !== record.id || reverse.value.revision !== record.revision || reverse.value.state !== "confirmed"
          || reverse.value.enterpriseId !== receipt.enterpriseId || reverse.value.confirmedOperationId !== reference
          || reverse.value.confirmedBy !== receipt.actorId || reverse.value.updatedBy !== receipt.actorId || !reverse.value.confirmedAt
          || reverse.value.source.tenantId !== receipt.tenantId || reverse.value.source.enterpriseId !== receipt.enterpriseId || reverse.value.source.orderId !== receipt.orderId)
          throw new Error("逆向计划通知缺少原确认操作、主体或准确接回来源");
      }
      const supplierEnterpriseId = "supplierEnterpriseId" in value ? value.supplierEnterpriseId : null;
      const envelope = communicationEnvelope(CommunicationEvent.parse({ tenantId: receipt.tenantId, enterpriseId: value.enterpriseId, actorEnterpriseId: receipt.enterpriseId,
        supplierEnterpriseId, orderId: receipt.orderId, requesterUserId: null, operationId: reference, type, record,
        evidence: "原运输操作及准确版本", occurredAt: value.updatedAt }), input.version);
      if (requestFingerprint(envelope) !== requestFingerprint(event)) throw new Error("计划消息与原收据或准确版本不一致");
    },
    async recipients(tx: Tx, event: CoreEventEnvelope): Promise<Array<{ userId: string; audience: CommunicationAudience }>> {
      const store = input.repository(tx, event.tenantId), record = await currentRecord(store, event), enterprises = new Set([record.value.enterpriseId]);
      if (record.kind === "commission" && record.value.issuedAt && record.value.supplierEnterpriseId && record.value.supplierEnterpriseId === event.payload.supplierEnterpriseId)
        enterprises.add(record.value.supplierEnterpriseId);
      const candidates: Array<{ userId: string; audience: CommunicationAudience }> = [];
      for (const enterpriseId of enterprises) for (const member of await store.members(enterpriseId))
        if (member.active && ["administrator", "business", "dispatch", "operations"].includes(member.role)) candidates.push({ userId: member.userId, audience: "operator" });
      return [...new Map(candidates.map(value => [value.userId, value])).values()];
    }
  };
}
