/** 原数量调整消费已确认方案并回链同一收据；后续计划、实物、外部取消和财务仍分别办理，不能据此核结整单。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { MultimodalError } from "../contracts";
import { compare, decimal } from "../billing/decimal";
import { ConfirmedContractQuantityChange, ConfirmedReturnedDeliveryTermination, ContractQuantityChangeReference, ProjectReleasedContractReference,
  type ConfirmedContractChange, type ContractAdjustmentResultReference } from "../orders/contract-adjustment-contracts";
import { effectiveOrderAllocations, remainingDeliveryObligations } from "../orders/contract-obligations";
import { assertReleasedProjectShare } from "../orders/project-contract-release";
import type { OrdersContext, OrdersDependencies } from "../orders/ports";
import { expectPlanRevision } from "../transport-plans/context";
import { planConflict } from "../transport-plans/rules";
import { ExceptionsReceiptSchema, type ExceptionsReceipt } from "./contracts";
import { ApplyTransportChangeContract, TransportChangeContractPreparation, TransportChangeRequestSchema } from "./change-contracts";
import { exceptionDenied } from "./context";
import type { TransportChangeRequests } from "./changes";
import type { ExceptionsContext, StoredExceptionsReceipt } from "./ports";
import { confirmedTransportChangeBasisIn, confirmedTransportChangeIn } from "./change-confirmation";
import { projectContractReleaseSourceIn } from "./project-release-source";
import { assertReverseReturnReceiptIn } from "./reverse-return-receipts";

export class TransportChangeContractExecution {
  constructor(readonly requests: TransportChangeRequests) {}
  private get workflow() { return this.requests.workflow; }
  private scope(context: ExceptionsContext, enterpriseId: string, id: string, write = false) {
    return confirmedTransportChangeIn(this.requests, context, enterpriseId, id, write);
  }
  preparation(principal: CorePrincipal, enterpriseId: string, id: string) {
    return this.workflow.execution.run({ principal, permission: "exceptions:read", purpose: "business" }, async (store, access) => {
      const context = this.workflow.context(principal, { store, access }), confirmation = await this.scope(context, enterpriseId, id), { request, order, agreement } = confirmation,
        current = await this.requests.previewIn(context, order, request.proposal), returned = request.proposal.kind === "terminate_returned_delivery";
      let supported = returned ? Boolean(current.uncollectedReturn && agreement.impact.uncollectedReturn && agreement.customerDecision?.operationId
          && !agreement.obligations.length && !agreement.commissionExecutions?.length
          && !order.returnedDeliveryTerminations?.some(term => term.returnedDelivery.dispositionId === current.uncollectedReturn?.dispositionId))
        : ["cancel", "cargo"].includes(request.proposal.kind) && agreement.obligations.length > 0
          && agreement.obligations.every(line => compare(decimal(line.remainingContracted), decimal(line.currentContracted)) <= 0)
          && agreement.obligations.some(line => compare(decimal(line.remainingContracted), decimal(line.currentContracted)) < 0);
      let basisAccepted = false, changedReason: string | undefined, projectReason: string | undefined;
      if (!returned && order.projectScope && !agreement.contractExecution && supported) try { await projectContractReleaseSourceIn(this.requests, context, order, agreement, current); }
      catch (error) { if (error instanceof MultimodalError && error.code === "state_conflict") { supported = false; projectReason = error.message; } else throw error; }
      if (!agreement.contractExecution) try { await confirmedTransportChangeBasisIn(this.requests, context, confirmation); basisAccepted = true; }
      catch (error) { if (error instanceof MultimodalError && error.code === "state_conflict") changedReason = error.message; else throw error; }
      const benefits = this.workflow.dependencies.reductionBenefits;
      const checkBenefits = !returned && order.benefitReservation && !agreement.contractExecution && supported && basisAccepted;
      let benefitReason: string | undefined;
      if (checkBenefits && !benefits) benefitReason = "原成交优惠返还尚未接通，无法实施合同减量。";
      if (checkBenefits && benefits) try {
        const reductions = benefits.preview(order, agreement.obligations.map(line => ({ lineId: line.lineId, unit: line.unit,
          previousQuantity: line.currentContracted, quantity: line.remainingContracted, receivedQuantity: line.alreadyReceived })));
        benefitReason = reductions.length ? "按原计价约定核减成交优惠。部分减量保留已用券，退款须另行核准。" : "本次减量按原计价约定保留成交优惠。";
      } catch (error) {
        if (!(error instanceof MultimodalError) || error.code !== "state_conflict") throw error;
        supported = false;
        benefitReason = error.message;
      }
      return TransportChangeContractPreparation.parse({ request, current, basisAccepted, availability: agreement.contractExecution ? "already_applied"
        : !supported ? "unsupported" : checkBenefits && !benefits || !this.workflow.dependencies.orders?.contractAdjustments?.connected
          || !returned && order.projectScope && !this.workflow.dependencies.orders.contractAdjustments.projectReleaseConnected ? "not_connected" : basisAccepted ? "available" : "source_changed",
        reasons: [returned ? "仅终止已实际退回的本批未履行交付；不改已实收量、已完成运输及合同其他批次。" : "本动作只形成未履行量的原合同调整，已实收量和履行责任保留。",
          "原签约快照、成交父份额和账票不覆盖；计划后继、外部取消、卸回或逆向、费用/退款/红冲仍分别办理。",
          ...(benefitReason ? [benefitReason] : []),
          ...(agreement.contractExecution ? ["本方案已有原合同调整，核对原号及结果，不再生成第二次调整。"] : []),
          ...(!supported ? [returned ? "缺少准确退回或原双方确认，暂不能实施本批交付终止。" : "本入口仅实施已确认的减量；改线、增量、主体/时限或实物退回仍须各自正式实施。"] : []),
          ...(!returned && order.projectScope ? ["多直接合同只重订双方已确认减少的未接量。已实收的货物保留原合同保管；本企业公路首段已装未发的货物须实际卸回原位置，取消原运单，核货物预留和所属运力已释放。已发运、已交接或仍有未决占用须另行处置。重订后须逐方确认共同计划后继。"] : []),
          ...(projectReason ? [projectReason] : []),
          ...(changedReason ? [changedReason] : [])],
        businessEffect: returned ? "terminate_returned_delivery_obligation" : "reduce_unreceived_contract_obligation" });
    });
  }
  /** 订单域只读原仓储中的确认版本及当前事实；此方法不接受客户端数量、签署或来源快照。 */
  async sourceIn(context: ExceptionsContext, input: ContractQuantityChangeReference): Promise<ConfirmedContractChange> {
    const reference = ContractQuantityChangeReference.parse(input), confirmation = await this.scope(context,
      (await this.workflow.order(context, reference.orderId)).enterpriseId, reference.requestId, true), { request, order, agreement } = confirmation;
    expectPlanRevision(request, reference.requestRevision); expectPlanRevision(order, reference.orderRevision);
    if (request.orderId !== reference.orderId || agreement.previewHash !== reference.agreementHash || agreement.contractExecution)
      return planConflict("本次原方案与准确合同版本不符或已实施");
    const current = await confirmedTransportChangeBasisIn(this.requests, context, confirmation), basis = {
      tenantId: order.tenantId, enterpriseId: order.enterpriseId, orderId: order.id, customerUserId: order.customerUserId,
      requestId: request.id, requestRevision: request.revision, agreementHash: agreement.previewHash, sourceBasisHash: current.basisHash, orderRevision: order.revision,
      enterpriseConfirmation: { by: agreement.offeredBy, at: agreement.offeredAt, evidence: agreement.evidence },
      customerConfirmation: { by: agreement.customerDecision!.by, at: agreement.customerDecision!.at, evidence: agreement.customerDecision!.evidence },
      costBasis: agreement.costBasis, implementationBasis: agreement.implementationBasis
    };
    if (request.proposal.kind === "terminate_returned_delivery") {
      const returned = current.uncollectedReturn;
      if (!returned || JSON.stringify(returned) !== JSON.stringify(agreement.impact.uncollectedReturn) || !agreement.customerDecision?.operationId
        || agreement.obligations.length || agreement.commissionExecutions?.length || agreement.impact.orderRevision !== order.revision)
        return planConflict("本次交付终止缺少双方确认的准确退回实收或合同版本");
      return ConfirmedReturnedDeliveryTermination.parse({ ...basis, kind: request.proposal.kind, returnedDelivery: {
        dispositionId: returned.dispositionId, dispositionRevision: returned.revision, confirmationOperationId: returned.confirmationOperationId }, lines: returned.cargo });
    }
    if (!["cancel", "cargo"].includes(request.proposal.kind) || !agreement.obligations.length)
      return planConflict("本次原方案不支持未履行数量调整");
    const allocations = effectiveOrderAllocations(order);
    const projectRelease = order.projectScope ? await projectContractReleaseSourceIn(this.requests, context, order, agreement, current) : undefined;
    if (agreement.impact.orderRevision !== order.revision)
      planConflict("原合同、运输或实收事实已变化，不能按旧来源实施减量");
    const lines = agreement.obligations.map(line => {
      const actual = current.cargo.find(value => value.lineId === line.lineId && value.unit === line.unit), original = allocations.find(value => value.lineId === line.lineId && value.unit === line.unit);
      if (!actual || !original || compare(decimal(original.quantity), decimal(line.currentContracted)) !== 0
        || compare(decimal(actual.received), decimal(line.alreadyReceived)) !== 0 || compare(decimal(line.remainingContracted), decimal(actual.received)) < 0)
        planConflict("本次逐行调整不对应原有效量或实际实收量");
      return { lineId: line.lineId, unit: line.unit, previousQuantity: original!.quantity, quantity: line.remainingContracted, receivedQuantity: actual!.received };
    });
    return ConfirmedContractQuantityChange.parse({ ...basis, kind: request.proposal.kind, lines,
      ...(agreement.noExternalCommitmentsEvidence ? { noExternalCommitmentsEvidence: agreement.noExternalCommitmentsEvidence } : {}),
      ...(projectRelease ? { projectRelease } : {}) });
  }
  apply(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    const command = ApplyTransportChangeContract.parse(input);
    return this.workflow.change(principal, enterpriseId, "exceptions:confirm", "apply_change_contract", id, command, async context => {
      const { request, order, agreement } = await this.scope(context, enterpriseId, id, true); expectPlanRevision(request, command.expectedRevision);
      if (agreement.previewHash !== command.expectedAgreementHash || agreement.contractExecution) planConflict("须沿本次已确认而尚未实施的准确方案");
      if (!this.workflow.dependencies.orders?.contractAdjustments) planConflict("原合同调整参加者尚未接通");
      const result = await this.workflow.dependencies.orders!.contractAdjustments.applyIn(context, enterpriseId, { requestId: id, requestRevision: request.revision,
        agreementHash: agreement.previewHash, orderId: order.id, orderRevision: command.expectedOrderRevision }, command.operationId, command.evidence),
        appliedAt = this.workflow.clock().toISOString(), value = TransportChangeRequestSchema.parse({ ...request,
          ...this.workflow.stamp(context, order, request.operatorEnterpriseId, request), revisionEvidence: command.evidence,
          agreement: { ...agreement, executionStatus: "contract_applied", contractExecution: { ...result, operationId: command.operationId,
            appliedBy: context.access.userId, appliedAt, evidence: command.evidence } } });
      await context.store.exceptions.save({ kind: "change_request", value }, request.revision);
      const receipt = ExceptionsReceiptSchema.parse({ ...this.workflow.result(context, order, enterpriseId, command.operationId, "apply_change_contract", [{ kind: "change_request", value }]), contractAdjustment: result });
      await assertContractAdjustmentResultIn(context, result, command.operationId);
      await this.workflow.event(context, receipt, "change_contract_applied", command.evidence); return receipt;
    });
  }
}

