/** 在原Native整体替换未外发审批；原保存／审批方法决定额度，各子申请独立登记真实票据，原号只读历史。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { MultimodalError } from "../../contracts";
import { InvoiceId, InvoiceRequestSchema, SaveInvoiceRequest, type InvoiceRequest, type InvoicePermission } from "../contracts";
import type { InvoiceAccess, InvoiceStore, InvoiceSources } from "../ports";
import { invoiceConflict, invoiceQuota, sameInvoiceAmounts } from "../ledger";
import { assertInvoiceRequestOriginalScope } from "../documents";
import { CommitInvoiceRequestSplit, PrepareInvoiceRequestSplit, InvoiceRequestSplitFamily,
  CustomerInvoiceRequestSplitFamily, type StoredInvoiceRequestSplitReceipt, type InvoiceRequestSplitPreparation,
  type InvoiceRequestSplitReceipt, type InvoiceRequestSplitLookup, type InvoiceRequestSplitFamilyLookup,
  type CustomerInvoiceRequestSplitLookup } from "./contracts";
import { assertStoredInvoiceRequestSplit, publicInvoiceRequestSplit } from "./integrity";
import { prepareInvoiceSplitIn } from "./selection";
import type { InvoiceRequestSplitContext, InvoiceRequestSplitJoined, InvoiceRequestSplitOptions } from "./ports";

const denied = (): never => { throw new MultimodalError("denied", "当前身份无权读取或办理该原分票范围"); };
export class InvoiceRequestSplitService {
  constructor(private readonly options: InvoiceRequestSplitOptions) {}
  private async context(principal: CorePrincipal, store: InvoiceStore, access: InvoiceAccess, enterpriseId: string,
    customerId?: string): Promise<InvoiceRequestSplitContext> {
    InvoiceId.parse(enterpriseId);
    if (principal.tenantId !== access.tenantId || principal.subjectId !== access.userId) return denied();
    if (customerId) {
      InvoiceId.parse(customerId);
      if (principal.audience !== "client" || !access.invoicePermissions?.includes("invoices:self")) return denied();
      const enterprise = await store.find(enterpriseId), party = await store.directory.party(enterpriseId, customerId),
        member = (await store.directory.customerMembers(enterpriseId, customerId)).find(value => value.userId === access.userId && value.active);
      if (!enterprise || enterprise.tenantId !== access.tenantId || !party || party.tenantId !== access.tenantId
        || party.enterpriseId !== enterpriseId || party.kind !== "customer" || party.state === "deleted" || !member) return denied();
      return { store, access, enterprise, principal };
    }
    if (principal.audience !== "operator") return denied();
    const context = await this.options.runner.context(store, access, enterpriseId);
    await this.options.runner.authorize(context, "invoices:read"); return { ...context, principal };
  }
  private joined(context: InvoiceRequestSplitContext): InvoiceRequestSplitJoined {
    const native = this.options.nativeIn(context), repository = this.options.repositoryIn(context, native);
    if (!native || "$transaction" in native || typeof native.$queryRaw !== "function" || typeof native.$executeRaw !== "function"
      || repository.native !== native || repository.tenantId !== context.access.tenantId)
      throw new MultimodalError("denied", "分票仓储必须持有原同Native及租户，不能另建事务");
    return { native, repository };
  }
  private async readable(context: InvoiceRequestSplitContext, request: InvoiceRequest, customerId?: string) {
    if (request.tenantId !== context.access.tenantId || request.enterpriseId !== context.enterprise.id) return denied();
    if (!customerId) { await this.options.runner.assertResultAccess(context, { kind: "request", value: request }); return; }
    assertInvoiceRequestOriginalScope(request, context.enterprise.id);
    if (request.purpose !== "business" || request.colour !== "blue" || request.counterpartyId !== customerId) return denied();
    for (const line of request.lines) {
      const basis = line.basis, charge = await context.store.settlements.charge(context.enterprise.id, line.chargeId);
      if (!basis || line.rawOriginal || line.originalAllocationId || !charge || charge.tenantId !== context.access.tenantId
        || charge.enterpriseId !== context.enterprise.id || charge.counterpartyId !== customerId || charge.direction !== "receivable"
        || basis.tenantId !== context.access.tenantId || basis.enterpriseId !== context.enterprise.id || basis.counterpartyId !== customerId
        || basis.direction !== "outgoing" || basis.chargeId !== line.chargeId) return denied();
      const references = [charge.business, basis.business].filter((value, index, all) => all.findIndex(item => item.kind === value.kind && item.id === value.id) === index);
      for (const business of references) {
        const fact: Awaited<ReturnType<InvoiceSources["customerBusiness"]>> = await this.options.runner.sources.customerBusiness?.(context.store, context.access, context.enterprise.id, customerId, business);
        if (!fact || fact.tenantId !== context.access.tenantId || fact.enterpriseId !== context.enterprise.id || fact.customerId !== customerId
          || fact.userId !== context.access.userId || fact.business.kind !== business.kind || fact.business.id !== business.id) return denied();
      }
    }
  }
  private async currentFamily(context: InvoiceRequestSplitContext, joined: InvoiceRequestSplitJoined,
    input: StoredInvoiceRequestSplitReceipt, customerId?: string) {
    const receipt = assertStoredInvoiceRequestSplit(input), links = await joined.repository.links(context.enterprise.id, receipt.operationId);
    if (links.length !== receipt.children.length || links.some((link, index) => link.parentRequestId !== receipt.parentRequestId
      || link.childRequestId !== receipt.children[index].id || link.ordinal !== index + 1)) invoiceConflict("分票原关联缺失或与不可变收据不一致");
    const current: InvoiceRequest[] = [];
    for (const historical of [receipt.parent, ...receipt.children]) {
      const raw = await context.store.invoices.request(context.enterprise.id, historical.id);
      if (!raw) return denied();
      const value = InvoiceRequestSchema.parse(raw);
      if (value.id !== historical.id || value.revision < historical.revision) invoiceConflict("分票关联的原申请缺失或修订倒退");
      current.push(value);
    }
    // 先读全关系，再对当次原文和当前关联逐业务复权，历史金额不由当前对象替换。
    for (const request of [receipt.original, receipt.parent, ...receipt.children, ...current]) await this.readable(context, request, customerId);
    await this.context(context.principal, context.store, context.access, context.enterprise.id, customerId);
    return { receipt, current };
  }
  /** 通知按当前收件人读权核整票族；原办理人收据接口继续单独核actor。 */
  async assertFamilyReadIn(principal: CorePrincipal, store: InvoiceStore, access: InvoiceAccess,
    input: StoredInvoiceRequestSplitReceipt, customerId?: string): Promise<void> {
    const receipt = assertStoredInvoiceRequestSplit(input);
    if (receipt.tenantId !== principal.tenantId || principal.audience === "client" && customerId === undefined) return denied();
    if (customerId !== undefined) InvoiceId.parse(customerId);
    const context = await this.context(principal, store, access, receipt.enterpriseId, customerId), joined = this.joined(context),
      original = await joined.repository.operation(receipt.operationId);
    if (original.status !== "recorded" || requestFingerprint(assertStoredInvoiceRequestSplit(original.receipt)) !== requestFingerprint(receipt))
      invoiceConflict("原分票独立收据未保存或与本次通知原文不一致");
    await this.currentFamily(context, joined, receipt, customerId);
    if (this.joined(context).native !== joined.native) return denied();
  }
  async receiptIn(principal: CorePrincipal, store: InvoiceStore, access: InvoiceAccess, input: StoredInvoiceRequestSplitReceipt): Promise<InvoiceRequestSplitReceipt> {
    const receipt = assertStoredInvoiceRequestSplit(input);
    if (principal.audience !== "operator" || receipt.actorId !== principal.subjectId || receipt.tenantId !== principal.tenantId) return denied();
    const context = await this.context(principal, store, access, receipt.enterpriseId), joined = this.joined(context);
    await this.currentFamily(context, joined, receipt); return publicInvoiceRequestSplit(receipt);
  }
  originalReceipt(principal: CorePrincipal, enterpriseId: string, operationId: string): Promise<InvoiceRequestSplitLookup> {
    InvoiceId.parse(operationId);
    return this.options.execution.run({ principal, permission: "invoices:read", purpose: "original_receipt" }, async (store, access) => {
      const context = await this.context(principal, store, access, enterpriseId), joined = this.joined(context), prior = await joined.repository.operation(operationId);
      if (prior.status === "other") throw new MultimodalError("operation_conflict", "该原操作号属于其他领域");
      if (prior.status === "absent") { await this.context(principal, store, access, enterpriseId); return { status: "absent" as const }; }
      if (prior.receipt.enterpriseId !== enterpriseId) return denied();
      return { status: "recorded" as const, receipt: await this.receiptIn(principal, store, access, prior.receipt) };
    });
  }
  prepare(principal: CorePrincipal, enterpriseId: string, parentRequestId: string, input: unknown): Promise<InvoiceRequestSplitPreparation> {
    InvoiceId.parse(parentRequestId); const command = PrepareInvoiceRequestSplit.parse(input);
    return this.options.execution.run({ principal, permission: "invoices:read", purpose: "business" }, async (store, access) => {
      const context = await this.context(principal, store, access, enterpriseId); this.joined(context);
      const result = await prepareInvoiceSplitIn(context, this.options.runner, this.options.quotaSources, parentRequestId, command);
      await this.readable(context, result.original); await this.context(principal, store, access, enterpriseId); return result;
    });
  }
  private async before(context: InvoiceRequestSplitContext, permission: InvoicePermission, action: string, input: unknown) {
    await this.options.runner.sources.changes?.beforeIn?.(context, { permission, action, input });
  }
  split(principal: CorePrincipal, enterpriseId: string, parentRequestId: string, input: unknown): Promise<InvoiceRequestSplitReceipt> {
    InvoiceId.parse(parentRequestId); const command = CommitInvoiceRequestSplit.parse(input),
      fingerprint = requestFingerprint({ actorId: principal.subjectId, enterpriseId, parentRequestId, action: "split-approved-request", command });
    return this.options.execution.run({ principal, permission: "invoices:review", purpose: "business", write: true }, async (store, access) => {
      const context = await this.context(principal, store, access, enterpriseId), joined = this.joined(context), prior = await joined.repository.operation(command.operationId);
      if (prior.status === "other") throw new MultimodalError("operation_conflict", "该操作号已由其他领域占用");
      if (prior.status === "recorded") {
        if (prior.receipt.actorId !== access.userId || prior.receipt.fingerprint !== fingerprint || prior.receipt.parentRequestId !== parentRequestId)
          throw new MultimodalError("operation_conflict", "原分票操作号已有不同办理人、申请或内容");
        return this.receiptIn(principal, store, access, prior.receipt);
      }
      context.write = true;
      await this.options.runner.authorize(context, "invoices:prepare", true); await this.options.runner.authorize(context, "invoices:review", true);
      if (!["active", "suspended"].includes(context.enterprise.state)) invoiceConflict("企业尚未开通原票据业务，不能执行新的分票");
      await this.options.assertWriteIn(context, joined.native, command.operationId);
      const prepared = await prepareInvoiceSplitIn(context, this.options.runner, this.options.quotaSources, parentRequestId, command);
      this.options.runner.expected(prepared.original, command.expectedRevision);
      if (prepared.sourceFingerprint !== command.sourceFingerprint) throw new MultimodalError("revision_conflict", "原申请、额度或分摊已变化，请重新准备");
      const withdraw = { operationId: command.operationId, expectedRevision: prepared.original.revision,
        decision: "withdraw" as const, externalReference: null, evidence: command.evidence };
      await this.before(context, "invoices:prepare", `invoice-request-withdraw:${parentRequestId}`, withdraw);
      const parent = (await this.options.requests.decideIn(context, parentRequestId, withdraw)).value, children: InvoiceRequest[] = [];
      const origin = prepared.original.reissue;
      for (const part of command.parts) {
        const save = SaveInvoiceRequest.parse({ operationId: command.operationId, expectedRevision: 0, colour: "blue", lines: part.lines, evidence: command.evidence,
          ...(origin ? { reissue: { redBookId: origin.redBookId, fact: origin.fact } } : {}) });
        await this.before(context, "invoices:prepare", "invoice-request-save", save);
        let child = (await this.options.requests.saveIn(context, save)).value;
        for (const decision of ["submit", "approve"] as const) {
          const value = { operationId: command.operationId, expectedRevision: child.revision, decision, externalReference: null, evidence: command.evidence },
            permission = decision === "submit" ? "invoices:prepare" : "invoices:review";
          await this.before(context, permission, `invoice-request-${decision}:${child.id}`, value);
          child = (await this.options.requests.decideIn(context, child.id, value)).value;
        }
        children.push(child);
      }
      const receipt = assertStoredInvoiceRequestSplit({ operationId: command.operationId, enterpriseId, parentRequestId, original: prepared.original,
        parent, children, recordedAt: this.options.runner.clock().toISOString(), tenantId: access.tenantId, actorId: access.userId,
        audience: "operator", fingerprint, enterprise: context.enterprise });
      for (const { quota } of prepared.quotas) {
        const basis = await this.options.runner.basis(context, quota.chargeId), facts = await this.options.runner.facts(context, quota.chargeId),
          current = invoiceQuota(basis, facts.allocations, facts.requests, facts.books, facts.observations);
        if (!sameInvoiceAmounts(current.eligible, quota.eligible) || !sameInvoiceAmounts(current.blue, quota.blue)
          || !sameInvoiceAmounts(current.red, quota.red) || !sameInvoiceAmounts(current.reserved, quota.reserved)
          || current.frozen !== quota.frozen || requestFingerprint(current.available) !== requestFingerprint(quota.available))
          invoiceConflict("原审批占用未完整转换到子申请，不能保存部分分票结果");
      }
      await joined.repository.saveReceipt(receipt);
      await this.options.afterSplitIn(context, receipt);
      await this.currentFamily(context, joined, receipt);
      await this.options.runner.authorize(await this.options.runner.context(store, access, enterpriseId), "invoices:prepare", true);
      await this.options.runner.authorize(await this.options.runner.context(store, access, enterpriseId), "invoices:review", true);
      return publicInvoiceRequestSplit(receipt);
    });
  }
  private async familyIn(context: InvoiceRequestSplitContext, parentRequestId: string, customerId?: string) {
    const joined = this.joined(context), parent = await context.store.invoices.request(context.enterprise.id, parentRequestId);
    if (!parent) return denied();
    await this.readable(context, InvoiceRequestSchema.parse(parent), customerId);
    const operationId = await joined.repository.parentOperation(context.enterprise.id, parentRequestId);
    if (!operationId) { await this.context(context.principal, context.store, context.access, context.enterprise.id, customerId); return { status: "absent" as const }; }
    const original = await joined.repository.operation(operationId);
    if (original.status !== "recorded" || original.receipt.enterpriseId !== context.enterprise.id || original.receipt.parentRequestId !== parentRequestId)
      return invoiceConflict("原分票关系没有对应的独立原收据");
    const result = await this.currentFamily(context, joined, original.receipt, customerId);
    return { status: "recorded" as const, result };
  }
  family(principal: CorePrincipal, enterpriseId: string, parentRequestId: string): Promise<InvoiceRequestSplitFamilyLookup> {
    InvoiceId.parse(parentRequestId);
    return this.options.execution.run({ principal, permission: "invoices:read", purpose: "business" }, async (store, access) => {
      const context = await this.context(principal, store, access, enterpriseId), value = await this.familyIn(context, parentRequestId);
      return value.status === "absent" ? value : { status: "recorded" as const,
        family: InvoiceRequestSplitFamily.parse({ receipt: publicInvoiceRequestSplit(value.result.receipt), current: value.result.current }) };
    });
  }
  customerFamily(principal: CorePrincipal, enterpriseId: string, customerId: string, parentRequestId: string): Promise<CustomerInvoiceRequestSplitLookup> {
    InvoiceId.parse(parentRequestId); InvoiceId.parse(customerId);
    if (principal.audience !== "client") return denied();
    return this.options.execution.run({ principal, permission: "invoices:self", purpose: "business" }, async (store, access) => {
      const context = await this.context(principal, store, access, enterpriseId, customerId), value = await this.familyIn(context, parentRequestId, customerId);
      if (value.status === "absent") return value;
      const { receipt, current } = value.result, project = (original: InvoiceRequest, current: InvoiceRequest) => ({ id: current.id,
        revision: current.revision, state: current.state, approvedAmounts: original.amounts, currentAmounts: current.amounts,
        documentId: current.documentId, sourceUpdatedAt: current.updatedAt });
      return { status: "recorded" as const, family: CustomerInvoiceRequestSplitFamily.parse({ enterpriseId, customerId, parentRequestId,
        recordedAt: receipt.recordedAt, parent: project(receipt.original, current[0]),
        children: receipt.children.map((child, index) => project(child, current[index + 1])) }) };
    });
  }
}
