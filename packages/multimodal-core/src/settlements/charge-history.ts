/** 费用历史与抵扣依据只读原领域收据；当前及历史均沿原财务权威复权，不借原办理人身份、不重算旧金额或另开事务。 */
import { createHash } from "node:crypto";
import { z } from "zod";
import { EnterpriseSchema, Id, MultimodalError, PlatformId } from "../contracts";
import { BillingMoney } from "../billing/contracts";
import type { MultimodalSqlTransaction } from "../postgres";
import { multimodalSql as mmSql } from "../postgres-sql";
import type { ReportingAccess, ReportingSources, ReportingStore } from "../reporting/ports";
import { ReportReference, type ReportReference as Reference } from "../reporting/contracts";
import { AdjustCharge, ChargeAdjustmentSchema, ChargeSchema, PostChargeAdjustment, SetDeductibleTax, SettlementResultSchema, type Charge, type ChargeAdjustment } from "./contracts";
import { chargeAmounts, moneyCents, settlementConflict } from "./ledger";
import type { SettlementContext, SettlementContextRunner } from "./context";
import type { SettlementAccess, SettlementStore, SettlementStoredReceipt } from "./ports";
import { assertSettlementReceiptAuthority } from "./receipt-authority";

const common = { tenantId: PlatformId, enterpriseId: Id, chargeId: Id, chargeRevision: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  sourceFingerprint: z.string().regex(/^[a-f0-9]{64}$/), sourceUpdatedAt: z.string().datetime().nullable() };
export const CostTaxBasisSchema = z.discriminatedUnion("status", [
  z.object({ ...common, status: z.literal("confirmed"), deductibleTax: BillingMoney,
    confirmationOperationId: Id, confirmationRevision: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER), coveredAdjustments: z.array(Id) }).strict(),
  z.object({ ...common, status: z.literal("incomplete"), deductibleTax: z.null(), confirmationOperationId: z.null(), confirmationRevision: z.null(),
    coveredAdjustments: z.array(Id), missing: z.array(z.string().min(1).max(300)).min(1).max(50) }).strict()
]);
export type CostTaxBasis = z.infer<typeof CostTaxBasisSchema>;
export type CostTaxBasisReader = (store: ReportingStore, access: ReportingAccess, charge: Charge,
  adjustments: readonly ChargeAdjustment[], cutoff: string) => Promise<CostTaxBasis>;
export interface ChargeHistorySourceOptions {
  /** 必须取原执行器为此store登记的Native，不能传数据库client或另建事务。 */
  nativeIn(store: ReportingStore, access: ReportingAccess): MultimodalSqlTransaction;
  /** 原当前版本下钻权威，不能传本工厂包装后的reference形成递归。 */
  referenceIn: ReportingSources["reference"];
  /** 原SettlementService.assertReceipt同Native入口；只核当前读权，不调用统一原号GET或借原actor执行。 */
  assertReceiptIn(store: ReportingStore, access: ReportingAccess, receipt: SettlementStoredReceipt): Promise<void>;
}
type HistoryEntry = { receipt: SettlementStoredReceipt; value: Charge; adjustment: ChargeAdjustment | null; evidence: string };
const fingerprint = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const same = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right);

