/** 原订单动作的授权与提交围栏；客户、平台分派和企业经营逐一核权，政府读取不能代企业经营。 */
import { createHash, randomUUID } from "node:crypto";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { Id, MultimodalError } from "../contracts";
import { assertOperationsEnterprises } from "../reporting/operations/access";
import { qualificationValidity } from "../directory";
import { OrderDocumentSchema, OrdersReceiptSchema, type OrderDocument, type OrderPermission, type OrderRecordKind, type OrderRecordOf, type OrdersReceipt, type Quote } from "./contracts";
import type { OrdersContext, OrdersDependencies, OrdersEvent, OrdersExecution } from "./ports";
import { payloadForShare } from "./rules";
import { assertProjectCoordinationReceiptIn } from "./project-coordination-receipts";
import { assertTrunkFailureReleaseIn } from "./trunk-failure-receipts";

export const orderConflict = (message: string): never => { throw new MultimodalError("state_conflict", message); };
export const orderDenied = (message: string): never => { throw new MultimodalError("denied", message); };
export function expectedOrderRevision(value: { revision: number } | undefined, expected: number) {
  if ((value?.revision ?? 0) !== expected) throw new MultimodalError("revision_conflict", "原需求或合同版本已变化，请重新读取");
  if (expected >= Number.MAX_SAFE_INTEGER - 1) orderConflict("对象修订已到上限");
}
/** 原办理与同号读取共用同一指纹，读取不得改变动作、主体或命令字段。 */
export function ordersOperationFingerprint(principal: CorePrincipal, permission: OrderPermission, action: OrdersReceipt["action"], target: string | null, input: unknown): string {
  return createHash("sha256").update(JSON.stringify([principal.tenantId, principal.subjectId, principal.audience, permission, action, target, input])).digest("hex");
}
export class OrdersWorkflow {
  constructor(readonly execution: OrdersExecution, readonly dependencies: OrdersDependencies, readonly clock: () => Date) {}
  context(principal: CorePrincipal, context: Omit<OrdersContext, "principal">): OrdersContext {
    if (principal.tenantId !== context.access.tenantId || principal.subjectId !== context.access.userId) orderDenied("原认证与当前业务范围不符");
    return { ...context, principal };
  }
  require(context: OrdersContext, permission: OrderPermission) {
    this.context(context.principal, context);
    if (!context.access.orderPermissions.includes(permission)) orderDenied("缺少当前订单办理权限");
    if (permission === "orders:self" ? context.principal.audience !== "client" : context.principal.audience !== "operator") orderDenied("当前入口与原认证受众不符");
  }
  customer(context: OrdersContext, userId: string) {
    this.require(context, "orders:self"); if (userId !== context.access.userId) orderDenied("不能读取或办理他人的需求与订单");
  }
  pool(context: OrdersContext) {
    this.require(context, "inquiries:assign");
    assertOperationsEnterprises(context.access, []);
  }
  async enterprise(context: OrdersContext, enterpriseId: string, permission: OrderPermission, write = false, newBusiness = false) {
    this.require(context, permission);
    if (write && (context.access.supervisionRead || context.access.operationsRead || context.access.globalRead))
      orderDenied("平台及监管身份不能代物流企业受理、报价或办理合同");
    const enterprise = await context.store.find(Id.parse(enterpriseId));
    if (!enterprise || enterprise.tenantId !== context.access.tenantId) throw new MultimodalError("not_found", "企业不存在或不可见");
    if (context.access.operationsRead) assertOperationsEnterprises(context.access, [enterpriseId]);
    const scope = context.access.dataScope === "all" || context.access.dataScope === "own" && enterprise.createdBy === context.access.userId
      || context.access.dataScope === "organization" && context.access.organizationId !== null && context.access.organizationId === enterprise.organizationId;
    if (!write && context.access.supervisionRead && context.access.dataScope === "all") return enterprise;
    const member = (await context.store.members(enterpriseId)).find(value => value.userId === context.access.userId && value.active);
    if (!scope || !member || write && !["administrator", "business"].includes(member.role)) orderDenied("当前企业成员或岗位不能办理订单业务");
    if (write && !["active", "suspended"].includes(enterprise.state) || newBusiness && enterprise.state !== "active") orderConflict("企业尚未开通或已停止新增业务");
    return enterprise;
  }
  async customerParty(context: OrdersContext, enterpriseId: string, customerId: string, userId: string, write = false, active = false) {
    const party = await context.store.directory.party(enterpriseId, Id.parse(customerId));
    if (!party || party.tenantId !== context.access.tenantId || party.enterpriseId !== enterpriseId || party.kind !== "customer" || party.state === "deleted"
      || active && party.state !== "active") throw new MultimodalError("not_found", "原合同客户不存在或当前不可办理");
    const member = (await context.store.directory.customerMembers(enterpriseId, customerId)).find(value => value.userId === userId && value.active);
    if (!member || write && !["administrator", "business"].includes(member.role)) orderDenied("原客户成员关系或业务岗位未生效");
    return party;
  }
  async get<Kind extends OrderRecordKind>(context: OrdersContext, kind: Kind, id: string): Promise<OrderRecordOf<Kind>> {
    const value = await context.store.orders.get(kind, Id.parse(id));
    if (!value || value.tenantId !== context.access.tenantId) throw new MultimodalError("not_found", "需求或合同对象不存在或不可见");
    return value;
  }
  stamp(context: OrdersContext, previous?: { id: string; revision: number; createdBy: string; createdAt: string }) {
    expectedOrderRevision(previous, previous?.revision ?? 0); const now = this.clock().toISOString();
    return { id: previous?.id ?? randomUUID(), tenantId: context.access.tenantId, revision: (previous?.revision ?? 0) + 1,
      createdBy: previous?.createdBy ?? context.access.userId, createdAt: previous?.createdAt ?? now, updatedBy: context.access.userId, updatedAt: now };
  }
  result(context: OrdersContext, operationId: string, action: OrdersReceipt["action"], enterpriseId: string | null, requesterUserId: string, documents: OrderDocument[], projects?: OrdersReceipt["projects"]) {
    return OrdersReceiptSchema.parse({ operationId, action, tenantId: context.access.tenantId, enterpriseId, requesterUserId,
      ...(projects ? { projects } : {}),
      records: [...new Map(documents.map(document => [document.value.id, { kind: document.kind, id: document.value.id, revision: document.value.revision, state: document.value.state }])).values()] });
  }
  async assertReceipt(context: OrdersContext, receipt: OrdersReceipt, permission?: OrderPermission) {
    this.context(context.principal, context);
    if (receipt.tenantId !== context.access.tenantId) orderDenied("原订单收据范围不符");
    const coordinationResponse = receipt.action === "respond_project_coordinator";
    if (receipt.coordinationResponse && !coordinationResponse) orderDenied("协调答复不能附在其他订单动作收据中");
    if (coordinationResponse) await assertProjectCoordinationReceiptIn(context, receipt);
    if (context.principal.audience === "client") {
      this.customer(context, receipt.requesterUserId);
      if (receipt.enterpriseId && !coordinationResponse) {
        const record = receipt.records.find(value => ["quote", "order", "delivery"].includes(value.kind));
        if (!record) orderDenied("该企业收据不是客户办理结果");
        const value = await this.get(context, record!.kind, record!.id);
        if (!("customerId" in value)) orderDenied("原客户关系缺失");
        await this.customerParty(context, receipt.enterpriseId, (value as { customerId: string }).customerId, receipt.requesterUserId);
      }
    } else if (receipt.enterpriseId) await this.enterprise(context, receipt.enterpriseId, permission ?? "orders:read", Boolean(permission));
    else this.pool(context);
    for (const reference of receipt.records) {
      const value = await this.get(context, reference.kind, reference.id), document = OrderDocumentSchema.parse({ kind: reference.kind, value });
      const saved = await context.store.orders.version(reference.kind, reference.id, reference.revision);
      if (!saved || saved.tenantId !== receipt.tenantId || saved.id !== reference.id || saved.revision !== reference.revision || saved.state !== reference.state)
        orderDenied("原订单收据缺少相符的历史版本");
      if ("enterpriseId" in value && receipt.enterpriseId !== null && value.enterpriseId !== receipt.enterpriseId) orderDenied("原收据包含其他企业对象");
      const requester = "requesterUserId" in value ? value.requesterUserId : "customerUserId" in value ? value.customerUserId
        : document.kind === "delivery" ? (await this.get(context, "order", document.value.orderId)).customerUserId
          : "demandId" in value ? (await this.get(context, "demand", value.demandId)).requesterUserId : null;
      if (requester !== receipt.requesterUserId) orderDenied("原收据与原需求拥有者不符");
      if (context.principal.audience === "client" && "customerId" in value && "enterpriseId" in value)
        await this.customerParty(context, value.enterpriseId, value.customerId, context.access.userId);
    }
    for (const reference of receipt.projects ?? []) {
      const project = await context.store.orders.projectVersion(reference.id, reference.revision);
      if (!project || project.tenantId !== receipt.tenantId || project.requesterUserId !== receipt.requesterUserId) orderDenied("原收据缺少准确项目版本");
      if (context.principal.audience === "client") this.customer(context, project!.requesterUserId);
      else if (receipt.enterpriseId && !coordinationResponse && !receipt.records.some(value => value.kind === "order" || value.kind === "quote")) orderDenied("企业收据不能借项目引用取得其他合同范围");
    }
    if (receipt.action === "release_trunk_failure") {
      const reference = receipt.records.find(value => value.kind === "order"), order = reference ? await context.store.orders.version("order", reference.id, reference.revision) : undefined;
      if (!order?.trunkFailureRelease) return orderConflict("原成团解除缺少准确合同结果");
      await assertTrunkFailureReleaseIn(context, order.trunkFailureRelease.releasedShare, receipt, this.dependencies.trunkFailures);
    }
  }
  change<Input extends { operationId: string }>(principal: CorePrincipal, permission: OrderPermission, action: OrdersReceipt["action"], target: string | null, input: Input,
    startsNewBusiness: boolean, work: (context: OrdersContext) => Promise<OrdersReceipt>,
    afterReceipt?: (context: OrdersContext, receipt: OrdersReceipt) => Promise<void>) {
    const fingerprint = ordersOperationFingerprint(principal, permission, action, target, input);
    return this.execution.run({ principal, permission, purpose: "business", write: true, startsNewBusiness }, async (store, access) => {
      const context = this.context(principal, { store, access }); this.require(context, permission);
      const previous = await store.orders.operation(input.operationId);
      if (previous.status !== "absent") {
        if (previous.status !== "recorded" || previous.receipt.actorId !== access.userId || previous.receipt.fingerprint !== fingerprint) throw new MultimodalError("operation_conflict", "原操作号已用于其他办理");
        await this.assertReceipt(context, previous.receipt, permission);
        const { actorId: _actor, fingerprint: _fingerprint, ...receipt } = previous.receipt; return receipt;
      }
      const receipt = await work(context);
      await store.orders.saveReceipt({ ...receipt, actorId: access.userId, fingerprint });
      // 原参加者有时必须消费已保存的根收据；仍在同一Native提交前，失败连根结果一起回滚。重放不再调用。
      if (afterReceipt) await afterReceipt(context, receipt);
      return receipt;
    });
  }
  async event(context: OrdersContext, receipt: OrdersReceipt, type: OrdersEvent["type"], evidence: string) {
    if (!this.dependencies.events) orderConflict("原业务事件与通知尚未接入，本次动作未提交");
    const reference = receipt.records[0], saved = await this.get(context, reference.kind, reference.id);
    if (saved.revision !== reference.revision || saved.state !== reference.state) orderConflict("事件原对象版本与本次已存结果不符，不能替换为后来的状态");
    await this.dependencies.events!.appendIn(context, { tenantId: receipt.tenantId, enterpriseId: receipt.enterpriseId, operationId: receipt.operationId,
      type, requesterUserId: receipt.requesterUserId, record: reference, evidence, occurredAt: saved.updatedAt });
  }
  async currentQuoteParties(context: OrdersContext, quote: Quote) {
    const seller = await context.store.find(quote.enterpriseId), customer = await this.customerParty(context, quote.enterpriseId, quote.customerId, quote.customerUserId, false, true);
    const account = await context.store.directory.account(quote.enterpriseId, quote.collectionAccount.id);
    if (!seller || seller.tenantId !== context.access.tenantId || seller.state !== "active" || seller.legalName !== quote.seller.legalName || seller.creditCode !== quote.seller.creditCode
      || customer.legalName !== quote.customer.legalName || customer.registrationCode !== quote.customer.registrationCode || !account || account.state !== "verified" || account.partyId !== null
      || account.accountNumber !== quote.collectionAccount.accountNumber || account.accountName !== seller.legalName || account.currency !== "CNY") orderConflict("签约主体、原客户或收款账户已变化，须重新核实报价");
    const qualifications = (await context.store.directory.qualifications(quote.enterpriseId, null)).filter(value => qualificationValidity(value, this.clock()) === "valid");
    if (!qualifications.some(value => value.category === "business-license")) orderConflict("企业缺少当前有效主体资格");
    const demand = await this.get(context, "demand", quote.demandId), share = await this.get(context, "share", quote.shareId);
    if (share.demandId !== demand.id || demand.requesterUserId !== quote.customerUserId) orderConflict("报价与原需求份额关系不符");
    const payload = payloadForShare(demand.payload, share.allocations);
    if (payload.kind === "transport") {
      if (payload.cargo.some(line => [line.dangerousGoods, line.coldChain, line.oversize].includes("unknown"))) orderConflict("本份额特殊货物资料尚待核实");
      if (payload.cargo.some(line => line.dangerousGoods === "yes") && !qualifications.some(value => value.category === "special-cargo" && value.scopes.includes("dangerous-goods")))
        orderConflict("危险货物报价缺少当前专项资格");
    }
    for (const line of quote.calculation?.lines ?? []) {
      const scope = line.status === "ready" ? line.snapshot.charge.serviceScope : null;
      if (scope && !qualifications.some(value => value.scopes.includes(scope))) orderConflict("企业缺少报价所需的当前经营资格");
    }
  }
}
