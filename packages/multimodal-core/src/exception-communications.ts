/** MM09原收据/历史版本确认消息；当前人类读权与收件候选沿原合同及成员，不发正文、指纹或另建队列。 */
import { CoreEventEnvelopeSchema, type CoreEventEnvelope } from "@rental-os/core-contracts/events";
import { createHash } from "node:crypto";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "./contracts";
import { Id, PlatformId } from "./enterprise-contracts";
import { CommunicationEvent, ExceptionCommunicationEventType, ExceptionCommunicationRecordKind, type CommunicationAudience } from "./communications/contracts";
import { communicationEnvelope, communicationEvents, communicationEventType } from "./communications/events";
import type { CommunicationContext } from "./communications/ports";
import { DecideDisposition, DispositionSchema, ExceptionRecordSchema, ExceptionsReceiptSchema, type Disposition, type ExceptionRecord, type ExceptionsReceipt } from "./exceptions/contracts";
import { ConfirmReverseReturn, RecordReverseReturnHandover } from "./exceptions/reverse-return-contracts";
import { assertReverseCustodyReceiptIn } from "./exceptions/reverse-custody-facts";
import type { ExceptionEvent, ExceptionsAccess, ExceptionsContext, ExceptionsStore, StoredExceptionsReceipt } from "./exceptions/ports";
import type { MultimodalExceptionsService } from "./exceptions/service";

const recordKinds = { exception_delivery: "delivery", exception_incident: "incident", exception_disposition: "disposition",
  exception_change_request: "change_request", exception_policy: "policy", exception_claim: "claim", exception_emergency: "emergency" } as const satisfies Record<ExceptionCommunicationRecordKind, ExceptionEvent["record"]["kind"]>;
const denied = (): never => { throw new MultimodalError("denied", "当前原签收或异常关系不能读取此业务消息"); };
export function isExceptionEventKind(kind: string) { return ExceptionCommunicationRecordKind.safeParse(kind.replaceAll("-", "_")).success; }
function domainKind(kind: string) { return recordKinds[ExceptionCommunicationRecordKind.parse(kind.replaceAll("-", "_"))]; }
function kindForType(type: ExceptionEvent["type"]) { return domainKind(communicationEvents[ExceptionCommunicationEventType.parse(type)].kind); }