/** 允许中心按构造顺序延迟获取原异常服务；仅接受宿主已供给的同事务仓储/权限，不另造来源或执行器。 */
export function createTransportContractChangesSource(requests: () => TransportChangeRequests): NonNullable<OrdersDependencies["contractChanges"]> {
  return { readIn: (context: OrdersContext, reference: ContractQuantityChangeReference) => {
    if (!("exceptions" in context.store) || !("exceptionPermissions" in context.access)) exceptionDenied("原合同调整来源须参加同一异常Native，不能跨事务拼接");
    return requests().agreements.contract.sourceIn(context as ExceptionsContext, reference);
  }, async assertReleaseIn(context, input) {
    const reference = ProjectReleasedContractReference.parse(input);
    if (reference.returnedDelivery) return exceptionDenied("已实退的末段交付终止不释放原项目份额");
    if (!("exceptions" in context.store)) exceptionDenied("重订来源须从同一Native的原异常收据核对");
    const originalContext = context as ExceptionsContext, observed = await originalContext.store.exceptions.operation(reference.operationId);
    const { operationId: _operationId, ...result } = reference;
    if (observed.status !== "recorded" || observed.receipt.tenantId !== context.access.tenantId || observed.receipt.action !== "apply_change_contract"
      || observed.receipt.orderId !== reference.orderId || observed.receipt.actorEnterpriseId !== observed.receipt.enterpriseId
      || JSON.stringify(observed.receipt.contractAdjustment) !== JSON.stringify(result)) exceptionDenied("重订份额缺少相符的原解除操作收据");
    await assertContractAdjustmentResultIn(context, result, reference.operationId);
    const order = await context.store.orders.version("order", reference.orderId, reference.orderRevision),
      adjustment = order?.contractAdjustments?.find(value => value.id === reference.adjustmentId),
      request = await originalContext.store.exceptions.version("change_request", reference.requestId, reference.requestRevision + 1);
    if (!adjustment || !request || observed.receipt.actorId !== adjustment.appliedBy || observed.receipt.enterpriseId !== order!.enterpriseId
      || observed.receipt.requesterUserId !== order!.customerUserId || observed.receipt.records.length !== 1
      || observed.receipt.records[0].kind !== "change_request" || observed.receipt.records[0].id !== request.id
      || observed.receipt.records[0].revision !== request.revision || observed.receipt.records[0].state !== request.state
      || request.state !== "agreement_accepted" || request.agreement?.contractExecution?.operationId !== reference.operationId
      || request.agreement.contractExecution.adjustmentId !== reference.adjustmentId || request.updatedBy !== adjustment.appliedBy)
      exceptionDenied("原解除收据与合同、已确认方案及办理人不一致");
  } };
}

