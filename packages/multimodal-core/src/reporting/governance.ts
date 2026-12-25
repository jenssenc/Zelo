/** 监管往返和企业绩效确认共用原报表事务、收据与当前成员；只追加依据，不改运输事实、不执行奖励资金或工资扣罚。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { z } from "zod";
import { Id, MultimodalError } from "../contracts";
import { add, compare, decimal, exact } from "../billing/decimal";
import { ConfirmPerformanceReview, OpenSupervisionCase, PerformancePolicyPage, PerformancePolicySchema, PerformanceReviewSchema,
  ReplySupervisionCase, ReportingQuery, ReviewSupervisionCase, SavePerformancePolicy, SupervisionCaseDetail, SupervisionCaseEventSchema, SupervisionCaseSchema,
  type ReportingPermission, type ReportingReferenceDetail, type ReportingResult, type ReportReference, type SupervisionCase } from "./contracts";
import type { ReportingContext, ReportingSources } from "./ports";
import type { ReportingReceiptSchema } from "./receipts";
import { reportingConflict } from "./rules";
import { assertReportSnapshotScope, decodeReportingResult } from "./receipts";
import { visibleReportingPage } from "./list-scope";
import { requireInternalPerformance } from "./trip-performance";
export interface ReportingWorkflow {
  read<Result>(principal: CorePrincipal, enterpriseId: string, work: (context: ReportingContext) => Promise<Result>): Promise<Result>;
  change<Input extends { operationId: string }>(principal: CorePrincipal, enterpriseId: string, permission: ReportingPermission, action: string, input: Input,
    work: (context: ReportingContext) => Promise<ReportingResult>): Promise<z.infer<typeof ReportingReceiptSchema>>;
  stamp(context: ReportingContext, previous?: Pick<SupervisionCase, "id" | "revision" | "createdBy" | "createdAt">): Pick<SupervisionCase, "id" | "revision" | "tenantId" | "enterpriseId" | "createdBy" | "createdAt" | "updatedBy" | "updatedAt">;
  reference(context: ReportingContext, reference: ReportReference): Promise<z.infer<typeof ReportingReferenceDetail>>;
  sources: Partial<ReportingSources>;
}
export class ReportingSupervisionService {
  constructor(private readonly workflow: ReportingWorkflow) {}
  page(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const query = ReportingQuery.parse(input); return this.workflow.read(principal, enterpriseId, context => visibleReportingPage(query,
      page => context.store.reporting.supervisionCases(enterpriseId, page),
      value => { decodeReportingResult({ kind: "supervision_case", value }, context.access.tenantId, enterpriseId); },
      async value => { await this.workflow.reference(context, value.reference); }));
  }
  private async find(context: ReportingContext, id: string) {
    Id.parse(id); const value = await context.store.reporting.supervisionCase(context.enterprise.id, id);
    if (!value) throw new MultimodalError("not_found", "监管说明事项不存在或不可见");
    await this.workflow.reference(context, value.reference); return value;
  }
  get(principal: CorePrincipal, enterpriseId: string, id: string) {
    return this.workflow.read(principal, enterpriseId, async context => {
      const record = await this.find(context, id), events = await context.store.reporting.caseEvents(enterpriseId, id);
      const projected = [];
      for (const event of events) {
        for (const reference of event.corrections) await this.workflow.reference(context, reference);
        const attachments = [];
        for (const attachment of event.attachments) {
          const fact = await this.workflow.sources.attachment?.(context.store, context.access, enterpriseId, attachment.attachmentId);
          if (fact && fact.tenantId === context.access.tenantId && fact.enterpriseId === enterpriseId && fact.attachmentId === attachment.attachmentId
            && fact.sha256 === attachment.sha256 && fact.fileName === attachment.fileName) attachments.push(attachment);
        }
        projected.push({ ...event, attachments, withheldAttachments: event.attachments.length - attachments.length });
      }
      return SupervisionCaseDetail.parse({ record, events: projected });
    });
  }
  open(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const parsed = OpenSupervisionCase.parse(input);
    return this.workflow.change(principal, enterpriseId, "reporting:supervision-note", "supervision-open", parsed, async context => {
      const source = await this.workflow.reference(context, parsed.reference), value = SupervisionCaseSchema.parse({ ...this.workflow.stamp(context),
        reference: parsed.reference, sourceVersion: source.sourceVersion, question: parsed.question, evidence: parsed.evidence, state: "awaiting_reply" });
      const event = SupervisionCaseEventSchema.parse({ ...this.workflow.stamp(context), caseId: value.id, caseRevision: value.revision, kind: "requested", actorKind: "government",
        text: parsed.question, evidence: parsed.evidence, attachments: [], corrections: [] });
      await context.store.reporting.saveCase(value, event, 0); return { kind: "supervision_case", value };
    });
  }
  reply(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    const parsed = ReplySupervisionCase.parse(input);
    return this.workflow.change(principal, enterpriseId, "reporting:supervision-reply", `supervision-reply:${id}`, parsed, async context => {
      const previous = await this.find(context, id);
      if (previous.revision !== parsed.expectedRevision) throw new MultimodalError("revision_conflict", "事项已经变化，请核对最新回复");
      if (previous.state !== "awaiting_reply") reportingConflict("事项当前不在企业补充说明阶段");
      if (new Set(parsed.attachments.map(value => value.attachmentId)).size !== parsed.attachments.length) reportingConflict("回复附件不得重复");
      for (const attachment of parsed.attachments) {
        const fact = await this.workflow.sources.attachment?.(context.store, context.access, enterpriseId, attachment.attachmentId);
        if (!fact || fact.tenantId !== context.access.tenantId || fact.enterpriseId !== enterpriseId || fact.attachmentId !== attachment.attachmentId
          || fact.sha256 !== attachment.sha256 || fact.fileName !== attachment.fileName) reportingConflict("回复附件尚未通过原公共文件范围和内容核对");
      }
      for (const reference of parsed.corrections) await this.workflow.reference(context, reference);
      const value = SupervisionCaseSchema.parse({ ...previous, ...this.workflow.stamp(context, previous), state: "awaiting_review" });
      const event = SupervisionCaseEventSchema.parse({ ...this.workflow.stamp(context), caseId: id, caseRevision: value.revision, kind: "replied", actorKind: "enterprise",
        text: parsed.text, evidence: parsed.evidence, attachments: parsed.attachments, corrections: parsed.corrections });
      await context.store.reporting.saveCase(value, event, previous.revision); return { kind: "supervision_case", value };
    });
  }
  review(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    const parsed = ReviewSupervisionCase.parse(input);
    return this.workflow.change(principal, enterpriseId, "reporting:supervision-note", `supervision-review:${id}`, parsed, async context => {
      const previous = await this.find(context, id);
      if (previous.revision !== parsed.expectedRevision) throw new MultimodalError("revision_conflict", "事项已经变化，请核对最新企业说明");
      if (previous.state !== "awaiting_review") reportingConflict("须取得当前企业说明后复核，不能跳过企业回复办结");
      const value = SupervisionCaseSchema.parse({ ...previous, ...this.workflow.stamp(context, previous), state: parsed.decision === "close" ? "closed" : "awaiting_reply" });
      const event = SupervisionCaseEventSchema.parse({ ...this.workflow.stamp(context), caseId: id, caseRevision: value.revision,
        kind: parsed.decision === "close" ? "closed" : "supplement_requested", actorKind: "government", text: parsed.text, evidence: parsed.evidence, attachments: [], corrections: [] });
      await context.store.reporting.saveCase(value, event, previous.revision); return { kind: "supervision_case", value };
    });
  }
}
export class ReportingPerformanceService {
  constructor(private readonly workflow: ReportingWorkflow) {}
  policies(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const query = ReportingQuery.parse(input); return this.workflow.read(principal, enterpriseId, async context => {
      requireInternalPerformance(context.access);
      const records = (await context.store.reporting.performancePolicies(enterpriseId)).filter(value => (!query.from || Date.parse(value.createdAt) >= Date.parse(query.from))
        && (!query.until || Date.parse(value.createdAt) < Date.parse(query.until)))
        .sort((left, right) => Date.parse(right.createdAt) - Date.parse(left.createdAt) || right.id.localeCompare(left.id));
      return PerformancePolicyPage.parse({ rows: records.slice(query.offset, query.offset + query.limit), total: records.length });
    });
  }
  policy(principal: CorePrincipal, enterpriseId: string, id: string) {
    Id.parse(id); return this.workflow.read(principal, enterpriseId, async context => {
      requireInternalPerformance(context.access);
      const value = (await context.store.reporting.performancePolicies(enterpriseId)).find(policy => policy.id === id);
      if (!value) throw new MultimodalError("not_found", "原绩效权重版本不存在"); return value;
    });
  }
  savePolicy(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const parsed = SavePerformancePolicy.parse(input);
    return this.workflow.change(principal, enterpriseId, "reporting:performance-configure", "performance-policy", parsed, async context => {
      requireInternalPerformance(context.access);
      if (compare(Object.values(parsed.weights).map(decimal).reduce(add, exact(0n)), exact(1n)) !== 0) reportingConflict("五项绩效权重合计须为1，未提供的权重不能自动补齐");
      const policies = await context.store.reporting.performancePolicies(enterpriseId), replaced = new Set(policies.map(value => value.replacesId)), latest = policies.filter(value => !replaced.has(value.id));
      if (latest.length > 1 || (latest[0]?.id ?? null) !== parsed.replacesId) throw new MultimodalError("revision_conflict", "企业绩效配置已有新版本，请读取当前版本后追加");
      if (latest[0] && Date.parse(parsed.effectiveAt) < Date.parse(latest[0].effectiveAt)) reportingConflict("新配置的生效时间不能早于原配置，历史报告仍用原快照");
      const value = PerformancePolicySchema.parse({ ...this.workflow.stamp(context), weights: parsed.weights, effectiveAt: parsed.effectiveAt, replacesId: parsed.replacesId, evidence: parsed.evidence });
      await context.store.reporting.appendPerformancePolicy(value); return { kind: "performance_policy", value };
    });
  }
  reviews(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const query = ReportingQuery.parse(input);
    return this.workflow.read(principal, enterpriseId, context => {
      requireInternalPerformance(context.access);
      return visibleReportingPage(query,
        page => context.store.reporting.performanceReviews(enterpriseId, page),
        value => { decodeReportingResult({ kind: "performance_review", value }, context.access.tenantId, enterpriseId); },
        async value => { for (const reference of value.snapshot.references) await this.workflow.reference(context, reference); });
    });
  }
  review(principal: CorePrincipal, enterpriseId: string, id: string) {
    Id.parse(id); return this.workflow.read(principal, enterpriseId, async context => {
      requireInternalPerformance(context.access);
      const value = await context.store.reporting.performanceReview(enterpriseId, id);
      if (!value) throw new MultimodalError("not_found", "原企业绩效确认记录不存在");
      decodeReportingResult({ kind: "performance_review", value }, context.access.tenantId, enterpriseId);
      for (const reference of value.snapshot.references) await this.workflow.reference(context, reference); return value;
    });
  }
  confirm(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const parsed = ConfirmPerformanceReview.parse(input);
    return this.workflow.change(principal, enterpriseId, "reporting:performance-confirm", "performance-confirm", parsed, async context => {
      requireInternalPerformance(context.access);
      const report = await context.store.reporting.report(enterpriseId, parsed.reportId), snapshot = report?.output.performance.find(value => value.enterpriseId === enterpriseId
        && value.subjectId === parsed.subjectId && value.subjectKind === parsed.subjectKind);
      if (!report || !snapshot || report.output.scope.supervision || report.output.scope.enterpriseIds.length !== 1 || report.output.scope.enterpriseIds[0] !== enterpriseId)
        reportingConflict("绩效确认须引用本企业保存的周期报告及原考核对象");
      assertReportSnapshotScope(report!, context.access.tenantId, enterpriseId);
      for (const reference of snapshot!.references) await this.workflow.reference(context, reference);
      if (parsed.replacesId) {
        const previous = await context.store.reporting.performanceReview(enterpriseId, parsed.replacesId);
        if (!previous || previous.subjectId !== parsed.subjectId || previous.subjectKind !== parsed.subjectKind || previous.action !== parsed.action)
          reportingConflict("更正确认须关联同一原对象与奖励或改进类型");
        for (const reference of previous!.snapshot.references) await this.workflow.reference(context, reference);
      }
      const { operationId: _operationId, ...fields } = parsed, stamp = this.workflow.stamp(context);
      const value = PerformanceReviewSchema.parse({ ...fields, ...stamp, snapshot, confirmedBy: context.access.userId, confirmedAt: stamp.createdAt });
      await context.store.reporting.appendPerformanceReview(value); return { kind: "performance_review", value };
    });
  }
}
