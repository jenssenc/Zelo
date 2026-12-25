/** 监管往返和企业绩效确认共用原报表事务、收据与当前成员；只追加依据，不改运输事实、不执行奖励资金或工资扣罚。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { z } from "zod";
import { Id, MultimodalError } from "../contracts";
import { add, compare, decimal, exact } from "../billing/decimal";
import { ConfirmPerformanceReview, OpenSupervisionCase, PerformancePolicyPage, PerformancePolicySchema, PerformanceReviewSchema,
  ReplySupervisionCase, ReportingQuery, ReviewSupervisionCase, SavePerformancePolicy, SupervisionCaseDetail, SupervisionCaseEventSchema, SupervisionCaseSchema,
  SupervisionCaseQuery, SupervisionDetailQuery, sameReportReference, ReportSourceDetail, type SupervisionFilters, type SupervisionListItem, type SupervisionSchedule,
  type ReportingPermission, type ReportingReferenceDetail, type ReportingResult, type ReportReference, type SupervisionCase } from "./contracts";
import type { ReportingContext, ReportingSources, ReportingStore, SupervisionStepIndex } from "./ports";
import type { ReferencePurpose } from "./references";
import type { SupervisionTerms } from "./supervision-submissions/contracts";
import type { ReportingReceiptSchema } from "./receipts";
import { reportingConflict } from "./rules";
import { assertReportSnapshotScope, decodeReportingResult } from "./receipts";
import { visibleReportingPage } from "./list-scope";
import { requireInternalPerformance } from "./trip-performance";
import { ChangeSupervisionReply, externalReplyText, RemindSupervisionCase, SupervisionReminder, SupervisionReplyWork } from "./contracts";
import { assertReplyHandler, assignmentView, checkReplyMaterial, mayHandleReply, originalReplyWork, readReplyDesk,
  replyAssignmentsIn, replyCandidate } from "./reply-work";
export interface ReportingWorkflow {
  read<Result>(principal: CorePrincipal, enterpriseId: string, work: (context: ReportingContext) => Promise<Result>): Promise<Result>;
  change<Input extends { operationId: string }>(principal: CorePrincipal, enterpriseId: string, permission: ReportingPermission, action: string, input: Input,
    work: (context: ReportingContext) => Promise<ReportingResult>): Promise<z.infer<typeof ReportingReceiptSchema>>;
  stamp(context: ReportingContext, previous?: Pick<SupervisionCase, "id" | "revision" | "createdBy" | "createdAt">): Pick<SupervisionCase, "id" | "revision" | "tenantId" | "enterpriseId" | "createdBy" | "createdAt" | "updatedBy" | "updatedAt">;
  reference(context: ReportingContext, reference: ReportReference, purpose?: ReferencePurpose): Promise<z.infer<typeof ReportingReferenceDetail>>;
  sources: Partial<ReportingSources>;
}
// 同一次查询的所有批次共用同一时点。只在企业待答复阶段判逾期，补充说明沿用原签发期限。
export function supervisionSelection(store: ReportingStore, query: SupervisionFilters, now: Date) {
  if (query.from && query.until && Date.parse(query.from) >= Date.parse(query.until)) reportingConflict("签发日期结束须晚于开始时间");
  const from = query.dueFrom ? Date.parse(query.dueFrom) : undefined;
  const until = query.dueUntil ? Date.parse(query.dueUntil) : undefined;
  if (from !== undefined && until !== undefined && from >= until) reportingConflict("回复期限结束须晚于开始时间");
  const includeSchedule = !!(query.timing || query.dueFrom || query.dueUntil);
  const search = query.search?.toLowerCase();
  const key = (enterpriseId: string, caseId: string) => enterpriseId + ":" + caseId;

  async function batch(records: SupervisionCase[]) {
    const byCase = new Map<string, SupervisionTerms>();
    if (includeSchedule || query.metricId || query.includeMetric) {
      const repo = store.supervisionTerms;
      if (!repo) throw new MultimodalError("state_conflict", "监管事项的原期限读取尚未接入");
      const terms = repo.forCases ? await repo.forCases(records) : await Promise.all(records.map(row => repo.get(row.enterpriseId, row.id)));
      const originals = new Map(records.map(row => [key(row.enterpriseId, row.id), row]));
      for (const term of terms) {
        if (!term) continue;
        const id = key(term.enterpriseId, term.caseId), original = originals.get(id);
        if (!original || original.tenantId !== term.tenantId || original.createdBy !== term.requestedBy
          || original.createdAt !== term.requestedAt || byCase.has(id) || Date.parse(term.dueAt) <= Date.parse(term.requestedAt))
          reportingConflict("监管回复期限与原签发记录不一致");
        byCase.set(id, term);
      }
    }
    return records.map(record => {
      const terms = byCase.get(key(record.enterpriseId, record.id));
      const dueAt = terms?.dueAt ?? null;
      const overdue = record.state === "awaiting_reply" && dueAt !== null && Date.parse(dueAt) < now.getTime();
      const schedule = includeSchedule ? { dueAt, overdue } : undefined;
      const basis = terms?.issuance?.metric;
      const metric = query.includeMetric && basis ? { metricId: basis.metricId, label: basis.label } : undefined;
      return { id: record.id, record, schedule, issuance: terms?.issuance, metric };
    });
  }

  function matches(record: SupervisionCase, schedule: SupervisionSchedule | undefined, enterprise: string, metricId?: SupervisionFilters["metricId"]) {
    if (query.sourceKind && record.reference.kind !== query.sourceKind) return false;
    if (query.metricId && metricId !== query.metricId) return false;
    if (search && ![record.id, record.question, record.reference.id, record.enterpriseId, enterprise].some(value => value.toLowerCase().includes(search))) return false;
    if (!schedule) return true;
    if (from !== undefined && (!schedule.dueAt || Date.parse(schedule.dueAt) < from)) return false;
    if (until !== undefined && (!schedule.dueAt || Date.parse(schedule.dueAt) >= until)) return false;
    if (query.timing === "overdue") return schedule.overdue;
    if (query.timing === "pending") return record.state === "awaiting_reply" && !!schedule.dueAt && !schedule.overdue;
    if (query.timing === "unspecified") return !schedule.dueAt;
    return true;
  }
  return { batch, matches };
}

/** 列表和详情沿同一往返顺序核对轮次。独立催办、认领和转办不计作一轮答复。 */
export function supervisionProgress(record: SupervisionCase, steps: readonly SupervisionStepIndex[]) {
  if (!steps.length || steps.length !== record.revision) reportingConflict("原监管往返记录不完整");
  let round = 0, lastReplyAt: string | null = null;
  let state: SupervisionCase["state"] | undefined;
  for (const [index, step] of steps.entries()) {
    if (step.tenantId !== record.tenantId || step.enterpriseId !== record.enterpriseId || step.caseId !== record.id
      || step.caseRevision !== index + 1) reportingConflict("原监管往返记录的企业、事项或版本不一致");
    if (step.kind === "replied") {
      if (state !== "awaiting_reply" || step.actorKind !== "enterprise") reportingConflict("答复与本轮监管要求不符");
      lastReplyAt = step.createdAt;
      state = "awaiting_review";
    } else {
      if (step.actorKind !== "government" || (step.kind === "requested" ? index !== 0 : state !== "awaiting_review"))
        reportingConflict("监管签发或复核与原办理顺序不符");
      state = step.kind === "closed" ? "closed" : "awaiting_reply";
      if (state === "awaiting_reply") round++;
    }
  }
  if (state !== record.state) reportingConflict("监管事项与最近一次办理结果不一致");
  return { sourceKind: record.reference.kind, issuedAt: record.createdAt, round, lastReplyAt };
}

