/** 财务人员凭原业务决定核准金额。读取、核准及收据都参加原事务；资金只由原退款入口办理。 */
import { randomUUID } from "node:crypto";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "../../contracts";
import { SettlementId, type BusinessReference, type Charge, type MoneyMovement, type SettlementAllocation } from "../contracts";
import type { SettlementContext } from "../context";
import { allocationRefundHeld, allocationRemaining, moneyCents, positiveMoney, settlementConflict } from "../ledger";
import type { SettlementAccess, SettlementChangeRefundBasis, SettlementSources, SettlementStore, SettlementSupplierRefundBasis } from "../ports";
import { assertMovementDetailRead } from "../read-authority";
import { assertSettlementReceiptAuthority } from "../receipt-authority";
import { changeRefundRemaining } from "../refund-applications/change-basis";
import { ConfirmRefundChangeApproval, RefundChangeApproval, RefundChangeApprovalReceipt, RefundChangeApprovalView, StoredRefundChangeApprovalReceipt } from "./contracts";
import type { RefundChangeApprovalOptions, RefundChangeApprovalRecords } from "./ports";
import { feeCreditLedgerIn, feeCreditRefundOptions, originalFeeCreditsIn } from "./fee-credit";

const denied = (): never => { throw new MultimodalError("denied", "当前身份不可核对或办理该原退款核准"); };
const sameBusiness = (left: BusinessReference, right: BusinessReference) => left.id === right.id && left.kind === right.kind;
const currentCredit = (amount: string | undefined) => amount === undefined ? {} : { feeCreditAvailableAmount: amount };
const toBasis = (value: Extract<RefundChangeApproval, { customerId: string }>, credit?: string): SettlementChangeRefundBasis => ({ tenantId: value.tenantId, enterpriseId: value.enterpriseId,
  customerId: value.customerId, business: value.business, movementId: value.movementId, accountId: value.account.id, allocationId: value.allocationId,
  sourceId: value.id, maximumRefundAmountForMovement: value.maximumAmount, ...currentCredit(credit), evidence: value.evidence, confirmedAt: value.approvedAt, state: "confirmed" });
const toSupplierBasis = (value: Extract<RefundChangeApproval, { supplierId: string }>, credit?: string): SettlementSupplierRefundBasis => ({ tenantId: value.tenantId, enterpriseId: value.enterpriseId,
  supplierId: value.supplierId, business: value.business, movementId: value.movementId, accountId: value.account.id, allocationId: value.allocationId,
  sourceId: value.id, maximumRefundAmountForMovement: value.maximumAmount, ...currentCredit(credit), evidence: value.evidence, confirmedAt: value.approvedAt, state: "confirmed" });

export class RefundChangeApprovalService {
  constructor(private readonly options: RefundChangeApprovalOptions) {}

