/** 客户需求、互斥份额与获权询价；平台分派仅建立询价对象，不接受报价或替客户拆单。 */
import { randomUUID } from "node:crypto";
import { assertOperationsEnterprises } from "../reporting/operations/access";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { AssignInquiry, DemandSchema, DemandServiceContentSource, DemandShareSchema, InquiryTargetSchema, SaveDemand, SaveRepeatedOrderDemand, SplitDemandShare, SubmitDemand, WithdrawDemand,
  type Demand, type DemandServiceContentReference, type DemandShare, type InquiryTarget, type OrderDocument, type OrdersReceipt } from "./contracts";
import type { OrdersContext } from "./ports";
import { expectedOrderRevision, orderConflict, ordersOperationFingerprint, OrdersWorkflow } from "./context";
import { MultimodalError } from "../contracts";
import type { DemandAddressSnapshots } from "./address-selection";
import { payloadForShare, validateDemandPayload, validateDemandSplit, validateShareAllocations } from "./rules";
import { retireShareQuotesIn } from "./quote-retirement";
import { resolveDemandAddressesIn } from "./addresses";

export interface DemandSubmissionPreparation {
  demand: Demand; payload: Demand["payload"]; addressSnapshots?: DemandAddressSnapshots;
  targetEnterprise: { id: string; revision: number; state: "active" } | null;
  serviceRoute: { id: string; revision: number; publishedVersion: number; state: string; versionRevision: number; enterpriseId: string | null } | null;
}

