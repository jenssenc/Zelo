/** 企业提出可核的变更方案，货主确认准确版本；本阶段不改合同待运量、计划、费用或资源，原实施接点缺失时保持待实施。 */
import { createHash } from "node:crypto";
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { z } from "zod";
import { compare, decimal, exact } from "../billing/decimal";
import { expectPlanRevision } from "../transport-plans/context";
import { planConflict, positive } from "../transport-plans/rules";
import { DecideTransportChangeAgreement, OfferTransportChangeAgreement, PreviewTransportChangeAgreement, TransportChangeAgreementPreparation,
  TransportChangeAgreementPreview, TransportChangeAgreementSchema, TransportChangeRequestSchema, type TransportChangeImpact, type TransportChangeRequest } from "./change-contracts";
import type { TransportChangeRequests } from "./changes";
import { exceptionDenied, type ExceptionsWorkflow } from "./context";
import type { ExceptionsContext } from "./ports";
import { TransportChangeContractExecution } from "./change-contract-execution";
import { TransportChangeCommissionExecution } from "./change-commission-execution";

export class TransportChangeAgreements {
  readonly contract: TransportChangeContractExecution;
  readonly commissions: TransportChangeCommissionExecution;
  constructor(readonly workflow: ExceptionsWorkflow, readonly requests: TransportChangeRequests) {
    this.contract = new TransportChangeContractExecution(requests); this.commissions = new TransportChangeCommissionExecution(requests);
  }
  private specifiedTerms(request: TransportChangeRequest) {
    if (["reroute", "return"].includes(request.proposal.kind) && !request.proposal.targetNode)
      planConflict("改线/退回方案须先明确原获权目标节点版本，不能仅凭描述确认");
    if (request.proposal.kind === "reassign" && !request.proposal.proposedCarrierEnterpriseId)
      planConflict("改派方案须先明确真实候选承运企业，协调人不能代其接受");
  }
  private async scope(context: ExceptionsContext, enterpriseId: string | null, id: string, write = false) {
    const request = await this.workflow.get(context, "change_request", id), order = await this.workflow.order(context, request.orderId);
    if (enterpriseId) await this.workflow.owner(context, order, enterpriseId, write ? "exceptions:confirm" : "exceptions:read", write);
    else await this.workflow.customer(context, order, write);
    // 原受托内部申请仍归原企业协商，不能将供应商采购资料直接改成对客方案。
    if (request.operatorEnterpriseId !== order.enterpriseId || request.requesterEnterpriseId !== null && request.requesterEnterpriseId !== order.enterpriseId)
      exceptionDenied("受托内部申请不能直接向客户提出条款；由合同责任企业另沿对客申请核定");
    if (!request.submittedAt) planConflict("变更草稿须先提交并由原合同企业受理");
    return { request, order };
  }
  private obligations(request: TransportChangeRequest, impact: TransportChangeImpact, input: z.infer<typeof PreviewTransportChangeAgreement>["remainingObligations"]) {
    const quantityChange = ["cancel", "cargo"].includes(request.proposal.kind), requested = new Set(request.proposal.lineIds), selected = new Set(input.map(line => line.lineId));
    if (!quantityChange && input.length || quantityChange && (selected.size !== input.length || selected.size !== requested.size || input.some(line => !requested.has(line.lineId))))
      planConflict("减量/货物方案须逐行明确本次范围，其他变更不能夹带合同数量调整");
    const values = input.map(line => {
      const original = impact.cargo.find(value => value.lineId === line.lineId);
      if (!original) planConflict("本方案缺少原合同货物余额，不能使用客户端口径");
      const target = decimal(line.remainingContracted), current = decimal(original!.contracted), received = decimal(original!.received);
      if (compare(target, received) < 0) planConflict("减量不能抹掉已经实收的履行责任，已接货物另走原交付或逆向处置");
      if (compare(target, exact(0n)) > 0) positive(line.remainingContracted, original!.unit);
      if (request.proposal.kind === "cancel" && compare(target, current) > 0) planConflict("取消方案不能增加原合同约定量");
      const cargo = request.proposal.requestedCargo.find(value => value.lineId === line.lineId);
      if (request.proposal.kind === "cargo" && compare(target, decimal(cargo?.quantity ?? original!.contracted)) !== 0)
        planConflict("拟货物量须对应申请中已明确的逐行版本，其他货物不能暗改");
      return { lineId: original!.lineId, title: original!.title, unit: original!.unit, currentContracted: original!.contracted,
        alreadyReceived: original!.received, remainingContracted: line.remainingContracted };
    }).sort((a, b) => a.lineId.localeCompare(b.lineId));
    if (request.proposal.kind === "cancel" && values.every(line => compare(decimal(line.remainingContracted), decimal(line.currentContracted)) === 0))
      planConflict("取消方案须明确实际拟减的未履行量，不能将不变数量标为取消");
    return values;
  }
  preparation(principal: CorePrincipal, enterpriseId: string, id: string) {
    return this.workflow.execution.run({ principal, permission: "exceptions:read", purpose: "business" }, async (store, access) => {
      const context = this.workflow.context(principal, { store, access }), { request, order } = await this.scope(context, enterpriseId, id);
      if (!["reviewing", "agreement_offered"].includes(request.state)) planConflict("须先受理原申请，已确认方案不得覆盖");
      this.specifiedTerms(request);
      return TransportChangeAgreementPreparation.parse({ request, current: await this.requests.previewIn(context, order, request.proposal), businessEffect: "prepare_change_terms_only" });
    });
  }
  async previewIn(context: ExceptionsContext, enterpriseId: string, id: string, input: unknown): Promise<TransportChangeAgreementPreview> {
    const command = PreviewTransportChangeAgreement.parse(input), { request, order } = await this.scope(context, enterpriseId, id);
    expectPlanRevision(request, command.expectedRevision);
    if (!["reviewing", "agreement_offered"].includes(request.state)) planConflict("只有核定中的原申请可提出方案；已确认版本不能覆盖");
    this.specifiedTerms(request);
    const impact = await this.requests.previewIn(context, order, request.proposal), obligations = this.obligations(request, impact, command.remainingObligations),
      fields = { requestId: id, requestRevision: request.revision, impact, obligations, costBasis: command.costBasis, implementationBasis: command.implementationBasis, evidence: command.evidence,
        ...(command.noExternalCommitmentsEvidence ? { noExternalCommitmentsEvidence: command.noExternalCommitmentsEvidence } : {}) };
    // 观察时钟不代表事实变化；准确合同/计划/货物来源、拟剩余义务及双方要确认的文字均须固定。
    const previewHash = createHash("sha256").update(JSON.stringify({ ...fields, impact: { ...impact, evaluatedAt: undefined } })).digest("hex");
    return TransportChangeAgreementPreview.parse({ ...fields, previewHash, businessEffect: "prepare_change_terms_only" });
  }
  preview(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    return this.workflow.execution.run({ principal, permission: "exceptions:read", purpose: "business" }, (store, access) =>
      this.previewIn(this.workflow.context(principal, { store, access }), enterpriseId, id, input));
  }
  offer(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    const command = OfferTransportChangeAgreement.parse(input);
    return this.workflow.change(principal, enterpriseId, "exceptions:confirm", "offer_change_agreement", id, command, async context => {
      const { request, order } = await this.scope(context, enterpriseId, id, true),
        { operationId: _operation, expectedPreviewHash: _hash, ...previewInput } = command,
        preview = await this.previewIn(context, enterpriseId, id, previewInput);
      if (preview.previewHash !== command.expectedPreviewHash) planConflict("原合同、运输或方案已变化，须重核后再提出");
      const agreement = TransportChangeAgreementSchema.parse({ sourceRevision: request.revision, previewHash: preview.previewHash, impact: preview.impact,
        obligations: preview.obligations, costBasis: preview.costBasis, implementationBasis: preview.implementationBasis, evidence: command.evidence,
        ...(preview.noExternalCommitmentsEvidence ? { noExternalCommitmentsEvidence: preview.noExternalCommitmentsEvidence } : {}),
        offeredOperationId: command.operationId, offeredBy: context.access.userId, offeredAt: this.workflow.clock().toISOString(), customerDecision: null, executionStatus: "not_connected" }),
        value = TransportChangeRequestSchema.parse({ ...request, ...this.workflow.stamp(context, order, request.operatorEnterpriseId, request),
          state: "agreement_offered", agreement, revisionEvidence: command.evidence });
      await context.store.exceptions.save({ kind: "change_request", value }, request.revision);
      const receipt = this.workflow.result(context, order, enterpriseId, command.operationId, "offer_change_agreement", [{ kind: "change_request", value }]);
      await this.workflow.event(context, receipt, "change_agreement_offered", command.evidence); return receipt;
    });
  }
  decide(principal: CorePrincipal, id: string, input: unknown) {
    const command = DecideTransportChangeAgreement.parse(input);
    return this.workflow.change(principal, null, "orders:self", "decide_change_agreement", id, command, async context => {
      const { request, order } = await this.scope(context, null, id, true); expectPlanRevision(request, command.expectedRevision);
      const agreement = request.agreement;
      if (request.state !== "agreement_offered" || !agreement || agreement.customerDecision) planConflict("只有本版本待确认方案可由货主决定");
      if (agreement!.previewHash !== command.expectedPreviewHash) planConflict("本次决定不对应原企业提出的准确方案");
      if (command.decision === "accept") {
        this.specifiedTerms(request);
        let checkedOrder = order;
        if (request.proposal.kind === "terminate_returned_delivery") {
          // 同一原退回可以提出不同草案，但不能并发确认两份终止同一交付的方案。
          if (order.projectScope) await context.store.orders.lockProject(order.projectScope.projectId);
          await context.store.orders.lockShare(order.shareId);
          checkedOrder = await this.workflow.order(context, order.id);
          await this.workflow.customer(context, checkedOrder, true);
          if ((await context.store.exceptions.records(order.id, "change_request")).some(other => other.id !== request.id
            && other.state === "agreement_accepted" && other.proposal.kind === "terminate_returned_delivery"
            && other.proposal.uncollectedReturn?.dispositionId === request.proposal.uncollectedReturn?.dispositionId))
            planConflict("本批已有货主确认的原交付终止方案，请核对原申请");
        }
        const current = await this.requests.previewIn(context, checkedOrder, request.proposal);
        if (current.basisHash !== agreement!.impact.basisHash) planConflict("原合同、货物或运输安排已变化，请由责任企业重核并重新提出方案");
        this.obligations(request, current, agreement!.obligations.map(({ lineId, remainingContracted }) => ({ lineId, remainingContracted })));
      }
      const value = TransportChangeRequestSchema.parse({ ...request, ...this.workflow.stamp(context, order, request.operatorEnterpriseId, request),
        state: command.decision === "accept" ? "agreement_accepted" : "reviewing", revisionEvidence: command.evidence,
        agreement: { ...agreement!, customerDecision: { decision: command.decision, by: context.access.userId, at: this.workflow.clock().toISOString(), evidence: command.evidence,
          operationId: command.operationId } } });
      await context.store.exceptions.save({ kind: "change_request", value }, request.revision);
      const receipt = this.workflow.result(context, order, null, command.operationId, "decide_change_agreement", [{ kind: "change_request", value }]);
      await this.workflow.event(context, receipt, "change_agreement_decided", command.evidence); return receipt;
    });
  }
}
