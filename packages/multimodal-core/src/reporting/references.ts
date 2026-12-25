/** 报告、普通监管和确认参加者共用精确版本下钻；期间资料读本域，其他业务仍由原来源逐次复权。 */
import { MultimodalError } from "../contracts";
import { PeriodDataSchema, ReportingReferenceDetail, sameReportReference, type ReportReference } from "./contracts";
import type { ReportingContext, ReportingSources } from "./ports";
import { requireInternalPerformance } from "./trip-performance";

export function canReadPeriod({ access }: ReportingContext) {
  return access.settlementPermissions?.includes("settlements:read") || (!access.supervisionRead && !access.operationsRead
    && access.reportingPermissions?.includes("reporting:period"));
}

export function requirePeriodAccess(context: ReportingContext) {
  if (!canReadPeriod(context)) throw new MultimodalError("denied", "当前岗位未获准查阅期间财务资料");
}

export type ReferencePurpose = "detail" | "supervision_case" | "supervision_reply";

export async function readReportingReferenceIn(context: ReportingContext, sources: Partial<ReportingSources>, reference: ReportReference,
  purpose: ReferencePurpose = "detail") {
  if (reference.enterpriseId !== context.enterprise.id) throw new MultimodalError("state_conflict", "下钻须沿目标企业当前授权范围");
  // 企业可查本方考核，但监管方无法接收个人绩效，引用后会导致整轮答复无法复核。
  if (purpose === "supervision_reply" && reference.kind === "performance")
    throw new MultimodalError("denied", "企业内部绩效不能作为对外答复的更正依据");
  if (reference.kind === "performance") requireInternalPerformance(context.access);
  // 已确认期间不可覆盖，更正另建ID；历史报告和监管事项都必须保留原确认金额。
  if (reference.kind === "period") {
    const { access } = context;
    // 监管说明可以核对已确认期间的身份。没有财务读权时，办理过程只使用不可变版本，不取金额、凭证或历史意见。
    const identityOnly = purpose === "supervision_case" && access.supervisionRead && access.dataScope === "all"
      && access.reportingPermissions?.includes("reporting:supervision-note") && !canReadPeriod(context);
    if (!identityOnly) requirePeriodAccess(context);
    const raw = await context.store.reporting.period(context.enterprise.id, reference.id);
    if (!raw) throw new MultimodalError("not_found", "原期间资料不存在或不可见");
    const value = PeriodDataSchema.parse(raw);
    if (value.tenantId !== context.access.tenantId || value.enterpriseId !== context.enterprise.id || value.id !== reference.id)
      throw new MultimodalError("state_conflict", "原期间资料越出当前企业范围");
    if (String(value.revision) !== reference.version) throw new MultimodalError("not_found", "原期间资料版本不可见，不能以当前版本替代");
    if ((identityOnly || purpose === "supervision_reply") && (value.state !== "confirmed" || !value.confirmedAt))
      throw new MultimodalError("denied", "监管说明须引用已确认的期间");
    if (identityOnly) {
      return ReportingReferenceDetail.parse({ tenantId: value.tenantId, enterpriseId: value.enterpriseId, reference,
        sourceVersion: reference.version, fields: [], attachments: [], notes: [] });
    }
    return ReportingReferenceDetail.parse({ tenantId: value.tenantId, enterpriseId: value.enterpriseId, reference, sourceVersion: reference.version,
      fields: [{ label: "原期间资料", value: value.id }, { label: "修订", value: String(value.revision) }, { label: "状态", value: value.state },
        { label: "期间开始", value: value.from }, { label: "期间结束（不含）", value: value.until }, { label: "业务时区", value: value.timeZone },
        { label: "币种", value: value.currency }, { label: "会计口径", value: value.accountingBasis }, { label: "原确认人", value: value.confirmedBy },
        { label: "原确认时间", value: value.confirmedAt }, { label: "原确认依据", value: value.evidence },
        ...value.items.flatMap(item => [{ label: `${item.category} · ${item.sourceReference}`, value: item.amount },
          { label: `${item.sourceReference} · 排除Core重复`, value: item.coreExclusionConfirmed ? "已核实" : "待核实" },
          { label: `${item.sourceReference} · 原依据`, value: item.evidence }])],
      attachments: [], notes: await context.store.reporting.notes(context.enterprise.id, reference) });
  }
  if (!sources.reference) throw new MultimodalError("state_conflict", "原业务明细与附件范围尚未接入");
  const fact = await sources.reference(context.store, context.access, reference);
  if (!fact) throw new MultimodalError("not_found", "原业务明细或版本不存在或不可见");
  if (fact.tenantId !== context.access.tenantId || fact.enterpriseId !== reference.enterpriseId || !sameReportReference(fact.reference, reference))
    throw new MultimodalError("state_conflict", "原业务来源返回了其他企业、对象或版本");
  return ReportingReferenceDetail.parse({ ...fact, notes: await context.store.reporting.notes(context.enterprise.id, reference) });
}