function chargeHistoryReaders<Store extends SettlementStore | ReportingStore, Access extends SettlementAccess | ReportingAccess>(options: {
  nativeIn(store: Store, access: Access): MultimodalSqlTransaction;
  assertAccess(access: Access): void;
  assertChargeIn(store: Store, access: Access, charge: Charge): Promise<void>;
  assertReceiptIn(store: Store, access: Access, receipt: SettlementStoredReceipt): Promise<void>;
}) {
  const identity = (store: Store, access: Access) => {
    const principal = access.principal;
    if (!principal || principal.audience !== "operator" || principal.subjectId !== access.userId || principal.tenantId !== access.tenantId)
      throw new MultimodalError("denied", "费用历史须沿当前获权主体读取");
    options.assertAccess(access);
    const native = options.nativeIn(store, access);
    if (!native || "$transaction" in native || typeof native.$queryRaw !== "function")
      throw new MultimodalError("denied", "费用历史只能参加原Native读取");
    return native;
  };
  const currentCharge = async (store: Store, access: Access, enterpriseId: string, id: string) => {
    Id.parse(enterpriseId); Id.parse(id);
    const raw = await store.settlements.charge(enterpriseId, id);
    if (!raw) return;
    const value = ChargeSchema.parse(raw);
    if (value.id !== id || value.tenantId !== access.tenantId || value.enterpriseId !== enterpriseId)
      throw new MultimodalError("denied", "费用历史越出当前租户或企业");
    await options.assertChargeIn(store, access, value); return value;
  };
  const unchanged = async (store: Store, access: Access, value: Charge, native: MultimodalSqlTransaction) => {
    if (!Object.is(identity(store, access), native)) throw new MultimodalError("denied", "费用历史读取已切换原Native");
    const current = await currentCharge(store, access, value.enterpriseId, value.id);
    if (!current || !same(current, value)) settlementConflict("原费用已变化，请重新读取历史及抵扣依据");
  };
  const history = async (store: Store, access: Access, value: Charge, native: MultimodalSqlTransaction) => {
    const entries: HistoryEntry[] = [], seen = new Set<string>(); let total: number | undefined;
    for (let offset = 0; ; offset += 100) {
      const rows = await native.$queryRaw<Array<{ operationId: string | null; total: number | bigint }>>(mmSql`
        WITH history AS (SELECT operation_id FROM "multimodal_operations"
          WHERE tenant_id=${access.tenantId} AND enterprise_id=${value.enterpriseId} AND settlement_result IS NOT NULL
          AND COALESCE((settlement_result #>> '{kind}'), jsonb_typeof((settlement_result #> '{kind}')))='charge'
          AND COALESCE((settlement_result #>> '{value,id}'), jsonb_typeof((settlement_result #> '{value,id}')))=${value.id})
        SELECT page.operation_id AS "operationId",totals.total
        FROM (SELECT COUNT(*)::int AS total FROM history) totals
        LEFT JOIN (SELECT operation_id FROM history ORDER BY operation_id LIMIT 100 OFFSET ${offset}) page ON TRUE
        ORDER BY page.operation_id`);
      if (!rows.length) settlementConflict("费用历史缺少同范围总数");
      const count = Number(rows[0].total), ids = rows.flatMap(row => row.operationId === null ? [] : [Id.parse(row.operationId)]);
      if (!Number.isSafeInteger(count) || count < 0 || total !== undefined && count !== total || rows.some(row => Number(row.total) !== count)
        || ids.length !== Math.max(0, Math.min(100, count - offset)) || rows.length !== Math.max(1, ids.length))
        settlementConflict("费用原收据分页缺失或总数已变化");
      total = count;
      for (const operationId of ids) {
        if (seen.has(operationId)) settlementConflict("费用原收据重复"); seen.add(operationId);
        const raw = await store.receipt(operationId);
        if (!raw || raw.operationId !== operationId || !("settlement" in raw)) return settlementConflict("费用原收据索引缺少领域结果");
        const enterprise = EnterpriseSchema.parse(raw.enterprise), result = SettlementResultSchema.parse(raw.settlement);
        if (enterprise.tenantId !== access.tenantId || enterprise.id !== value.enterpriseId || result.kind !== "charge")
          throw new MultimodalError("denied", "费用原收据越出当前企业或领域");
        const original = result.value;
        if (original.id !== value.id || original.tenantId !== access.tenantId || original.enterpriseId !== value.enterpriseId || original.revision > value.revision)
          settlementConflict("费用原收据与当前对象或修订不一致");
        if (result.adjustment && (result.adjustment.chargeId !== original.id || result.adjustment.tenantId !== original.tenantId
          || result.adjustment.enterpriseId !== original.enterpriseId)) settlementConflict("费用历史调整与原收据费用归属不一致");
        const receipt: SettlementStoredReceipt = { operationId, actorId: PlatformId.parse(raw.actorId),
          fingerprint: z.string().regex(/^[a-f0-9]{64}$/).parse(raw.fingerprint), enterprise, settlement: result };
        entries.push({ receipt, value: original, adjustment: result.adjustment, evidence: result.evidence });
      }
      if (offset + ids.length === total) break;
    }
    const versions = new Map<number, Charge>();
    for (const entry of entries) {
      const previous = versions.get(entry.value.revision);
      if (previous && !same(previous, entry.value)) settlementConflict("费用同一历史修订包含冲突内容");
      versions.set(entry.value.revision, entry.value);
    }
    if (versions.has(value.revision) && !same(versions.get(value.revision), value)) settlementConflict("费用当前修订与原收据不一致");
    return entries;
  };
  const requestMatches = (entry: HistoryEntry, permission: string, action: string, input: unknown) =>
    entry.receipt.fingerprint === fingerprint([entry.receipt.actorId, entry.value.enterpriseId, permission, action, input]);
  const baseMatches = (left: Charge, right: Charge) => left.sourceFingerprint === right.sourceFingerprint && left.tradeId === right.tradeId
    && same(left.business, right.business) && same(left.source, right.source) && left.counterpartyId === right.counterpartyId && left.direction === right.direction;

  const costTaxBasis = async (store: Store, access: Access, charge: Charge,
    adjustments: readonly ChargeAdjustment[], cutoff: string): Promise<CostTaxBasis> => {
    const native = identity(store, access), value = await currentCharge(store, access, charge.enterpriseId, charge.id);
    if (!value || !same(value, ChargeSchema.parse(charge)) || value.direction !== "payable") return settlementConflict("抵扣依据须引用当前原采购费用");
    const at = Date.parse(cutoff); if (!Number.isFinite(at)) settlementConflict("抵扣依据截止时点不可核");
    const deltas = adjustments.map(row => ChargeAdjustmentSchema.parse(row)).filter(row => moneyCents(row.amounts.tax) > 0n);
    const ids = new Set<string>(), sources = new Set<string>();
    for (const row of deltas) {
      if (row.tenantId !== value.tenantId || row.enterpriseId !== value.enterpriseId || row.chargeId !== value.id || ids.has(row.id) || sources.has(row.sourceId))
        settlementConflict("抵扣依据的原税额调整缺失、重复或越出费用范围");
      ids.add(row.id); sources.add(row.sourceId);
    }
    const entries = (await history(store, access, value, native)).filter(entry => Date.parse(entry.value.updatedAt) <= at && baseMatches(entry.value, value));
    const confirmations = entries.filter(entry => entry.adjustment === null && entry.value.state === "confirmed" && entry.value.deductibleTax !== null
      && entry.value.taxEvidence === entry.evidence && entry.value.deductibleTax === value.deductibleTax && entry.value.taxEvidence === value.taxEvidence
      && requestMatches(entry, "settlements:confirm", `cost-tax:${value.id}`, SetDeductibleTax.parse({ operationId: entry.receipt.operationId,
        expectedRevision: entry.value.revision - 1, deductibleTax: entry.value.deductibleTax, evidence: entry.evidence,
        ...(entry.receipt.settlement?.kind === "charge" && entry.receipt.settlement.deductionBasis
          ? { invoiceEvidence: entry.receipt.settlement.deductionBasis.references } : {}) })));
    confirmations.sort((left, right) => right.value.revision - left.value.revision || left.receipt.operationId.localeCompare(right.receipt.operationId));
    const confirmation = confirmations[0], covered: Array<HistoryEntry & { adjustment: ChargeAdjustment }> = [], missing: string[] = [];
    if (!confirmation) missing.push("未取得与当前抵扣金额及依据一致的原确认收据");
    if (Date.parse(value.updatedAt) > at) missing.push("当前抵扣修订晚于数据截止，须读取原历史报告");
    if (value.deductibleTax !== null && moneyCents(value.deductibleTax) > moneyCents(chargeAmounts(value, [...adjustments]).tax))
      missing.push("当前抵扣额超过截止时原费用税额，须核实覆盖关系");
    for (const delta of deltas) {
      const observations = entries.filter(entry => {
        if (!entry.adjustment || !same(entry.adjustment, delta)) return false;
        const original = { operationId: entry.receipt.operationId, expectedRevision: entry.value.revision - 1, evidence: entry.evidence };
        const command = delta.recordedBasis ? PostChargeAdjustment.parse({ ...original, kind: delta.kind, amounts: delta.amounts,
          reason: delta.reason, occurredAt: delta.occurredAt, basis: delta.recordedBasis.basis }) : AdjustCharge.parse({ ...original, sourceId: delta.sourceId });
        return requestMatches(entry, "settlements:confirm", `charge-adjust:${value.id}`, command);
      });
      observations.sort((left, right) => left.value.revision - right.value.revision || left.receipt.operationId.localeCompare(right.receipt.operationId));
      const observed = observations[0];
      if (!observed || !observed.adjustment) missing.push("原税额调整缺少可核的费用修订收据");
      else if (!confirmation || confirmation.value.revision <= observed.value.revision) missing.push("原抵扣确认尚未覆盖本次税额调整");
      else covered.push({ ...observed, adjustment: observed.adjustment });
    }
    if (confirmation) await options.assertReceiptIn(store, access, confirmation.receipt);
    for (const entry of covered) await options.assertReceiptIn(store, access, entry.receipt);
    await unchanged(store, access, value, native);
    const proof = { charge: [value.id, value.revision, value.sourceFingerprint, value.deductibleTax, value.taxEvidence], cutoff,
      confirmation: confirmation ? [confirmation.receipt.operationId, confirmation.receipt.fingerprint] : null,
      adjustments: covered.map(entry => [entry.adjustment.id, entry.value.revision, entry.receipt.operationId, entry.receipt.fingerprint]).sort(), missing: [...new Set(missing)].sort() };
    const commonValue = { tenantId: value.tenantId, enterpriseId: value.enterpriseId, chargeId: value.id, chargeRevision: value.revision,
      sourceFingerprint: fingerprint(proof), sourceUpdatedAt: confirmation?.value.updatedAt ?? null, coveredAdjustments: covered.map(entry => entry.adjustment.id).sort() };
    return !missing.length && confirmation ? CostTaxBasisSchema.parse({ ...commonValue, status: "confirmed", deductibleTax: confirmation.value.deductibleTax,
      confirmationOperationId: confirmation.receipt.operationId, confirmationRevision: confirmation.value.revision })
      : CostTaxBasisSchema.parse({ ...commonValue, status: "incomplete", deductibleTax: null, confirmationOperationId: null, confirmationRevision: null, missing: [...new Set(missing)].slice(0, 50) });
  };

  return { costTaxBasis, identity, currentCharge, history, unchanged };
}

