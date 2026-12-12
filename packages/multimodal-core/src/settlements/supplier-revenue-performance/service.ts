/** 供应商完整受托服务收入来源；净额沿本方已核准费用，不复制采购方计价或生成销售计算。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "../../contracts";
import { CommissionSchema } from "../../transport-plans/contracts";
import { WaybillTaskSchema } from "../../waybills/contracts";
import { ChargeAdjustmentSchema, RevenueRecognitionSchema, type Charge } from "../contracts";
import type { SettlementContext } from "../context";
import { chargeAmounts, moneyCents, positiveMoney, revenueNet, settlementConflict } from "../ledger";
import { assertSettlementReceiptAuthority } from "../receipt-authority";
import { RevenuePerformanceBasis, RevenuePerformancePreview } from "../revenue-performance/contracts";
import { ProcurementReceivableSource } from "../procurement-receivables/contracts";
import { supplierRevenueCompletionIn } from "./completion";
import type { SupplierRevenuePerformanceOptions, SupplierRevenuePerformanceParticipant, SupplierRevenueStageNode } from "./ports";

export class SupplierRevenuePerformanceService {
  constructor(private readonly options: SupplierRevenuePerformanceOptions) {}
  previewIn(context: SettlementContext, charge: Charge): Promise<RevenuePerformancePreview> {
    return this.readIn(context, charge, "complete");
  }
  stageNodesIn(context: SettlementContext, charge: Charge): Promise<SupplierRevenueStageNode[]> {
    return this.readIn(context, charge, "stages");
  }
  private readIn(context: SettlementContext, charge: Charge, mode: "complete"): Promise<RevenuePerformancePreview>;
  private readIn(context: SettlementContext, charge: Charge, mode: "stages"): Promise<SupplierRevenueStageNode[]>;
  private async readIn(context: SettlementContext, charge: Charge, mode: "complete" | "stages"): Promise<RevenuePerformancePreview | SupplierRevenueStageNode[]> {
    const { store, access, enterprise } = context, principal = access.principal;
    if (!principal || principal.audience !== "operator" || principal.tenantId !== access.tenantId || principal.subjectId !== access.userId
      || charge.tenantId !== access.tenantId || charge.enterpriseId !== enterprise.id || charge.direction !== "receivable" || charge.source.kind !== "commission")
      throw new MultimodalError("denied", "供应商收入须关联本企业原受托应收");
    await this.options.runner.authorize(context, "settlements:read");
    await assertSettlementReceiptAuthority(context, this.options.runner.sources, { kind: "charge", value: charge, adjustment: null, evidence: charge.evidence });
    const finish = async () => {
      await assertSettlementReceiptAuthority(context, this.options.runner.sources, { kind: "charge", value: charge, adjustment: null, evidence: charge.evidence });
      await this.options.runner.authorize(context, "settlements:read");
    };
    const empty = async (status: "unavailable" | "not_complete", reason: string) => {
      await finish(); if (mode === "stages") return [];
      return RevenuePerformancePreview.parse({ enterpriseId: enterprise.id, chargeId: charge.id, chargeRevision: charge.revision,
        status, options: [], availableNet: null, reasons: [reason], sourceFingerprint: requestFingerprint({ charge, status, reason }) });
    };
    if (charge.state !== "confirmed" || charge.amountAuthority !== "verified_external" || charge.billing.snapshot?.rule.direction !== "sales"
      || charge.billing.snapshot.enterpriseId !== enterprise.id || charge.billing.snapshot.charge.category !== "transport")
      return empty("unavailable", "受托收入须本企业已确认的运输收费／科目及核准价税，其他服务须自己的履约依据");
    const original = this.options.contextIn(store, access);
    if (!Object.is(original.store, store) || !Object.is(original.access, access) || original.principal !== principal)
      throw new MultimodalError("denied", "供应商收入须保留原主体及同一 Native");
    const acceptedRaw = await this.options.acceptedIn({ ...context, principal }, { commissionId: charge.source.id, lineId: charge.source.lineId });
    if (!acceptedRaw) return empty("unavailable", "缺原有效接受委托或本企业当前获权条款");
    const accepted = ProcurementReceivableSource.parse(acceptedRaw);
    if (accepted.enterpriseId !== enterprise.id || accepted.tenantId !== access.tenantId || accepted.source.id !== charge.source.id
      || accepted.source.lineId !== charge.source.lineId || accepted.business.id !== charge.business.id || accepted.business.kind !== charge.business.kind
      || accepted.counterpartyId !== charge.counterpartyId || accepted.tradeId !== charge.tradeId
      || requestFingerprint(accepted.seller) !== requestFingerprint(charge.seller) || requestFingerprint(accepted.buyer) !== requestFingerprint(charge.buyer))
      return settlementConflict("受托收入的原接受版本或保存交易关系不符");
    const fee = await this.options.feeIn(principal, store, access, enterprise.id, charge.source);
    if (!fee || fee.tenantId !== charge.tenantId || fee.enterpriseId !== charge.enterpriseId || fee.direction !== charge.direction
      || fee.counterpartyId !== charge.counterpartyId || fee.tradeId !== charge.tradeId || requestFingerprint(fee.billing) !== requestFingerprint(charge.billing)
      || requestFingerprint(fee.amounts) !== requestFingerprint(charge.amounts) || fee.amountAuthority !== "verified_external")
      return settlementConflict("原供应商核准费用或本方价税快照不一致");
    const current = await original.store.transportPlans.get("commission", accepted.source.id), historical = await original.store.transportPlans.version("commission", accepted.source.id, accepted.acceptedRevision);
    if (!current || !historical) return settlementConflict("原受托委托当前或接受历史缺失");
    const commission = CommissionSchema.parse(current), snapshot = CommissionSchema.parse(historical);
    await this.options.plans().assertReadIn(original, { kind: "commission", value: commission }, enterprise.id, "supplier");
    await this.options.plans().assertReadIn(original, { kind: "commission", value: snapshot }, enterprise.id, "supplier");
    if (snapshot.id !== accepted.source.id || snapshot.revision !== accepted.acceptedRevision || snapshot.version !== accepted.commissionVersion
      || snapshot.state !== "accepted" || snapshot.orderId !== accepted.business.id || snapshot.supplierEnterpriseId !== enterprise.id
      || snapshot.enterpriseId !== accepted.buyer.enterpriseId || snapshot.respondedBy !== accepted.acceptedBy || snapshot.respondedAt !== accepted.acceptedAt)
      return settlementConflict("受托收入未关联准确原接受修订");
    if (commission.state !== "accepted" || commission.reverseExecution) return empty("not_complete", "当前委托未保持原正向服务范围，须先核实际变更及履约依据");
    const task = WaybillTaskSchema.parse(await this.options.waybills().taskIn(original, enterprise.id, accepted.source.id));
    const cargo = task.cargo.map(({ lineId, unit, quantity }) => ({ lineId, unit, quantity }));
    if (task.tenantId !== access.tenantId || task.enterpriseId !== enterprise.id || task.ownerEnterpriseId !== accepted.buyer.enterpriseId
      || task.orderId !== accepted.business.id || task.commissionId !== accepted.source.id || task.commissionVersion !== accepted.commissionVersion
      || task.segment.id !== accepted.segmentId || requestFingerprint(cargo) !== requestFingerprint(snapshot.cargo))
      return settlementConflict("供应商实际任务与原接受服务范围不一致");
    const completion = await supplierRevenueCompletionIn(original, accepted, task, this.options);
    if (mode === "stages") {
      await this.options.plans().assertReadIn(original, { kind: "commission", value: commission }, enterprise.id, "supplier");
      await finish();
      return completion.nodes.filter(node => Date.parse(node.source.completedAt) <= this.options.runner.clock().getTime()).map(node => ({ ...node,
        contract: { kind: "commission" as const, id: accepted.source.id, version: accepted.commissionVersion, acceptedRevision: accepted.acceptedRevision } }));
    }
    if (!completion.complete || !completion.source || Date.parse(completion.source.completedAt) > this.options.runner.clock().getTime())
      return empty("not_complete", completion.evidence);
    const adjustments = ChargeAdjustmentSchema.array().parse(await store.settlements.adjustments(enterprise.id, charge.id));
    const revenues = RevenueRecognitionSchema.array().parse(await store.settlements.revenues(enterprise.id, charge.id));
    if (new Set(adjustments.map(value => value.id)).size !== adjustments.length || new Set(revenues.map(value => value.id)).size !== revenues.length
      || [...adjustments, ...revenues].some(value => value.tenantId !== access.tenantId || value.enterpriseId !== enterprise.id || value.chargeId !== charge.id))
      return settlementConflict("原供应商费用调整或收入来源重复或越界");
    const amounts = chargeAmounts(charge, adjustments), available = moneyCents(amounts.net) - revenueNet(revenues);
    if (available < 0n) return settlementConflict("原供应商收入超过当前费用净额，请先核原冲减");
    const fingerprint = requestFingerprint({ charge, accepted, task, completion, adjustments, revenues });
    const basis = RevenuePerformanceBasis.parse({ format: "multimodal-revenue-performance-v1", chargeId: charge.id, chargeRevision: charge.revision,
      orderId: charge.business.id, contract: { kind: "commission", id: accepted.source.id, version: accepted.commissionVersion, acceptedRevision: accepted.acceptedRevision },
      source: completion.source, maximumRecognizableNet: amounts.net, sourceFingerprint: fingerprint });
    await this.options.plans().assertReadIn(original, { kind: "commission", value: commission }, enterprise.id, "supplier");
    await finish();
    return RevenuePerformancePreview.parse({ enterpriseId: enterprise.id, chargeId: charge.id, chargeRevision: charge.revision, status: "ready",
      options: [{ basis, evidence: completion.evidence }], availableNet: positiveMoney(available), reasons: [], sourceFingerprint: fingerprint });
  }
}
/** 将此只读参加者交给原收入来源实例；不注册第二HTTP、执行器或收入账。 */
export function createSupplierRevenuePerformanceSource(options: SupplierRevenuePerformanceOptions): SupplierRevenuePerformanceParticipant {
  const service = new SupplierRevenuePerformanceService(options);
  return Object.assign((context: SettlementContext, charge: Charge) => service.previewIn(context, charge), {
    stageNodesIn: (context: SettlementContext, charge: Charge) => service.stageNodesIn(context, charge)
  });
}