/** 原事件只携带来源已给出的主体/引用；operator不从actor或订单猜出，纸签状态不改成最终签收。 */
export function exceptionCommunicationEvent(input: ExceptionEvent): CommunicationEvent {
  const type = ExceptionCommunicationEventType.parse(input.type);
  if (input.record.kind !== kindForType(type)) throw new Error("签收异常事件与原对象类型不符");
  return CommunicationEvent.parse({ tenantId: input.tenantId, enterpriseId: input.enterpriseId, actorEnterpriseId: input.actorEnterpriseId,
    requesterUserId: input.requesterUserId, orderId: input.orderId, ...(input.projectId === undefined ? {} : { projectId: input.projectId }),
    operationId: input.operationId, type, record: { ...input.record, kind: communicationEvents[type].kind },
    evidence: "原签收异常操作及准确版本", occurredAt: input.occurredAt });
}
function checkedStore(store: ExceptionsStore) {
  if (!store?.exceptions || typeof store.exceptions.get !== "function" || typeof store.exceptions.version !== "function"
    || typeof store.exceptions.operation !== "function" || !store.orders || !store.waybills || typeof store.members !== "function")
    throw new Error("原签收异常消息的同Native仓储接点未安装");
  return store;
}
async function currentRecord(store: ExceptionsStore, input: CoreEventEnvelope): Promise<ExceptionRecord> {
  const event = CoreEventEnvelopeSchema.parse(input), type = communicationEventType(event.type);
  if (!isExceptionEventKind(event.object.objectType) || !type || !ExceptionCommunicationEventType.safeParse(type).success
    || communicationEvents[type].kind.replaceAll("_", "-") !== event.object.objectType || event.version !== 1 || event.coreId !== "multimodal"
    || event.object.coreId !== "multimodal" || event.object.tenantId !== event.tenantId
    || event.payload.recordId !== event.object.objectId || String(event.payload.revision) !== event.object.revision) return denied();
  const kind = domainKind(event.object.objectType), value = await checkedStore(store).exceptions.get(kind, event.object.objectId);
  if (!value) return denied();
  const record = ExceptionRecordSchema.parse({ kind, value });
  if (record.value.id !== event.object.objectId || record.value.tenantId !== event.tenantId || record.value.enterpriseId !== event.payload.enterpriseId
    || record.value.orderId !== event.payload.orderId || record.value.customerUserId !== event.payload.requesterUserId
    || (record.value.projectId ?? null) !== event.payload.projectId) return denied();
  return record;
}
function currentContext(context: CommunicationContext): ExceptionsContext {
  // 仅改变原仓储/访问对象的窄视图；主体及Native仍由原宿主供给，字段缺失拒绝，不填默认权限。
  const store = checkedStore(context.store as CommunicationContext["store"] & ExceptionsStore), access = context.access as CommunicationContext["access"] & ExceptionsAccess;
  if (context.principal.tenantId !== access.tenantId || context.principal.subjectId !== access.userId
    || !["operator", "client"].includes(context.principal.audience) || !Array.isArray(access.orderPermissions)
    || !Array.isArray(access.exceptionPermissions)) return denied();
  return { store, access, principal: context.principal };
}
export function createExceptionCommunicationSource(service: () => MultimodalExceptionsService) {
  return async (context: CommunicationContext, event: CoreEventEnvelope) => {
    const originalStore = context.store, originalAccess = context.access;
    const current = currentContext(context), { principal, access, store } = current, original = service();
    if (event.tenantId !== access.tenantId) return denied();
    const record = await currentRecord(store, event);
    const assertCurrent = () => {
      if (context.principal !== principal || context.access !== originalAccess || context.store !== originalStore || current.access !== access || current.store !== store || service() !== original
        || principal.tenantId !== event.tenantId || access.tenantId !== event.tenantId || principal.subjectId !== access.userId) denied();
    };
    assertCurrent();
    if (principal.audience === "client") { await original.assertReadIn(current, record); assertCurrent(); return; }
    for (const enterpriseId of new Set([record.value.enterpriseId, record.value.operatorEnterpriseId])) {
      try { await original.assertReadIn(current, record, enterpriseId); assertCurrent(); return; }
      catch (error) { if (!(error instanceof MultimodalError && ["denied", "not_found"].includes(error.code))) throw error; }
    }
    denied();
  };
}
const actionTypes: Partial<Record<ExceptionsReceipt["action"], ExceptionEvent["type"]>> = {
  offer_delivery: "delivery_offered", record_delivery_proxy: "delivery_proxy_recorded", confirm_delivery: "delivery_confirmed", cancel_delivery: "delivery_cancelled",
  report_incident: "incident_reported", submit_incident_draft: "incident_reported", resolve_incident: "incident_resolved",
  propose_disposition: "disposition_proposed", withdraw_disposition: "disposition_withdrawn", decide_disposition: "disposition_decided",
  execute_disposition: "disposition_executed", confirm_origin_return: "disposition_executed",
  handover_reverse_return: "reverse_return_handed_over", confirm_reverse_return: "disposition_executed",
  submit_change_request: "change_submitted", withdraw_change_request: "change_withdrawn", respond_change_request: "change_responded",
  respond_reverse_custody: "change_responded",
  offer_change_agreement: "change_agreement_offered", decide_change_agreement: "change_agreement_decided",
  apply_change_contract: "change_contract_applied", apply_change_commissions: "change_commissions_applied",
  verify_policy: "policy_documented", cancel_policy: "policy_cancelled", submit_claim: "claim_submitted", offer_claim: "claim_offered", decide_claim: "claim_decided",
  withdraw_claim: "claim_closed", reject_claim: "claim_closed", record_emergency: "emergency_recorded", decide_emergency: "emergency_decided", close_emergency: "emergency_closed"
};
const states: Record<ExceptionEvent["type"], readonly string[]> = {
  delivery_offered: ["offered"], delivery_proxy_recorded: ["proxy_pending_verify"], delivery_proxy_disputed: ["proxy_disputed"], delivery_confirmed: ["confirmed"], delivery_cancelled: ["cancelled"],
  incident_reported: ["open"], incident_resolved: ["resolved"], disposition_proposed: ["proposed"], disposition_withdrawn: ["withdrawn"], disposition_decided: ["accepted", "rejected"],
  reverse_return_handed_over: ["accepted"], disposition_executed: ["executed"],
  change_submitted: ["submitted"], change_withdrawn: ["withdrawn"], change_responded: ["reviewing", "rejected"], change_agreement_offered: ["agreement_offered"],
  change_agreement_decided: ["agreement_accepted", "rejected"], change_contract_applied: ["agreement_accepted"], change_commissions_applied: ["agreement_accepted"],
  policy_documented: ["documented"], policy_cancelled: ["cancelled"], claim_submitted: ["submitted"], claim_offered: ["offered"], claim_decided: ["confirmed", "rejected"], claim_closed: ["withdrawn", "rejected"],
  emergency_recorded: ["pending_confirmation"], emergency_decided: ["confirmed", "disputed"], emergency_closed: ["closed"]
};
function receiptType(receipt: StoredExceptionsReceipt, record: ExceptionRecord): ExceptionEvent["type"] {
  const type = receipt.action === "verify_delivery_proxy" && record.kind === "delivery"
    ? record.value.state === "confirmed" ? "delivery_confirmed" : record.value.state === "proxy_disputed" ? "delivery_proxy_disputed" : undefined
    : actionTypes[receipt.action];
  const stateMatches = receipt.action === "respond_reverse_custody"
    ? record.kind === "change_request" && record.value.state === "agreement_accepted"
    : type !== undefined && states[type].includes(record.value.state);
  if (!type || kindForType(type) !== record.kind || !stateMatches) throw new Error("异常通知的原动作、对象或状态不符");
  if (record.kind === "delivery") {
    const value = record.value;
    if (["delivery_offered", "delivery_proxy_recorded", "delivery_proxy_disputed", "delivery_cancelled"].includes(type)
      && (value.signature || value.movementId || value.actual.length || value.deliveredPositionIds.length || value.incidentIds.length))
      throw new Error("原未确认或纸签待核记录不能包含最终交付结果");
    if (type === "delivery_proxy_recorded" && (!value.proxy || value.proxy.recordedOperationId !== receipt.operationId
      || value.proxy.recordedBy !== receipt.actorId || value.proxy.recordedEnterpriseId !== receipt.actorEnterpriseId || value.proxy.verification))
      throw new Error("纸签代录原号或录入主体不符");
    if (receipt.action === "verify_delivery_proxy") {
      const verification = value.proxy?.verification;
      if (!verification || verification.by !== receipt.actorId || verification.enterpriseId !== receipt.actorEnterpriseId
        || verification.decision !== (type === "delivery_confirmed" ? "verify" : "dispute") || verification.sourceRevision + 1 !== value.revision
        || (receipt.actorEnterpriseId === null ? verification.method !== "customer_platform" : verification.method !== "upstream_enterprise"))
        throw new Error("纸签核验的原主体、来源版本或决定不符");
      if (type === "delivery_confirmed" && (!verification.document || !value.signature || value.signature.method !== "external_receipt"
        || verification.authorityId !== value.signature.authorityId || verification.authorityRevision !== value.signature.authorityRevision))
        throw new Error("最终纸签确认缺少原文件及准确收货授权");
    }
    if (receipt.action === "confirm_delivery" && (receipt.actorEnterpriseId !== null || value.signature?.method !== "customer_platform"
      || value.signature.signerUserId !== receipt.actorId)) throw new Error("平台签收须来自原本人签署");
  }
  if (record.kind === "change_request" && type === "change_withdrawn" && !record.value.submittedAt)
    throw new Error("未提交草稿没有对外变更撤回事件");
  if (record.kind === "disposition" && type === "disposition_executed" && record.value.reverseReturnHandover
    && receipt.action !== "confirm_reverse_return") throw new Error("原逆向交出只有货主最终实收确认才能登记退回完成");
  if (["claim", "emergency"].includes(record.kind) && (!receipt.incidentId || !("incidentId" in record.value) || receipt.incidentId !== record.value.incidentId))
    throw new Error("原索赔或保全收据的异常来源不符");
  return type;
}
async function originalReceipt(store: ExceptionsStore, operationId: string): Promise<StoredExceptionsReceipt> {
  const original = await store.exceptions.operation(Id.parse(operationId));
  if (original.status !== "recorded") throw new Error("签收异常通知缺少原独立操作收据");
  const { actorId, fingerprint, ...body } = original.receipt, receipt = ExceptionsReceiptSchema.parse(body);
  PlatformId.parse(actorId);
  if (receipt.operationId !== operationId || !/^[a-f0-9]{64}$/.test(fingerprint)) throw new Error("原异常操作号或指纹不符");
  return { ...receipt, actorId, fingerprint };
}
const reverseReturnBasis = DispositionSchema.omit({ state: true, revision: true, updatedBy: true, updatedAt: true,
  occurredAt: true, movementId: true, targetPositionIds: true, executionEvidence: true, counterpartyReceipt: true,
  resultWaybill: true, reverseReturnHandover: true, reverseReturnConfirmation: true }).strip();
