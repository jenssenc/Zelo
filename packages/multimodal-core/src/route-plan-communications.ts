/** 线路方案实际采用事件参加者；只投影原计划关联与不可变采用版本，不建立第二套通知账。 */
import type { CoreEventEnvelope } from "@rental-os/core-contracts/events";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "./contracts";
import type { MultimodalAccess, MultimodalRepository } from "./service";
import { CommunicationEvent, type CommunicationAudience } from "./communications/contracts";
import { communicationEnvelope, communicationEventType } from "./communications/events";
import type { CommunicationContext } from "./communications/ports";
import type { RoutePlanServices } from "./optimization/route-plan-ports";
import type { MultimodalRoutePlanService } from "./optimization/route-plan-service";

type RoutePlanEvent = Parameters<NonNullable<RoutePlanServices["events"]>["appendIn"]>[1];
const denied = (): never => { throw new MultimodalError("denied", "当前原线路优化范围不能读取此业务消息"); };

export function routePlanCommunicationEvent(event: RoutePlanEvent): CommunicationEvent {
  if (event.type !== "route_plan_adopted" || event.link.state !== "adopted" || !event.link.result)
    throw new Error("线路采用通知须指向已确认的真实计划采用版本");
  return CommunicationEvent.parse({
    tenantId: event.tenantId,
    enterpriseId: event.enterpriseId,
    operationId: event.operationId,
    type: "route_plan_adopted",
    ...(event.link.projectId ? { projectId: event.link.projectId } : {}),
    requesterUserId: null,
    orderId: event.link.orderId,
    record: { kind: "route_plan", id: event.link.id, revision: event.link.revision, state: event.link.state },
    evidence: event.link.result.evidence,
    occurredAt: event.occurredAt
  });
}

async function source(store: MultimodalRepository, event: CoreEventEnvelope) {
  if (event.object.objectType !== "route-plan" || communicationEventType(event.type) !== "route_plan_adopted") return denied();
  const revision = Number(event.object.revision);
  if (!Number.isSafeInteger(revision) || revision < 1) return denied();
  const version = await store.routePlans.version(event.object.objectId, revision);
  const current = await store.routePlans.get(event.object.objectId);
  if (!version || !current || version.tenantId !== event.tenantId || current.tenantId !== event.tenantId
    || version.enterpriseId !== event.payload.enterpriseId || current.enterpriseId !== version.enterpriseId
    || version.orderId !== event.payload.orderId || (version.projectId ?? null) !== (event.payload.projectId ?? null)
    || version.state !== "adopted" || !version.result
    || event.payload.recordId !== version.id || event.payload.revision !== version.revision || event.payload.state !== version.state)
    return denied();
  return { version, current };
}

export function createRoutePlanCommunicationSource(routePlans: () => MultimodalRoutePlanService) {
  return async (context: CommunicationContext, event: CoreEventEnvelope) => {
    if (context.principal.audience !== "operator") denied();
    const current = { ...context, store: context.store as MultimodalRepository, access: context.access as MultimodalAccess };
    const { version } = await source(current.store, event);
    await routePlans().assertReadIn(current, version.enterpriseId, version.id);
  };
}

export function createRoutePlanEventSource<Tx>(input: { version: string; repository(tx: Tx, tenantId: string): MultimodalRepository }) {
  return {
    async confirm(tx: Tx, event: CoreEventEnvelope, reference: string) {
      const store = input.repository(tx, event.tenantId);
      const original = await store.routePlans.operation(reference);
      if (original.status !== "recorded" || original.receipt.action !== "adopt_route_plan")
        throw new Error("线路采用通知缺少原操作收据");
      const receipt = original.receipt;
      if (receipt.routePlanId !== event.object.objectId || receipt.revision !== Number(event.object.revision))
        throw new Error("线路采用通知与原操作版本不一致");
      const { version } = await source(store, event);
      const expected = communicationEnvelope(routePlanCommunicationEvent({
        type: "route_plan_adopted",
        tenantId: receipt.tenantId,
        enterpriseId: receipt.enterpriseId,
        operationId: receipt.operationId,
        link: version,
        occurredAt: version.result!.confirmedAt
      }), input.version);
      if (requestFingerprint(expected) !== requestFingerprint(event))
        throw new Error("线路采用通知与原确认事实不一致");
    },
    async recipients(tx: Tx, event: CoreEventEnvelope): Promise<Array<{ userId: string; audience: CommunicationAudience }>> {
      const store = input.repository(tx, event.tenantId);
      const { version } = await source(store, event);
      const members = await store.members(version.enterpriseId);
      return members
        .filter(member => member.active && ["administrator", "business", "dispatch", "operations"].includes(member.role))
        .map(member => ({ userId: member.userId, audience: "operator" as const }));
    }
  };
}
