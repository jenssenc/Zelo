/** 变更申请沿原异常版本/收据持久化；观察原数量及承诺，不在此服务改合同、释放占用或生成退款。 */
import { createHash } from "node:crypto";
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { Order } from "../orders/contracts";
import { expectPlanRevision } from "../transport-plans/context";
import { compare, decimal, exact } from "../billing/decimal";
import { planConflict, positive } from "../transport-plans/rules";
import { Id } from "../enterprise-contracts";
import { ExceptionAction, type ExceptionsReceipt } from "./contracts";
import { PreviewTransportChange, RespondTransportChange, SaveTransportChange, SubmitTransportChange, SupplierChangeOptions, TransportChangeImpact,
  TransportChangeRequestSchema, type TransportChangeProposal, type TransportChangeRequest } from "./change-contracts";
import { exceptionDenied, type ExceptionsWorkflow } from "./context";
import type { ExceptionsContext } from "./ports";
import type { ExceptionCargoTransactions } from "./ledger";
import { contractFulfillmentBalances } from "./fulfillment";
import { TransportChangeAgreements } from "./change-agreements";
import { reversePlanChangeImpactIn } from "./reverse-plan-change-source";
import { ReverseTransportPlanSchema } from "../transport-plans/contracts";
import { ReversePlanChangePreparation } from "./reverse-plan-preparation-contracts";
import { reversePlanChangeStateIn } from "./reverse-plan-preparation";
import { uncollectedReturnChangeIn } from "./uncollected-reverse-source";

import { ReversePlanCustodyResponses } from "./reverse-custody";

export interface TransportChangeSubmissionPreparation { request: TransportChangeRequest; current: TransportChangeImpact }

