/** MM13参加原MM20周期订阅事务。仅供后台企业报表；作业、订阅、通知与唯一操作账仍由原责任模块保存。 */
import { createHash } from "node:crypto";
import { MultimodalError } from "../contracts";
import type { PublishingContext, ReportingSources as PublishingReportSources } from "../communications/publishing/ports";
import { GeneratedReport, ReportSubscription, ReportSubscriptionCatalog, ReportSubscriptionCriteria } from "../communications/publishing/contracts";
import { reportSubscriptionQuery } from "../communications/publishing/service";
import { ReportQuery, type ReportSnapshot } from "./contracts";
import type { ReportingAccess, ReportingStore } from "./ports";
import type { MultimodalReportingService } from "./service";
const kinds = ["overview", "road", "rail", "water", "air", "transfer"] as const;
const labels = { overview: "经营总览", road: "公路运力", rail: "铁路运力", water: "水路运力", air: "航空运力", transfer: "中转作业" };
/** 中心从原Publishing native提供同一个ReportingStore和当前access，不能开新事务或用恒真权限替代。 */
export type ReportingSubscriptionBinding = (context: PublishingContext) => { store: ReportingStore; access: ReportingAccess };
function reference(value: ReportSnapshot) {
  return GeneratedReport.parse({ enterpriseId: value.enterpriseId, source: { kind: "report", id: value.id, revision: value.revision }, query: value.query,
    sourceVersion: createHash("sha256").update(JSON.stringify(value)).digest("hex"), title: value.title,
    summary: `报告已保存；统计期间 ${value.query.from} 至 ${value.query.until}（不含结束时刻），数据截止 ${value.query.cutoff}。${value.output.missing.length ? "包含待核项，请查看原报告。" : "请在原报告查看指标定义与来源。"}` });
}
export function createReportingSubscriptionSources(service: MultimodalReportingService, bind: ReportingSubscriptionBinding): PublishingReportSources {
  const binding = (context: PublishingContext) => {
    const value = bind(context);
    if (value.access.tenantId !== context.access.tenantId || value.access.userId !== context.access.userId
      || context.principal.tenantId !== value.access.tenantId || context.principal.subjectId !== value.access.userId)
      throw new MultimodalError("denied", "报告参加者与原作业身份不一致"); return value;
  };
  const authorize: PublishingReportSources["authorizeSubscriptionIn"] = async (context, input) => {
    const criteria = ReportSubscriptionCriteria.parse(input), { store, access } = binding(context);
    if (criteria.kind !== "overview" && criteria.filter.mode && criteria.filter.mode !== criteria.kind) throw new MultimodalError("state_conflict", "报告方式筛选与订阅类型不符");
    await service.authorizeReportIn(store, access, context.principal, criteria.enterpriseId, true);
  };
  return {
    catalogIn: async context => {
      const { store, access } = binding(context);
      if (context.principal.audience !== "operator") return { enterprises: [] };
      const enterprises: ReportSubscriptionCatalog["enterprises"] = [];
      // 企业可见不等于有报告保存权；目录上限应用于获权结果，不能在过滤前截断第一批企业。
      for (let offset = 0; enterprises.length < 100;) {
        const page = await store.page({ offset, limit: 100 }, access);
        if (!page.rows.length && offset < page.total) throw new MultimodalError("state_conflict", "企业目录分页缺少原范围记录");
        for (const enterprise of page.rows) {
          try { await service.authorizeReportIn(store, access, context.principal, enterprise.id, true); }
          catch (error) { if (error instanceof MultimodalError && ["denied", "not_found"].includes(error.code)) continue; throw error; }
          enterprises.push({ enterpriseId: enterprise.id, label: enterprise.legalName, kinds: [...kinds] });
          if (enterprises.length === 100) break;
        }
        offset += page.rows.length;
        if (offset >= page.total) break;
      }
      return ReportSubscriptionCatalog.parse({ enterprises });
    },
    authorizeSubscriptionIn: authorize,
    generateIn: async (context, input) => {
      const subscription = ReportSubscription.parse(input.subscription), query = ReportQuery.parse(input.query), { store, access } = binding(context);
      if (subscription.tenantId !== access.tenantId || subscription.userId !== access.userId || subscription.audience !== context.principal.audience
        || subscription.state !== "active" || !subscription.job) throw new MultimodalError("denied", "原活动订阅与当前生成身份不符");
      if (JSON.stringify(query) !== JSON.stringify(reportSubscriptionQuery(subscription.criteria, query.cutoff))) throw new MultimodalError("state_conflict", "报告期间与原订阅固定周期不符");
      // 同号可能已有原报告；当前写入权由保存服务仅在首次生成时复核。
      const value = await service.saveReportIn(store, access, context.principal, subscription.criteria.enterpriseId, { operationId: input.operationId,
        kind: subscription.criteria.kind, title: `${labels[subscription.criteria.kind]}周期报告`, query,
        evidence: `原周期订阅 ${subscription.id} v${subscription.revision}；计划截止 ${query.cutoff}` });
      return reference(value);
    },
    readIn: async (context, input) => {
      const report = GeneratedReport.parse(input), { store, access } = binding(context), value = await service.readReportIn(store, access, context.principal, report.enterpriseId, report.source.id);
      if (JSON.stringify(reference(value)) !== JSON.stringify(report)) throw new MultimodalError("state_conflict", "原通知报告引用、查询或指纹与持久快照不符");
      return reference(value);
    }
  };
}
