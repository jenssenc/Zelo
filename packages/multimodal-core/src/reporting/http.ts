/** 报表HTTP贡献明确区分只读查询、企业期间确认与监管意见；所有字段投影在原执行事务内复权。 */
import { z } from "zod";
import { ConfirmPeriodData, PeriodDataSchema, PeriodListQuery, PeriodPage, ReportExportSchema, ReportListQuery, ReportOutputSchema, ReportPage, ReportQuery, ReportSourceRequest, ReportSnapshotSchema,
  ReportingId, ReportingQuery, ReportSourceDetail, ReturnPeriodData, SavePeriodData, SaveReport, SaveSupervisionNote, ConfirmPerformanceReview, OpenSupervisionCase, SupervisionCaseQuery, SupervisionDetailQuery,
  PerformancePolicyPage, PerformancePolicySchema, PerformanceReviewPage, PerformanceReviewSchema, ReplySupervisionCase, ReviewSupervisionCase, SavePerformancePolicy, SupervisionCaseDetail, SupervisionCasePage, type ReportingPermission } from "./contracts";
import { ReportingReceiptSchema } from "./receipts";
import { PeriodLedgerReview } from "./contracts";
import { ChangeSupervisionReply, RemindSupervisionCase, SupervisionReplyDesk } from "./contracts";
const scope = z.object({ enterpriseId: ReportingId }).strict(), record = scope.extend({ recordId: ReportingId });
const business = { purpose: "business", startsNewBusiness: false } as const;
type Route = { purpose: "business"; startsNewBusiness: false; permission: ReportingPermission; method: "GET" | "POST"; path: string; summary: string;
  params: z.AnyZodObject; response: z.ZodTypeAny; body?: z.ZodTypeAny; query?: z.AnyZodObject };
export type ReportingHttpRouteId = "previewReport" | "supervisionReport" | "periodData" | "periodDatum" | "savePeriodData" | "returnPeriodData" | "reviewPeriodData" | "confirmPeriodData"
  | "reportSnapshots" | "reportSnapshot" | "saveReportSnapshot" | "reportExport" | "reportReference" | "saveSupervisionNote"
  | "supervisionCases" | "supervisionCase" | "openSupervisionCase" | "replySupervisionCase" | "reviewSupervisionCase"
  | "supervisionReplyDesk" | "changeSupervisionReply" | "remindSupervisionCase"
  | "performancePolicies" | "performancePolicy" | "savePerformancePolicy" | "performanceReviews" | "performanceReview" | "confirmPerformanceReview";