/** 财务核准与报表复用同一抵扣收据验证，权限分别由原入口核定。 */
export function readSettlementCostTaxBasisIn(runner: SettlementContextRunner, context: SettlementContext,
  nativeIn: (context: SettlementContext) => MultimodalSqlTransaction, charge: Charge, adjustments: readonly ChargeAdjustment[], cutoff: string) {
  const { costTaxBasis } = chargeHistoryReaders<SettlementStore, SettlementAccess>({
    nativeIn: () => nativeIn(context),
    assertAccess(access) {
      if (access !== context.access || access.supervisionRead || access.operationsRead)
        throw new MultimodalError("denied", "抵扣核对须使用当前本企业财务身份");
    },
    async assertChargeIn(store, access, value) {
      if (store !== context.store || access !== context.access || value.enterpriseId !== context.enterprise.id)
        throw new MultimodalError("denied", "抵扣核对越出原企业事务");
      await runner.authorize(context, "settlements:read");
      await assertSettlementReceiptAuthority(context, runner.sources, { kind: "charge", value, adjustment: null, evidence: value.evidence });
    },
    assertReceiptIn: (store, access, receipt) => runner.assertReceipt(store, access, receipt)
  });
  return costTaxBasis(context.store, context.access, charge, adjustments, cutoff);
}

