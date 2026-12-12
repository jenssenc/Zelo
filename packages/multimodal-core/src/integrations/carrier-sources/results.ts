/** 原结果只读唯一operations及准确历史版本；确认一次动作已提交不等于整个运输/支付完成。 */
import { serviceClock } from "@rental-os/platform-server/service-identities";
import { OrdersReceiptSchema } from "../../orders/contracts";
import { CarrierBusinessOutcome, type CarrierConnection } from "../carriers/contracts";
import type { CarrierContext, CarrierManagementContext, StoredCarrierReceipt } from "../carriers/ports";
import { fail, unavailable } from "../carriers/rules";
import type { CarrierIdentitySource } from "./identity";
import { assertConnectionScope, type CarrierObjectSource } from "./objects";
import { carrierRepositoriesIn, type CarrierSourceNative, type CarrierSourceOptions } from "./ports";

export function createCarrierResultSource<Native extends CarrierSourceNative>(options: CarrierSourceOptions<Native>, identity: CarrierIdentitySource<Native>, objects: CarrierObjectSource<Native>) {
  const ordersIn = async (context: CarrierContext<Native>, connection: CarrierConnection, operationId: string, anchorId?: string) => {
    const source = await carrierRepositoriesIn(options, context), saved = await source.orders.operation(operationId);
    if (saved.status !== "recorded") return unavailable("此原操作的订单领域收据");
    const { actorId: _actor, fingerprint: _fingerprint, ...publicReceipt } = saved.receipt;
    const receipt = OrdersReceiptSchema.parse(publicReceipt);
    if (receipt.operationId !== operationId || receipt.tenantId !== context.tenantId || receipt.enterpriseId !== connection.enterpriseId) return fail("denied", "原办理收据不属于本连接企业");
    // 本组只释放拥有真实本方合同的合同签署/服务办理；公共需求和报价受理仍需各自原读参加者。
    if (!["register_signature", "submit_delivery", "confirm_delivery"].includes(receipt.action)) return unavailable("此原动作的受控结果投影");
    const contractIds = new Set<string>(), references: { type: string; id: string; revision: number; state: string }[] = [], times: string[] = [];
    for (const reference of receipt.records) {
      if (reference.kind !== "order" && reference.kind !== "delivery") return unavailable("此收据包含尚未放行的领域对象");
      const current = await source.orders.get(reference.kind, reference.id), historical = await source.orders.version(reference.kind, reference.id, reference.revision);
      if (!current || !historical || historical.tenantId !== context.tenantId || current.tenantId !== context.tenantId || current.id !== reference.id
        || historical.id !== reference.id || historical.revision !== reference.revision || current.revision < reference.revision || historical.state !== reference.state
        || current.enterpriseId !== connection.enterpriseId || historical.enterpriseId !== connection.enterpriseId) return fail("denied", "原办理记录或历史版本不符");
      const contractId = reference.kind === "order" ? reference.id : "orderId" in current ? current.orderId : null;
      if (!contractId || "orderId" in historical && historical.orderId !== contractId) return fail("state_conflict", "原服务履行合同关联已变化");
      const facts = await objects.orderIn(context, connection.enterpriseId, contractId);
      if (facts.order.customerUserId !== receipt.requesterUserId || current.customerId !== facts.order.customerId || historical.customerId !== facts.order.customerId)
        return fail("denied", "原收据客户及合同不一致");
      assertConnectionScope(connection, facts.scope); contractIds.add(contractId);
      references.push({ type: reference.kind, id: reference.id, revision: reference.revision, state: reference.state }); times.push(historical.updatedAt);
    }
    if (contractIds.size !== 1 || anchorId && !contractIds.has(anchorId) || !times.length || (receipt.projects?.length ?? 0) > 0)
      return fail("denied", "原结果必须属于准确的本方单合同办理");
    const at = times.slice().sort().at(-1)!;
    if (!Number.isFinite(Date.parse(at)) || Date.parse(at) > (await serviceClock(context.native)).getTime()) return fail("state_conflict", "原结果时间无效");
    return { receipt, stored: saved.receipt, contractId: [...contractIds][0], at, references };
  };
  return { ordersIn,
    async readBusinessResultIn(context: CarrierManagementContext<Native>, receipt: StoredCarrierReceipt): Promise<CarrierBusinessOutcome> {
      if (context.principal.audience !== "operator" || context.principal.tenantId !== context.tenantId || context.principal.subjectId !== context.access.userId)
        return fail("denied", "须沿当前普通管理身份读取原结果");
      await identity.memberIn(context, receipt.enterpriseId, context.access.userId, "orders:read");
      const saved = await context.store.carriers.operation(receipt.operationId), current = await context.store.carriers.connection(receipt.connectionId), original = await context.store.carriers.version(receipt.connectionId, receipt.connectionRevision);
      if (saved.status !== "recorded" || saved.receipt.digest !== receipt.digest || saved.receipt.record.id !== receipt.record.id || !current || !original
        || receipt.tenantId !== context.tenantId || current.enterpriseId !== receipt.enterpriseId || original.enterpriseId !== receipt.enterpriseId
        || receipt.actor.kind !== "service" || receipt.action !== "carrier_command" || original.serviceIdentityId !== receipt.actor.id) return fail("denied", "原交换收据和原连接版本不一致");
      const inbox = await context.store.carriers.inboxKey(receipt.connectionId, receipt.operationId, receipt.externalRequestId!);
      if (inbox.length !== 1 || inbox[0].id !== receipt.record.id || inbox[0].digest !== receipt.digest || inbox[0].connectionRevision !== original.revision
        || inbox[0].enterpriseId !== receipt.enterpriseId || inbox[0].tenantId !== context.tenantId) return fail("state_conflict", "原收件依据缺失或冲突");
      if (inbox[0].disposition !== "applied") {
        if (receipt.business?.state !== "needs_review" || receipt.business.records.length || receipt.business.originalReference || receipt.business.fields.length)
          return fail("state_conflict", "待核收件不能伪称业务完成");
        return CarrierBusinessOutcome.parse(receipt.business);
      }
      const facts = await ordersIn(context, original, receipt.operationId), originalFields = original.capabilities.find(cap => cap.operation === inbox[0].capability.id && cap.version === inbox[0].capability.version)?.fields,
        currentFields = current.capabilities.find(cap => cap.operation === inbox[0].capability.id && cap.version === inbox[0].capability.version)?.fields;
      if (facts.stored.actorId !== receipt.actor.id || !originalFields?.includes("result") || !currentFields?.includes("result")) return fail("denied", "当前连接未保留原结果字段或原服务主体不符");
      for (const connection of [original, current]) if (connection.historyFrom && Date.parse(facts.at) < Date.parse(connection.historyFrom)) return fail("denied", "原结果早于当前获准历史范围");
      assertConnectionScope(current, (await objects.orderIn(context, receipt.enterpriseId, facts.contractId)).scope);
      return CarrierBusinessOutcome.parse({ state: "completed", originalOperationId: receipt.operationId, originalReference: { type: "order", id: facts.contractId },
        records: facts.references, acceptedAt: facts.at, completedAt: facts.at, code: null, fields: ["result"], next: "none" });
    }
  };
}
export type CarrierResultSource<Native extends CarrierSourceNative> = ReturnType<typeof createCarrierResultSource<Native>>;