/** 只核原接受、交出、实收的历史引用和署名；数量计算仍归原异常/货物参加者，不构造身份或另开事务。 */
async function assertReverseReturnEventIn(store: ExceptionsStore, receipt: StoredExceptionsReceipt, record: ExceptionRecord) {
  if (receipt.action !== "handover_reverse_return" && receipt.action !== "confirm_reverse_return") return;
  if (record.kind !== "disposition" || receipt.records.length !== 1) throw new Error("退回消息须有唯一原处置版本");
  const value = record.value, handover = value.reverseReturnHandover;
  if (value.kind !== "confirmed_return" || !handover || !value.reversePlanId || !value.reverseWaybillId || !value.reversePickupDispositionId
    || handover.operationId !== handover.actual.operationId || handover.waybill.id !== value.reverseWaybillId || handover.userId === value.customerUserId)
    throw new Error("退回消息缺少原逆向来源或独立交出主体");
  const command = RecordReverseReturnHandover.parse(handover.actual),
    acceptedInput = await store.exceptions.version("disposition", value.id, command.expectedRevision),
    handedOverInput = await store.exceptions.version("disposition", value.id, command.expectedRevision + 1),
    bill = await store.waybills.version("waybill", handover.waybill.id, handover.waybill.revision);
  if (!acceptedInput || !handedOverInput) throw new Error("退回消息缺少原接受和交出历史");
  const accepted = DispositionSchema.parse(acceptedInput), handedOver = DispositionSchema.parse(handedOverInput), decision = accepted.customerDecision,
    basis = (input: Disposition) => requestFingerprint(reverseReturnBasis.parse(input));
  if (accepted.id !== value.id || accepted.revision !== command.expectedRevision || accepted.kind !== "confirmed_return" || accepted.state !== "accepted"
    || accepted.reverseReturnHandover || accepted.reverseReturnConfirmation || accepted.movementId || accepted.occurredAt || accepted.targetPositionIds.length
    || accepted.counterpartyReceipt || accepted.executionEvidence || accepted.resultWaybill || decision?.decision !== "accept"
    || decision.userId !== value.customerUserId || !decision.operationId || basis(accepted) !== basis(value)
    || handedOver.id !== value.id || handedOver.revision !== accepted.revision + 1 || handedOver.state !== "accepted"
    || handedOver.movementId || handedOver.occurredAt || handedOver.targetPositionIds.length || handedOver.reverseReturnConfirmation
    || handedOver.counterpartyReceipt || handedOver.executionEvidence || handedOver.resultWaybill || basis(handedOver) !== basis(value)
    || handedOver.updatedBy !== handover.userId || handedOver.updatedAt !== handover.recordedAt
    || requestFingerprint(handedOver.reverseReturnHandover) !== requestFingerprint(handover)
    || !bill || bill.id !== value.reverseWaybillId || bill.revision !== handover.waybill.revision || bill.tenantId !== value.tenantId
    || bill.enterpriseId !== value.enterpriseId || bill.orderId !== value.orderId || bill.planId !== value.reversePlanId
    || bill.operatorEnterpriseId !== handover.enterpriseId || bill.reverseExecution?.pickupId !== value.reversePickupDispositionId || bill.state !== "arrived" || !bill.arrivedAt
    || Date.parse(command.occurredAt) < Date.parse(bill.arrivedAt) || Date.parse(command.occurredAt) < Date.parse(decision.decidedAt)
    || Date.parse(command.occurredAt) > Date.parse(handover.recordedAt)) throw new Error("退回消息与原接受、保管运单或交出历史不符");
  const approval = await originalReceipt(store, decision.operationId), approvalCommand = DecideDisposition.parse({ operationId: decision.operationId,
    expectedRevision: accepted.revision - 1, decision: "accept", evidence: decision.evidence }),
    handedOverReceipt = receipt.action === "handover_reverse_return" ? receipt : await originalReceipt(store, handover.operationId),
    commandFingerprint = (actorId: string, audience: "operator" | "client", enterpriseId: string | null, permission: "exceptions:confirm" | "orders:self", action: ExceptionsReceipt["action"], input: object) =>
      createHash("sha256").update(JSON.stringify([value.tenantId, actorId, audience, enterpriseId, permission, action, value.id, input])).digest("hex"),
    sameScope = (original: StoredExceptionsReceipt) => original.tenantId === value.tenantId && original.enterpriseId === value.enterpriseId
      && original.orderId === value.orderId && original.requesterUserId === value.customerUserId;
  if (!sameScope(approval) || approval.action !== "decide_disposition" || approval.actorId !== decision.userId || approval.actorEnterpriseId !== null
    || approval.fingerprint !== commandFingerprint(decision.userId, "client", null, "orders:self", "decide_disposition", approvalCommand)
    || approval.records.filter(row => row.kind === "disposition" && row.id === value.id && row.revision === accepted.revision && row.state === "accepted").length !== 1
    || !sameScope(handedOverReceipt) || handedOverReceipt.operationId !== handover.operationId || handedOverReceipt.action !== "handover_reverse_return"
    || handedOverReceipt.actorId !== handover.userId || handedOverReceipt.actorEnterpriseId !== handover.enterpriseId
    || handedOverReceipt.fingerprint !== commandFingerprint(handover.userId, "operator", handover.enterpriseId, "exceptions:confirm", "handover_reverse_return", command)
    || handedOverReceipt.records.length !== 1 || handedOverReceipt.records[0].kind !== "disposition" || handedOverReceipt.records[0].id !== value.id
    || handedOverReceipt.records[0].revision !== handedOver.revision || handedOverReceipt.records[0].state !== "accepted")
    throw new Error("退回消息缺少同次原接受或交出收据");
  if (receipt.action === "handover_reverse_return") {
    if (value.revision !== handedOver.revision || requestFingerprint(value) !== requestFingerprint(handedOver))
      throw new Error("交出消息不能引用最终实收或其他处置版本");
    return;
  }
  const confirmation = value.reverseReturnConfirmation;
  if (!confirmation) throw new Error("最终退回消息缺少原货主实收确认");
  const actual = ConfirmReverseReturn.parse(confirmation.actual);
  if (receipt.actorEnterpriseId !== null || receipt.actorId !== value.customerUserId || confirmation.userId !== receipt.actorId
    || confirmation.userId === handover.userId || confirmation.userId === value.createdBy || confirmation.operationId !== receipt.operationId
    || actual.operationId !== receipt.operationId || actual.expectedRevision !== handedOver.revision || value.revision !== handedOver.revision + 1
    || value.state !== "executed" || !value.movementId || !value.occurredAt || !value.resultWaybill || !value.targetPositionIds.length
    || confirmation.confirmedAt !== value.updatedAt || actual.occurredAt !== value.occurredAt || actual.evidence !== value.executionEvidence
    || Date.parse(actual.occurredAt) < Date.parse(command.occurredAt) || Date.parse(actual.occurredAt) > Date.parse(confirmation.confirmedAt)
    || requestFingerprint(value.counterpartyReceipt) !== requestFingerprint({ signedBy: actual.receivedBy, signedAt: actual.occurredAt,
      identityEvidence: actual.identityEvidence, evidence: actual.evidence })
    || receipt.fingerprint !== commandFingerprint(confirmation.userId, "client", null, "orders:self", "confirm_reverse_return", actual))
    throw new Error("最终退回消息与原货主、实收命令或准确版本不符");
  const resultBill = await store.waybills.version("waybill", value.resultWaybill.id, value.resultWaybill.revision),
    movement = value.projectId ? await store.transportPlans.projects.version("movement", value.movementId, 1) : await store.transportPlans.version("movement", value.movementId, 1);
  if (!resultBill || resultBill.id !== bill.id || resultBill.revision !== bill.revision + 1 || resultBill.state !== value.resultWaybill.state
    || resultBill.tenantId !== value.tenantId || resultBill.enterpriseId !== value.enterpriseId || resultBill.orderId !== value.orderId
    || resultBill.operatorEnterpriseId !== handover.enterpriseId || resultBill.reverseExecution?.pickupId !== value.reversePickupDispositionId
    || resultBill.updatedBy !== confirmation.userId || resultBill.updatedAt !== value.updatedAt || !movement || movement.tenantId !== value.tenantId
    || ("projectId" in movement ? movement.projectId !== value.projectId || movement.contractId !== value.orderId || movement.actorEnterpriseId !== null
      : !!value.projectId || movement.orderId !== value.orderId || movement.enterpriseId !== value.enterpriseId)
    || movement.operationId !== receipt.operationId || movement.updatedBy !== confirmation.userId || movement.movementType !== "return"
    || movement.source.kind !== "exception" || movement.source.id !== value.id || movement.source.revision !== value.revision || movement.occurredAt !== value.occurredAt
    || movement.from.length !== value.lines.length || movement.to.length !== value.lines.length || movement.to.length !== value.targetPositionIds.length
    || actual.lines.length !== value.lines.length || new Set(actual.lines.map(row => row.positionId)).size !== actual.lines.length
    || actual.lines.some(row => !value.lines.some(line => line.positionId === row.positionId))
    || new Set(movement.from.map(row => row.positionId)).size !== movement.from.length || new Set(movement.to.map(row => row.positionId)).size !== movement.to.length
    || new Set(value.targetPositionIds).size !== value.targetPositionIds.length
    || movement.from.some(row => !value.lines.some(line => line.positionId === row.positionId)) || movement.to.some(row => !value.targetPositionIds.includes(row.positionId)))
    throw new Error("最终退回消息缺少同次原数量移动和运单结果引用");
}
export function createExceptionEventSource<Tx>(input: { version: string; repository(tx: Tx, tenantId: string): ExceptionsStore }) {
  return {
    async confirm(tx: Tx, inputEvent: CoreEventEnvelope, reference: string) {
      const event = CoreEventEnvelopeSchema.parse(inputEvent);
      if (event.coreId !== "multimodal" || event.object.coreId !== "multimodal" || event.object.tenantId !== event.tenantId || event.version !== 1)
        throw new Error("异常通知不是原Core同租户登记事件");
      const store = checkedStore(input.repository(tx, event.tenantId));
      const { actorId, fingerprint, ...receipt } = await originalReceipt(store, reference), target = receipt.records[0];
      if (!/^[a-f0-9]{64}$/.test(fingerprint) || receipt.operationId !== reference || receipt.tenantId !== event.tenantId
        || !isExceptionEventKind(event.object.objectType) || domainKind(event.object.objectType) !== target.kind
        || event.object.objectId !== target.id || event.object.revision !== String(target.revision)
        || event.payload.revision !== target.revision || event.payload.state !== target.state
        || receipt.records.filter(value => value.kind === target.kind && value.id === target.id && value.revision === target.revision).length !== 1)
        throw new Error("异常事件须来自原收据第一对象及准确版本，不能把签收差异拆成另一个确认");
      const saved = await store.exceptions.version(target.kind, target.id, target.revision);
      if (!saved) throw new Error("签收异常通知缺少准确历史版本");
      const record = ExceptionRecordSchema.parse({ kind: target.kind, value: saved }), value = record.value;
      if (value.id !== target.id || value.revision !== target.revision || value.tenantId !== receipt.tenantId || value.enterpriseId !== receipt.enterpriseId
        || value.orderId !== receipt.orderId || value.customerUserId !== receipt.requesterUserId || value.state !== target.state || value.updatedBy !== actorId
        || (receipt.actorEnterpriseId === null ? actorId !== receipt.requesterUserId
          : !["handover_reverse_return", "respond_reverse_custody"].includes(receipt.action) && ![value.enterpriseId, value.operatorEnterpriseId].includes(receipt.actorEnterpriseId)))
        throw new Error("签收异常原版本的主体、合同、办理人或状态不符");
      const type = receiptType({ ...receipt, actorId, fingerprint }, record);
      // 保管方仅凭本次原决定、双方方案、不可变历史和完整原命令取得事件证明，不扩大整单读权。
      if (receipt.action === "respond_reverse_custody")
        await assertReverseCustodyReceiptIn({ store, access: { tenantId: event.tenantId } }, receipt);
      await assertReverseReturnEventIn(store, { ...receipt, actorId, fingerprint }, record);
      const reconstructed = exceptionCommunicationEvent({ tenantId: receipt.tenantId, enterpriseId: receipt.enterpriseId, actorEnterpriseId: receipt.actorEnterpriseId,
        requesterUserId: receipt.requesterUserId, orderId: receipt.orderId, ...(value.projectId === undefined ? {} : { projectId: value.projectId }), operationId: reference,
        type, record: target, occurredAt: value.updatedAt, evidence: "原签收异常操作及准确版本" });
      if (requestFingerprint(communicationEnvelope(reconstructed, input.version)) !== requestFingerprint(event))
        throw new Error("签收异常信封与原独立收据和历史版本不一致");
    },
    async recipients(tx: Tx, event: CoreEventEnvelope): Promise<Array<{ userId: string; audience: CommunicationAudience }>> {
      const store = checkedStore(input.repository(tx, event.tenantId)), record = await currentRecord(store, event), value = record.value;
      const order = await store.orders.get("order", value.orderId);
      if (!order || order.tenantId !== event.tenantId || order.enterpriseId !== value.enterpriseId || order.customerUserId !== value.customerUserId)
        throw new Error("异常通知的当前合同关系不符");
      const clients = !(record.kind === "claim" && record.value.direction === "supplier_recovery")
        && !(record.kind === "change_request" && record.value.requesterEnterpriseId && record.value.requesterEnterpriseId !== value.enterpriseId);
      const candidates: Array<{ userId: string; audience: CommunicationAudience }> = clients ? [{ userId: value.customerUserId, audience: "client" }] : [];
      const enterprises = new Set([value.enterpriseId]);
      const waybillId = "waybillId" in value ? value.waybillId : record.kind === "change_request" ? record.value.proposal.waybillId : null;
      if (["delivery", "incident", "emergency", "change_request"].includes(record.kind) && waybillId && value.operatorEnterpriseId !== value.enterpriseId) {
        const waybill = await store.waybills.get("waybill", waybillId);
        if (!waybill || waybill.tenantId !== event.tenantId || waybill.enterpriseId !== value.enterpriseId || waybill.orderId !== value.orderId
          || waybill.operatorEnterpriseId !== value.operatorEnterpriseId) throw new Error("异常通知缺少当前原受托运单关系");
        if (record.kind !== "change_request" || record.value.requesterEnterpriseId === value.operatorEnterpriseId) enterprises.add(value.operatorEnterpriseId);
      }
      for (const enterpriseId of enterprises) for (const member of await store.members(enterpriseId))
        if (member.active && ["administrator", "business", "dispatch", "operations"].includes(member.role)) candidates.push({ userId: member.userId, audience: "operator" });
      // 只交当前关系候选；原平台还会取得真实operator/client主体、复核本源读权和原订阅再写收件。
      return [...new Map(candidates.map(value => [JSON.stringify([value.userId, value.audience]), value])).values()];
    }
  };
}
