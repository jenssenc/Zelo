/** 原MM20同Native受托财务关闭参加者；只返回完整性/争议/未结退款，不改变工单、金额或资金占用。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import type { CommunicationContext, CommunicationSources } from "../../communications/ports";
import type { SupportCase } from "../../communications/contracts";
import { MultimodalError } from "../../contracts";
import { exchangeMaterial } from "../../integrations/carrier-logistics/closure-contracts";
import { CommissionSchema } from "../../transport-plans/contracts";
import { ChargeSchema, MoneyMovementSchema, SettlementAllocationSchema, StatementSchema, TradeLinkSchema, type Charge } from "../contracts";
import { DelegatedClosureScope, type DelegatedClosureBasis, type DelegatedClosureFacts, type DelegatedClosureOptions,
  type DelegatedClosureRepositories } from "./ports";
import { readDelegatedRefunds } from "./refunds";

const unavailable = (): DelegatedClosureFacts => ({ complete: false, disputed: false, refundPending: false });
const denied = (message: string): never => { throw new MultimodalError("denied", message); };
const conflict = (message: string): never => { throw new MultimodalError("state_conflict", message); };
const sameBusiness = (a: { kind: string; id: string } | null, b: { kind: string; id: string }) => a?.kind === b.kind && a.id === b.id;

export class DelegatedSettlementClosureReader<Native extends object> {
  constructor(private readonly options: DelegatedClosureOptions<Native>) {}
  private async authorizeIn(context: CommunicationContext, value: SupportCase, repositories: DelegatedClosureRepositories<Native>): Promise<DelegatedClosureBasis | undefined> {
    const { access, principal } = context, { store } = repositories;
    if (principal.audience !== "operator" || principal.tenantId !== access.tenantId || principal.subjectId !== access.userId
      || access.supervisionRead || !access.communicationPermissions.includes("support:read")) return denied("当前身份不能读取受托财务关闭依据");
    if (value.tenantId !== access.tenantId || !value.enterpriseId || !value.source || value.customerId !== null) return undefined;
    const current = await store.communications.support(value.id), original = await store.communications.supportVersion(value.id, 1);
    for (const saved of [current, original]) if (!saved || saved.id !== value.id || saved.tenantId !== value.tenantId
      || saved.enterpriseId !== value.enterpriseId || saved.customerId !== null || saved.description !== value.description
      || requestFingerprint(saved.source) !== requestFingerprint(value.source)) return undefined;
    const material = exchangeMaterial(original!.description);
    if (material?.anchor.kind !== "commission") return undefined;
    const raw = await store.transportPlans.get("commission", material.anchor.id), history = await store.transportPlans.version("commission", material.anchor.id, material.anchor.revision);
    if (!raw || !history) return undefined;
    const commission = CommissionSchema.parse(raw), historical = CommissionSchema.parse(history), saved = await store.transportPlans.version("commission", commission.id, commission.revision);
    if (commission.id !== material.anchor.id || historical.id !== commission.id || historical.revision !== material.anchor.revision
      || commission.tenantId !== access.tenantId || historical.tenantId !== access.tenantId || commission.orderId !== value.source.id
      || historical.orderId !== commission.orderId || historical.enterpriseId !== commission.enterpriseId
      || commission.supplierEnterpriseId !== value.enterpriseId || historical.supplierEnterpriseId !== value.enterpriseId
      || commission.supplier?.linkedEnterpriseId !== value.enterpriseId || historical.supplier?.linkedEnterpriseId !== value.enterpriseId
      || commission.enterpriseId === value.enterpriseId || commission.arrangement !== "delegated" || historical.arrangement !== "delegated"
      || !commission.issuedAt || !historical.issuedAt || !saved || requestFingerprint(saved) !== requestFingerprint(commission)) return undefined;
    await this.options.assertBasisIn(context, value.enterpriseId, value.source, { kind: "commission", id: commission.id, revision: commission.revision });
    const order = await store.orders.get("order", commission.orderId), enterprise = await store.find(value.enterpriseId), buyer = await store.find(commission.enterpriseId),
      supplier = await store.directory.party(commission.enterpriseId, commission.supplier!.id);
    if (!order || order.id !== value.source.id || order.tenantId !== access.tenantId || order.enterpriseId !== commission.enterpriseId
      || (value.source.kind === "service") !== (order.kind === "service") || !order.acceptedQuote
      || !enterprise || enterprise.id !== value.enterpriseId || enterprise.tenantId !== access.tenantId || !buyer || buyer.id !== commission.enterpriseId || buyer.tenantId !== access.tenantId
      || !supplier || supplier.id !== commission.supplier!.id || supplier.tenantId !== access.tenantId || supplier.enterpriseId !== buyer.id
      || supplier.kind !== "carrier" || supplier.state !== "active" || supplier.linkedEnterpriseId !== enterprise.id
      || supplier.registrationCode !== enterprise.creditCode || supplier.registrationCode !== commission.supplier!.registrationCode)
      return undefined;
    if (!(await store.members(enterprise.id)).some(member => member.enterpriseId === enterprise.id && member.userId === access.userId && member.active))
      return denied("当前受托企业成员关系已失效");
    return { commission, order, enterprise, buyer, business: { kind: order.kind, id: order.id } };
  }
  /** 原调用store/principal/access保留不变；原交换一致性与工单状态由消费方分别核验。 */
  async observeIn(context: CommunicationContext, value: SupportCase): Promise<DelegatedClosureFacts> {
    const native = this.options.nativeIn(context);
    if (!native || "$transaction" in native) return denied("受托财务关闭须持有原Native");
    const repositories = await this.options.repositoriesIn(context, native);
    if (repositories.native !== native || repositories.tenantId !== context.access.tenantId || !Object.is(repositories.store, context.store))
      return denied("受托财务来源不属于原事务");
    const basis = await this.authorizeIn(context, value, repositories);
    if (!basis || !this.options.financialScopeIn) return unavailable();
    const rawScope = await this.options.financialScopeIn(context, basis, repositories);
    if (!rawScope) return unavailable();
    const scope = DelegatedClosureScope.parse(rawScope), { store } = repositories, ledger = store.settlements;
    if (scope.tenantId !== context.access.tenantId || scope.enterpriseId !== basis.enterprise.id || scope.buyerEnterpriseId !== basis.buyer.id
      || scope.commissionId !== basis.commission.id || scope.commissionRevision !== basis.commission.revision || !sameBusiness(scope.business, basis.business))
      return denied("受托财务责任范围与原委托不一致");
    const counterparty = await store.directory.party(scope.enterpriseId, scope.counterpartyId);
    if (!counterparty || counterparty.id !== scope.counterpartyId || counterparty.tenantId !== scope.tenantId || counterparty.enterpriseId !== scope.enterpriseId
      || counterparty.kind !== "customer" || counterparty.state === "deleted" || counterparty.linkedEnterpriseId !== basis.buyer.id
      || counterparty.registrationCode !== basis.buyer.creditCode) return unavailable();
    // 至少须有可核原本方义务；完整空账行不能证明原采购已无费用、退款或后续责任。
    let complete = scope.complete && scope.chargeIds.length > 0, disputed = false, primarySource = false;
    const charges = new Map<string, Charge>(), movementIds = new Set(scope.unallocatedMovementIds);
    const owned = (record: { tenantId: string; enterpriseId: string }) => {
      if (record.tenantId !== scope.tenantId || record.enterpriseId !== scope.enterpriseId) return denied("受托关闭的原账务记录越界");
    };
    for (const id of scope.chargeIds) {
      const raw = await ledger.charge(scope.enterpriseId, id);
      if (!raw) { complete = false; continue; }
      const charge = ChargeSchema.parse(raw); owned(charge);
      if (charge.id !== id || !sameBusiness(charge.business, scope.business) || charge.direction !== "receivable" || charge.counterpartyId !== scope.counterpartyId
        || charge.seller.enterpriseId !== basis.enterprise.id || charge.buyer.enterpriseId !== basis.buyer.id
        || charge.seller.registrationCode !== basis.enterprise.creditCode || charge.buyer.registrationCode !== basis.buyer.creditCode)
        return denied("受托关闭费用不属于本方原应收");
      const rawTrade = await ledger.trade(charge.tradeId);
      if (!rawTrade) { complete = false; continue; }
      const trade = TradeLinkSchema.parse(rawTrade);
      if (trade.id !== charge.tradeId || trade.tenantId !== scope.tenantId || requestFingerprint(trade.source) !== requestFingerprint(charge.source)
        || trade.seller.enterpriseId !== basis.enterprise.id || trade.buyer.enterpriseId !== basis.buyer.id
        || trade.seller.registrationCode !== basis.enterprise.creditCode || trade.buyer.registrationCode !== basis.buyer.creditCode)
        return denied("受托费用缺少准确双方原交易关联");
      charges.set(id, charge);
      if (charge.source.kind === "commission" && charge.source.id === basis.commission.id) primarySource = true;
      for (const rawStatement of await ledger.statementsForCharge(scope.enterpriseId, id)) {
        const statement = StatementSchema.parse(rawStatement); owned(statement);
        if (statement.direction !== "receivable" || statement.counterpartyId !== scope.counterpartyId || !statement.lines.some(line => line.chargeId === id)
          || statement.seller.enterpriseId !== basis.enterprise.id || statement.buyer.enterpriseId !== basis.buyer.id
          || statement.seller.registrationCode !== basis.enterprise.creditCode || statement.buyer.registrationCode !== basis.buyer.creditCode)
          return conflict("原受托账单与本方费用来源不一致");
        if (statement.state === "disputed") disputed = true;
      }
      for (const rawAllocation of await ledger.allocations(scope.enterpriseId, { chargeId: id })) {
        const allocation = SettlementAllocationSchema.parse(rawAllocation); owned(allocation);
        if (allocation.chargeId !== id) return conflict("受托费用核销引用不一致");
        movementIds.add(allocation.movementId);
      }
    }
    if (!primarySource) complete = false;
    for (const id of movementIds) {
      const raw = await ledger.movement(scope.enterpriseId, id);
      if (!raw) { complete = false; continue; }
      const movement = MoneyMovementSchema.parse(raw); owned(movement);
      if (movement.id !== id || movement.kind !== "receipt" || movement.counterpartyId !== scope.counterpartyId || movement.accountSnapshot.id !== movement.accountId)
        return denied("原受托收款与购买方或账户引用不一致");
      if (scope.unallocatedMovementIds.includes(id) && !sameBusiness(movement.business, scope.business)) { complete = false; continue; }
      const account = await store.directory.account(scope.enterpriseId, movement.accountId);
      if (!account || account.id !== movement.accountId || account.tenantId !== scope.tenantId || account.enterpriseId !== scope.enterpriseId
        || account.partyId !== null || account.currency !== movement.currency) complete = false;
    }
    const refunds = await readDelegatedRefunds(repositories, scope, charges);
    const currentBasis = await this.authorizeIn(context, value, repositories);
    if (!currentBasis || requestFingerprint(currentBasis) !== requestFingerprint(basis) || this.options.nativeIn(context) !== native)
      return { complete: false, disputed, refundPending: refunds.refundPending };
    const currentScope = await this.options.financialScopeIn(context, currentBasis, repositories), currentCounterparty = await store.directory.party(scope.enterpriseId, scope.counterpartyId);
    if (!currentScope || requestFingerprint(DelegatedClosureScope.parse(currentScope)) !== requestFingerprint(scope)
      || !currentCounterparty || requestFingerprint(currentCounterparty) !== requestFingerprint(counterparty)) complete = false;
    return { complete: complete && refunds.complete, disputed, refundPending: refunds.refundPending };
  }
}

export function createDelegatedSettlementClosureSource<Native extends object>(options: DelegatedClosureOptions<Native>): NonNullable<CommunicationSources["closure"]> {
  const reader = new DelegatedSettlementClosureReader(options);
  return (context, value) => reader.observeIn(context, value);
}
