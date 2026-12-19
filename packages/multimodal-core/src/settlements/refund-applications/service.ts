/** 待审退款申请保留原意图，提交/退回/撤回不占额；原退款办理和资金结果仍由money域决定。 */
import { randomUUID } from "node:crypto";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "../../contracts";
import { RefundSchema, SettlementId, type Refund } from "../contracts";
import type { SettlementContext, SettlementContextRunner } from "../context";
import type { SettlementAccess, SettlementSources } from "../ports";
import { PrepareRefundApplication, RefundApplication, RefundApplicationPreview, RefundApplicationQuery, RefundApplicationReceipt, RefundApplicationReceiptView,
  refundApplicationView as view, RefundDraftMaterial, ReviewRefundApplication, SubmitRefundApplication, WithdrawRefundApplication } from "./contracts";
import type { RefundApplicationExecution, RefundApplicationStore, StoredRefundApplicationReceipt } from "./ports";
import { assertRefundApplication } from "./postgres";
import { assertSettlementReceiptAuthority } from "../receipt-authority";
import { readSettlementScopeIn } from "../list-scope/service";
type Context = SettlementContext & { store: RefundApplicationStore; principal: CorePrincipal; customerId: string | null };
const deny = (): never => { throw new MultimodalError("denied", "当前身份无权读取或提交该退款申请"); };
const conflict = (message: string): never => { throw new MultimodalError("state_conflict", message); };
const intent = (value: Refund) => requestFingerprint({ movementId: value.movementId, accountId: value.accountId, allocations: value.allocations,
  unallocatedAmount: value.unallocatedAmount, amount: value.amount, changeSourceId: value.changeSourceId, reason: value.reason });
