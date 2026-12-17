/** 索赔申请、责任企业方案和对方确认沿原事务；不自动裁决责任，不创建费用、付款或重复货物。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { compare, decimal, exact, fromMoney } from "../billing/decimal";
import type { Order } from "../orders/contracts";
import type { CargoLine, Commission } from "../transport-plans/contracts";
import { expectPlanRevision } from "../transport-plans/context";
import { planConflict, positive } from "../transport-plans/rules";
import { ExceptionAction } from "./contracts";
import { ClaimFeeBasisSchema, ClaimFinanceStatusSchema, ClaimPreparationSchema, ClaimRequestFields, DecideTransportClaim, OfferTransportClaim, RegisterClaimDecision,
  ReferencedClaimPolicyQuery, ReferencedClaimPolicyRecord, SubmitSupplierRecovery, SubmitTransportClaim, TransportClaimSchema, type ClaimFeeBasis, type TransportClaim } from "./claim-contracts";
import { exceptionDenied, type ExceptionsWorkflow } from "./context";
import type { ExceptionsContext } from "./ports";

export class TransportClaims {
  constructor(readonly workflow: ExceptionsWorkflow) {}
  private async authority(context: ExceptionsContext, order: Order, enterpriseId: string | null, write = false) {
    if (enterpriseId === null) await this.workflow.customer(context, order, write);
    else await this.workflow.owner(context, order, enterpriseId, write ? "exceptions:manage" : "exceptions:read", write);
  }
  private amount(value: string) { if (compare(fromMoney(value), exact(0n)) <= 0) planConflict("申请或确认金额须大于零，不能用零冒充未知金额"); }
  private async parties(context: ExceptionsContext, order: Order, supplier?: NonNullable<Commission["supplier"]>) {
    const enterprise = await context.store.find(order.enterpriseId), party = await context.store.directory.party(order.enterpriseId, supplier?.id ?? order.customerId), original = order.acceptedQuote;
    if (!enterprise || enterprise.tenantId !== context.access.tenantId || !party || party.tenantId !== context.access.tenantId || party.enterpriseId !== order.enterpriseId
      || party.state === "deleted" || party.kind !== (supplier ? "carrier" : "customer")) planConflict("原合同责任主体或真实客户/供应商关系缺失");
    if (!original || original.seller.id !== order.enterpriseId || original.seller.tenantId !== order.tenantId || original.customer.id !== order.customerId
      || original.customer.enterpriseId !== order.enterpriseId || original.customer.tenantId !== order.tenantId) planConflict("索赔主体须具有原已接受合同快照，不能用当前目录补造历史卖方或客户");
    return { responsible: { kind: "organization" as const, legalName: original.seller.legalName, registrationCode: original.seller.creditCode,
      enterpriseId: original.seller.id, directoryPartyId: null, revision: original.seller.revision },
      // 旧委托快照未保存主体类别；只有同一原目录修订或明确企业关联才补可证类别，否则保留缺失供财务核实。
      counterparty: supplier ? { kind: party.revision === supplier.revision && party.legalName === supplier.legalName && party.registrationCode === supplier.registrationCode
        && party.linkedEnterpriseId === supplier.linkedEnterpriseId ? party.entityKind : supplier.linkedEnterpriseId ? "organization" as const : null,
        legalName: supplier.legalName, registrationCode: supplier.registrationCode,
        enterpriseId: supplier.linkedEnterpriseId, directoryPartyId: supplier.id, revision: supplier.revision }
        : { kind: original.customer.entityKind, legalName: original.customer.legalName, registrationCode: original.customer.registrationCode,
          enterpriseId: null, directoryPartyId: original.customer.id, revision: original.customer.revision } };
  }
  private cargo(order: Order, lines: CargoLine[]) {
    if (order.payload.kind !== "transport" || new Set(lines.map(value => value.lineId)).size !== lines.length) planConflict("索赔须定位互不重复的原合同货物");
    for (const line of lines) {
      const original = order.payload.kind === "transport" ? order.payload.cargo.find(value => value.lineId === line.lineId) : undefined,
        allocation = order.allocations.find(value => value.lineId === line.lineId);
      if (!original || !allocation || original.unit !== line.unit || compare(positive(line.quantity, line.unit), decimal(allocation.quantity)) > 0) planConflict("索赔货物不能超本合同分配或改变原计量单位");
    }
  }
  private async policy(context: ExceptionsContext, order: Order, reference: TransportClaim["policy"]) {
    if (!reference) return;
    const policy = await context.store.exceptions.version("policy", reference.id, reference.revision);
    if (!policy || policy.id !== reference.id || policy.revision !== reference.revision
      || policy.tenantId !== order.tenantId || policy.customerUserId !== order.customerUserId || !policy.verification
      || !(policy.orderId === order.id || policy.scope === "project" && policy.shareCoverageWithProject && policy.projectId === order.projectScope?.projectId))
      planConflict("理赔引用须来自本合同或明示共享项目的准确已核保单版本；引用不自动判定保险责任");
    return policy;
  }
  /** 只沿本人当前索赔及两份合同读权读取原引用修订，覆盖共享本身不授予保单正文读权。 */
  referencedPolicy(principal: CorePrincipal, claimId: string, input: unknown) {
    const query = ReferencedClaimPolicyQuery.parse(input), { workflow } = this;
    return workflow.execution.run({ principal, permission: "orders:self", purpose: "business", write: false, startsNewBusiness: false }, async (store, access) => {
      const context = workflow.context(principal, { store, access }); workflow.require(context, "orders:self");
      const claim = await workflow.get(context, "claim", claimId);
      await workflow.assertReadIn(context, { kind: "claim", value: claim });
      expectPlanRevision(claim, query.expectedClaimRevision);
      if (!claim.policy) planConflict("本索赔未引用保单");
      const order = await workflow.order(context, claim.orderId);
      const current = await workflow.get(context, "policy", claim.policy.id);
      await workflow.assertReadIn(context, { kind: "policy", value: current });
      const historical = await this.policy(context, order, claim.policy);
      if (!historical || !["documented", "cancelled"].includes(historical.state) || !["documented", "cancelled"].includes(current.state)
        || current.id !== historical.id || current.revision < historical.revision || current.tenantId !== historical.tenantId
        || current.enterpriseId !== historical.enterpriseId || current.orderId !== historical.orderId || current.customerUserId !== historical.customerUserId
        || current.projectId !== historical.projectId || current.scope !== historical.scope || current.shareCoverageWithProject !== historical.shareCoverageWithProject
        || historical.orderId !== order.id && (!order.projectScope || historical.projectId !== order.projectScope.projectId))
        planConflict("原保单历史与当前获权合同或项目范围不符");
      return ReferencedClaimPolicyRecord.parse({ kind: "policy", value: historical });
    });
  }
  async preparationIn(context: ExceptionsContext, order: Order, incidentId: string, enterpriseId: string | null) {
    const incident = await this.workflow.get(context, "incident", incidentId);
    if (incident.orderId !== order.id) planConflict("索赔准备须来自本合同原异常");
    const policies = await context.store.exceptions.policies(order.id, order.projectScope?.projectId ?? null), commissions = enterpriseId
      ? (await context.store.transportPlans.records(order.id, "commission")).filter(value => value.arrangement === "delegated" && value.issuedAt && value.respondedAt && value.supplier) : [],
      claims = enterpriseId ? (await context.store.exceptions.records(order.id, "claim")).filter(value => value.direction === "customer_compensation" && value.incidentId === incident.id && value.state === "confirmed") : [];
    return ClaimPreparationSchema.parse({ incidentId, incidentRevision: incident.revision, orderId: order.id,
      cargo: order.allocations.map(value => ({ ...value, unit: order.payload.kind === "transport" ? order.payload.cargo.find(line => line.lineId === value.lineId)?.unit : undefined,
        title: order.payload.kind === "transport" ? order.payload.cargo.find(line => line.lineId === value.lineId)?.title : undefined })),
      policies: policies.filter(value => value.verification && value.state !== "withdrawn"
        && (value.orderId === order.id || value.shareCoverageWithProject && value.projectId === order.projectScope?.projectId))
        .map(value => ({ id: value.id, revision: value.revision, policyNumber: value.policyNumber })),
      commissions: commissions.map(value => ({ id: value.id, revision: value.revision, title: value.segment.title, supplier: value.supplier!.legalName })),
      confirmedClaims: claims.map(value => ({ id: value.id, revision: value.revision, amount: value.offer!.amount })) });
  }
  preparation(principal: CorePrincipal, enterpriseId: string | null, incidentId: string) {
    return this.workflow.execution.run({ principal, permission: enterpriseId ? "exceptions:read" : "orders:self", purpose: "business" }, async (store, access) => {
      const context = this.workflow.context(principal, { store, access }), incident = await this.workflow.get(context, "incident", incidentId), order = await this.workflow.order(context, incident.orderId);
      await this.authority(context, order, enterpriseId); return this.preparationIn(context, order, incidentId, enterpriseId);
    });
  }
  submit(principal: CorePrincipal, enterpriseId: string | null, input: unknown) { return this.start(principal, enterpriseId, "customer_compensation", SubmitTransportClaim.parse(input)); }
  recover(principal: CorePrincipal, enterpriseId: string, input: unknown) { return this.start(principal, enterpriseId, "supplier_recovery", SubmitSupplierRecovery.parse(input)); }
  private start(principal: CorePrincipal, enterpriseId: string | null, direction: TransportClaim["direction"], command: ReturnType<typeof SubmitTransportClaim.parse> & Partial<ReturnType<typeof SubmitSupplierRecovery.parse>>) {
    return this.workflow.change(principal, enterpriseId, enterpriseId ? "exceptions:manage" : "orders:self", "submit_claim", command.incidentId, command, async context => {
      const incident = await this.workflow.get(context, "incident", command.incidentId), order = await this.workflow.order(context, incident.orderId);
      await this.authority(context, order, enterpriseId, true); expectPlanRevision(incident, command.expectedIncidentRevision);
      this.amount(command.requestedAmount); this.cargo(order, command.cargo); await this.policy(context, order, command.policy);
      if (order.state !== "customer_confirmed") planConflict("索赔须依原已确认合同；已终止责任须先核其正式保留依据");
      if (command.deadlineAt && Date.parse(command.deadlineAt) < Date.parse(incident.occurredAt)) planConflict("所登记索赔时效不能早于实际异常；期限依据不能由系统猜测");
      if (incident.affected.length && command.cargo.some(line => !incident.affected.some(value => value.lineId === line.lineId && value.unit === line.unit))) planConflict("索赔须定位原异常所涉货物");
      let commission = null, related = null;
      if (direction === "supplier_recovery") {
        if (!enterpriseId || !command.commissionId || !command.relatedClaimId) return exceptionDenied("追偿须由本合同责任企业关联原客户赔付和真实委托");
        related = await this.workflow.get(context, "claim", command.relatedClaimId); expectPlanRevision(related, command.expectedRelatedClaimRevision!);
        if (related.orderId !== order.id || related.incidentId !== incident.id || related.direction !== "customer_compensation" || related.state !== "confirmed" || !related.offer)
          planConflict("供应商追偿须关联本合同同异常已确认客户赔付，不自动向多个企业重复索赔");
        commission = await context.store.transportPlans.get("commission", command.commissionId); expectPlanRevision(commission, command.expectedCommissionRevision!);
        if (!commission || commission.tenantId !== order.tenantId || commission.orderId !== order.id || commission.enterpriseId !== order.enterpriseId
          || commission.arrangement !== "delegated" || !commission.supplier || !commission.issuedAt || !commission.respondedAt
          || !["accepted", "cancel_pending", "cancelled"].includes(commission.state)) planConflict("追偿必须具有真实已接受委托关系，不能由协调关系伪造采购责任");
        for (const line of command.cargo) {
          const original = commission.cargo.find(value => value.lineId === line.lineId && value.unit === line.unit);
          const claimed = related.cargo.find(value => value.lineId === line.lineId && value.unit === line.unit);
          if (!original || !claimed || compare(decimal(line.quantity), decimal(original.quantity)) > 0 || compare(decimal(line.quantity), decimal(claimed.quantity)) > 0) planConflict("追偿货物超原委托或关联客户赔付范围");
        }
        if (commission.projectScope?.projectId !== order.projectScope?.projectId || commission.projectScope?.scopeId !== order.projectScope?.scopeId) planConflict("原委托与合同项目范围不符");
      }
      const parties = await this.parties(context, order, commission?.supplier ?? undefined), existing = await context.store.exceptions.records(order.id, "claim");
      if (existing.some(value => value.incidentId === incident.id && value.direction === direction && value.counterparty.directoryPartyId === parties.counterparty.directoryPartyId
        && !["rejected", "withdrawn"].includes(value.state))) planConflict("同原异常及对方已有未终止索赔，须沿原申请处理，不另建重复债权");
      const value = TransportClaimSchema.parse({ ...ClaimRequestFields.strip().parse(command), ...this.workflow.stamp(context, order, order.enterpriseId), ...parties,
        project: order.projectScope ?? null, direction, requesterEnterpriseId: enterpriseId, state: "submitted", incidentId: incident.id, incidentRevision: incident.revision,
        incidentOccurredAt: incident.occurredAt, relatedClaimId: related?.id ?? null, commissionId: commission?.id ?? null, commissionRevision: commission?.revision ?? null,
        originEvidence: command.originEvidence, offer: null, decision: null, closedAt: null, closeEvidence: null, revisionEvidence: command.evidence });
      await context.store.exceptions.save({ kind: "claim", value }, 0);
      const receipt = this.workflow.result(context, order, enterpriseId, command.operationId, "submit_claim", [{ kind: "claim", value }]);
      await this.workflow.event(context, receipt, "claim_submitted", command.evidence); return receipt;
    });
  }
  offer(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    const command = OfferTransportClaim.parse(input);
    return this.workflow.change(principal, enterpriseId, "exceptions:confirm", "offer_claim", id, command, async context => {
      const previous = await this.workflow.get(context, "claim", id), order = await this.workflow.order(context, previous.orderId);
      await this.workflow.owner(context, order, enterpriseId, "exceptions:confirm", true); expectPlanRevision(previous, command.expectedRevision);
      if (previous.state !== "submitted") planConflict("仅原待核申请可提出赔付或追偿确认方案"); this.amount(command.amount);
      if (Date.parse(command.dueAt) < Date.parse(previous.incidentOccurredAt)) planConflict("所登记赔付或追偿期限不能早于实际异常");
      if (previous.direction === "supplier_recovery") {
        const source = await this.workflow.get(context, "claim", previous.relatedClaimId!);
        if (source.state !== "confirmed" || source.orderId !== order.id || source.direction !== "customer_compensation") planConflict("原客户赔付依据已变化");
      }
      const value = TransportClaimSchema.parse({ ...previous, ...this.workflow.stamp(context, order, order.enterpriseId, previous), state: "offered", revisionEvidence: command.evidence,
        offer: { amount: command.amount, currency: command.currency, dueAt: command.dueAt, by: context.access.userId, at: this.workflow.clock().toISOString(),
          liabilityEvidence: command.liabilityEvidence, handoverEvidence: command.handoverEvidence, evidence: command.evidence } });
      await context.store.exceptions.save({ kind: "claim", value }, previous.revision);
      const receipt = this.workflow.result(context, order, enterpriseId, command.operationId, "offer_claim", [{ kind: "claim", value }]);
      await this.workflow.event(context, receipt, "claim_offered", command.evidence); return receipt;
    });
  }
  decide(principal: CorePrincipal, id: string, input: unknown) { return this.decision(principal, null, id, DecideTransportClaim.parse(input)); }
  registerDecision(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) { return this.decision(principal, enterpriseId, id, RegisterClaimDecision.parse(input)); }
  private decision(principal: CorePrincipal, enterpriseId: string | null, id: string, command: ReturnType<typeof DecideTransportClaim.parse> & Partial<ReturnType<typeof RegisterClaimDecision.parse>>) {
    return this.workflow.change(principal, enterpriseId, enterpriseId ? "exceptions:confirm" : "orders:self", "decide_claim", id, command, async context => {
      const previous = await this.workflow.get(context, "claim", id), order = await this.workflow.order(context, previous.orderId);
      if (enterpriseId) await this.workflow.owner(context, order, enterpriseId, "exceptions:confirm", true);
      else { await this.workflow.customer(context, order, true); if (previous.direction !== "customer_compensation") exceptionDenied("客户本人不能代供应商确认追偿"); }
      expectPlanRevision(previous, command.expectedRevision);
      if (previous.state !== "offered" || !previous.offer) planConflict("须按原企业已提出的精确金额方案确认");
      const at = this.workflow.clock().toISOString(), signedAt = command.signedAt ?? at;
      if (Date.parse(signedAt) > Date.parse(at) || Date.parse(signedAt) < Date.parse(previous.offer.at)) planConflict("实际对方确认时间须在原方案之后且不在未来");
      const value = TransportClaimSchema.parse({ ...previous, ...this.workflow.stamp(context, order, order.enterpriseId, previous), state: command.decision === "accept" ? "confirmed" : "rejected",
        decision: { decision: command.decision, method: enterpriseId ? "external_counterparty_document" : "customer_platform", by: context.access.userId,
          signedBy: command.signedBy ?? previous.counterparty.legalName, signedAt, recordedAt: at, identityEvidence: command.identityEvidence ?? "原本人客户授权及平台确认", evidence: command.evidence },
        closedAt: at, closeEvidence: command.evidence, revisionEvidence: command.evidence });
      await context.store.exceptions.save({ kind: "claim", value }, previous.revision);
      const receipt = this.workflow.result(context, order, enterpriseId, command.operationId, "decide_claim", [{ kind: "claim", value }]);
      await this.workflow.event(context, receipt, "claim_decided", command.evidence); return receipt;
    });
  }
  withdraw(principal: CorePrincipal, enterpriseId: string | null, id: string, input: unknown) { return this.close(principal, enterpriseId, id, input, false); }
  reject(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) { return this.close(principal, enterpriseId, id, input, true); }
  private close(principal: CorePrincipal, enterpriseId: string | null, id: string, input: unknown, reject: boolean) {
    const command = ExceptionAction.parse(input);
    return this.workflow.change(principal, enterpriseId, reject ? "exceptions:confirm" : enterpriseId ? "exceptions:manage" : "orders:self", reject ? "reject_claim" : "withdraw_claim", id, command, async context => {
      const previous = await this.workflow.get(context, "claim", id), order = await this.workflow.order(context, previous.orderId);
      if (reject) await this.workflow.owner(context, order, enterpriseId!, "exceptions:confirm", true); else {
        await this.authority(context, order, enterpriseId, true);
        if (previous.createdBy !== context.access.userId || previous.requesterEnterpriseId !== enterpriseId) exceptionDenied("仅原申请人在原入口撤回未确认索赔");
      }
      expectPlanRevision(previous, command.expectedRevision);
      if (!["submitted", "offered"].includes(previous.state)) planConflict("已确认或终止索赔不能覆盖，原费用更正须另走核定与财务调整");
      const value = TransportClaimSchema.parse({ ...previous, ...this.workflow.stamp(context, order, order.enterpriseId, previous), state: reject ? "rejected" : "withdrawn",
        closedAt: this.workflow.clock().toISOString(), closeEvidence: command.evidence, revisionEvidence: command.evidence });
      await context.store.exceptions.save({ kind: "claim", value }, previous.revision);
      const receipt = this.workflow.result(context, order, enterpriseId, command.operationId, reject ? "reject_claim" : "withdraw_claim", [{ kind: "claim", value }]);
      await this.workflow.event(context, receipt, "claim_closed", command.evidence); return receipt;
    });
  }
  /** MM10只读准确双方确认版本；不提供伪造的sales/purchase角色，也不自行生成费用或税额。 */
  async feeBasisIn(context: ExceptionsContext, enterpriseId: string, id: string, revision: number): Promise<ClaimFeeBasis> {
    this.workflow.context(context.principal, context);
    const current = await this.workflow.get(context, "claim", id), value = await context.store.exceptions.version("claim", id, revision), order = await this.workflow.order(context, current.orderId);
    if (!value || value.tenantId !== context.access.tenantId || current.enterpriseId !== enterpriseId || value.enterpriseId !== enterpriseId || value.orderId !== order.id
      || current.revision !== revision || value.state !== "confirmed" || !value.offer || value.decision?.decision !== "accept") planConflict("费用依据须来自本企业当前准确已确认索赔，不能拿申请或旧版本当债权");
    return ClaimFeeBasisSchema.parse({ tenantId: value.tenantId, enterpriseId, claimId: id, claimRevision: revision, orderId: order.id, project: value.project,
      direction: value.direction, settlementDirection: value.direction === "customer_compensation" ? "payable" : "receivable",
      debtor: value.direction === "customer_compensation" ? value.responsible : value.counterparty, creditor: value.direction === "customer_compensation" ? value.counterparty : value.responsible,
      amount: value.offer.amount, currency: value.offer.currency, dueAt: value.offer.dueAt, confirmedAt: value.decision.signedAt,
      incidentId: value.incidentId, commissionId: value.commissionId, evidence: value.decision.evidence });
  }
  finance(principal: CorePrincipal, enterpriseId: string | null, id: string) {
    return this.workflow.execution.run({ principal, permission: enterpriseId ? "exceptions:read" : "orders:self", purpose: "business" }, async (store, access) => {
      const context = this.workflow.context(principal, { store, access }), value = await this.workflow.get(context, "claim", id);
      await this.workflow.assertReadIn(context, { kind: "claim", value }, enterpriseId ?? undefined);
      if (value.state !== "confirmed") return ClaimFinanceStatusSchema.parse({ claimId: id, claimRevision: value.revision, status: "not_ready", charges: [], evidence: "尚未取得双方确认的金额方案，没有据此确认费用。" });
      if (!this.workflow.dependencies.claimFinance) return ClaimFinanceStatusSchema.parse({ claimId: id, claimRevision: value.revision, status: "not_connected", charges: [], evidence: "原赔付/追偿费用参加者未接通；业务金额确认不表示已入账、已赔付或已收回。" });
      const basis = await this.feeBasisIn(context, value.enterpriseId, id, value.revision), status = ClaimFinanceStatusSchema.parse(await this.workflow.dependencies.claimFinance.readIn(context, basis));
      if (status.claimId !== id || status.claimRevision !== value.revision) planConflict("原费用观察不是本次精确索赔版本"); return status;
    });
  }
}