  private actor(principal: CorePrincipal, access: SettlementAccess) {
    if (principal.tenantId !== access.tenantId || principal.subjectId !== access.userId || access.operationsRead || access.supervisionRead) return denied();
  }
  private async join(context: SettlementContext) {
    const native = this.options.nativeIn(context), joined = await this.options.repositoriesIn(context, native);
    if (!Object.is(joined.native, native) || !Object.is(joined.store, context.store) || joined.tenantId !== context.access.tenantId) return denied();
    return joined;
  }
  private run<T>(principal: CorePrincipal, enterpriseId: string, write: boolean, work: (context: SettlementContext) => Promise<T>, original = false) {
    if (principal.audience !== "operator") return denied();
    const permission = write ? "settlements:refund" : "settlements:read";
    return this.options.execution.run({ principal, permission, write, startsNewBusiness: false, purpose: original ? "original_receipt" : "business" }, async (store, access) => {
      this.actor(principal, access);
      const context = await this.options.runner.context(store, access, enterpriseId);
      await this.options.runner.authorize(context, permission, write);
      return work(context);
    });
  }
  private async movement(context: SettlementContext, id: string) {
    const value = await context.store.settlements.movement(context.enterprise.id, SettlementId.parse(id));
    if (!value || value.id !== id || value.tenantId !== context.access.tenantId || value.enterpriseId !== context.enterprise.id
      || value.claim || value.state !== "confirmed") return denied();
    if (value.kind === "payment") {
      const supplier = await context.store.directory.party(context.enterprise.id, value.counterpartyId);
      if (!supplier || supplier.id !== value.counterpartyId || supplier.tenantId !== context.access.tenantId
        || supplier.enterpriseId !== context.enterprise.id || supplier.kind !== "carrier" || supplier.state === "deleted") return denied();
    }
    return value;
  }
  private async charge(context: SettlementContext, movement: MoneyMovement, allocation: SettlementAllocation): Promise<Charge> {
    if (allocation.kind !== "allocate" || allocation.enterpriseId !== context.enterprise.id || allocation.tenantId !== context.access.tenantId
      || allocation.movementId !== movement.id) return denied();
    const charge = await context.store.settlements.charge(context.enterprise.id, allocation.chargeId);
    if (!charge || charge.id !== allocation.chargeId || charge.enterpriseId !== context.enterprise.id || charge.tenantId !== context.access.tenantId
      || charge.direction !== (movement.kind === "receipt" ? "receivable" : "payable") || charge.source.kind === "claim" || charge.counterpartyId !== movement.counterpartyId || charge.currency !== movement.currency) return denied();
    return charge;
  }
  private async client(context: SettlementContext, customerId: string, business?: BusinessReference) {
    const { store, access, enterprise } = context;
    const customer = await store.directory.party(enterprise.id, customerId);
    if (!access.settlementPermissions?.includes("settlements:self") || !customer || customer.id !== customerId || customer.kind !== "customer" || customer.state === "deleted"
      || !(await store.directory.customerMembers(enterprise.id, customerId)).some(member => member.active && member.userId === access.userId)) return denied();
    if (business) {
      const current = await this.options.runner.sources.customerBusiness?.(store, access, enterprise.id, customerId, business);
      if (!current || current.tenantId !== access.tenantId || current.enterpriseId !== enterprise.id || current.customerId !== customerId
        || current.userId !== access.userId || !sameBusiness(current.business, business)) return denied();
    }
  }
  private async assertApproval(context: SettlementContext, movement: MoneyMovement, value: RefundChangeApproval, client: boolean) {
    const customer = "customerId" in value, partyId = customer ? value.customerId : value.supplierId;
    if (value.tenantId !== context.access.tenantId || value.enterpriseId !== context.enterprise.id || value.movementId !== movement.id
      || partyId !== movement.counterpartyId || customer !== (movement.kind === "receipt") || value.account.id !== movement.accountId
      || value.account.accountName !== movement.accountSnapshot.accountName || value.account.accountNumber !== movement.accountSnapshot.accountNumber
      || value.account.bankName !== movement.accountSnapshot.bankName || moneyCents(value.maximumAmount) <= 0n || client && !customer) return denied();
    const allocation = await context.store.settlements.allocation(context.enterprise.id, value.allocationId);
    if (!allocation || allocation.id !== value.allocationId) return denied();
    const charge = await this.charge(context, movement, allocation);
    if (charge.id !== value.chargeId || !sameBusiness(charge.business, value.business)) return denied();
    if (client) await this.client(context, partyId, value.business);
    else await assertSettlementReceiptAuthority(context, this.options.runner.sources, { kind: "charge", value: charge, adjustment: null, evidence: charge.evidence });
    if (value.creditAdjustmentId) {
      const credit = (await originalFeeCreditsIn(context, charge)).credits.find(row => row.id === value.creditAdjustmentId);
      if (!credit || moneyCents(value.maximumAmount) > moneyCents(credit.amounts.gross)) return denied();
    }
    return charge;
  }

