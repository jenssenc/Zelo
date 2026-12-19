/** 报表按截止时间读取原归属核准，在当前报表事务内复权并只投影本期行。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "../../contracts";
import type { MultimodalSqlTransaction } from "../../postgres";
import type { ReportQuery } from "../../reporting/contracts";
import type { ReportingAccess, ReportingSources, ReportingStore } from "../../reporting/ports";
import { ChargeAdjustmentSchema, ChargeSchema, type Charge, type ChargeAdjustment } from "../contracts";
import { settlementConflict } from "../ledger";
import { CostPeriodProjection } from "./contracts";
import { assertCostPeriodApprovalScope, assertCostWindow, costPeriodsOverlap, costPeriodSourceFacts } from "./integrity";
import { PostgresCostPeriodRepository } from "./postgres";

export type CostPeriodReader = (store: ReportingStore, access: ReportingAccess, charge: Charge,
  adjustments: readonly ChargeAdjustment[], query: Pick<ReportQuery, "from" | "until" | "timeZone" | "cutoff">) => Promise<CostPeriodProjection | undefined>;

export function createCostPeriodReportingSource(options: {
  nativeIn(store: ReportingStore, access: ReportingAccess): MultimodalSqlTransaction;
  referenceIn: ReportingSources["reference"];
}): CostPeriodReader {
  return async (store, access, input, adjustments, query) => {
    const principal = access.principal, charge = ChargeSchema.parse(input);
    if (!principal || principal.audience !== "operator" || principal.subjectId !== access.userId || principal.tenantId !== access.tenantId
      || charge.tenantId !== access.tenantId || !access.operationsRead && !access.reportingPermissions?.includes("reporting:read"))
      throw new MultimodalError("denied", "期间成本须沿当前原报表范围读取");
    if (charge.direction !== "payable" || charge.state !== "confirmed" || charge.source.kind === "claim" || charge.claim) return;

    const native = options.nativeIn(store, access);
    if (!native || "$transaction" in native || typeof native.$queryRaw !== "function")
      throw new MultimodalError("denied", "期间成本只能参加原 Native 报表读取");
    const approval = await new PostgresCostPeriodRepository(native, access.tenantId, false).latest(charge.enterpriseId, charge.id, query.cutoff);
    if (!approval) return;
    assertCostPeriodApprovalScope(approval, charge);
    if (Date.parse(approval.approvedAt) > Date.parse(query.cutoff)) return settlementConflict("成本期间核准晚于报告截止");

    const window = assertCostWindow({ from: query.from, until: query.until, timeZone: query.timeZone });
    const overlapping = approval.lines.filter(line => costPeriodsOverlap(line, window));
    const inside = (date: string) => Date.parse(date) >= Date.parse(window.from) && Date.parse(date) < Date.parse(window.until);
    // 核准可把原发生日在期外的成本归入本期。若原发生日在本期，空核准行也要覆盖旧默认归属。
    if (!overlapping.length && !inside(charge.occurredAt) && !adjustments.some(row => inside(row.occurredAt))) return;
    const reference = { enterpriseId: charge.enterpriseId, kind: "charge" as const, id: charge.id, version: String(charge.revision) };
    const readable = await options.referenceIn(store, access, reference);
    if (!readable || readable.tenantId !== access.tenantId || readable.enterpriseId !== charge.enterpriseId || readable.sourceVersion !== reference.version
      || requestFingerprint(readable.reference) !== requestFingerprint(reference) || !Object.is(options.nativeIn(store, access), native))
      throw new MultimodalError("denied", "当前范围不可读取原费用及期间归属");

    const source = costPeriodSourceFacts(charge, adjustments.map(row => ChargeAdjustmentSchema.parse(row)));
    const missing: string[] = [];
    if (Date.parse(charge.updatedAt) > Date.parse(query.cutoff) || approval.chargeRevision !== charge.revision
      || source.sourceFingerprint !== approval.sourceFingerprint || approval.taxConfirmation.deductibleTax !== charge.deductibleTax
      || requestFingerprint(source.sources) !== requestFingerprint(approval.sources))
      missing.push("费用或抵扣依据已变化，须按原账更新成本期间核准");
    for (const line of overlapping) {
      const period = assertCostWindow({ from: line.from, until: line.until, timeZone: line.timeZone });
      if (period.timeZone !== window.timeZone) missing.push("报告与核准成本期间的时区不同");
      if (Date.parse(period.from) < Date.parse(window.from) || Date.parse(period.until) > Date.parse(window.until))
        missing.push("报告范围只覆盖部分核准期间，须核对准确期间金额");
    }
    const identity = { tenantId: charge.tenantId, enterpriseId: charge.enterpriseId, chargeId: charge.id,
      approvalId: approval.id, approvalRevision: approval.revision, sourceFingerprint: requestFingerprint({ approval, current: source.sourceFingerprint, window }) };
    return CostPeriodProjection.parse(missing.length ? { ...identity, status: "incomplete", missing: [...new Set(missing)] }
      : { ...identity, status: "confirmed", decisionReference: approval.decisionReference, accountingBasis: approval.accountingBasis,
        approvedAt: approval.approvedAt, lines: overlapping });
  };
}
