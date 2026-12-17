/** 只有本人已接受的用箱条款及本单原装箱共同成立时才查用箱周期；从不按箱号查当前占用。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { compare, decimal, exact } from "../../billing/decimal";
import { MultimodalError } from "../../contracts";
import { Id } from "../../enterprise-contracts";
import type { ExceptionsAccess, ExceptionsContext, ExceptionsStore } from "../../exceptions/ports";
import type { MultimodalExceptionsService } from "../../exceptions/service";
import type { Order } from "../../orders/contracts";
import type { CustomerProjectTransportContext, CustomerProjectUsageSource } from "../../orders/customer-transport/project-progress";
import type { MultimodalOrdersService } from "../../orders/service";
import type { ExecutionRequest } from "../../service";
import type { ContainersRepository } from "../containers/ports";
import { ContainerUsageSchema, type ContainerUsage } from "./contracts";
import { CustomerContainerUsage, CustomerContainerUsageRow } from "./customer-contracts";
import { matchesContainerUsageReceipt, type ContainerUsageRepository } from "./ports";

type Store = ExceptionsStore & { containers: Pick<ContainersRepository, "bindings" | "version">;
  containerUsage: Pick<ContainerUsageRepository, "covering" | "operation" | "version"> };
type Context = ExceptionsContext & { store: Store };
export interface CustomerContainerUsageExecution {
  run<Result>(request: Omit<ExecutionRequest,"permission"> & { permission: "orders:self" }, work: (store: Store, access: ExceptionsAccess) => Promise<Result>): Promise<Result>;
}
const consistent = (a: unknown, b: unknown) => requestFingerprint(a) === requestFingerprint(b);
const time = (at: string) => Date.parse(at);
const bad = (message: string): never => { throw new MultimodalError("state_conflict", message); };
const cycleAnchor = ({ id, tenantId, managerEnterpriseId, managerLegalName, responsibleEnterpriseId, responsibleLegalName, container, grant, pickup, destination, issue, dueAt, agreement }: ContainerUsage) =>
  ({ id, tenantId, managerEnterpriseId, managerLegalName, responsibleEnterpriseId, responsibleLegalName, container, grant, pickup, destination, issue, dueAt, agreement });

function hasUsageIn(context: CustomerProjectTransportContext): context is CustomerProjectTransportContext & Context {
  const { store, access } = context, usage = "containerUsage" in store ? store.containerUsage : undefined,
    exceptions = "exceptions" in store ? store.exceptions : undefined;
  return !!usage && typeof usage === "object" && "covering" in usage && typeof usage.covering === "function"
    && "version" in usage && typeof usage.version === "function" && "operation" in usage && typeof usage.operation === "function"
    && !!exceptions && typeof exceptions === "object" && "records" in exceptions && typeof exceptions.records === "function"
    && "exceptionPermissions" in access && Array.isArray(access.exceptionPermissions);
}

/** 沿普通项目既有事务参加读取；未具备原仓储时不能起第二个事务补读。 */
export function createCustomerProjectUsageSource(service: Pick<CustomerContainerUsageService, "readIn">): CustomerProjectUsageSource {
  return { readIn(context, orderId) {
    if (!hasUsageIn(context)) return bad("原项目同事务用箱来源未接入");
    return service.readIn(context, orderId);
  } };
}

export class CustomerContainerUsageService {
  constructor(private readonly execution: CustomerContainerUsageExecution, private readonly orders: Pick<MultimodalOrdersService,"assertReadIn">,
    private readonly fulfillment: Pick<MultimodalExceptionsService,"fulfillmentIn">) {}

