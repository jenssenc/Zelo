/** 纸签代录只保存待核事实；货主或真实上游异体核验后才进入原签收提交点，同企业/同录入人不能自审。 */
import { createHash } from "node:crypto";
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { z } from "zod";
import { expectPlanRevision } from "../transport-plans/context";
import { planConflict } from "../transport-plans/rules";
import { ConfirmDelivery, DeliveryProxyDocumentStatus, DeliveryProxySchema, DeliveryProxyVerification, DeliveryProxyVerificationPreview, DeliverySchema, RecordDeliveryProxy,
  VerifyDeliveryProxy, type Delivery, type ReceiptAuthority } from "./contracts";
import { exceptionDenied, type ExceptionsWorkflow } from "./context";
import { commitDeliveryConfirmationIn } from "./delivery-confirmation";
import type { ExceptionCargoTransactions } from "./ledger";
import type { ExceptionsContext } from "./ports";

// 旧confirm-external没有文件字段，只能保留待核事实；不能把说明文字解析为文件关系。
const LegacyDeliveryProxy = RecordDeliveryProxy.omit({ receiptFileId: true });
type PendingProxyCommand = z.infer<typeof RecordDeliveryProxy> | z.infer<typeof LegacyDeliveryProxy>;
const awaitingVerification = (delivery: Delivery) => ["proxy_pending_verify", "proxy_disputed"].includes(delivery.state) && Boolean(delivery.proxy);
function authorityAtSignature(authority: ReceiptAuthority, signedAt: string) {
  const at = Date.parse(signedAt);
  // 核验的是既成纸签；签署后的过期/撤权不抹掉当时有效的授权，也不允许撤权后的新签署。
  return Date.parse(authority.validFrom) <= at && at <= Date.parse(authority.validUntil)
    && (authority.state === "active" || authority.state === "revoked" && authority.revokedAt !== null && at < Date.parse(authority.revokedAt));
}