export class ReportingSupervisionService {
  constructor(private readonly workflow: ReportingWorkflow, private readonly clock: () => Date = () => new Date()) {}
  page(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const { offset, limit, from, until, assignment, ...filters } = SupervisionCaseQuery.parse(input);
    return this.workflow.read(principal, enterpriseId, async context => {
      const selection = supervisionSelection(context.store, { ...filters, from, until }, this.clock());
      if ((filters.metricId || filters.includeMetric) && context.access.operationsRead)
        throw new MultimodalError("denied", "运营联查不能读取监管签发指标");
      const handles = mayHandleReply(context);
      if (assignment && !handles) throw new MultimodalError("denied", "仅本企业答复岗位可按经办人查询");
      const visible = await visibleReportingPage({ offset, limit, from, until }, async page => {
        const { rows, total } = await context.store.reporting.supervisionCases(enterpriseId, page);
        const assignments = handles ? await replyAssignmentsIn(context, rows) : undefined;
        const selected = (await selection.batch(rows)).map(row => ({ ...row, assignment: assignments && row.record.state === "awaiting_reply"
          ? assignmentView(assignments.get(row.id), context.access.userId) : undefined }));
        return { rows: selected, total };
      }, ({ record }) => { decodeReportingResult({ kind: "supervision_case", value: record }, context.access.tenantId, enterpriseId); },
      async ({ record }) => { await this.workflow.reference(context, record.reference, "supervision_case"); },
      ({ record, schedule, issuance, assignment: owner }) => {
        if (assignment === "mine" && !owner?.mine || assignment === "unclaimed" && owner !== null || assignment === "assigned" && !owner) return false;
        return (!filters.state || record.state === filters.state) && selection.matches(record, schedule, context.enterprise.legalName, issuance?.metric?.metricId);
      });
      const rows: SupervisionListItem[] = visible.rows.map(({ record, schedule, assignment, metric }) => ({ ...record,
        ...(schedule && { schedule }), ...(assignment !== undefined && { assignment }), ...(metric && { metric }) }));
      return { rows, total: visible.total };
    });
  }
  private async recordIn(context: ReportingContext, id: string) {
    Id.parse(id); const value = await context.store.reporting.supervisionCase(context.enterprise.id, id);
    if (!value) throw new MultimodalError("not_found", "监管说明事项不存在或不可见");
    if (value.id !== id || value.enterpriseId !== context.enterprise.id || value.tenantId !== context.access.tenantId)
      reportingConflict("监管说明事项与所属企业不一致");
    return value;
  }
  private async find(context: ReportingContext, id: string) {
    const record = await this.recordIn(context, id);
    await this.workflow.reference(context, record.reference, "supervision_case");
    return record;
  }
  private async historyIn(context: ReportingContext, id: string, target?: ReportReference) {
    const record = await this.recordIn(context, id);
    const events = await context.store.reporting.caseEvents(context.enterprise.id, id);
    supervisionProgress(record, events);
    // 共用事项的原件与更正核权。实际打开的那份必须有明细权，不能沿用只核期间身份的权限。
    let detail: z.infer<typeof ReportingReferenceDetail> | undefined;
    for (const reference of [record.reference, ...events.flatMap(event => event.corrections)]) {
      if (target && sameReportReference(reference, target)) {
        detail ??= await this.workflow.reference(context, reference);
      } else {
        await this.workflow.reference(context, reference, "supervision_case");
      }
    }
    return { record, events, detail };
  }
  async sourceIn(context: ReportingContext, caseId: string, reference: ReportReference) {
    const { record, events, detail } = await this.historyIn(context, caseId, reference);
    if (!detail) throw new MultimodalError("not_found", "该版本未关联当前监管事项");
    // 同一版本也可能被多轮答复再次引用，保留每次关联的原事项版本。
    const replyRevisions = events.filter(event => event.kind === "replied" && event.corrections.some(item => sameReportReference(item, reference)))
      .map(event => event.caseRevision);
    if (sameReportReference(record.reference, reference)) {
      if (record.sourceVersion !== detail.sourceVersion) reportingConflict("明细来源版本与监管签发时不一致");
      const [row] = context.access.operationsRead ? [] : await supervisionSelection(context.store, { includeMetric: "true" }, this.clock()).batch([record]);
      return ReportSourceDetail.parse({ ...detail, supervision: { caseId, relation: "original", metric: row?.issuance?.metric, replyRevisions } });
    }
    if (!replyRevisions.length) reportingConflict("监管更正记录缺少原企业答复");
    return ReportSourceDetail.parse({ ...detail, supervision: { caseId, relation: "correction", replyRevisions } });
  }
  get(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown = {}) {
    const query = SupervisionDetailQuery.parse(input);
    return this.workflow.read(principal, enterpriseId, async context => {
      const { record, events } = await this.historyIn(context, id);
      const projected = [];
      for (const event of events) {
        const attachments = [];
        for (const attachment of event.attachments) {
          const fact = await this.workflow.sources.attachment?.(context.store, context.access, enterpriseId, attachment.attachmentId);
          if (fact && fact.tenantId === context.access.tenantId && fact.enterpriseId === enterpriseId && fact.attachmentId === attachment.attachmentId
            && fact.sha256 === attachment.sha256 && fact.fileName === attachment.fileName) attachments.push(attachment);
        }
        projected.push({ ...event, attachments, withheldAttachments: event.attachments.length - attachments.length });
      }
      const detail = SupervisionCaseDetail.parse({ record, events: projected });
      if (query.include) {
        const [row] = await supervisionSelection(context.store, { timing: "all" }, this.clock()).batch([record]);
        detail.schedule = row.schedule;
        if (query.include === "followup" || query.include === "timeline") {
          const reminders = await this.reminders(context, record, row.schedule?.dueAt);
          detail.reminders = reminders.map(({ caseRevision, revision, updatedAt }) => ({ caseRevision, revision, updatedAt }));
        }
        if (query.include === "timeline" && !context.access.operationsRead) {
          if (row.issuance) detail.issuance = row.issuance;
          const inbox = await context.store.reporting.caseInboxTimes(record, events);
          for (const step of detail.events) step.inboxAt = inbox.get(step.caseRevision) ?? null;
        }
      }
      return detail;
    });
  }
  private async reminders(context: ReportingContext, record: SupervisionCase, dueAt?: string | null) {
    const reminders = await context.store.reporting.reminders(record.enterpriseId, record.id);
    let previous: SupervisionReminder | undefined;
    for (const entry of reminders) {
      if (entry.caseRevision !== previous?.caseRevision) previous = undefined;
      if (entry.caseRevision > record.revision || entry.dueAt !== dueAt || Date.parse(entry.updatedAt) <= Date.parse(entry.dueAt)
        || entry.revision !== (previous?.revision ?? 0) + 1 || previous && previous.id !== entry.id)
        reportingConflict("催办记录与原轮次、期限或次数不符");
      previous = entry;
    }
    return reminders;
  }
  remind(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    const command = RemindSupervisionCase.parse(input);
    return this.workflow.change(principal, enterpriseId, "reporting:supervision-note", "supervision-remind:" + id, command, async context => {
      const record = await this.find(context, id);
      if (record.revision !== command.expectedRevision) throw new MultimodalError("revision_conflict", "监管要求已变化，请核对当前轮次");
      const [row] = await supervisionSelection(context.store, { timing: "overdue" }, this.clock()).batch([record]);
      if (!row.schedule?.overdue || !row.schedule.dueAt) return reportingConflict("仅可催办超过原回复期限且仍待企业说明的事项");
      const dueAt = row.schedule.dueAt;
      const previous = (await this.reminders(context, record, dueAt)).filter(entry => entry.caseRevision === record.revision).at(-1);
      if ((previous?.revision ?? 0) !== command.previousReminders) throw new MultimodalError("revision_conflict", "本轮已有新催办，请核对记录");
      const notify = this.workflow.sources.supervisionEvent;
      if (!notify) return reportingConflict("当前宿主未接入站内催办");
      const value = SupervisionReminder.parse({ ...this.workflow.stamp(context, previous), caseId: id, caseRevision: record.revision, dueAt });
      await notify(context, command.operationId, value);
      return { kind: "supervision_reminder", value };
    });
  }
  private async saveStep(context: ReportingContext, operationId: string, value: SupervisionCase, event: z.infer<typeof SupervisionCaseEventSchema>) {
    await context.store.reporting.saveCase(value, event, value.revision - 1);
    await this.workflow.sources.supervisionEvent?.(context, operationId, value);
    return { kind: "supervision_case" as const, value };
  }
  open(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const parsed = OpenSupervisionCase.parse(input);
    return this.workflow.change(principal, enterpriseId, "reporting:supervision-note", "supervision-open", parsed, async context => {
      const source = await this.workflow.reference(context, parsed.reference), value = SupervisionCaseSchema.parse({ ...this.workflow.stamp(context),
        reference: parsed.reference, sourceVersion: source.sourceVersion, question: parsed.question, evidence: parsed.evidence, state: "awaiting_reply" });
      const event = SupervisionCaseEventSchema.parse({ ...this.workflow.stamp(context), caseId: value.id, caseRevision: value.revision, kind: "requested", actorKind: "government",
        text: parsed.question, evidence: parsed.evidence, attachments: [], corrections: [] });
      return this.saveStep(context, parsed.operationId, value, event);
    });
  }
  replyDesk(principal: CorePrincipal, enterpriseId: string, id: string) {
    return this.workflow.read(principal, enterpriseId, async context => readReplyDesk(this.workflow, context, await this.find(context, id)));
  }
  private async pending(context: ReportingContext, id: string, expectedRevision: number) {
    const record = await this.find(context, id);
    if (record.revision !== expectedRevision) throw new MultimodalError("revision_conflict", "事项已经变化，请核对最新回复");
    if (record.state !== "awaiting_reply") reportingConflict("事项当前不在企业补充说明阶段");
    const current = (await replyAssignmentsIn(context, [record])).get(id);
    return { record, current };
  }
  changeReply(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    const command = ChangeSupervisionReply.parse(input);
    return this.workflow.change(principal, enterpriseId, "reporting:supervision-reply", `supervision-reply-work:${id}`, command, async context => {
      const members = await assertReplyHandler(context);
      const { record, current } = await this.pending(context, id, command.expectedRevision);
      if (command.workRevision !== (current?.revision ?? 0)) throw new MultimodalError("revision_conflict", "经办或草稿版本已变化，请重新核对");
      if (command.action === "claim") {
        const self = await this.workflow.sources.replyOperator?.(context, context.access.userId);
        const value = SupervisionReplyWork.parse({ ...this.workflow.stamp(context), caseId: id, caseRevision: record.revision,
          action: "claim", assigneeId: context.access.userId, assigneeName: self?.name ?? null, draft: null });
        return { kind: "supervision_reply_work", value };
      }
      if (!current) throw new MultimodalError("state_conflict", "请先认领本轮说明");
      const work = await originalReplyWork(this.workflow, context, current, command.action === "submit" ? "supervision_reply" : "detail");
      if (command.action === "submit") {
        const draft = work.draft;
        if (!draft?.text || !draft.evidence || !draft.disclosure) throw new MultimodalError("state_conflict", "提交前请保存企业说明、事实依据和披露范围");
        const text = externalReplyText(draft);
        if (text.length > 5000) reportingConflict("对外说明合计不能超过5000字，请精简后再提交");
        // 只从原保存版逐项取出获准对外的材料，不复制内部意见和流转信息。
        return this.deliver(context, record, { operationId: command.operationId, text, evidence: draft.evidence, attachments: draft.attachments, corrections: draft.corrections });
      }
      const next = { ...work, ...this.workflow.stamp(context, work), action: command.action };
      if (command.action === "save") {
        await checkReplyMaterial(this.workflow, context, command.draft, "supervision_reply");
        next.draft = command.draft;
      } else {
        const member = members.find(item => item.userId === command.userId);
        const candidate = member && await replyCandidate(this.workflow, context, record, member, work.draft);
        if (!candidate || candidate.memberRevision !== command.memberRevision)
          throw new MultimodalError("denied", "转办对象已变化或无权读取本轮材料，请重新选择");
        next.assigneeId = candidate.userId;
        next.assigneeName = candidate.name;
      }
      return { kind: "supervision_reply_work", value: SupervisionReplyWork.parse(next) };
    });
  }
  reply(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    const parsed = ReplySupervisionCase.parse(input);
    return this.workflow.change(principal, enterpriseId, "reporting:supervision-reply", `supervision-reply:${id}`, parsed, async context => {
      const { record, current } = await this.pending(context, id, parsed.expectedRevision);
      if (current) reportingConflict("本轮说明已认领，请由当前经办人审核原草稿后提交");
      await checkReplyMaterial(this.workflow, context, parsed, "supervision_reply");
      return this.deliver(context, record, parsed);
    });
  }
  private async deliver(context: ReportingContext, previous: SupervisionCase, reply: Omit<z.infer<typeof ReplySupervisionCase>, "expectedRevision">) {
    const value = SupervisionCaseSchema.parse({ ...previous, ...this.workflow.stamp(context, previous), state: "awaiting_review" });
    const event = SupervisionCaseEventSchema.parse({ ...this.workflow.stamp(context), caseId: previous.id, caseRevision: value.revision, kind: "replied", actorKind: "enterprise",
      text: reply.text, evidence: reply.evidence, attachments: reply.attachments, corrections: reply.corrections });
    return this.saveStep(context, reply.operationId, value, event);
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
      return this.saveStep(context, parsed.operationId, value, event);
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