export async function assertContractAdjustmentResultIn(context: Pick<OrdersContext, "store" | "access">, result: ContractAdjustmentResultReference, operationId: string) {
  const order = await context.store.orders.version("order", result.orderId, result.orderRevision);
  if (!order || order.tenantId !== context.access.tenantId) exceptionDenied("原调整结果缺少准确订单历史版本");
  if (result.returnedDelivery) {
    remainingDeliveryObligations(order!);
    const term = order!.returnedDeliveryTerminations?.find(value => value.id === result.adjustmentId);
    if (result.releasedShare || !term || term.operationId !== operationId || term.requestId !== result.requestId || term.requestRevision !== result.requestRevision
      || term.agreementHash !== result.agreementHash || term.resultOrderRevision !== result.orderRevision || term.appliedBy !== order!.updatedBy
      || term.appliedAt !== order!.updatedAt || JSON.stringify(term.returnedDelivery) !== JSON.stringify(result.returnedDelivery))
      return exceptionDenied("原交付终止收据与合同调整、实退来源或准确版本不符");
    return;
  }
  effectiveOrderAllocations(order!);
  const adjustment = order!.contractAdjustments?.find(value => value.id === result.adjustmentId);
  if (!adjustment || adjustment.operationId !== operationId || adjustment.requestId !== result.requestId || adjustment.requestRevision !== result.requestRevision
    || adjustment.agreementHash !== result.agreementHash || adjustment.resultOrderRevision !== result.orderRevision
    || JSON.stringify(adjustment.releasedShare) !== JSON.stringify(result.releasedShare))
    exceptionDenied("原调整收据与合同结果的来源、操作或版本不符");
  if (result.releasedShare) {
    const release = result.releasedShare, source = adjustment!.projectRelease,
      project = await context.store.orders.projectVersion(release.projectId, release.projectRevision),
      child = await context.store.orders.version("share", release.shareId, release.shareRevision),
      parent = source ? await context.store.orders.version("share", source.sourceShareId, source.sourceShareRevision) : undefined;
    if (!project || !child || !parent || !source || child.confirmedBy !== adjustment!.appliedBy || child.confirmationEvidence !== adjustment!.evidence
      || project.revision !== release.projectRevision || project.updatedBy !== adjustment!.appliedBy || project.state !== "partially_contracted")
      exceptionDenied("原解除结果缺少同次准确项目与重订份额历史");
    assertReleasedProjectShare(project!, parent!, child!, [order!]);
  } else if (adjustment!.projectRelease) exceptionDenied("项目解除缺少重订份额结果，不能当作普通合同减量");
}