export class DeliveryProxyTransactions {
  constructor(readonly workflow: ExceptionsWorkflow, readonly cargo: ExceptionCargoTransactions) {}
  record(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    const command = RecordDeliveryProxy.parse(input);
    return this.workflow.execution.run({ principal, permission: "exceptions:manage", purpose: "business", write: true, startsNewBusiness: false }, (store, access) =>
      this.recordIn(this.workflow.context(principal, { store, access }), enterpriseId, id, command));
  }
  recordIn(context: ExceptionsContext, enterpriseId: string, id: string, input: unknown) {
    const command = RecordDeliveryProxy.parse(input);
    return this.workflow.changeIn(context, enterpriseId, "exceptions:manage", "record_delivery_proxy", id, command,
      work => this.savePendingIn(work, enterpriseId, id, command));
  }
  /** 原confirm-external入口降为代录待核；既有客户端不能借旧路径获得直接交付效果。 */
  recordLegacyIn(context: ExceptionsContext, enterpriseId: string, id: string, input: unknown) {
    const command = ConfirmDelivery.parse(input);
    return this.workflow.changeIn(context, enterpriseId, "exceptions:confirm", "record_delivery_proxy", id, command, async work => {
      const previous = await this.workflow.get(work, "delivery", id), order = await this.workflow.order(work, previous.orderId);
      await this.workflow.owner(work, order, enterpriseId, "exceptions:confirm", true);
      const authority = await this.workflow.get(work, "authority", command.authorityId); expectPlanRevision(authority, command.expectedAuthorityRevision);
      if (authority.orderId !== order.id || authority.enterpriseId !== order.enterpriseId || !authorityAtSignature(authority, command.signedAt))
        planConflict("原纸签收货授权不覆盖本次实际签署时间");
      const facts = await this.cargo.facts(work, order);
      if (previous.lines.some(line => !authority.lineIds.includes(facts.positions.find(position => position.id === line.positionId)?.lineId ?? "")))
        exceptionDenied("原授权未覆盖纸签本批货物");
      return this.savePendingIn(work, enterpriseId, id, LegacyDeliveryProxy.parse({ operationId: command.operationId, expectedRevision: command.expectedRevision,
        signedBy: authority.signerName, signedAt: command.signedAt, signatureEvidence: command.signatureEvidence, identityEvidence: command.identityEvidence,
        authorityEvidence: authority.authorityEvidence, reason: command.evidence, evidence: command.evidence, lines: command.lines }));
    });
  }
  private async savePendingIn(context: ExceptionsContext, enterpriseId: string, id: string, command: PendingProxyCommand) {
    const previous = await this.workflow.get(context, "delivery", id); expectPlanRevision(previous, command.expectedRevision);
    if (previous.wholeBoxTransfer) planConflict("本批整箱须由获权客户在线独立验封，当前纸签代录仅支持原逐行实测批次");
    const { order, waybill } = await this.workflow.finalWaybill(context, previous.waybillId);
    if (previous.orderId !== order.id || previous.operatorEnterpriseId !== waybill.operatorEnterpriseId || previous.planId !== waybill.planId
      || JSON.stringify(previous.projectExecution) !== JSON.stringify(waybill.projectExecution)
      || previous.node.id !== waybill.receiver.node?.id || previous.node.version !== waybill.receiver.node?.version)
      planConflict("原交付批次与实际到达执行依据不符");
    if (![order.enterpriseId, waybill.operatorEnterpriseId].includes(enterpriseId)) exceptionDenied("仅本合同企业或本批实际承运企业可代录原纸签");
    if (previous.state !== "offered" && !(previous.state === "proxy_disputed" && previous.proxy?.recordedEnterpriseId === enterpriseId
      && previous.proxy.recordedBy === context.access.userId)) planConflict("仅待签批次或原录入人的争议代录可保存，已核签收不能覆盖");
    if (previous.signature || previous.movementId || previous.actual.length || previous.deliveredPositionIds.length || previous.incidentIds.length)
      planConflict("该批已有最终签收或数量结果，不能改为代录待核");
    const signedAt = Date.parse(command.signedAt);
    if (signedAt < Date.parse(previous.occurredAt) || signedAt > this.workflow.clock().getTime()) planConflict("纸签实际时间不能早于本批交付或在未来");
    // 自提必须先有现场核验，否则代录会把尚未核验的批次移出待办理状态。
    await this.workflow.requireDeliveryPickupIn(context, order, previous, command.signedAt);
    await this.cargo.confirmationLinesIn(context, order, previous, command.lines, command.signedAt);
    const proxy = DeliveryProxySchema.parse({ recordedOperationId: command.operationId, recordedBy: context.access.userId, recordedEnterpriseId: enterpriseId,
      recordedAt: this.workflow.clock().toISOString(), signedBy: command.signedBy, signedAt: command.signedAt, node: previous.node,
      ...("receiptFileId" in command ? { receiptFileId: command.receiptFileId } : {}),
      signatureEvidence: command.signatureEvidence, identityEvidence: command.identityEvidence, authorityEvidence: command.authorityEvidence,
      reason: command.reason, evidence: command.evidence, lines: command.lines, verification: null });
    if (proxy.receiptFileId) {
      const document = await this.documentIn(context, previous, proxy);
      if (document.status !== "available") planConflict(document.evidence);
    }
    const value = DeliverySchema.parse({ ...previous, ...this.workflow.stamp(context, order, previous.operatorEnterpriseId, previous), state: "proxy_pending_verify", proxy });
    await context.store.exceptions.save({ kind: "delivery", value }, previous.revision);
    const receipt = this.workflow.result(context, order, enterpriseId, command.operationId, "record_delivery_proxy", [{ kind: "delivery", value }]);
    await this.workflow.event(context, receipt, "delivery_proxy_recorded", command.evidence); return receipt;
  }
  private async documentIn(context: ExceptionsContext, delivery: Delivery, proxy: NonNullable<Delivery["proxy"]>) {
    const scope = { tenantId: context.access.tenantId, orderId: delivery.orderId, deliveryId: delivery.id };
    // 旧历史可读，但无明确原file id时不调用参加者猜测或补造关联。
    if (!proxy.receiptFileId) return DeliveryProxyDocumentStatus.parse({ ...scope, status: "unavailable", proof: null,
      evidence: "原代录没有明确纸签文件引用，需原录入人补证；说明文字不能作为文件关系。" });
    const document = DeliveryProxyDocumentStatus.parse(this.workflow.dependencies.deliveryDocuments
      ? await this.workflow.dependencies.deliveryDocuments.readIn(context, delivery, proxy)
      : { ...scope, status: "not_connected", proof: null, evidence: "原纸签附件核验尚未接通；材料保留待核，不能凭说明文字确认净交付。" });
    if (document.tenantId !== scope.tenantId || document.orderId !== scope.orderId || document.deliveryId !== scope.deliveryId
      || document.status === "available" && (!document.proof || document.proof.fileId !== proxy.receiptFileId
        || !["image/jpeg", "image/png", "application/pdf"].includes(document.proof.mimeType)
        || Date.parse(document.proof.version) > this.workflow.clock().getTime()) || document.status !== "available" && document.proof !== null)
      planConflict("原纸签文件依据缺失、范围不符或尚未形成真实内容版本");
    return document;
  }
  private async verificationBasisIn(context: ExceptionsContext, enterpriseId: string | null, id: string, write = false) {
    const delivery = await this.workflow.get(context, "delivery", id);
    await this.workflow.assertReadIn(context, { kind: "delivery", value: delivery }, enterpriseId ?? undefined);
    if (!awaitingVerification(delivery)) planConflict("原批次没有待核或有争议的纸签代录");
    const proxy = delivery.proxy!, scope = await this.workflow.waybill(context, delivery.waybillId), { order, waybill, plan, commission } = scope;
    if (order.id !== delivery.orderId || waybill.operatorEnterpriseId !== delivery.operatorEnterpriseId) planConflict("纸签与原合同承运关系不符");
    if (proxy.recordedBy === context.access.userId || enterpriseId === proxy.recordedEnterpriseId)
      exceptionDenied("同一录入人或同一企业不能自审纸签；由货主或原上游委托方异体核验");
    if (enterpriseId) {
      await this.workflow.owner(context, order, enterpriseId, write ? "exceptions:confirm" : "exceptions:read", write);
      if (!commission || commission.arrangement !== "delegated" || commission.enterpriseId !== enterpriseId
        || commission.supplierEnterpriseId !== delivery.operatorEnterpriseId || proxy.recordedEnterpriseId !== commission.supplierEnterpriseId
        || !commission.issuedAt || !commission.respondedAt) exceptionDenied("企业核验须为本批真实上游委托方，不能仅凭不同企业身份确认");
    } else await this.workflow.customer(context, order, write);
    const facts = await this.cargo.facts(context, order), lines = delivery.lines.map(line => {
      const position = facts.positions.find(value => value.id === line.positionId), actual = proxy.lines.find(value => value.positionId === line.positionId);
      const cargo = order.payload.kind === "transport" ? order.payload.cargo.find(value => value.lineId === position?.lineId) : undefined;
      if (!position || !this.cargo.belongs(order, position) || !actual || !cargo || cargo.unit !== position.unit) planConflict("原代录货物行或合同口径不完整");
      return { positionId: position!.id, lineId: position!.lineId, title: cargo!.title, unit: position!.unit, quantity: line.quantity, actual: actual! };
    });
    const authorities = (await context.store.exceptions.records(order.id, "authority")).filter(authority => authority.tenantId === context.access.tenantId
      && authority.enterpriseId === order.enterpriseId && authority.customerUserId === order.customerUserId && authority.signerName === proxy.signedBy
      && authorityAtSignature(authority, proxy.signedAt) && lines.every(line => authority.lineIds.includes(line.lineId))).sort((a, b) => a.id.localeCompare(b.id));
    const source = { orderId: order.id, orderRevision: order.revision, projectId: order.projectScope?.projectId ?? null, waybillId: waybill.id,
      waybillRevision: waybill.revision, planId: plan.id, planRevision: plan.revision, commissionId: commission?.id ?? null, commissionRevision: commission?.revision ?? null,
      positions: facts.positions.filter(position => delivery.lines.some(line => line.positionId === position.id)).map(({ id, revision }) => ({ id, revision })).sort((a, b) => a.id.localeCompare(b.id)),
      holds: facts.holds.filter(hold => delivery.holdIds.includes(hold.id)).map(({ id, revision }) => ({ id, revision })).sort((a, b) => a.id.localeCompare(b.id)) };
    const document = await this.documentIn(context, delivery, proxy);
    const previewHash = createHash("sha256").update(JSON.stringify({ delivery, source, lines, authorities, document })).digest("hex");
    const preview = DeliveryProxyVerificationPreview.parse({ delivery, source, lines, authorities, document, previewHash, businessEffect: "verify_original_proxy_before_delivery" });
    return { delivery, order, proxy, preview };
  }
  async previewIn(context: ExceptionsContext, enterpriseId: string | null, id: string) {
    return (await this.verificationBasisIn(context, enterpriseId, id)).preview;
  }
  preview(principal: CorePrincipal, enterpriseId: string | null, id: string) {
    return this.workflow.execution.run({ principal, permission: enterpriseId ? "exceptions:read" : "orders:self", purpose: "business" }, (store, access) =>
      this.previewIn(this.workflow.context(principal, { store, access }), enterpriseId, id));
  }
  decide(principal: CorePrincipal, enterpriseId: string | null, id: string, input: unknown) {
    const command = VerifyDeliveryProxy.parse(input);
    return this.workflow.execution.run({ principal, permission: enterpriseId ? "exceptions:confirm" : "orders:self", purpose: "business", write: true, startsNewBusiness: false }, (store, access) =>
      this.decideIn(this.workflow.context(principal, { store, access }), enterpriseId, id, command));
  }
  decideIn(context: ExceptionsContext, enterpriseId: string | null, id: string, input: unknown) {
    const command = VerifyDeliveryProxy.parse(input);
    return this.workflow.changeIn(context, enterpriseId, enterpriseId ? "exceptions:confirm" : "orders:self", "verify_delivery_proxy", id, command, async work => {
      const { delivery, order, proxy, preview } = await this.verificationBasisIn(work, enterpriseId, id, true); expectPlanRevision(delivery, command.expectedRevision);
      if (preview.previewHash !== command.previewHash) planConflict("纸签、合同、运单、授权或原数量来源已变化，须重新核对");
      if (command.decision === "dispute" && (command.authorityId !== null || command.expectedAuthorityRevision !== null)) planConflict("提出争议不绑定或消费收货授权");
      const authority = command.decision === "verify" ? preview.authorities.find(value => value.id === command.authorityId && value.revision === command.expectedAuthorityRevision) : null;
      if (command.decision === "verify" && !authority) planConflict("纸签核验须有覆盖原签署人、时间及全部货物的准确授权依据");
      if (command.decision === "verify" && (preview.document.status !== "available" || !preview.document.proof)) planConflict(preview.document.evidence);
      const verification = DeliveryProxyVerification.parse({ decision: command.decision, method: enterpriseId ? "upstream_enterprise" : "customer_platform",
        by: work.access.userId, enterpriseId, at: this.workflow.clock().toISOString(), sourceRevision: delivery.revision, previewHash: command.previewHash,
        authorityId: authority?.id ?? null, authorityRevision: authority?.revision ?? null,
        document: command.decision === "verify" ? preview.document.proof : null, evidence: command.evidence });
      const verifiedProxy = DeliveryProxySchema.parse({ ...proxy, verification });
      if (command.decision === "dispute") {
        const value = DeliverySchema.parse({ ...delivery, ...this.workflow.stamp(work, order, delivery.operatorEnterpriseId, delivery), state: "proxy_disputed", proxy: verifiedProxy });
        await work.store.exceptions.save({ kind: "delivery", value }, delivery.revision);
        const receipt = this.workflow.result(work, order, enterpriseId, command.operationId, "verify_delivery_proxy", [{ kind: "delivery", value }]);
        await this.workflow.event(work, receipt, "delivery_proxy_disputed", command.evidence); return receipt;
      }
      const { waybill } = await this.workflow.finalWaybill(work, delivery.waybillId);
      if (delivery.planId !== waybill.planId || delivery.node.id !== waybill.receiver.node?.id || delivery.node.version !== waybill.receiver.node?.version
        || JSON.stringify(delivery.projectExecution) !== JSON.stringify(waybill.projectExecution)
        || proxy.node.id !== delivery.node.id || proxy.node.version !== delivery.node.version
        || Date.parse(proxy.signedAt) < Date.parse(delivery.occurredAt) || Date.parse(proxy.signedAt) > this.workflow.clock().getTime())
        planConflict("原纸签时间、地点或准确执行依据已变化，不能直接结转交付");
      return commitDeliveryConfirmationIn(this.workflow, this.cargo, work, order, delivery, enterpriseId, command.operationId,
        { authorityId: authority!.id, authorityRevision: authority!.revision, signerName: proxy.signedBy, signerUserId: null,
          method: "external_receipt", signedAt: proxy.signedAt, signatureEvidence: proxy.signatureEvidence, identityEvidence: proxy.identityEvidence },
        proxy.lines, command.evidence, "verify_delivery_proxy", verifiedProxy);
    });
  }
  async observeIn(context: ExceptionsContext, enterpriseId: string | null, id: string, input: unknown) {
    const command = VerifyDeliveryProxy.parse(input), original = await this.workflow.observeIn(context, enterpriseId,
      enterpriseId ? "exceptions:confirm" : "orders:self", "verify_delivery_proxy", id, command);
    if (original.status === "recorded") {
      const record = original.receipt.records.find(value => value.kind === "delivery" && value.id === id), expectedState = command.decision === "verify" ? "confirmed" : "proxy_disputed";
      if (!record || record.revision !== command.expectedRevision + 1 || record.state !== expectedState) planConflict("原纸签核验结果与本次准确批次不符");
      const saved = await context.store.exceptions.version("delivery", id, record!.revision), verification = saved?.proxy?.verification;
      if (!verification || verification.decision !== command.decision || verification.sourceRevision !== command.expectedRevision
        || verification.previewHash !== command.previewHash || verification.by !== context.access.userId || verification.enterpriseId !== enterpriseId
        || verification.authorityId !== command.authorityId || verification.authorityRevision !== command.expectedAuthorityRevision)
        planConflict("原纸签核验缺少匹配的历史依据，不能重办或补认");
      if (command.decision === "verify" && (!verification.document || saved?.proxy?.receiptFileId && verification.document.fileId !== saved.proxy.receiptFileId)
        || command.decision === "dispute" && verification.document !== null)
        planConflict("原纸签核验收据缺少准确文件事实，不能补认交付");
    }
    return original;
  }
  observe(principal: CorePrincipal, enterpriseId: string | null, id: string, input: unknown) {
    return this.workflow.execution.run({ principal, permission: enterpriseId ? "exceptions:read" : "orders:self", purpose: "original_receipt" }, (store, access) =>
      this.observeIn(this.workflow.context(principal, { store, access }), enterpriseId, id, input));
  }
}