export class TransportChangeRequests {
  readonly custody: ReversePlanCustodyResponses;
  readonly agreements: TransportChangeAgreements;
  constructor(readonly workflow: ExceptionsWorkflow, readonly cargo: ExceptionCargoTransactions) { this.agreements = new TransportChangeAgreements(workflow, this); this.custody = new ReversePlanCustodyResponses(this); }
  private async authority(context: ExceptionsContext, order: Order, enterpriseId: string | null, write: boolean, proposal: TransportChangeProposal) {
    if (enterpriseId === null) await this.workflow.customer(context, order, write);
    else if (enterpriseId === order.enterpriseId) await this.workflow.owner(context, order, enterpriseId, write ? "exceptions:manage" : "exceptions:read", write);
    else {
      await this.workflow.enterprise(context, enterpriseId, write ? "exceptions:manage" : "exceptions:read", write);
      if (!proposal.waybillId) exceptionDenied("受托方申请须选择本企业真实运单");
      const scope = await this.workflow.waybill(context, proposal.waybillId);
      if (scope.order.id !== order.id || scope.waybill.operatorEnterpriseId !== enterpriseId) exceptionDenied("申请不属于本企业原受托运输段");
    }
  }
  private requester(context: ExceptionsContext, value: TransportChangeRequest, enterpriseId: string | null) {
    if (value.createdBy !== context.access.userId || value.requesterEnterpriseId !== enterpriseId) exceptionDenied("只能编辑、提交或撤回本人在原入口提出的变更申请");
  }
  /** 已核原合同读取权的参加者复用；返回每个货物行原量，费用和外部占用未接时明确待核。 */
  async previewIn(context: ExceptionsContext, order: Order, proposal: TransportChangeProposal, supplierEnterpriseId?: string): Promise<TransportChangeImpact> {
    this.workflow.context(context.principal, context);
    if (order.payload.kind !== "transport" || order.state !== "customer_confirmed" && !(proposal.reversePlan && order.state === "cancelled"))
      planConflict("变更须沿已经客户接受的真实运输合同或其保留的逆向责任提出");
    const returnCloseout = proposal.kind === "terminate_returned_delivery";
    if (returnCloseout !== Boolean(proposal.uncollectedReturn) || returnCloseout && (supplierEnterpriseId || proposal.waybillId || proposal.reversePlan))
      planConflict("末段未履行交付的终止须沿本合同同次原退回收据，受托方不能代其办理");
    if (proposal.reversePlan && (supplierEnterpriseId || !["reroute", "rebatch", "delay"].includes(proposal.kind)))
      planConflict("完整逆向后继由原合同责任企业与货主核定；受托内部或数量取消申请不能代其确认新路径");
    if (proposal.reversePlan && proposal.kind === "reroute" && (!proposal.targetNode
      || proposal.targetNode.id !== proposal.reversePlan.receiver.node.id || proposal.targetNode.version !== proposal.reversePlan.receiver.node.version))
      planConflict("逆向改线目标须与本方案明确的最终接收节点版本相同");
    if (proposal.reversePlan && proposal.kind === "delay" && proposal.requestedArrivalAt
      && proposal.reversePlan.segments.some(segment => Date.parse(segment.arrivalUntil) > Date.parse(proposal.requestedArrivalAt!)))
      planConflict("逆向后继时限不能超出本次明确提出的交付承诺");
    const requested = new Set(proposal.lineIds), cargo = order.payload.cargo.filter(line => requested.has(line.lineId) && order.allocations.some(value => value.lineId === line.lineId));
    if (requested.size !== proposal.lineIds.length || cargo.length !== requested.size) planConflict("申请货物必须逐行来自本合同，不能重复或包含他方份额");
    if (proposal.requestedArrivalAt && proposal.kind !== "delay" || proposal.targetNode && !["reroute", "return"].includes(proposal.kind)
      || proposal.proposedCarrierEnterpriseId && proposal.kind !== "reassign" || proposal.requestedCargo.length && proposal.kind !== "cargo") planConflict("申请字段与变更类型不符");
    if (proposal.kind === "delay" && !proposal.requestedArrivalAt || proposal.kind === "cargo" && !proposal.requestedCargo.length) planConflict("时限或货物变更必须明确拟变更内容");
    if (proposal.requestedArrivalAt && Date.parse(proposal.requestedArrivalAt) <= this.workflow.clock().getTime()) planConflict("拟交付时间须在当前时间之后");
    const changed = new Set<string>();
    for (const line of proposal.requestedCargo) {
      const original = cargo.find(value => value.lineId === line.lineId);
      if (!original || changed.has(line.lineId)) planConflict("拟改货物须在本次范围且不能重复");
      changed.add(line.lineId); if (compare(decimal(line.quantity), exact(0n)) > 0) positive(line.quantity, original!.unit);
    }
    if (proposal.targetNode && !proposal.reversePlan) {
      const node = await context.store.transportResources.version(proposal.targetNode), current = await context.store.transportResources.get(proposal.targetNode.id);
      if (!node || node.kind !== "node" || node.tenantId !== order.tenantId || node.enterpriseId !== null || node.state !== "published"
        || !current || current.state !== "published" || current.revision !== proposal.targetNode.version) planConflict("拟改地点须引用当前已发布公共节点，仍须后续线路与资格核验");
    }
    if (proposal.proposedCarrierEnterpriseId) {
      const enterprise = await context.store.find(proposal.proposedCarrierEnterpriseId);
      if (!enterprise || enterprise.tenantId !== order.tenantId || enterprise.state !== "active") planConflict("候选承运企业当前不可用；申请不构成其承接确认");
    }
    if (supplierEnterpriseId) {
      await this.authority(context, order, supplierEnterpriseId, false, proposal);
      const scope = await this.workflow.waybill(context, proposal.waybillId!), { waybill, plan, commission } = scope;
      if (proposal.lineIds.some(id => !waybill.cargo.some(line => line.lineId === id))) planConflict("受托申请不能包含本运单之外的货物");
      const plans = [{ id: plan.id, revision: plan.revision, version: plan.version }],
        supplier = { enterpriseId: supplierEnterpriseId, waybillId: waybill.id, waybillRevision: waybill.revision,
          commission: commission ? { id: commission.id, revision: commission.revision } : null,
          cargo: waybill.cargo.filter(line => requested.has(line.lineId)).map(({ lineId, title, unit, quantity }) => ({ lineId, title, unit, quantity })) },
        project = scope.project?.project;
      const basisHash = createHash("sha256").update(JSON.stringify({ order: { id: order.id, revision: order.revision }, proposal, supplier, plans,
        project: project ? { id: project.id, revision: project.revision } : null })).digest("hex");
      return TransportChangeImpact.parse({ orderId: order.id, orderRevision: order.revision, projectId: project?.id ?? null, projectRevision: project?.revision ?? null,
        evaluatedAt: this.workflow.clock().toISOString(), basisHash, plans, supplier,
        waybills: [{ id: waybill.id, revision: waybill.revision, number: waybill.number, state: waybill.state, departedAt: waybill.departedAt, arrivedAt: waybill.arrivedAt }],
        cargo: [], activeCommitments: commission && ["pending", "accepted", "cancel_pending"].includes(commission.state) ? 1 : 0, frozenPositions: null,
        costStatus: "not_connected", externalReleaseStatus: "not_connected", requiredConfirmations: ["contract_carrier", "affected_counterparties", "customer_terms"],
        warnings: ["本申请只表达本方运输段的拟变更，须由原合同责任企业核定；不代客户或其他企业改约。",
          "只显示本运单原货量，不提供整单库存、其他委托或客户价格；本范围冻结情况仍沿原数量办理核对。",
          "原已履约事实和费用保留，未核费用不按零处理，申请不释放资源或退款。"] });
    }
    const reversePlan = proposal.reversePlan ? await reversePlanChangeImpactIn(this.workflow, context, order, proposal.reversePlan, proposal.lineIds) : undefined;
    const facts = await this.cargo.facts(context, order), balances = contractFulfillmentBalances(order, facts).filter(line => requested.has(line.lineId));
    const uncollectedReturn = proposal.uncollectedReturn ? await uncollectedReturnChangeIn(context, this.workflow, order, proposal.uncollectedReturn, facts) : undefined;
    if (uncollectedReturn && (uncollectedReturn.cargo.length !== requested.size || uncollectedReturn.cargo.some(line => !requested.has(line.lineId))))
      planConflict("终止申请须覆盖本次实际退回的准确货物行，不能增加或遗漏本批货物");
    const bills = (await context.store.waybills.waybills({ orderId: order.id })).filter(value => value.cargo.some(line => requested.has(line.lineId)))
      .sort((a, b) => a.id.localeCompare(b.id));
    if (proposal.waybillId && !bills.some(value => value.id === proposal.waybillId && proposal.lineIds.every(lineId => value.cargo.some(line => line.lineId === lineId)))) planConflict("指定运单不属于本合同本次货物范围");
    const forwardPlans = (facts.project ? await context.store.transportPlans.projects.records(facts.project.id, "plan") : await context.store.transportPlans.records(order.id, "plan"))
      .filter(value => value.state === "confirmed").map(({ id, revision, version }) => ({ id, revision, version })).sort((a, b) => a.id.localeCompare(b.id));
    const plans = [...forwardPlans, ...(reversePlan ? [{ id: reversePlan.sourcePlan.planId, revision: reversePlan.sourcePlan.confirmedRevision, version: reversePlan.sourcePlan.planVersion }] : [])]
      .sort((a, b) => a.id.localeCompare(b.id));
    const commissions = (await context.store.transportPlans.records(order.id, "commission")).filter(value => value.cargo.some(line => requested.has(line.lineId)))
      .sort((a, b) => a.id.localeCompare(b.id)), positions = facts.positions.filter(value => requested.has(value.lineId)),
      reservations = facts.reservations.filter(value => requested.has(value.lineId)), holds = facts.holds.filter(value => requested.has(value.lineId)),
      activeCommitments = commissions.filter(value => ["pending", "accepted", "cancel_pending"].includes(value.state)).length;
    const versions = (values: readonly { id: string; revision: number }[]) => values.map(({ id, revision }) => ({ id, revision })).sort((a, b) => a.id.localeCompare(b.id));
    // 不含观察时钟，提交仅能沿页面已看过的同一真实事实；任一数量、承诺或计划修订变化都须刷新草稿。
    const basisHash = createHash("sha256").update(JSON.stringify({ order: { id: order.id, revision: order.revision }, proposal,
      project: facts.project ? { id: facts.project.id, revision: facts.project.revision } : null,
      plans, bills: versions(bills), commissions: versions(commissions), positions: versions(positions), reservations: versions(reservations), holds: versions(holds), balances,
      ...(reversePlan ? { reversePlan: reversePlan.basisHash } : {}), ...(uncollectedReturn ? { uncollectedReturn } : {}) })).digest("hex");
    const warnings = ["申请提交只进入原合同责任企业处理，不批准差额报价、不改合同、不释放资源或退款。",
      "已履约段、原签署和已发生费用继续保留；未来执行必须形成原计划/委托的正式确认版本。", "改约、订舱、装卸及取消费用尚待原费用域核定，未知不视为零或可全额退款。"];
    if (facts.project) warnings.push("本申请仅覆盖本合同；跨段衔接及其他合同须各自确认，协调方不能代他方签约。");
    if (balances.some(value => compare(decimal(value.delivered), exact(0n)) > 0)) warnings.push("已有净交付量须保留原签收；退回先沿原分配实际重收，不重复首接。");
    if (proposal.kind === "return") warnings.push("退回须另有沿原货物链的真实逆向计划、运单和实到签署，本申请不表示退运完成。");
    if (reversePlan) warnings.push("逆向后继只核原父计划及当前剩余实物；原在途继续沿原运单，未解除占用和保管承接另列，不以方案确认当作新计划已实施。");
    if (uncollectedReturn) warnings.push("本次只协商已实际退回货物尚未履行的末段交付；原实收、已完成运输、费用及合同其他批次保留。");
    return TransportChangeImpact.parse({ orderId: order.id, orderRevision: order.revision, projectId: facts.project?.id ?? null, projectRevision: facts.project?.revision ?? null,
      evaluatedAt: this.workflow.clock().toISOString(), basisHash, plans,
      commissions: commissions.map(({ id, revision, version, planId, segmentId, state }) => ({ id, revision, version, planId, segmentId, state })),
      waybills: bills.map(({ id, revision, number, state, departedAt, arrivedAt }) => ({ id, revision, number, state, departedAt, arrivedAt })),
      cargo: balances.map(line => ({ ...line, title: cargo.find(value => value.lineId === line.lineId)!.title })),
      activeCommitments, frozenPositions: new Set(holds.filter(value => value.state === "frozen").map(value => value.positionId)).size,
      costStatus: "not_connected", externalReleaseStatus: "not_connected", requiredConfirmations: ["customer_terms", "contract_carrier", ...(activeCommitments || facts.project ? ["affected_counterparties"] : [])], warnings,
      ...(reversePlan ? { reversePlan } : {}), ...(uncollectedReturn ? { uncollectedReturn } : {}) });
  }
  /** 本责任企业先核完整原实物，再进入提案编辑；只读操作没有批准、预留或收据副作用。 */
  prepareReversePlan(principal: CorePrincipal, enterpriseId: string, planId: string): Promise<ReversePlanChangePreparation> {
    return this.workflow.execution.run({ principal, permission: "exceptions:manage", purpose: "business" }, async (store, access) => {
      const context = this.workflow.context(principal, { store, access }), raw = await store.transportPlans.get("reverse_plan", Id.parse(planId));
      if (!raw) planConflict("原已确认逆向计划不存在");
      const plan = ReverseTransportPlanSchema.parse(raw), order = await this.workflow.order(context, plan.orderId);
      await this.workflow.owner(context, order, enterpriseId, "exceptions:manage", true);
      if (order.payload.kind !== "transport") planConflict("完整逆向提案须沿原运输合同");
      const result = await reversePlanChangeStateIn(this.workflow, context, order, { planId: plan.id, planVersion: plan.version,
        confirmedRevision: plan.revision, confirmationOperationId: plan.confirmedOperationId, pickupId: plan.source.pickupId, sourceHash: plan.source.sourceHash });
      return result.preparation;
    });
  }
  supplierOptions(principal: CorePrincipal, enterpriseId: string, waybillId: string) {
    return this.workflow.execution.run({ principal, permission: "exceptions:read", purpose: "business" }, async (store, access) => {
      const context = this.workflow.context(principal, { store, access }); await this.workflow.enterprise(context, enterpriseId, "exceptions:read");
      const { order, waybill, commission } = await this.workflow.waybill(context, waybillId);
      if (waybill.operatorEnterpriseId !== enterpriseId) exceptionDenied("只能读取本企业真实运单申请范围");
      return SupplierChangeOptions.parse({ orderId: order.id, orderRevision: order.revision, enterpriseId, waybillId, waybillRevision: waybill.revision,
        commission: commission ? { id: commission.id, revision: commission.revision } : null,
        cargo: waybill.cargo.map(({ lineId, title, unit, quantity }) => ({ lineId, title, unit, quantity })) });
    });
  }
  preview(principal: CorePrincipal, enterpriseId: string | null, input: unknown) {
    const command = PreviewTransportChange.parse(input), permission = enterpriseId ? "exceptions:read" : "orders:self";
    return this.workflow.execution.run({ principal, permission, purpose: "business" }, async (store, access) => {
      const context = this.workflow.context(principal, { store, access }), order = await this.workflow.order(context, command.orderId);
      await this.authority(context, order, enterpriseId, false, command.proposal); expectPlanRevision(order, command.expectedOrderRevision);
      return this.previewIn(context, order, command.proposal, enterpriseId && enterpriseId !== order.enterpriseId ? enterpriseId : undefined);
    });
  }
  save(principal: CorePrincipal, enterpriseId: string | null, input: unknown) {
    const command = SaveTransportChange.parse(input), permission = enterpriseId ? "exceptions:manage" : "orders:self";
    return this.workflow.change(principal, enterpriseId, permission, "save_change_request", command.id ?? command.orderId, command, async context => {
      const order = await this.workflow.order(context, command.orderId); await this.authority(context, order, enterpriseId, true, command.proposal); expectPlanRevision(order, command.expectedOrderRevision);
      const previous = command.id ? await this.workflow.get(context, "change_request", command.id) : undefined; expectPlanRevision(previous, command.expectedRevision);
      const supplier = enterpriseId && enterpriseId !== order.enterpriseId ? enterpriseId : undefined;
      if (previous) { this.requester(context, previous, enterpriseId); if (previous.orderId !== order.id || previous.state !== "draft"
        || supplier && previous.proposal.waybillId !== command.proposal.waybillId) planConflict("只能编辑本人原合同及原运输段的变更草稿"); }
      const value = TransportChangeRequestSchema.parse({ ...this.workflow.stamp(context, order, enterpriseId ?? order.enterpriseId, previous), state: "draft", requesterEnterpriseId: enterpriseId,
        proposal: command.proposal, impact: await this.previewIn(context, order, command.proposal, supplier), revisionEvidence: command.proposal.evidence, submittedAt: null, withdrawnAt: null, withdrawalEvidence: null, response: null, agreement: null });
      await context.store.exceptions.save({ kind: "change_request", value }, command.expectedRevision);
      return this.workflow.result(context, order, enterpriseId, command.operationId, "save_change_request", [{ kind: "change_request", value }]);
    });
  }
  /** 普通提交和批准参加者核对同一原草稿与真实影响；这里只读，不消费批准或创建申请收据。 */
  private async submissionBasisIn(context: ExceptionsContext, enterpriseId: string | null, id: string, input: unknown) {
    this.workflow.context(context.principal, context);
    this.workflow.require(context, enterpriseId ? "exceptions:manage" : "orders:self");
    const command = SubmitTransportChange.parse(input), request = await this.workflow.get(context, "change_request", id), order = await this.workflow.order(context, request.orderId);
    await this.authority(context, order, enterpriseId, true, request.proposal); this.requester(context, request, enterpriseId); expectPlanRevision(request, command.expectedRevision);
    if (request.state !== "draft") planConflict("只能提交原变更草稿，重复提交请读取原操作");
    const current = await this.previewIn(context, order, request.proposal, enterpriseId && enterpriseId !== order.enterpriseId ? enterpriseId : undefined);
    if (current.basisHash !== command.expectedBasisHash || request.impact.basisHash !== command.expectedBasisHash) planConflict("原计划、货物或承诺已变化，须重新核对并保存影响预览");
    await this.authority(context, order, enterpriseId, true, request.proposal);
    return { request, current, order };
  }
  async prepareSubmissionIn(context: ExceptionsContext, enterpriseId: string | null, id: string, input: unknown): Promise<TransportChangeSubmissionPreparation> {
    const { request, current } = await this.submissionBasisIn(context, enterpriseId, id, input);
    return { request, current };
  }
  prepareSubmission(principal: CorePrincipal, enterpriseId: string | null, id: string, input: unknown): Promise<TransportChangeSubmissionPreparation> {
    return this.workflow.execution.run({ principal, permission: enterpriseId ? "exceptions:manage" : "orders:self", purpose: "business" }, (store, access) =>
      this.prepareSubmissionIn(this.workflow.context(principal, { store, access }), enterpriseId, id, input));
  }
  submit(principal: CorePrincipal, enterpriseId: string | null, id: string, input: unknown): Promise<ExceptionsReceipt> {
    const command = SubmitTransportChange.parse(input);
    return this.workflow.execution.run({ principal, permission: enterpriseId ? "exceptions:manage" : "orders:self", purpose: "business", write: true, startsNewBusiness: false }, (store, access) =>
      this.submitIn(this.workflow.context(principal, { store, access }), enterpriseId, id, command));
  }
  /** 复用原操作指纹、事件和唯一收据；外层批准消费须与此办理处于同一Native事务。 */
  submitIn(context: ExceptionsContext, enterpriseId: string | null, id: string, input: unknown): Promise<ExceptionsReceipt> {
    const command = SubmitTransportChange.parse(input), permission = enterpriseId ? "exceptions:manage" : "orders:self";
    return this.workflow.changeIn(context, enterpriseId, permission, "submit_change_request", id, command, async context => {
      const { request: previous, current: impact, order } = await this.submissionBasisIn(context, enterpriseId, id, command);
      const value = TransportChangeRequestSchema.parse({ ...previous, ...this.workflow.stamp(context, order, previous.operatorEnterpriseId, previous), state: "submitted", impact, revisionEvidence: command.evidence, submittedAt: this.workflow.clock().toISOString() });
      await context.store.exceptions.save({ kind: "change_request", value }, previous.revision);
      const receipt = this.workflow.result(context, order, enterpriseId, command.operationId, "submit_change_request", [{ kind: "change_request", value }]);
      await this.workflow.event(context, receipt, "change_submitted", command.evidence); return receipt;
    });
  }
  /** 原号恢复按当前读取权核历史申请；不重新提交，不要求仍持有写入或Task批准。 */
  async observeIn(context: ExceptionsContext, enterpriseId: string | null, id: string, input: unknown) {
    const command = SubmitTransportChange.parse(input), request = await this.workflow.get(context, "change_request", id);
    this.requester(context, request, enterpriseId); await this.workflow.assertReadIn(context, { kind: "change_request", value: request }, enterpriseId ?? undefined);
    const original = await this.workflow.observeIn(context, enterpriseId, enterpriseId ? "exceptions:manage" : "orders:self", "submit_change_request", id, command);
    if (original.status === "recorded" && (original.receipt.action !== "submit_change_request" || original.receipt.orderId !== request.orderId
      || original.receipt.actorEnterpriseId !== enterpriseId || original.receipt.records.length !== 1 || original.receipt.records[0].kind !== "change_request"
      || original.receipt.records[0].id !== request.id || original.receipt.records[0].revision !== command.expectedRevision + 1 || original.receipt.records[0].state !== "submitted"))
      planConflict("原变更提交收据与该申请准确版本不一致");
    return original;
  }
  observe(principal: CorePrincipal, enterpriseId: string | null, id: string, input: unknown) {
    return this.workflow.execution.run({ principal, permission: enterpriseId ? "exceptions:read" : "orders:self", purpose: "business" }, (store, access) =>
      this.observeIn(this.workflow.context(principal, { store, access }), enterpriseId, id, input));
  }
  refresh(principal: CorePrincipal, enterpriseId: string | null, id: string, input: unknown) {
    const command = ExceptionAction.parse(input), permission = enterpriseId ? "exceptions:manage" : "orders:self";
    return this.workflow.change(principal, enterpriseId, permission, "save_change_request", id, command, async context => {
      const previous = await this.workflow.get(context, "change_request", id), order = await this.workflow.order(context, previous.orderId);
      await this.authority(context, order, enterpriseId, true, previous.proposal); this.requester(context, previous, enterpriseId); expectPlanRevision(previous, command.expectedRevision);
      if (previous.state !== "draft") planConflict("仅草稿可以重新核对当前影响，已提交版本须保留原确认事实");
      const value = TransportChangeRequestSchema.parse({ ...previous, ...this.workflow.stamp(context, order, previous.operatorEnterpriseId, previous),
        impact: await this.previewIn(context, order, previous.proposal, enterpriseId && enterpriseId !== order.enterpriseId ? enterpriseId : undefined), revisionEvidence: command.evidence });
      await context.store.exceptions.save({ kind: "change_request", value }, previous.revision);
      return this.workflow.result(context, order, enterpriseId, command.operationId, "save_change_request", [{ kind: "change_request", value }]);
    });
  }
  withdraw(principal: CorePrincipal, enterpriseId: string | null, id: string, input: unknown) {
    const command = ExceptionAction.parse(input), permission = enterpriseId ? "exceptions:manage" : "orders:self";
    return this.workflow.change(principal, enterpriseId, permission, "withdraw_change_request", id, command, async context => {
      const previous = await this.workflow.get(context, "change_request", id), order = await this.workflow.order(context, previous.orderId);
      await this.authority(context, order, enterpriseId, true, previous.proposal); this.requester(context, previous, enterpriseId); expectPlanRevision(previous, command.expectedRevision);
      if (!["draft", "submitted", "reviewing", "agreement_offered"].includes(previous.state)) planConflict("已双方确认或终止的方案不能由申请人单方撤回，原合同实施与后续处置仍须核定");
      const value = TransportChangeRequestSchema.parse({ ...previous, ...this.workflow.stamp(context, order, previous.operatorEnterpriseId, previous), state: "withdrawn",
        withdrawnAt: this.workflow.clock().toISOString(), withdrawalEvidence: command.evidence, revisionEvidence: command.evidence });
      await context.store.exceptions.save({ kind: "change_request", value }, previous.revision);
      const receipt = this.workflow.result(context, order, enterpriseId, command.operationId, "withdraw_change_request", [{ kind: "change_request", value }]);
      if (previous.state !== "draft") await this.workflow.event(context, receipt, "change_withdrawn", command.evidence); return receipt;
    });
  }
  respond(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    const command = RespondTransportChange.parse(input);
    return this.workflow.change(principal, enterpriseId, "exceptions:confirm", "respond_change_request", id, command, async context => {
      const previous = await this.workflow.get(context, "change_request", id), order = await this.workflow.order(context, previous.orderId);
      await this.workflow.owner(context, order, enterpriseId, "exceptions:confirm", true); expectPlanRevision(previous, command.expectedRevision);
      if (previous.state !== "submitted" && !(previous.state === "reviewing" && command.decision === "reject")) planConflict("只能受理原已提交申请；受理不表示客户已批准改约");
      const value = TransportChangeRequestSchema.parse({ ...previous, ...this.workflow.stamp(context, order, previous.operatorEnterpriseId, previous), state: command.decision === "review" ? "reviewing" : "rejected",
        response: { decision: command.decision, by: context.access.userId, at: this.workflow.clock().toISOString(), evidence: command.evidence }, revisionEvidence: command.evidence });
      await context.store.exceptions.save({ kind: "change_request", value }, previous.revision);
      const receipt = this.workflow.result(context, order, enterpriseId, command.operationId, "respond_change_request", [{ kind: "change_request", value }]);
      await this.workflow.event(context, receipt, "change_responded", command.evidence); return receipt;
    });
  }
}