/** 只读同次合同、双方方案以及原货主实际退回的结果；后续合同版本不影响同号恢复。 */
export async function assertReturnedDeliveryTerminationReceiptIn(context: ExceptionsContext, receipt: StoredExceptionsReceipt) {
  const result = receipt.contractAdjustment, returned = result?.returnedDelivery;
  if (!result || !returned) return;
  const store = context.store, order = await store.orders.version("order", result.orderId, result.orderRevision),
    term = order?.returnedDeliveryTerminations?.find(value => value.id === result.adjustmentId),
    before = await store.exceptions.version("change_request", result.requestId, result.requestRevision),
    after = await store.exceptions.version("change_request", result.requestId, result.requestRevision + 1),
    impact = before?.agreement?.impact.uncollectedReturn, execution = after?.agreement?.contractExecution;
  if (!order || !term || receipt.actorEnterpriseId !== order.enterpriseId || receipt.actorId !== term.appliedBy || !before || !after || !impact || !execution
    || before.id !== result.requestId || after.id !== before.id || after.orderId !== order.id || after.tenantId !== order.tenantId
    || after.enterpriseId !== order.enterpriseId || after.customerUserId !== order.customerUserId || after.state !== "agreement_accepted"
    || after.agreement?.executionStatus !== "contract_applied" || after.agreement.previewHash !== term.agreementHash
    || before.orderId !== order.id || before.tenantId !== order.tenantId || before.enterpriseId !== order.enterpriseId || before.customerUserId !== order.customerUserId
    || before.state !== "agreement_accepted" || before.proposal.kind !== "terminate_returned_delivery" || before.agreement?.contractExecution
    || before.agreement?.customerDecision?.decision !== "accept" || before.agreement.previewHash !== term.agreementHash || before.agreement.impact.basisHash !== term.sourceBasisHash
    || !before.agreement.customerDecision.operationId || before.agreement.customerDecision.by !== term.customerConfirmation.by
    || before.agreement.offeredBy !== term.enterpriseConfirmation.by || before.agreement.costBasis !== term.costBasis || before.agreement.implementationBasis !== term.implementationBasis
    || impact.dispositionId !== returned.dispositionId || impact.revision !== returned.dispositionRevision || impact.confirmationOperationId !== returned.confirmationOperationId
    || JSON.stringify(impact.cargo) !== JSON.stringify(term.lines) || after.updatedBy !== term.appliedBy || execution.appliedBy !== term.appliedBy || execution.evidence !== term.evidence
    || execution.operationId !== receipt.operationId || execution.orderRevision !== result.orderRevision || execution.adjustmentId !== term.id
    || JSON.stringify(execution.returnedDelivery) !== JSON.stringify(returned))
    return exceptionDenied("合同终止历史缺少同次双方确认、实退量或原实施结果");
  const actual = await store.exceptions.operation(returned.confirmationOperationId);
  if (actual.status !== "recorded" || actual.receipt.action !== "confirm_reverse_return" || actual.receipt.orderId !== order.id
    || actual.receipt.actorId !== order.customerUserId || actual.receipt.records.length !== 1 || actual.receipt.records[0].kind !== "disposition"
    || actual.receipt.records[0].id !== returned.dispositionId || actual.receipt.records[0].revision !== returned.dispositionRevision)
    return exceptionDenied("原合同终止缺少同一批货主实收退回收据");
  await assertReverseReturnReceiptIn(context, actual.receipt);
}