export function createChargeHistoryReportingSources(options: ChargeHistorySourceOptions): Pick<ReportingSources, "reference"> & { costTaxBasis: CostTaxBasisReader } {
  const { costTaxBasis, identity, currentCharge, history, unchanged } = chargeHistoryReaders<ReportingStore, ReportingAccess>({
    nativeIn: options.nativeIn,
    assertAccess(access) {
      if (!access.operationsRead && !access.reportingPermissions?.includes("reporting:read"))
        throw new MultimodalError("denied", "费用历史须沿当前获权报表主体读取");
    },
    async assertChargeIn(store, access, value) {
      const reference = ReportReference.parse({ enterpriseId: value.enterpriseId, kind: "charge", id: value.id, version: String(value.revision) });
      const current = await options.referenceIn(store, access, reference);
      if (!current || current.tenantId !== access.tenantId || current.enterpriseId !== value.enterpriseId || !same(current.reference, reference))
        throw new MultimodalError("denied", "当前身份不可读取原费用范围或当前版本");
    },
    assertReceiptIn: options.assertReceiptIn
  });
  return { costTaxBasis, async reference(store, access, reference: Reference) {
    if (reference.kind !== "charge") return options.referenceIn(store, access, reference);
    const native = identity(store, access), current = await currentCharge(store, access, reference.enterpriseId, reference.id);
    if (!current) return;
    const revision = Number(reference.version);
    if (!Number.isSafeInteger(revision) || revision < 1 || String(revision) !== reference.version || revision > current.revision) return;
    if (revision === current.revision) { const result = await options.referenceIn(store, access, reference); await unchanged(store, access, current, native); return result; }
    const entries = await history(store, access, current, native), selected = entries.find(entry => entry.value.revision === revision);
    if (!selected) { await unchanged(store, access, current, native); return; }
    await options.assertReceiptIn(store, access, selected.receipt); await unchanged(store, access, current, native);
    const value = selected.value;
    return { tenantId: value.tenantId, enterpriseId: value.enterpriseId, reference, sourceVersion: reference.version, attachments: [],
      fields: [{ label: "原对象", value: value.id }, { label: "修订", value: String(value.revision) }, { label: "状态", value: value.state },
        { label: "原费用未税额", value: value.amounts.net }, { label: "原费用税额", value: value.amounts.tax }, { label: "原费用含税额", value: value.amounts.gross },
        { label: "当时已核可抵扣税额", value: value.deductibleTax }, { label: "当时抵扣依据", value: value.taxEvidence },
        { label: "原费用依据", value: value.evidence }, { label: "原记录时间", value: value.updatedAt }] };
  } };
}
