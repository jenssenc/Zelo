/** 客户需求、互斥份额与获权询价；平台分派仅建立询价对象，不接受报价或替客户拆单。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { AssignInquiry, DemandSchema, DemandShareSchema, InquiryTargetSchema, SaveDemand, SplitDemandShare, SubmitDemand, WithdrawDemand,
  type Demand, type DemandShare, type InquiryTarget, type OrderDocument } from "./contracts";
import type { OrdersContext } from "./ports";
import { expectedOrderRevision, orderConflict, OrdersWorkflow } from "./context";
import { validateDemandPayload, validateDemandSplit } from "./rules";
import { retireShareQuotesIn } from "./quote-retirement";
import { resolveDemandAddressesIn } from "./addresses";

export class OrdersDemands {
  constructor(private readonly workflow: OrdersWorkflow) {}
  private async invite(context: OrdersContext, demand: Demand, share: DemandShare, enterpriseIds: string[], evidence: string) {
    if (new Set(enterpriseIds).size !== enterpriseIds.length) orderConflict("询价企业不能重复");
    const previous = await context.store.orders.inquiries(share.id), result: InquiryTarget[] = [];
    for (const enterpriseId of [...enterpriseIds].sort()) {
      const enterprise = await context.store.find(enterpriseId);
      if (!enterprise || enterprise.tenantId !== context.access.tenantId || enterprise.state !== "active") orderConflict("只能询价当前已开通的真实企业");
      if (previous.some(value => value.enterpriseId === enterpriseId)) orderConflict("该需求份额已登记该询价企业，请读取原对象");
      const value = InquiryTargetSchema.parse({ ...this.workflow.stamp(context), demandId: demand.id, shareId: share.id, enterpriseId,
        state: "invited", customerPartyId: null, inquiryEvidence: evidence });
      await context.store.orders.save({ kind: "inquiry", value }, 0); result.push(value);
    }
    return result;
  }
  save(principal: CorePrincipal, input: unknown) {
    const parsed = SaveDemand.parse(input), workflow = this.workflow;
    return workflow.change(principal, "orders:self", "save_demand", parsed.id ?? null, parsed, true, async context => {
      workflow.customer(context, context.access.userId);
      const previous = parsed.id ? await workflow.get(context, "demand", parsed.id) : undefined;
      expectedOrderRevision(previous, parsed.expectedRevision);
      if (previous) { workflow.customer(context, previous.requesterUserId); if (previous.state !== "draft") orderConflict("已提交需求不能覆盖修改，请撤回或办理原变更"); }
      const source = parsed.sourceDemandId ? await workflow.get(context, "demand", parsed.sourceDemandId) : undefined;
      if (source) workflow.customer(context, source.requesterUserId);
      if (previous && parsed.sourceDemandId && parsed.sourceDemandId !== previous.sourceDemandId) orderConflict("不能更换已保存草稿的来源需求");
      const resolved = await resolveDemandAddressesIn(workflow, context, parsed.payload, parsed.addressSelections, previous?.addressSnapshots ?? source?.addressSnapshots);
      const value = DemandSchema.parse({ ...workflow.stamp(context, previous), requesterUserId: context.access.userId, state: "draft",
        payload: validateDemandPayload(resolved.payload), ...(resolved.addressSnapshots ? { addressSnapshots: resolved.addressSnapshots } : {}),
        sourceDemandId: previous?.sourceDemandId ?? parsed.sourceDemandId ?? null, recurringTemplateId: previous?.recurringTemplateId ?? null,
        recurringBatch: previous?.recurringBatch ?? null, evidence: parsed.evidence, submittedAt: null });
      await context.store.orders.save({ kind: "demand", value }, parsed.expectedRevision);
      return workflow.result(context, parsed.operationId, "save_demand", null, value.requesterUserId, [{ kind: "demand", value }]);
    });
  }
  submit(principal: CorePrincipal, id: string, input: unknown) {
    const parsed = SubmitDemand.parse(input), workflow = this.workflow;
    return workflow.change(principal, "orders:self", "submit_demand", id, parsed, true, async context => {
      const previous = await workflow.get(context, "demand", id); workflow.customer(context, previous.requesterUserId); expectedOrderRevision(previous, parsed.expectedRevision);
      if (previous.state !== "draft" || (await context.store.orders.shares(id)).length) orderConflict("需求已提交或已有份额，不能重新提交");
      const resolved = await resolveDemandAddressesIn(workflow, context, previous.payload, undefined, previous.addressSnapshots), payload = validateDemandPayload(resolved.payload);
      if (payload.kind === "transport" && payload.serviceRoute) {
        const route = await context.store.transportResources.get(payload.serviceRoute.id), version = await context.store.transportResources.version(payload.serviceRoute);
        if (!route || !version || route.kind !== "service_route" || route.publishedVersion !== payload.serviceRoute.version || version.state !== "published"
          || !parsed.targetEnterpriseId || route.enterpriseId !== parsed.targetEnterpriseId) orderConflict("企业服务线路须引用当前公开版本并向原提供企业询价");
      }
      const value = DemandSchema.parse({ ...previous, ...workflow.stamp(context, previous), state: parsed.targetEnterpriseId ? "assigned" : "submitted",
        payload, ...(resolved.addressSnapshots ? { addressSnapshots: resolved.addressSnapshots } : {}),
        evidence: parsed.evidence, submittedAt: workflow.clock().toISOString() });
      await context.store.orders.save({ kind: "demand", value }, previous.revision);
      const lines = payload.kind === "transport" ? payload.cargo : payload.services;
      const share = DemandShareSchema.parse({ ...workflow.stamp(context), demandId: id, parentShareId: null,
        allocations: lines.map(line => ({ lineId: line.lineId, unit: line.unit, quantity: line.quantity })), state: "open", acceptedQuoteId: null, orderId: null,
        confirmedBy: context.access.userId, confirmationEvidence: parsed.evidence });
      await context.store.orders.save({ kind: "share", value: share }, 0);
      const invitations = parsed.targetEnterpriseId ? await this.invite(context, value, share, [parsed.targetEnterpriseId], parsed.evidence) : [];
      const receipt = workflow.result(context, parsed.operationId, "submit_demand", null, value.requesterUserId,
        [{ kind: "demand", value }, { kind: "share", value: share }, ...invitations.map(value => ({ kind: "inquiry" as const, value }))]);
      await workflow.event(context, receipt, "demand_submitted", parsed.evidence); return receipt;
    });
  }
  assign(principal: CorePrincipal, shareId: string, input: unknown) {
    const parsed = AssignInquiry.parse(input), workflow = this.workflow;
    return workflow.change(principal, "inquiries:assign", "assign_inquiry", shareId, parsed, true, async context => {
      workflow.pool(context); await context.store.orders.lockShare(shareId);
      const share = await workflow.get(context, "share", shareId), demand = await workflow.get(context, "demand", share.demandId); expectedOrderRevision(share, parsed.expectedRevision);
      if (share.state !== "open" || !["submitted", "assigned", "partially_accepted"].includes(demand.state)) orderConflict("只能分派当前待成交需求份额");
      const invitations = await this.invite(context, demand, share, parsed.enterpriseIds, parsed.evidence);
      const updated = DemandShareSchema.parse({ ...share, ...workflow.stamp(context, share) }); await context.store.orders.save({ kind: "share", value: updated }, share.revision);
      const next = DemandSchema.parse({ ...demand, ...workflow.stamp(context, demand), state: demand.state === "submitted" ? "assigned" : demand.state });
      await context.store.orders.save({ kind: "demand", value: next }, demand.revision);
      const receipt = workflow.result(context, parsed.operationId, "assign_inquiry", null, demand.requesterUserId,
        [{ kind: "share", value: updated }, { kind: "demand", value: next }, ...invitations.map(value => ({ kind: "inquiry" as const, value }))]);
      await workflow.event(context, receipt, "inquiry_assigned", parsed.evidence); return receipt;
    });
  }
  split(principal: CorePrincipal, shareId: string, input: unknown) {
    const parsed = SplitDemandShare.parse(input), workflow = this.workflow;
    return workflow.change(principal, "orders:self", "split_share", shareId, parsed, true, async context => {
      const observed = await workflow.get(context, "share", shareId);
      if (observed.projectScope) {
        await context.store.orders.lockProject(observed.projectScope.projectId);
        const project = await context.store.orders.project(observed.projectScope.projectId);
        if (!project || project.mode === "SINGLE_LEAD") orderConflict("单主承运项目保留一个全程主合同；分批履约在原项目计划办理，不能另拆成多个主合同");
      }
      await context.store.orders.lockShare(shareId);
      const previous = await workflow.get(context, "share", shareId), demand = await workflow.get(context, "demand", previous.demandId);
      workflow.customer(context, demand.requesterUserId); const parts = validateDemandSplit(demand, previous, parsed);
      if (await context.store.orders.acceptedOrder(shareId)) orderConflict("已有原合同成交，不能再次拆分");
      const value = DemandShareSchema.parse({ ...previous, ...workflow.stamp(context, previous), state: "split", confirmationEvidence: parsed.evidence });
      await context.store.orders.save({ kind: "share", value }, previous.revision);
      await retireShareQuotesIn(workflow, context, shareId, parsed.evidence);
      const documents: OrderDocument[] = [{ kind: "share", value }];
      for (const part of parts) {
        const child = DemandShareSchema.parse({ ...workflow.stamp(context), demandId: demand.id, parentShareId: shareId, allocations: part.allocations,
          ...(previous.projectScope ? { projectScope: previous.projectScope } : {}),
          state: "open", acceptedQuoteId: null, orderId: null, confirmedBy: context.access.userId, confirmationEvidence: parsed.evidence });
        await context.store.orders.save({ kind: "share", value: child }, 0); documents.push({ kind: "share", value: child });
      }
      return workflow.result(context, parsed.operationId, "split_share", null, demand.requesterUserId, documents);
    });
  }
  withdraw(principal: CorePrincipal, id: string, input: unknown) {
    const parsed = WithdrawDemand.parse(input), workflow = this.workflow;
    return workflow.change(principal, "orders:self", "withdraw_demand", id, parsed, false, async context => {
      const previous = await workflow.get(context, "demand", id); workflow.customer(context, previous.requesterUserId); expectedOrderRevision(previous, parsed.expectedRevision);
      if (["partially_accepted", "accepted", "withdrawn"].includes(previous.state)) orderConflict("已成交需求须沿原订单变更，不能撤回消除合同责任");
      const shares = (await context.store.orders.shares(id)).sort((left, right) => left.id.localeCompare(right.id));
      for (const projectId of [...new Set(shares.flatMap(share => share.projectScope ? [share.projectScope.projectId] : []))].sort()) await context.store.orders.lockProject(projectId);
      for (const share of shares) {
        await context.store.orders.lockShare(share.id); if (share.state === "accepted" || await context.store.orders.acceptedOrder(share.id)) orderConflict("需求已有成交合同");
        if (share.state === "open") await context.store.orders.save({ kind: "share", value: { ...share, ...workflow.stamp(context, share), state: "withdrawn", confirmationEvidence: parsed.evidence } }, share.revision);
        await retireShareQuotesIn(workflow, context, share.id, parsed.evidence);
      }
      const value = DemandSchema.parse({ ...previous, ...workflow.stamp(context, previous), state: "withdrawn", evidence: parsed.evidence });
      await context.store.orders.save({ kind: "demand", value }, previous.revision);
      return workflow.result(context, parsed.operationId, "withdraw_demand", null, value.requesterUserId, [{ kind: "demand", value }]);
    });
  }
}