  private creditReader(context: SettlementContext, approvals?: (movementId: string) => Promise<RefundChangeApproval[]>) {
    const cache = new Map<string, ReturnType<typeof feeCreditLedgerIn>>();
    return (charge: Charge) => {
      let value = cache.get(charge.id);
      if (!value) { value = feeCreditLedgerIn(context, charge, approvals); cache.set(charge.id, value); }
      return value;
    };
  }
  private async viewIn(context: SettlementContext, records: RefundChangeApprovalRecords, id: string): Promise<RefundChangeApprovalView> {
    const movement = await this.movement(context, id), detail = await this.options.money.detailIn(context, id);
    if (requestFingerprint(detail.movement) !== requestFingerprint(movement)) settlementConflict("原款项来源发生变化");
    await assertMovementDetailRead(context, this.options.runner.sources, detail);
    const approvals = await records.forMovement(context.enterprise.id, id);
    for (const value of approvals) await this.assertApproval(context, movement, value, false);
    const choices: RefundChangeApprovalView["choices"] = [];
    const creditLedger = this.creditReader(context, movementId => movementId === id ? Promise.resolve(approvals) : records.forMovement(context.enterprise.id, movementId));
    const account = await context.store.directory.account(context.enterprise.id, movement.accountId), original = movement.accountSnapshot;
    if (account?.id === original.id && account.partyId === null && account.state === "verified" && account.currency === movement.currency
      && account.accountName === original.accountName && account.accountNumber === original.accountNumber && account.bankName === original.bankName) {
      const funding = await this.options.money.prepaidFundingIn(context, detail);
      const promises = approvals.map(value => ({ allocationId: value.allocationId,
        remaining: moneyCents(changeRefundRemaining({ sourceId: value.id, maximumRefundAmountForMovement: value.maximumAmount }, detail.refunds)) }));
      const available = moneyCents(funding.availableForRefund) - promises.reduce((sum, value) => sum + value.remaining, 0n);
      for (const line of detail.allocations.filter(line => line.kind === "allocate")) {
        const charge = await this.charge(context, movement, line);
        if (charge.state !== "confirmed") continue;
        const lineAvailable = allocationRemaining(line, detail.allocations) - allocationRefundHeld(line.id, detail.refunds)
          - promises.filter(value => value.allocationId === line.id).reduce((sum, value) => sum + value.remaining, 0n);
        const maximum = lineAvailable < available ? lineAvailable : available;
        if (maximum <= 0n) continue;
        const maximumAmount = positiveMoney(maximum), sourceFingerprint = requestFingerprint({ movement, line, chargeId: charge.id, chargeRevision: charge.revision,
          funding: detail.funding.fingerprint, maximum: maximumAmount, approvals });
        const creditOptions = feeCreditRefundOptions(await creditLedger(charge), maximum, sourceFingerprint);
        choices.push({ allocationId: line.id, chargeId: charge.id, chargeRevision: charge.revision, business: charge.business,
          chargeName: charge.chargeName, allocatedAmount: line.amount, maximumAmount, sourceFingerprint, ...(creditOptions.length ? { creditOptions } : {}) });
      }
    }
    return RefundChangeApprovalView.parse({ tenantId: context.access.tenantId, enterpriseId: context.enterprise.id, movementId: movement.id,
      ...(movement.kind === "receipt" ? { customerId: movement.counterpartyId } : { movementKind: "payment", supplierId: movement.counterpartyId }),
      movementRevision: movement.revision, account: original, choices, approvals });
  }