export class RefundApplicationService {
  constructor(private readonly execution: RefundApplicationExecution, private readonly runner: SettlementContextRunner) {}
  private async context(principal: CorePrincipal, store: RefundApplicationStore, access: SettlementAccess, enterpriseId: string, customerId: string | null, write: boolean): Promise<Context> {
    SettlementId.parse(enterpriseId); if (customerId) SettlementId.parse(customerId);
    if (principal.tenantId !== access.tenantId || principal.subjectId !== access.userId || !["client", "operator"].includes(principal.audience)) return deny();
    if (principal.audience === "operator") {
      if (customerId) return deny(); const context = await this.runner.context(store, access, enterpriseId);
      await this.runner.authorize(context, write ? "settlements:prepare" : "settlements:read", write); return { ...context, store, principal, customerId };
    }
    if (!customerId || !access.settlementPermissions?.includes("settlements:self")) return deny();
    const enterprise = await store.find(enterpriseId), customer = await store.directory.party(enterpriseId, customerId);
    const member = (await store.directory.customerMembers(enterpriseId, customerId)).find(row => row.userId === access.userId && row.active);
    if (!enterprise || enterprise.tenantId !== access.tenantId || !customer || customer.kind !== "customer" || customer.state === "deleted"
      || !member || write && !["administrator", "finance"].includes(member.role)) return deny();
    return { store, access, enterprise, principal, customerId };
  }
  private run<T>(principal: CorePrincipal, enterpriseId: string, customerId: string | null, write: boolean, work: (context: Context) => Promise<T>, original = false) {
    return this.execution.run({ principal, permission: principal.audience === "client" ? "settlements:self" : write ? "settlements:prepare" : "settlements:read",
      purpose: original ? "original_receipt" : "business", write, startsNewBusiness: false }, async (store, access) => work(await this.context(principal, store, access, enterpriseId, customerId, write)));
  }
  private async refund(context: Context, id: string, snapshot?: Refund) {
    SettlementId.parse(id);
    const value = snapshot ?? await context.store.settlements.refund(context.enterprise.id, id);
    if (!value || value.id !== id || value.tenantId !== context.access.tenantId || value.enterpriseId !== context.enterprise.id) return deny();
    const movement = await context.store.settlements.movement(context.enterprise.id, value.movementId);
    if (!movement || movement.id !== value.movementId || movement.tenantId !== context.access.tenantId || movement.enterpriseId !== context.enterprise.id) return deny();
    if (context.customerId) {
      if (movement.kind !== "receipt" || movement.counterpartyId !== context.customerId) return deny();
      if (movement.business) {
        const fact: Awaited<ReturnType<SettlementSources["customerBusiness"]>> = await this.runner.sources.customerBusiness?.(context.store, context.access, context.enterprise.id, context.customerId, movement.business);
        if (!fact || fact.tenantId !== context.access.tenantId || fact.enterpriseId !== context.enterprise.id || fact.customerId !== context.customerId || fact.userId !== context.access.userId
          || fact.business.kind !== movement.business.kind || fact.business.id !== movement.business.id) return deny();
      }
      for (const selection of value.allocations) {
        const allocation = await context.store.settlements.allocation(context.enterprise.id, selection.allocationId);
        const charge = allocation ? await context.store.settlements.charge(context.enterprise.id, allocation.chargeId) : undefined;
        const fact: Awaited<ReturnType<SettlementSources["customerBusiness"]>> = charge ? await this.runner.sources.customerBusiness?.(context.store, context.access, context.enterprise.id, context.customerId, charge.business) : undefined;
        if (!allocation || allocation.id !== selection.allocationId || allocation.tenantId !== context.access.tenantId || allocation.enterpriseId !== context.enterprise.id
          || allocation.kind !== "allocate" || allocation.movementId !== movement.id || !charge || charge.id !== allocation.chargeId
          || charge.tenantId !== context.access.tenantId || charge.enterpriseId !== context.enterprise.id || charge.direction !== "receivable" || charge.counterpartyId !== context.customerId
          || !fact || fact.tenantId !== context.access.tenantId || fact.enterpriseId !== context.enterprise.id || fact.customerId !== context.customerId || fact.userId !== context.access.userId
          || fact.business.kind !== charge.business.kind || fact.business.id !== charge.business.id) return deny();
      }
    } else {
      if (!movement.business && !(await readSettlementScopeIn(context, this.runner.sources)).allowUnboundMoney) return deny();
      await assertSettlementReceiptAuthority(context, this.runner.sources, { kind: "refund", value, reversals: [] });
    }
    return { value: RefundSchema.parse(value), movement };
  }
  private async application(context: Context, id: string) {
    const value = await context.store.refundApplications.get(context.enterprise.id, SettlementId.parse(id));
    if (!value || value.id !== id || value.tenantId !== context.access.tenantId || value.enterpriseId !== context.enterprise.id || context.customerId && value.customerId !== context.customerId) return deny();
    assertRefundApplication(value); await this.refund(context, value.refundId); await this.refund(context, value.refundId, value.draft); return value;
  }
  private fingerprint(context: Context, action: string, command: unknown) { return requestFingerprint({ actorId: context.access.userId, audience: context.principal.audience, action, command }); }
  private async receipt(context: Context, stored: StoredRefundApplicationReceipt) {
    const receipt = RefundApplicationReceipt.parse({ operationId: stored.operationId, tenantId: stored.tenantId, enterpriseId: stored.enterpriseId, settlement: stored.settlement });
    if (receipt.tenantId !== context.access.tenantId || receipt.enterpriseId !== context.enterprise.id || context.customerId && receipt.settlement.value.customerId !== context.customerId) return deny();
    assertRefundApplication(receipt.settlement.value); await this.application(context, receipt.settlement.value.id);
    await this.refund(context, receipt.settlement.value.refundId, receipt.settlement.value.draft);
    return RefundApplicationReceiptView.parse({ operationId: receipt.operationId, tenantId: receipt.tenantId, application: view(receipt.settlement.value), receiptReference: `multimodal:operation:${receipt.operationId}` });
  }
  private async save(context: Context, operationId: string, action: RefundApplicationReceipt["settlement"]["action"], fingerprint: string, value: RefundApplication, expectedRevision: number) {
    await context.store.refundApplications.save(value, expectedRevision);
    const receipt: StoredRefundApplicationReceipt = { ...RefundApplicationReceipt.parse({ operationId, enterpriseId: context.enterprise.id, tenantId: context.access.tenantId,
      settlement: { kind: "refund_application", action, value } }), enterprise: context.enterprise, actorId: context.access.userId, fingerprint };
    await context.store.refundApplications.saveReceipt(receipt); return this.receipt(context, receipt);
  }
  async prepareIn(principal: CorePrincipal, store: RefundApplicationStore, access: SettlementAccess, input: unknown) {
    const selection = PrepareRefundApplication.parse(input), context = await this.context(principal, store, access, selection.enterpriseId, selection.customerId, true);
    const { value, movement } = await this.refund(context, selection.refundId); this.runner.expected(value, selection.expectedRevision);
    if (value.state !== "draft") conflict("仅未占执行额度的原退款草稿可以提交申请");
    const command = SubmitRefundApplication.parse({ ...selection, draftHash: requestFingerprint(value) });
    return RefundApplicationPreview.parse({ command, application: { enterpriseId: value.enterpriseId, customerId: selection.customerId, refundId: value.id,
      refundRevision: value.revision, draftHash: command.draftHash, movementId: movement.id, requestedAmount: value.amount, reason: value.reason,
      financialExecution: false, meaning: "申请不占退款执行额度；可退金额及实际结果由企业在原退款流程核实" }, sourceUpdatedAt: value.updatedAt,
      movementRevision: movement.revision, movementState: movement.state });
  }
  prepare(principal: CorePrincipal, input: unknown) {
    const command = PrepareRefundApplication.parse(input); return this.run(principal, command.enterpriseId, command.customerId, false,
      context => this.prepareIn(principal, context.store, context.access, command));
  }
  async submitIn(principal: CorePrincipal, store: RefundApplicationStore, access: SettlementAccess, input: unknown) {
    const command = SubmitRefundApplication.parse(input), context = await this.context(principal, store, access, command.enterpriseId, command.customerId, true);
    const fingerprint = this.fingerprint(context, "refund-application-submit", command), existing = await store.refundApplications.operation(command.operationId);
    if (existing.status !== "absent") {
      if (existing.status !== "recorded" || existing.receipt.actorId !== access.userId || existing.receipt.fingerprint !== fingerprint) throw new MultimodalError("operation_conflict", "原操作号已用于其他办理");
      return this.receipt(context, existing.receipt);
    }
    if (!["active", "suspended"].includes(context.enterprise.state)) conflict("企业尚未开通申请办理");
    const { draftHash, ...selection } = command, preview = await this.prepareIn(principal, store, access, selection);
    if (preview.command.draftHash !== draftHash) conflict("原退款草稿已变化，请重新确认");
    if (await store.refundApplications.forDraft(command.enterpriseId, command.refundId, command.expectedRevision)) throw new MultimodalError("operation_conflict", "该版退款已有申请，请核原申请，不换号重办");
    const { value: draft } = await this.refund(context, command.refundId), now = this.runner.clock().toISOString();
    const value = RefundApplication.parse({ id: randomUUID(), tenantId: access.tenantId, enterpriseId: command.enterpriseId, customerId: command.customerId,
      refundId: draft.id, refundRevision: draft.revision, draftHash, draft, revision: 1, state: "submitted", submittedBy: access.userId,
      submittedAudience: principal.audience, submittedAt: now, updatedBy: access.userId, updatedAt: now, evidence: command.evidence, reviewEvidence: null, handling: null });
    return this.save(context, command.operationId, "submit", fingerprint, value, 0);
  }
  submit(principal: CorePrincipal, input: unknown) {
    const command = SubmitRefundApplication.parse(input); return this.run(principal, command.enterpriseId, command.customerId, true, context => this.submitIn(principal, context.store, context.access, command));
  }
  async observeIn(principal: CorePrincipal, store: RefundApplicationStore, access: SettlementAccess, input: unknown) {
    const command = SubmitRefundApplication.parse(input), context = await this.context(principal, store, access, command.enterpriseId, command.customerId, false);
    const result = await store.refundApplications.operation(command.operationId);
    if (result.status === "absent") return { status: "unavailable" as const };
    if (result.status !== "recorded" || result.receipt.actorId !== access.userId || result.receipt.fingerprint !== this.fingerprint(context, "refund-application-submit", command))
      throw new MultimodalError("operation_conflict", "原操作号不属于本次申请");
    return { status: "recorded" as const, receipt: await this.receipt(context, result.receipt) };
  }
  observe(principal: CorePrincipal, input: unknown) {
    const command = SubmitRefundApplication.parse(input); return this.run(principal, command.enterpriseId, command.customerId, false, context => this.observeIn(principal, context.store, context.access, command), true);
  }
  page(principal: CorePrincipal, enterpriseId: string, customerId: string | null, input: unknown) {
    const query = RefundApplicationQuery.parse(input); return this.run(principal, enterpriseId, customerId, false, async context => {
      if (customerId) {
        if (!this.runner.sources.customerBusiness) return deny();
        // 客户原接点只支持逐业务授权：在原事务完整遍历后计算可见总数和窗口，不把本页过滤当完整分页。
        const rows: ReturnType<typeof view>[] = []; let offset = 0, total = 0, sourceTotal: number | undefined;
        do {
          const result = await context.store.refundApplications.page(enterpriseId, { ...query, offset, limit: 50 }, customerId);
          sourceTotal ??= result.total;
          if (result.total !== sourceTotal || !result.rows.length && offset < sourceTotal) conflict("退款申请列表来源已变化，请重新读取");
          for (const row of result.rows) {
            let allowed: RefundApplication;
            try { allowed = await this.application(context, row.id); }
            catch (error) { if (error instanceof MultimodalError && error.code === "denied") continue; throw error; }
            if (total >= query.offset && rows.length < query.limit) rows.push(view(allowed)); total++;
          }
          offset += result.rows.length;
        } while (offset < sourceTotal);
        return { rows, total };
      }
      const scope = await readSettlementScopeIn(context, this.runner.sources);
      const result = await context.store.refundApplications.page(enterpriseId, query, undefined, scope);
      for (const row of result.rows) await this.application(context, row.id); return { ...result, rows: result.rows.map(view) };
    });
  }
  get(principal: CorePrincipal, enterpriseId: string, customerId: string | null, id: string) {
    return this.run(principal, enterpriseId, customerId, false, async context => view(await this.application(context, id)));
  }
  draft(principal: CorePrincipal, enterpriseId: string, customerId: string | null, id: string) {
    return this.run(principal, enterpriseId, customerId, false, async context => {
      const { value, movement } = await this.refund(context, id);
      if (value.state !== "draft") conflict("原退款已进入办理，请读取原申请或款项结果");
      return RefundDraftMaterial.parse({ enterpriseId, customerId, refundId: value.id, expectedRevision: value.revision, draftHash: requestFingerprint(value),
        movementId: value.movementId, requestedAmount: value.amount, reason: value.reason, sourceUpdatedAt: value.updatedAt, movementRevision: movement.revision, movementState: movement.state });
    });
  }
  originalReceipt(principal: CorePrincipal, enterpriseId: string, customerId: string | null, operationId: string) {
    SettlementId.parse(operationId); return this.run(principal, enterpriseId, customerId, false, async context => {
      const result = await context.store.refundApplications.operation(operationId);
      if (result.status === "absent" || result.status === "recorded" && result.receipt.actorId !== context.access.userId) return { status: "unavailable" as const };
      if (result.status !== "recorded") throw new MultimodalError("operation_conflict", "操作号属于其他原办理");
      return { status: "recorded" as const, receipt: await this.receipt(context, result.receipt) };
    }, true);
  }
  /** 统一原号查询加入既有Native，仍核本人、当前申请、原退款及历史草稿，不另开事务。 */
  async receiptIn(principal: CorePrincipal, store: RefundApplicationStore, access: SettlementAccess, stored: StoredRefundApplicationReceipt) {
    if (stored.actorId !== access.userId) return deny();
    const customerId = principal.audience === "client" ? stored.settlement.value.customerId : null;
    const context = await this.context(principal, store, access, stored.enterpriseId, customerId, false);
    return this.receipt(context, stored);
  }
  review(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    if (principal.audience !== "operator") return deny();
    const command = ReviewRefundApplication.parse(input);
    return this.run(principal, enterpriseId, null, true, async context => {
      const action = `refund-application-review:${id}`, fingerprint = this.fingerprint(context, action, command), operation = await context.store.refundApplications.operation(command.operationId);
      if (operation.status !== "absent") {
        if (operation.status !== "recorded" || operation.receipt.actorId !== context.access.userId || operation.receipt.fingerprint !== fingerprint) throw new MultimodalError("operation_conflict", "原操作号已用于其他办理");
        return this.receipt(context, operation.receipt);
      }
      const previous = await this.application(context, id); this.runner.expected(previous, command.expectedRevision);
      if (previous.state !== "submitted" && !(previous.state === "returned" && command.decision === "handled")) conflict("申请已办理，请核原结果");
      const { value: refund } = await this.refund(context, previous.refundId);
      if (command.decision === "handled" ? refund.state === "draft" || intent(refund) !== intent(previous.draft) : refund.state !== "draft")
        conflict("须先核同一原退款实际办理状态，不能把待审申请当已退款");
      const value = RefundApplication.parse({ ...previous, revision: previous.revision + 1, state: command.decision === "return" ? "returned" : "handled",
        updatedBy: context.access.userId, updatedAt: this.runner.clock().toISOString(), reviewEvidence: command.evidence,
        handling: command.decision === "handled" ? { refundRevision: refund.revision, state: refund.state, sourceUpdatedAt: refund.updatedAt } : null });
      return this.save(context, command.operationId, "review", fingerprint, value, previous.revision);
    });
  }
  withdraw(principal: CorePrincipal, enterpriseId: string, customerId: string | null, id: string, input: unknown) {
    const command = WithdrawRefundApplication.parse(input);
    return this.run(principal, enterpriseId, customerId, true, async context => {
      const fingerprint = this.fingerprint(context, `refund-application-withdraw:${id}`, command), operation = await context.store.refundApplications.operation(command.operationId);
      if (operation.status !== "absent") {
        if (operation.status !== "recorded" || operation.receipt.actorId !== context.access.userId || operation.receipt.fingerprint !== fingerprint) throw new MultimodalError("operation_conflict", "原操作号已用于其他办理");
        return this.receipt(context, operation.receipt);
      }
      const previous = await this.application(context, id); this.runner.expected(previous, command.expectedRevision);
      if (previous.submittedBy !== context.access.userId || previous.submittedAudience !== principal.audience) return deny();
      if (!["submitted", "returned"].includes(previous.state) || (await this.refund(context, previous.refundId)).value.state !== "draft") conflict("申请或原退款已办理，不能按撤回释放任何资金");
      return this.save(context, command.operationId, "withdraw", fingerprint, RefundApplication.parse({ ...previous, revision: previous.revision + 1, state: "withdrawn",
        updatedBy: context.access.userId, updatedAt: this.runner.clock().toISOString(), reviewEvidence: command.evidence }), previous.revision);
    });
  }
}