export class OrdersDemands {
  constructor(private readonly workflow: OrdersWorkflow) {}
  private async serviceContentIn(context: OrdersContext, reference: DemandServiceContentReference, kind: Demand["payload"]["kind"], lock = false) {
    const source = this.workflow.dependencies.serviceContent;
    if (!source) throw new MultimodalError("state_conflict", "官网服务目录读取尚未装配，请从原目录重新办理");
    if (lock) {
      if (!source.lockIn) throw new MultimodalError("state_conflict", "官网服务目录的原事务锁尚未装配");
      await source.lockIn(context, reference);
    }
    const value = DemandServiceContentSource.parse(await source.readIn(context, reference));
    if (value.id !== reference.id || value.revision !== reference.revision || value.kind !== kind)
      orderConflict("所选服务目录版本或需求类型已变化，请重新选择");
    return value;
  }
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
      const selectedContent = parsed.serviceContent === undefined ? previous?.serviceContent : parsed.serviceContent;
      const serviceContent = selectedContent ? await this.serviceContentIn(context, selectedContent, parsed.payload.kind, true) : undefined;
      let targetEnterpriseId = parsed.targetEnterpriseId === undefined ? previous?.targetEnterpriseId : parsed.targetEnterpriseId;
      if (serviceContent) {
        if (targetEnterpriseId && targetEnterpriseId !== serviceContent.enterpriseId) orderConflict("询价企业须与所选服务目录的实际提供方一致");
        targetEnterpriseId = serviceContent.enterpriseId;
      }
      if (targetEnterpriseId) {
        const target = await context.store.find(targetEnterpriseId);
        if (!target || target.tenantId !== context.access.tenantId || target.state !== "active") orderConflict("所选询价企业当前不可受理新需求");
      }
      const resolved = await resolveDemandAddressesIn(workflow, context, parsed.payload, parsed.addressSelections, previous?.addressSnapshots ?? source?.addressSnapshots);
      const value = DemandSchema.parse({ ...workflow.stamp(context, previous), requesterUserId: context.access.userId, state: "draft",
        payload: validateDemandPayload(resolved.payload), ...(resolved.addressSnapshots ? { addressSnapshots: resolved.addressSnapshots } : {}),
        sourceDemandId: previous?.sourceDemandId ?? parsed.sourceDemandId ?? null, recurringTemplateId: previous?.recurringTemplateId ?? null,
        ...(previous?.sourceOrder ? { sourceOrder: previous.sourceOrder } : {}),
        ...(previous?.recurringTargetEnterpriseId ? { recurringTargetEnterpriseId: previous.recurringTargetEnterpriseId } : {}),
        ...(targetEnterpriseId ? { targetEnterpriseId } : {}), ...(serviceContent ? { serviceContent } : {}),
        recurringBatch: previous?.recurringBatch ?? null, evidence: parsed.evidence, submittedAt: null });
      await context.store.orders.save({ kind: "demand", value }, parsed.expectedRevision);
      return workflow.result(context, parsed.operationId, "save_demand", null, value.requesterUserId, [{ kind: "demand", value }]);
    });
  }
  saveRepeatedOrder(principal: CorePrincipal, input: unknown) {
    const command = SaveRepeatedOrderDemand.parse(input), { workflow } = this, { orderId, expectedOrderRevision: revision, window } = command.payload;
    return workflow.change(principal, "orders:self", "save_demand", orderId, command, true, async context => {
      const order = await workflow.get(context, "order", orderId), quote = order.acceptedQuote;
      workflow.customer(context, order.customerUserId);
      await workflow.customerParty(context, order.enterpriseId, order.customerId, order.customerUserId);
      expectedOrderRevision(order, revision);
      if (order.state === "received" || !order.acceptedAt || !quote || quote.state !== "accepted" || quote.id !== order.quoteId
        || quote.demandId !== order.demandId || quote.shareId !== order.shareId || quote.tenantId !== order.tenantId
        || quote.enterpriseId !== order.enterpriseId || quote.customerId !== order.customerId || quote.customerUserId !== order.customerUserId)
        return orderConflict("只有原成交合同可复制为新需求草稿");
      const source = await workflow.get(context, "demand", order.demandId);
      workflow.customer(context, source.requesterUserId);
      validateShareAllocations(order.payload, order.allocations);
      const copy = payloadForShare(order.payload, order.allocations);
      // 地址文字可沿用；旧节点、发布线路、地址簿快照和服务文件不是这次的选择或证据。
      const payload = copy.kind === "transport" && window.kind === "transport" && order.kind === copy.kind
        ? { ...copy, ...window, origin: { ...copy.origin, node: null }, destination: { ...copy.destination, node: null }, serviceRoute: null,
          cargo: copy.cargo.map(line => ({ ...line, lineId: randomUUID(), evidence: command.evidence })) }
        : copy.kind === "service" && window.kind === "service" && order.kind === copy.kind
          ? { ...copy, ...window, contact: { ...copy.contact, node: null }, documents: [], services: copy.services.map(line => ({ ...line, lineId: randomUUID() })) }
          : orderConflict("新时间窗口须与原合同类别一致");
      const value = DemandSchema.parse({ ...workflow.stamp(context), requesterUserId: context.access.userId, state: "draft",
        payload: validateDemandPayload(payload), sourceDemandId: source.id, sourceOrder: { id: order.id, revision: order.revision },
        recurringTemplateId: null, recurringBatch: null, evidence: command.evidence, submittedAt: null });
      await context.store.orders.save({ kind: "demand", value }, 0);
      return workflow.result(context, command.operationId, "save_demand", null, value.requesterUserId, [{ kind: "demand", value }]);
    });
  }
  /** 准备和普通提交共用真实草稿、地址和公开询价对象；只读不建立份额、询价或操作收据。 */
  async prepareSubmissionIn(context: OrdersContext, id: string, input: unknown, lockServiceContent = false): Promise<DemandSubmissionPreparation> {
    const parsed = SubmitDemand.parse(input), workflow = this.workflow;
    workflow.context(context.principal, context);
    const demand = await workflow.get(context, "demand", id); workflow.customer(context, demand.requesterUserId); expectedOrderRevision(demand, parsed.expectedRevision);
    if (demand.state !== "draft" || (await context.store.orders.shares(id)).length) orderConflict("需求已提交或已有份额，不能重新提交");
    const resolved = await resolveDemandAddressesIn(workflow, context, demand.payload, undefined, demand.addressSnapshots), payload = validateDemandPayload(resolved.payload);
    if (demand.serviceContent) {
      const source = await this.serviceContentIn(context, demand.serviceContent, payload.kind, lockServiceContent);
      if (source.enterpriseId !== demand.serviceContent.enterpriseId || source.title !== demand.serviceContent.title
        || parsed.targetEnterpriseId !== source.enterpriseId) orderConflict("须按原服务目录及其实际提供企业提交询价");
    }
    let serviceRoute: DemandSubmissionPreparation["serviceRoute"] = null, targetEnterprise: DemandSubmissionPreparation["targetEnterprise"] = null;
    if (payload.kind === "transport" && payload.serviceRoute) {
      const route = await context.store.transportResources.get(payload.serviceRoute.id), version = await context.store.transportResources.version(payload.serviceRoute);
      if (!route || !version || route.kind !== "service_route" || route.publishedVersion !== payload.serviceRoute.version || version.state !== "published"
        || !parsed.targetEnterpriseId || route.enterpriseId !== parsed.targetEnterpriseId) orderConflict("企业服务线路须引用当前公开版本并向原提供企业询价");
      serviceRoute = { id: route!.id, revision: route!.revision, publishedVersion: payload.serviceRoute.version, state: route!.state,
        versionRevision: version!.revision, enterpriseId: route!.enterpriseId };
    }
    if (parsed.targetEnterpriseId) {
      const target = await context.store.find(parsed.targetEnterpriseId);
      if (!target || target.tenantId !== context.access.tenantId || target.state !== "active") orderConflict("只能询价当前已开通的真实企业");
      targetEnterprise = { id: target!.id, revision: target!.revision, state: "active" };
    }
    workflow.customer(context, demand.requesterUserId);
    return { demand, payload, ...(resolved.addressSnapshots ? { addressSnapshots: resolved.addressSnapshots } : {}), targetEnterprise, serviceRoute };
  }
  prepareSubmission(principal: CorePrincipal, id: string, input: unknown): Promise<DemandSubmissionPreparation> {
    return this.workflow.execution.run({ principal, permission: "orders:self", purpose: "business" }, (store, access) =>
      this.prepareSubmissionIn(this.workflow.context(principal, { store, access }), id, input));
  }
  submit(principal: CorePrincipal, id: string, input: unknown) {
    const parsed = SubmitDemand.parse(input), workflow = this.workflow;
    return workflow.change(principal, "orders:self", "submit_demand", id, parsed, true, async context => {
      const { demand: previous, payload, addressSnapshots } = await this.prepareSubmissionIn(context, id, parsed, true);
      const value = DemandSchema.parse({ ...previous, ...workflow.stamp(context, previous), state: parsed.targetEnterpriseId ? "assigned" : "submitted",
        payload, ...(addressSnapshots ? { addressSnapshots } : {}),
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
  /** 同号恢复只核原主体、命令和历史份额；不重建询价，不要求仍持有Task批准。 */
  async observeSubmissionIn(context: OrdersContext, id: string, input: unknown): Promise<{ status: "unknown" } | { status: "recorded"; receipt: OrdersReceipt }> {
    const command = SubmitDemand.parse(input), workflow = this.workflow, demand = await workflow.get(context, "demand", id);
    workflow.customer(context, demand.requesterUserId);
    const prior = await context.store.orders.operation(command.operationId);
    if (prior.status === "absent") return { status: "unknown" as const };
    if (prior.status !== "recorded" || prior.receipt.actorId !== context.access.userId
      || prior.receipt.fingerprint !== ordersOperationFingerprint(context.principal, "orders:self", "submit_demand", id, command))
      throw new MultimodalError("operation_conflict", "原操作号已用于其他办理");
    await workflow.assertReceipt(context, prior.receipt);
    const { actorId: _actor, fingerprint: _fingerprint, ...receipt } = prior.receipt, [submitted, share, inquiry] = receipt.records;
    if (receipt.action !== "submit_demand" || receipt.enterpriseId !== null || receipt.requesterUserId !== demand.requesterUserId
      || receipt.records.length !== (command.targetEnterpriseId ? 3 : 2) || (receipt.projects?.length ?? 0) !== 0
      || submitted.kind !== "demand" || submitted.id !== demand.id || submitted.revision !== command.expectedRevision + 1
      || submitted.state !== (command.targetEnterpriseId ? "assigned" : "submitted") || share.kind !== "share" || share.state !== "open")
      orderConflict("原提交收据与需求及首份额不一致");
    const originalShare = await context.store.orders.version("share", share.id, share.revision);
    if (!originalShare || originalShare.demandId !== demand.id || originalShare.parentShareId !== null) orderConflict("原提交缺少本需求准确首份额");
    if (command.targetEnterpriseId) {
      const originalInquiry = inquiry?.kind === "inquiry" ? await context.store.orders.version("inquiry", inquiry.id, inquiry.revision) : undefined;
      if (!originalInquiry || originalInquiry.demandId !== demand.id || originalInquiry.shareId !== share.id || originalInquiry.enterpriseId !== command.targetEnterpriseId
        || inquiry.state !== "invited") orderConflict("原提交缺少准确询价企业与首份额关系");
    }
    return { status: "recorded" as const, receipt };
  }
  observeSubmission(principal: CorePrincipal, id: string, input: unknown) {
    return this.workflow.execution.run({ principal, permission: "orders:self", purpose: "business" }, (store, access) =>
      this.observeSubmissionIn(this.workflow.context(principal, { store, access }), id, input));
  }
  assign(principal: CorePrincipal, shareId: string, input: unknown) {
    const parsed = AssignInquiry.parse(input), workflow = this.workflow;
    return workflow.change(principal, "inquiries:assign", "assign_inquiry", shareId, parsed, true, async context => {
      workflow.pool(context);
      assertOperationsEnterprises(context.access, parsed.enterpriseIds);
      await context.store.orders.lockShare(shareId);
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