  private async orderIn(context: Context, orderId: string): Promise<Order> {
    const { principal, access, store } = context;
    if (principal.audience !== "client" || principal.tenantId !== access.tenantId || principal.subjectId !== access.userId || !access.orderPermissions.includes("orders:self"))
      throw new MultimodalError("denied", "仅获权货主可读取本运输合同的用箱资料");
    const order = await store.orders.get("order", Id.parse(orderId));
    if (!order || order.id !== orderId || order.tenantId !== access.tenantId || order.kind !== "transport" || order.payload.kind !== "transport")
      throw new MultimodalError("not_found", "原运输合同不存在或不可见");
    await this.orders.assertReadIn(context, { kind: "order", value: order }, "customer");
    return order;
  }
  private async termsIn(context: Context, order: Order) {
    const quote = order.acceptedQuote, terms = quote?.terms.containerReturnTerms;
    if (!quote || !terms?.length) return [];
    const original = await context.store.orders.version("quote", quote.id, quote.revision);
    if (!original || original.id !== quote.id || original.revision !== quote.revision || original.tenantId !== order.tenantId || original.enterpriseId !== order.enterpriseId
      || original.customerId !== order.customerId || original.customerUserId !== order.customerUserId || original.state !== "accepted"
      || !original.acceptedAt || original.acceptedAt !== order.acceptedAt || original.acceptedAt !== quote.acceptedAt
      || !original.acceptedBy || original.acceptedBy !== order.acceptedBy || original.acceptedBy !== quote.acceptedBy
      || original.id !== order.quoteId || original.version !== order.quoteVersion || original.version !== quote.version
      || !["customer_confirmed", "cancelled"].includes(order.state) || !consistent(original.terms.containerReturnTerms ?? null, terms)
      || new Set(terms.map(term => JSON.stringify([term.reference,term.version]))).size !== terms.length)
      return bad("原合同已接受的用箱约定无法核对");
    return terms;
  }
  private async verifiedCycleIn(context: Context, usage: ContainerUsage) {
    const repository = context.store.containerUsage, issue = await repository.version(usage.id, 1), latest = await repository.version(usage.id, usage.revision);
    if (!issue || issue.state !== "in_use" || issue.revision !== 1 || issue.presentation !== null || issue.decision !== null
      || !latest || !consistent(latest, usage) || !consistent(cycleAnchor(issue), cycleAnchor(usage)))
      return bad("用箱提用版本与本周期不一致");
    const issueReceipt = await repository.operation(issue.issue.operationId);
    if (issueReceipt.status !== "recorded" || issueReceipt.receipt.action !== "issue" || !matchesContainerUsageReceipt(issue, issueReceipt.receipt, issueReceipt.receipt.actorId))
      return bad("原提用缺少相符的操作收据");
    if (usage.state === "in_use") {
      if (usage.revision !== 1) return bad("原用箱提用状态不一致");
      return;
    }
    const presentation = usage.presentation, decision = usage.decision;
    if (!presentation || time(presentation.occurredAt) < time(usage.issue.occurredAt)
      || (usage.state === "awaiting_receipt" ? decision !== null : !decision || time(decision.occurredAt) < time(presentation.occurredAt)))
      return bad("原呈交或场站接收事实不完整");
    if (decision) {
      const prior = await repository.version(usage.id, usage.revision - 1), presented = await repository.operation(presentation.operationId);
      if (!prior || !consistent(cycleAnchor(prior), cycleAnchor(usage)) || !consistent(prior.presentation, presentation) || presented.status !== "recorded"
        || presented.receipt.action !== "present_return" || !matchesContainerUsageReceipt(prior, presented.receipt, presented.receipt.actorId))
        return bad("实收或拒收缺少原同次呈交凭据");
    }
    const last = await repository.operation(decision?.operationId ?? presentation.operationId), action = usage.state === "returned" ? "receive_return"
      : usage.state === "return_rejected" ? "reject_return" : "present_return";
    if (last.status !== "recorded" || last.receipt.action !== action || !matchesContainerUsageReceipt(usage, last.receipt, last.receipt.actorId))
      return bad("原用箱状态缺少相符的收据");
  }
  read(principal: CorePrincipal, orderId: string): Promise<CustomerContainerUsage> {
    return this.execution.run({ principal, permission: "orders:self", purpose: "business", write: false },
      (store, access) => this.readIn({ principal, store, access }, orderId));
  }
  /** 供原合同或逐合同项目总览同事务调用；不授予设备轨迹或费用读取权。 */
  async readIn(context: Context, orderId: string): Promise<CustomerContainerUsage> {
    const order = await this.orderIn(context, orderId), terms = await this.termsIn(context, order);
    const facts = await this.fulfillment.fulfillmentIn(context, orderId);
    if (facts.orderId !== order.id) return bad("原合同交付事实无法核对");
    const positiveLines = facts.balances.filter(balance => compare(decimal(balance.contracted), exact(0n)) > 0);
    const delivered = order.state === "customer_confirmed" && positiveLines.length > 0
      && positiveLines.every(balance => compare(decimal(balance.delivered), decimal(balance.contracted)) === 0) ? "delivered"
      : facts.balances.some(balance => compare(decimal(balance.delivered), exact(0n)) > 0) ? "partially_delivered" : "not_confirmed";
    const rows = new Map<string, CustomerContainerUsageRow>();
    if (terms.length) for (const binding of await context.store.containers.bindings({ orderId })) {
      if (binding.orderId !== order.id || binding.tenantId !== order.tenantId || binding.enterpriseId !== order.enterpriseId)
        return bad("装箱对象不属于本合同");
      const packed = await context.store.containers.version("binding", binding.id, 1);
      if (!packed || packed.state !== "packed" || packed.revision !== 1 || packed.id !== binding.id || packed.containerId !== binding.containerId
        || packed.containerRevision !== binding.containerRevision || packed.orderId !== order.id || packed.tenantId !== order.tenantId
        || packed.enterpriseId !== order.enterpriseId || packed.packedAt !== binding.packedAt) return bad("缺少本单准确原装箱版本");
      const match = await context.store.containerUsage.covering(packed.containerId, packed.packedAt);
      if (!match) continue;
      const usage = ContainerUsageSchema.parse(match);
      if (usage.tenantId !== order.tenantId || usage.container.id !== packed.containerId || time(usage.issue.occurredAt) > time(packed.packedAt)
        || usage.state === "returned" && (!usage.decision || time(usage.decision.occurredAt) <= time(packed.packedAt))) return bad("用箱周期与本单装箱时间不符");
      const term = terms.find(row => row.reference === usage.agreement.reference && row.version === usage.agreement.version);
      if (!term) continue;
      if (usage.container.version !== packed.containerRevision || usage.container.registry !== packed.registry || usage.container.identifier !== packed.identifier
        || usage.container.containerType !== packed.containerType || usage.state === "returned" && (binding.state !== "unpacked" || !binding.unpackedAt
          || time(binding.unpackedAt) > time(usage.decision!.occurredAt))) return bad("原箱或装拆区间与本次用箱约定不相符");
      if (rows.has(usage.id)) continue;
      await this.verifiedCycleIn(context, usage);
      const { registry, identifier, containerType } = usage.container, note = (value: { occurredAt: string; condition: string }) => ({ occurredAt: value.occurredAt, condition: value.condition });
      rows.set(usage.id, CustomerContainerUsageRow.parse({ id: usage.id, revision: usage.revision, state: usage.state,
        box: { registry, identifier, containerType }, term, returnStation: usage.destination.title, dueAt: usage.dueAt, freeUntil: usage.agreement.freeUntil,
        issued: note(usage.issue), presentation: usage.presentation ? note(usage.presentation) : null,
        decision: usage.decision ? { ...note(usage.decision), result: usage.decision.decision } : null }));
    }
    const current = await this.orderIn(context, orderId);
    if (current.revision !== order.revision || current.quoteId !== order.quoteId || current.quoteVersion !== order.quoteVersion
      || current.enterpriseId !== order.enterpriseId || current.customerId !== order.customerId)
      throw new MultimodalError("revision_conflict", "原合同已变化，请重新读取");
    return CustomerContainerUsage.parse({ orderId, orderRevision: order.revision, delivery: delivered,
      status: !terms.length ? "not_agreed" : rows.size ? "available" : "awaiting_original_records",
      rows: [...rows.values()].sort((a, b) => a.issued.occurredAt.localeCompare(b.issued.occurredAt) || a.id.localeCompare(b.id)) });
  }
}