  view(principal: CorePrincipal, enterpriseId: string, movementId: string) {
    return this.run(principal, enterpriseId, false, async context => this.viewIn(context, (await this.join(context)).records, movementId));
  }
  confirm(principal: CorePrincipal, enterpriseId: string, movementId: string, input: unknown): Promise<RefundChangeApprovalReceipt> {
    SettlementId.parse(movementId);
    const command = ConfirmRefundChangeApproval.parse(input);
    return this.run(principal, enterpriseId, true, async context => {
      const joined = await this.join(context), fingerprint = requestFingerprint({ action: "approve-change-refund", actor: context.access.userId, enterpriseId, movementId, command });
      const existing = await joined.operations.operation(command.operationId);
      if (existing.status === "recorded" && existing.receipt.operationId === command.operationId && existing.receipt.enterpriseId === enterpriseId
        && existing.receipt.fingerprint === fingerprint) return this.receiptIn(principal, context.store, context.access, existing.receipt, movementId);
      if (existing.status !== "absent") throw new MultimodalError("operation_conflict", "原操作号已用于其他办理");
      if (!["active", "suspended"].includes(context.enterprise.state)) return denied();
      await this.options.assertWriteIn(context, joined.native, command.operationId);
      if (await joined.records.byReference(enterpriseId, command.decisionReference)) settlementConflict("该财务核准单号及行号已有原记录，请查原款项");
      const source = await this.viewIn(context, joined.records, movementId), choice = source.choices.find(line => line.allocationId === command.allocationId);
      if (!choice) return settlementConflict("原核销或可核准金额已变化，请重新核对");
      const selected = command.creditAdjustmentId ? choice.creditOptions?.find(row => row.adjustmentId === command.creditAdjustmentId) : choice;
      if (!selected || selected.sourceFingerprint !== command.sourceFingerprint || moneyCents(command.maximumAmount) <= 0n
        || moneyCents(command.maximumAmount) > moneyCents(selected.maximumAmount)) return settlementConflict("原调减、核销或可核准金额已变化，请重新核对");
      await this.options.runner.authorize(context, "settlements:refund", true);
      const value = RefundChangeApproval.parse({ ...command, id: randomUUID(), tenantId: source.tenantId, enterpriseId, movementId,
        movementRevision: source.movementRevision, ...("customerId" in source ? { customerId: source.customerId } : { movementKind: "payment", supplierId: source.supplierId }),
        account: source.account, chargeId: choice.chargeId,
        chargeRevision: choice.chargeRevision, business: choice.business, approvedBy: context.access.userId, approvedAt: this.options.runner.clock().toISOString() });
      const receipt = RefundChangeApprovalReceipt.parse({ operationId: command.operationId, tenantId: source.tenantId, enterpriseId, value });
      await joined.records.append(value);
      await joined.operations.saveReceipt(StoredRefundChangeApprovalReceipt.parse({ ...receipt, actorId: context.access.userId, fingerprint, enterprise: context.enterprise }));
      return receipt;
    });
  }
  async receiptIn(principal: CorePrincipal, store: SettlementStore, access: SettlementAccess, input: StoredRefundChangeApprovalReceipt, movementId = input.value.movementId) {
    this.actor(principal, access);
    const stored = StoredRefundChangeApprovalReceipt.parse(input), { tenantId, enterpriseId, operationId, value } = stored;
    if (principal.audience !== "operator" || tenantId !== access.tenantId || stored.actorId !== access.userId || value.approvedBy !== access.userId
      || operationId !== value.operationId || value.movementId !== movementId || stored.enterprise.id !== enterpriseId || stored.enterprise.tenantId !== tenantId) return denied();
    const context = await this.options.runner.context(store, access, enterpriseId), joined = await this.join(context);
    await this.options.runner.authorize(context, "settlements:read");
    const movement = await this.movement(context, movementId), current = await joined.records.get(enterpriseId, value.id);
    if (!current || requestFingerprint(current) !== requestFingerprint(value)) return denied();
    if (movement.business) await assertSettlementReceiptAuthority(context, this.options.runner.sources, { kind: "movement", value: movement, evidence: movement.voucherEvidence });
    await this.assertApproval(context, movement, value, false);
    await this.options.runner.authorize(context, "settlements:read");
    return RefundChangeApprovalReceipt.parse({ operationId, tenantId, enterpriseId, value });
  }
  originalReceipt(principal: CorePrincipal, enterpriseId: string, movementId: string, operationId: string) {
    SettlementId.parse(movementId); SettlementId.parse(operationId);
    return this.run(principal, enterpriseId, false, async context => {
      const stored = await (await this.join(context)).operations.operation(operationId);
      if (stored.status !== "recorded" || stored.receipt.operationId !== operationId || stored.receipt.enterpriseId !== enterpriseId || stored.receipt.value.movementId !== movementId)
        return { status: "unavailable" } as const;
      return { status: "recorded", receipt: await this.receiptIn(principal, context.store, context.access, stored.receipt, movementId) } as const;
    }, true);
  }