export const MULTIMODAL_REPORTING_HTTP: Readonly<Record<ReportingHttpRouteId, Route>> = {
  remindSupervisionCase: { ...business, method: "POST", path: "enterprises/:enterpriseId/reporting/supervision-cases/:recordId/reminders", permission: "reporting:supervision-note", summary: "按原轮次和期限向责任企业站内催办", params: record, body: RemindSupervisionCase, response: ReportingReceiptSchema },
  supervisionReplyDesk: { ...business, method: "GET", path: "enterprises/:enterpriseId/reporting/supervision-cases/:recordId/reply-work", permission: "reporting:supervision-reply", summary: "核对本轮经办、本人草稿和可转办成员", params: record, response: SupervisionReplyDesk },
  changeSupervisionReply: { ...business, method: "POST", path: "enterprises/:enterpriseId/reporting/supervision-cases/:recordId/reply-work", permission: "reporting:supervision-reply", summary: "企业认领、转办、保存或审核提交本轮说明", params: record, body: ChangeSupervisionReply, response: ReportingReceiptSchema },
  supervisionCases: { ...business, method: "GET", path: "enterprises/:enterpriseId/reporting/supervision-cases", permission: "reporting:read", summary: "按原对象、状态与回复期限查询监管说明事项", params: scope, query: SupervisionCaseQuery, response: SupervisionCasePage },
  supervisionCase: { ...business, method: "GET", path: "enterprises/:enterpriseId/reporting/supervision-cases/:recordId", permission: "reporting:read", summary: "读取监管要求、回复期限与双方往返依据", params: record, query: SupervisionDetailQuery, response: SupervisionCaseDetail },
  openSupervisionCase: { ...business, method: "POST", path: "enterprises/:enterpriseId/reporting/supervision-cases", permission: "reporting:supervision-note", summary: "政府沿获权业务明细要求企业说明", params: scope, body: OpenSupervisionCase, response: ReportingReceiptSchema },
  replySupervisionCase: { ...business, method: "POST", path: "enterprises/:enterpriseId/reporting/supervision-cases/:recordId/replies", permission: "reporting:supervision-reply", summary: "企业回复说明并关联获权附件与原更正结果", params: record, body: ReplySupervisionCase, response: ReportingReceiptSchema },
  reviewSupervisionCase: { ...business, method: "POST", path: "enterprises/:enterpriseId/reporting/supervision-cases/:recordId/reviews", permission: "reporting:supervision-note", summary: "政府复核要求补充或登记办结意见", params: record, body: ReviewSupervisionCase, response: ReportingReceiptSchema },
  performancePolicies: { ...business, method: "GET", path: "enterprises/:enterpriseId/reporting/performance-policies", permission: "reporting:read", summary: "查询企业绩效权重不可变版本", params: scope, query: ReportingQuery, response: PerformancePolicyPage },
  performancePolicy: { ...business, method: "GET", path: "enterprises/:enterpriseId/reporting/performance-policies/:recordId", permission: "reporting:read", summary: "读取原绩效权重版本及适用时间", params: record, response: PerformancePolicySchema },
  savePerformancePolicy: { ...business, method: "POST", path: "enterprises/:enterpriseId/reporting/performance-policies", permission: "reporting:performance-configure", summary: "企业人工确认新绩效权重版本", params: scope, body: SavePerformancePolicy, response: ReportingReceiptSchema },
  performanceReviews: { ...business, method: "GET", path: "enterprises/:enterpriseId/reporting/performance-reviews", permission: "reporting:read", summary: "查询企业绩效奖励改进确认记录", params: scope, query: ReportingQuery, response: PerformanceReviewPage },
  performanceReview: { ...business, method: "GET", path: "enterprises/:enterpriseId/reporting/performance-reviews/:recordId", permission: "reporting:read", summary: "读取企业原绩效确认及报告快照", params: record, response: PerformanceReviewSchema },
  confirmPerformanceReview: { ...business, method: "POST", path: "enterprises/:enterpriseId/reporting/performance-reviews", permission: "reporting:performance-confirm", summary: "企业确认奖励或改进记录，不执行资金与扣罚", params: scope, body: ConfirmPerformanceReview, response: ReportingReceiptSchema },
  previewReport: { ...business, method: "POST", path: "enterprises/:enterpriseId/reporting/preview", permission: "reporting:read", summary: "按来源读取企业指标及缺项", params: scope, body: ReportQuery, response: ReportOutputSchema },
  supervisionReport: { ...business, method: "POST", path: "enterprises/:enterpriseId/reporting/supervision", permission: "reporting:read", summary: "独立政府权限读取当前全平台企业指标", params: scope, body: ReportQuery, response: ReportOutputSchema },
  periodData: { ...business, method: "GET", path: "enterprises/:enterpriseId/reporting/periods", permission: "reporting:read", summary: "按核算期、状态、修订或原期间查询损益资料", params: scope, query: PeriodListQuery, response: PeriodPage },
  periodDatum: { ...business, method: "GET", path: "enterprises/:enterpriseId/reporting/periods/:recordId", permission: "reporting:read", summary: "读取原期间金额和确认依据", params: record, response: PeriodDataSchema },
  savePeriodData: { ...business, method: "POST", path: "enterprises/:enterpriseId/reporting/periods", permission: "reporting:period", summary: "保存、导入或按退补意见补正期间草稿", params: scope, body: SavePeriodData, response: ReportingReceiptSchema },
  returnPeriodData: { ...business, method: "POST", path: "enterprises/:enterpriseId/reporting/periods/:recordId/return", permission: "reporting:period", summary: "退回已保存的期间草稿并登记补正要求", params: record, body: ReturnPeriodData, response: ReportingReceiptSchema },
  reviewPeriodData: { ...business, method: "GET", path: "enterprises/:enterpriseId/reporting/periods/:recordId/review", permission: "reporting:period", summary: "核对草稿期间原收入、费用范围和成本入账依据", params: record, response: PeriodLedgerReview },
  confirmPeriodData: { ...business, method: "POST", path: "enterprises/:enterpriseId/reporting/periods/:recordId/confirmation", permission: "reporting:period", summary: "人工核对原账与期间补充并确认", params: record, body: ConfirmPeriodData, response: ReportingReceiptSchema },
  reportSnapshots: { ...business, method: "GET", path: "enterprises/:enterpriseId/reporting/reports", permission: "reporting:read", summary: "查询已保存周期报告，可限定原确认期间", params: scope, query: ReportListQuery, response: ReportPage },
  reportSnapshot: { ...business, method: "GET", path: "enterprises/:enterpriseId/reporting/reports/:recordId", permission: "reporting:read", summary: "读取原查询截止时间与不可变报告", params: record, response: ReportSnapshotSchema },
  saveReportSnapshot: { ...business, method: "POST", path: "enterprises/:enterpriseId/reporting/reports", permission: "reporting:reports", summary: "生成保存四方式及中转周期报告", params: scope, body: SaveReport, response: ReportingReceiptSchema },
  reportExport: { ...business, method: "GET", path: "enterprises/:enterpriseId/reporting/reports/:recordId/export", permission: "reporting:read", summary: "按当前权限导出原报告快照", params: record, response: ReportExportSchema },
  reportReference: { ...business, method: "POST", path: "enterprises/:enterpriseId/reporting/reference", permission: "reporting:read", summary: "按版本读取业务明细和获权附件，带事项号时核实签发依据或更正来源", params: scope, body: ReportSourceRequest, response: ReportSourceDetail },
  saveSupervisionNote: { ...business, method: "POST", path: "enterprises/:enterpriseId/reporting/supervision-notes", permission: "reporting:supervision-note", summary: "政府追加监管意见或更正且不改企业业务", params: scope, body: SaveSupervisionNote, response: ReportingReceiptSchema }
};