  /** 客户与财务的同事务来源，只投影本原款项的核准事实；既有退款结果不经过此读口。 */
  refundBases: NonNullable<SettlementSources["refundBases"]> = async (store, access, enterpriseId, movementId, sourceId) => {
    const principal = access.principal;
    if (!principal || (principal.audience !== "operator" && principal.audience !== "client")) return denied();
    this.actor(principal, access);
    const client = principal.audience === "client", enterprise = await store.find(SettlementId.parse(enterpriseId));
    if (!enterprise || enterprise.id !== enterpriseId || enterprise.tenantId !== access.tenantId) return denied();
    const context = { store, access, enterprise }, movement = await this.movement(context, movementId), { records } = await this.join(context);
    if (movement.kind !== "receipt") return denied();
    if (client) await this.client(context, movement.counterpartyId, movement.business ?? undefined);
    else {
      await this.options.runner.authorize(context, "settlements:read");
      if (movement.business) await assertSettlementReceiptAuthority(context, this.options.runner.sources, { kind: "movement", value: movement, evidence: movement.voucherEvidence });
    }
    const original = sourceId ? await records.get(enterpriseId, SettlementId.parse(sourceId)) : undefined;
    if (original && original.id !== sourceId) return denied();
    const approvals = sourceId ? original?.movementId === movementId ? [original] : [] : await records.forMovement(enterpriseId, movementId);
    const bases: SettlementChangeRefundBasis[] = [];
    const creditLedger = this.creditReader(context);
    for (const value of approvals) {
      const charge = await this.assertApproval(context, movement, value, client);
      if (!("customerId" in value)) return denied();
      const credit = value.creditAdjustmentId ? positiveMoney((await creditLedger(charge))?.available ?? 0n) : undefined;
      bases.push(toBasis(value, credit));
    }
    return bases;
  };

  /** 供应商采购退回只供当前企业财务；原付款和每条原应付逐项复权，不把余额当核准。 */
  supplierRefundBases: NonNullable<SettlementSources["supplierRefundBases"]> = async (store, access, enterpriseId, movementId, sourceId) => {
    const principal = access.principal;
    if (!principal || principal.audience !== "operator") return denied();
    this.actor(principal, access);
    const context = await this.options.runner.context(store, access, SettlementId.parse(enterpriseId)), { records } = await this.join(context);
    await this.options.runner.authorize(context, "settlements:read");
    const movement = await this.movement(context, movementId);
    if (movement.kind !== "payment") return denied();
    await assertMovementDetailRead(context, this.options.runner.sources, await this.options.money.detailIn(context, movementId));
    const original = sourceId ? await records.get(enterpriseId, SettlementId.parse(sourceId)) : undefined;
    if (original && original.id !== sourceId) return denied();
    const approvals = sourceId ? original?.movementId === movementId ? [original] : [] : await records.forMovement(enterpriseId, movementId);
    const bases: SettlementSupplierRefundBasis[] = [];
    const creditLedger = this.creditReader(context);
    for (const value of approvals) {
      const charge = await this.assertApproval(context, movement, value, false);
      if (!("supplierId" in value)) return denied();
      const credit = value.creditAdjustmentId ? positiveMoney((await creditLedger(charge))?.available ?? 0n) : undefined;
      bases.push(toSupplierBasis(value, credit));
    }
    await this.options.runner.authorize(context, "settlements:read");
    return bases;
  };
}
