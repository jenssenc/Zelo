import { rethrowMultimodalPostgresFailure } from "../../postgres-errors";
import { readMultimodalPlatformEvents, readMultimodalPlatformFact } from "../../platform-facts";
/** 原Native事务内的发布草稿/订阅仓储。操作、审计、事件及收件仍委托原消息域；不连接DB、不创建事务。 */
import { empty } from "@prisma/client/runtime/library";
import { multimodalSql as sql } from "../../postgres-sql";
import { AutomationRuleDefinitionSchema } from "@rental-os/core-contracts/automation";
import { CoreEventEnvelopeSchema } from "@rental-os/core-contracts/events";
import { EnterpriseSchema, MultimodalError } from "../../contracts";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { parseAutomationJson, previewAutomationSchedule, readAutomationVersion } from "@rental-os/platform-server/automation";
import type { MultimodalSqlTransaction } from "../../postgres";
import { confirmationFromDefinition, reportConfirmation, reportPeriodOperationId, reportRuleDefinition } from "../report-jobs/plan";
import { NewsSubscription, NotificationDraft, NotificationRecipient, NotificationVersionQuery, PublishingReceipt, ReportSubscription, assertNotificationReviewLifecycle, parsePublishingReceipt, parseReportDeliveryQuery, parseNotificationQuery, parseNotificationSelection,
  type PublishingEvent, type ReportCalendarWindow, type ReportDeliveryQuery, type NotificationQuery, type NotificationSourceSnapshot } from "./contracts";
import type { NotificationDeliveryMatch, PublishingApprovalEffect, PublishingApprovedCall, PublishingOperationPort, PublishingRepository, ReportSchedule, StoredPublishingReceipt } from "./ports";
import { registerPublishingApprovedCall } from "./approved-call";
import { readPublishingEvent, readRecordedPublishingEvent, readRecordedReportSubscription } from "./events";
import { assertLegacyMultimodalOperation } from "../../operation-index";
type Row = { id: string; revision: number | bigint; body: unknown };
type NotificationCurrentRow = Row & { enterpriseId: string | null; state: string; title: string; updatedAt: Date };
type SubscriptionRow = Row & { userId: string; audience: string; enterpriseId: string; state: string };
type NewsSubscriptionRow = { tenantId: string; userId: string; audience: string; topic: string; revision: number | bigint; body: unknown };
type LegacyOperation = Parameters<typeof assertLegacyMultimodalOperation>[3];
const natives = new WeakMap<PublishingRepository, MultimodalSqlTransaction>();
const notificationTitle = (value: NotificationDraft) =>
  (value.review?.preview.title ?? value.prepared?.preview.title ?? value.selection.content?.title ?? value.selection.intent).slice(0, 160);
function assertNotification(value: NotificationDraft) {
  assertNotificationReviewLifecycle(value);
  const selection = parseNotificationSelection(value.selection);
  for (const [review, current] of [[value.prepared, true], [value.review, true], [value.publication?.review, false]] as const) if (review) {
    const excluded = review.excludedRecipients ?? [], selected = [...review.recipients.map(row => row.userId), ...excluded.map(row => row.userId)];
    if (review.preview.draftId !== value.id || review.preview.enterpriseId !== value.enterpriseId || review.previewHash !== requestFingerprint(review.preview)
      || review.preview.sourceVersion !== requestFingerprint({ source: review.source, recipients: review.recipients,
        templateId: review.preview.templateId, templateRevision: review.preview.templateRevision,
        ...(excluded.length ? { excludedRecipients: excluded } : {}) })
      || review.preview.title !== review.source.title || review.preview.text !== review.source.text
      || JSON.stringify(review.preview.recipientIds) !== JSON.stringify(review.recipients.map(row => row.userId))
      || current && review.recipients.some(row => {
        const selected = selection.recipients?.find(value => value.userId === row.userId);
        return selected !== undefined && selected.audience !== row.audience;
      })
      || selected.length > 50 || new Set(selected).size !== selected.length) throw new Error("通知审核摘要或接收范围损坏");
  }
  if (value.state === "reviewed" && (!value.review || value.review.preview.revision !== value.revision)
    || ["published", "withdrawn"].includes(value.state) && !value.publication
    || value.publication && value.publication.review.preview.revision + 1 !== value.publication.revision) throw new Error("通知审核与发布修订不符");
}
function bounded<T>(rows: T[]): T[] {
  if (rows.length > 1000) throw new MultimodalError("state_conflict", "当前查询超过可核范围，请缩小日期或条件"); return rows;
}
/** 仓储读取与C05提交证明共用原不可变版本校验；字段结构正确不代表来源摘要及接收集合一致。 */
export function decodePublishingNotification(tenantId: string, row: Row): NotificationDraft {
  const value = NotificationDraft.parse(row.body);
  if (value.tenantId !== tenantId || value.id !== row.id || value.revision !== Number(row.revision) || value.enterpriseId !== value.selection.enterpriseId)
    throw new Error("发布正文与索引不符");
  assertNotification(value);
  return value;
}
export function decodePublishingReceipt(tenantId: string, operationId: string, row: {
  actorId: string; fingerprint: string; enterpriseId: string | null; result: unknown; communicationResult: unknown
}): StoredPublishingReceipt | undefined {
  if (row.communicationResult === null) return;
  const parsed = PublishingReceipt.safeParse(row.communicationResult); if (!parsed.success) return;
  const receipt = parsePublishingReceipt(parsed.data);
  if (receipt.tenantId !== tenantId || receipt.operationId !== operationId || receipt.enterpriseId !== row.enterpriseId
    || !row.actorId || !/^[a-f0-9]{64}$/.test(row.fingerprint)) throw new Error("发布原收据与索引不符");
  if (receipt.enterpriseId === null) { if (row.result !== null) throw new Error("公共发布不能伪造企业快照"); }
  else { const enterprise = EnterpriseSchema.parse(row.result); if (enterprise.tenantId !== tenantId || enterprise.id !== receipt.enterpriseId) throw new Error("发布原收据企业不符"); }
  return { ...receipt, actorId: row.actorId, fingerprint: row.fingerprint };
}
export class PostgresPublishingRepository implements PublishingRepository {
  constructor(private readonly tx: MultimodalSqlTransaction, private readonly tenantId: string, private readonly writable: boolean,
    private readonly original: PublishingOperationPort) { natives.set(this, tx); }
  private write(tenantId = this.tenantId) { if (!this.writable || tenantId !== this.tenantId) throw new MultimodalError("denied", "当前事务不能修改发布范围"); }
  private notificationRow(row: Row) {
    return decodePublishingNotification(this.tenantId, row);
  }
  private currentNotificationRow(row: NotificationCurrentRow) {
    const value = this.notificationRow(row);
    if (value.enterpriseId !== row.enterpriseId || value.state !== row.state || notificationTitle(value) !== row.title
      || !(row.updatedAt instanceof Date) || !Number.isFinite(row.updatedAt.getTime()) || row.updatedAt.toISOString() !== value.updatedAt)
      throw new Error("当前通知正文与企业、状态、标题或更新时间列不符");
    return value;
  }
  private subscriptionVersionRow(row: Row) {
    const value = ReportSubscription.parse(row.body);
    if (value.tenantId !== this.tenantId || value.id !== row.id || value.revision !== Number(row.revision))
      throw new Error("订阅正文与索引不符");
    return value;
  }
  private subscriptionRow(row: SubscriptionRow) {
    const value = this.subscriptionVersionRow(row);
    if (value.userId !== row.userId || value.audience !== row.audience || value.criteria.enterpriseId !== row.enterpriseId || value.state !== row.state)
      throw new Error("订阅正文与索引不符");
    return value;
  }
  async notification(id: string) {
    const rows = await this.tx.$queryRaw<NotificationCurrentRow[]>(sql`SELECT id,enterprise_id AS "enterpriseId",state,title,revision,updated_at AS "updatedAt",body FROM "multimodal_notification_drafts" WHERE tenant_id=${this.tenantId} AND id=${id}`);
    return rows[0] && this.currentNotificationRow(rows[0]);
  }
  async notificationVersion(id: string, revision: number) {
    const rows = await this.tx.$queryRaw<Row[]>(sql`SELECT id,revision,body FROM "multimodal_notification_versions" WHERE tenant_id=${this.tenantId} AND id=${id} AND revision=${revision}`);
    return rows[0] && this.notificationRow(rows[0]);
  }
  async notificationVersions(id: string, input: NotificationVersionQuery) {
    const query = NotificationVersionQuery.parse(input);
    const count = await this.tx.$queryRaw<Array<{ total: bigint | number }>>(sql`SELECT COUNT(*)::int AS total FROM "multimodal_notification_versions"
      WHERE tenant_id=${this.tenantId} AND id=${id} AND revision<=${query.currentRevision}`);
    if (!count[0]) throw new Error("原通知版本计数未返回");
    const rows = await this.tx.$queryRaw<Row[]>(sql`SELECT id,revision,body FROM "multimodal_notification_versions"
      WHERE tenant_id=${this.tenantId} AND id=${id} AND revision<=${query.currentRevision}
      ORDER BY revision DESC LIMIT ${query.limit} OFFSET ${query.offset}`);
    return { rows: rows.map(row => this.notificationRow(row)), total: Number(count[0].total) };
  }
  async notificationWasWithdrawn(id: string, publicationRevision: number) {
    const rows = await this.tx.$queryRaw<Row[]>(sql`SELECT id,revision,body FROM "multimodal_notification_versions"
      WHERE tenant_id=${this.tenantId} AND id=${id} AND revision>${publicationRevision}
      AND COALESCE((body #>> '{state}'), jsonb_typeof((body #> '{state}')))='withdrawn'
      AND CAST(COALESCE((body #>> '{publication,revision}'), jsonb_typeof((body #> '{publication,revision}'))) AS BIGINT)>=${publicationRevision}
      ORDER BY revision DESC LIMIT 1`);
    if (!rows[0]) return false;
    const value = this.notificationRow(rows[0]);
    if (value.id !== id || value.state !== "withdrawn" || value.publication?.state !== "withdrawn"
      || value.publication.revision < publicationRevision || value.revision <= value.publication.revision)
      throw new Error("原通知撤回版本不符");
    return true;
  }
  async notifications(input: NotificationQuery) {
    const query = parseNotificationQuery(input);
    const rows = await this.tx.$queryRaw<NotificationCurrentRow[]>(sql`SELECT id,enterprise_id AS "enterpriseId",state,title,revision,updated_at AS "updatedAt",body FROM "multimodal_notification_drafts" WHERE tenant_id=${this.tenantId}
      ${query.enterpriseId ? sql`AND enterprise_id=${query.enterpriseId}` : empty} ${query.state ? sql`AND state=${query.state}` : empty}
      ${query.search ? sql`AND (strpos(id, ${query.search})>0 OR strpos(title, ${query.search})>0)` : empty} ${query.from ? sql`AND updated_at>=${new Date(query.from)}` : empty}
      ${query.until ? sql`AND updated_at<=${new Date(query.until)}` : empty} ORDER BY updated_at DESC,id DESC LIMIT 1001`);
    return bounded(rows).map(row => this.currentNotificationRow(row));
  }
  async saveNotification(value: NotificationDraft, expectedRevision: number) {
    this.write(value.tenantId); NotificationDraft.parse(value); assertNotification(value);
    if (value.revision !== expectedRevision + 1) throw new Error("通知修订不连续");
    const title = notificationTitle(value);
    if (expectedRevision === 0) await this.tx.$executeRaw(sql`INSERT INTO "multimodal_notification_drafts"
      (tenant_id,id,enterprise_id,state,title,revision,updated_at,body)
      VALUES (${this.tenantId},${value.id},${value.enterpriseId},${value.state},${title},${value.revision},${new Date(value.updatedAt)},CAST(${JSON.stringify(value)} AS JSONB))`);
    else {
      const changed = await this.tx.$executeRaw(sql`UPDATE "multimodal_notification_drafts" SET state=${value.state},title=${title},revision=${value.revision},updated_at=${new Date(value.updatedAt)},body=CAST(${JSON.stringify(value)} AS JSONB)
        WHERE tenant_id=${this.tenantId} AND id=${value.id} AND revision=${expectedRevision} AND enterprise_id IS NOT DISTINCT FROM ${value.enterpriseId}`);
      if (changed !== 1) throw new MultimodalError("revision_conflict", "通知已变化");
    }
    await this.tx.$executeRaw(sql`INSERT INTO "multimodal_notification_versions" (tenant_id,id,revision,body) VALUES (${this.tenantId},${value.id},${value.revision},CAST(${JSON.stringify(value)} AS JSONB))`);
  }
  async notificationDeliveryOperation(source: NotificationSourceSnapshot, templateId: string, recipients: readonly NotificationRecipient[]): Promise<NotificationDeliveryMatch | undefined> {
    // 先找原发布版本；缺失或错类的操作收据不能被 JOIN 筛掉而误认为可以再次发送。
    const rows = await this.tx.$queryRaw<Row[]>(sql`SELECT id,revision,body FROM "multimodal_notification_versions"
      WHERE tenant_id=${this.tenantId}
      AND revision=CAST(COALESCE((body #>> '{publication,revision}'), jsonb_typeof((body #> '{publication,revision}'))) AS BIGINT)
      AND COALESCE((body #>> '{publication,review,source,source,kind}'), jsonb_typeof((body #> '{publication,review,source,source,kind}')))=${source.source.kind}
      AND COALESCE((body #>> '{publication,review,source,source,id}'), jsonb_typeof((body #> '{publication,review,source,source,id}')))=${source.source.id}
      AND COALESCE((body #>> '{publication,review,source,source,revision}'), jsonb_typeof((body #> '{publication,review,source,source,revision}')))=${String(source.source.revision)}
      AND COALESCE((body #>> '{publication,review,source,sourceVersion}'), jsonb_typeof((body #> '{publication,review,source,sourceVersion}')))=${source.sourceVersion}
      AND COALESCE((body #>> '{publication,review,preview,templateId}'), jsonb_typeof((body #> '{publication,review,preview,templateId}')))=${templateId} ORDER BY id,revision LIMIT 1001`);
    const keys = new Set(recipients.map(row => JSON.stringify([row.userId, row.audience]))), fingerprint = requestFingerprint(source);
    for (const row of bounded(rows)) {
      let reference: NotificationDeliveryMatch["reference"];
      try {
        const version = this.notificationRow(row), publication = version.publication;
        if (!publication || version.state !== "published" || publication.state !== "published" || publication.revision !== version.revision)
          throw new Error("原通知发布版本不符");
        if (requestFingerprint(publication.review.source) !== fingerprint || publication.review.preview.templateId !== templateId
          || !publication.review.recipients.some(recipient => keys.has(JSON.stringify([recipient.userId, recipient.audience])))) continue;
        reference = { notificationId: version.id, enterpriseId: version.enterpriseId, revision: version.revision, operationId: publication.operationId };
        const original = await readRecordedPublishingEvent(this, { tenantId: version.tenantId, enterpriseId: version.enterpriseId,
          operationId: publication.operationId, type: "notification_published",
          record: { kind: "notification", id: version.id, revision: version.revision, state: "published" }, occurredAt: publication.publishedAt });
        const recordedPublication = original.notification?.publication;
        if (!recordedPublication || requestFingerprint(recordedPublication) !== requestFingerprint(publication)) throw new Error("原通知发布快照不符");
        await this.assertReceived(original.receipt.communications.eventId!, publication.review.recipients);
        return { status: "recorded", reference };
      } catch (error) { rethrowMultimodalPostgresFailure(error);
        return { status: "unconfirmed", ...(reference ? { reference } : {}) };
      }
    }
  }
  async subscription(id: string) {
    const rows = await this.tx.$queryRaw<SubscriptionRow[]>(sql`SELECT id,user_id AS "userId",audience,enterprise_id AS "enterpriseId",state,revision,body
      FROM "multimodal_report_subscriptions" WHERE tenant_id=${this.tenantId} AND id=${id}`);
    return rows[0] && this.subscriptionRow(rows[0]);
  }
  async subscriptionVersion(id: string, revision: number) {
    const key = ReportSubscription.pick({ id: true, revision: true }).parse({ id, revision });
    const rows = await this.tx.$queryRaw<Row[]>(sql`SELECT id,revision,body FROM "multimodal_report_subscription_versions"
      WHERE tenant_id=${this.tenantId} AND id=${key.id} AND revision=${key.revision}`);
    const value = rows[0] && this.subscriptionVersionRow(rows[0]);
    if (value && (value.id !== key.id || value.revision !== key.revision)) throw new Error("原订阅版本与当前请求不符");
    return value;
  }
  async assertOriginalReportJob(subscription: ReportSubscription, occurrence?: { scheduledFor: string; operationId?: string }): Promise<void> {
    const { job } = subscription;
    if (!job || subscription.state !== "active" || subscription.tenantId !== this.tenantId)
      throw new MultimodalError("state_conflict", "缺少本人原活动订阅的周期规则");
    try {
      const version = await readAutomationVersion(this.tx, this.tenantId, job.ruleId, job.revision);
      const definition = parseAutomationJson(version.definition), original = confirmationFromDefinition(definition);
      if (version.tenantId !== this.tenantId || version.ruleId !== job.ruleId || version.version !== job.revision
        || version.delegateUserId !== subscription.userId || requestFingerprint(definition) !== version.definitionHash
        || requestFingerprint(original) !== requestFingerprint(reportConfirmation(subscription)))
        throw new Error("原作业绑定与活动订阅不符");
      if (occurrence) {
        const { scheduledFor, operationId } = occurrence, cutoff = Date.parse(scheduledFor);
        const trigger = AutomationRuleDefinitionSchema.parse(definition).trigger;
        if (!Number.isFinite(cutoff) || trigger.kind !== "schedule"
          || previewAutomationSchedule(trigger.schedule, new Date(cutoff - 1).toISOString(), scheduledFor, 1).occurrences[0]?.at !== scheduledFor
          || operationId !== undefined && reportPeriodOperationId(original, scheduledFor) !== operationId)
          throw new Error("报告截止或期间操作号不符");
      }
    } catch (error) { rethrowMultimodalPostgresFailure(error);
      throw new MultimodalError("state_conflict", "原周期规则、订阅版本或计划时刻不符，请核对原计划和操作号");
    }
  }
  async subscriptions(userId: string, audience: "operator" | "client") {
    const rows = await this.tx.$queryRaw<SubscriptionRow[]>(sql`SELECT id,user_id AS "userId",audience,enterprise_id AS "enterpriseId",state,revision,body FROM "multimodal_report_subscriptions"
      WHERE tenant_id=${this.tenantId} AND user_id=${userId} AND audience=${audience} ORDER BY updated_at DESC,id DESC LIMIT 1001`);
    return bounded(rows).map(row => {
      const value = this.subscriptionRow(row);
      if (value.userId !== userId || value.audience !== audience) throw new MultimodalError("denied", "只能读取本人的周期报告订阅");
      return value;
    });
  }
  async saveReportSubscription(value: ReportSubscription, expectedRevision: number) {
    this.write(value.tenantId); ReportSubscription.parse(value);
    if (value.revision !== expectedRevision + 1) throw new Error("报告订阅修订不连续");
    if (expectedRevision === 0) await this.tx.$executeRaw(sql`INSERT INTO "multimodal_report_subscriptions"
      (tenant_id,id,user_id,audience,enterprise_id,state,revision,updated_at,body)
      VALUES (${this.tenantId},${value.id},${value.userId},${value.audience},${value.criteria.enterpriseId},${value.state},${value.revision},${new Date(value.updatedAt)},CAST(${JSON.stringify(value)} AS JSONB))`);
    else {
      const changed = await this.tx.$executeRaw(sql`UPDATE "multimodal_report_subscriptions" SET state=${value.state},revision=${value.revision},updated_at=${new Date(value.updatedAt)},body=CAST(${JSON.stringify(value)} AS JSONB)
        WHERE tenant_id=${this.tenantId} AND id=${value.id} AND user_id=${value.userId} AND audience=${value.audience} AND enterprise_id=${value.criteria.enterpriseId} AND revision=${expectedRevision}`);
      if (changed !== 1) throw new MultimodalError("revision_conflict", "报告订阅已变化");
    }
    await this.tx.$executeRaw(sql`INSERT INTO "multimodal_report_subscription_versions" (tenant_id,id,revision,body) VALUES (${this.tenantId},${value.id},${value.revision},CAST(${JSON.stringify(value)} AS JSONB))`);
  }
  async reportPeriodOperation(subscriptionId: string, from: string, until: string) {
    // JSON 条件只定位候选。原恢复与去重都要核历史订阅及报告事件，不能只信查询命中。
    const rows = await this.tx.$queryRaw<Array<{ id: string; communicationResult: unknown } & LegacyOperation>>(sql`SELECT operation_id AS id,actor_id AS "actorId",fingerprint,
      enterprise_id AS "enterpriseId",result,communications_result AS "communicationResult"
      FROM "multimodal_operations" WHERE tenant_id=${this.tenantId}
      AND COALESCE((communications_result #>> '{communications,action}'), jsonb_typeof((communications_result #> '{communications,action}')))='report.generated'
      AND COALESCE((communications_result #>> '{communications,id}'), jsonb_typeof((communications_result #> '{communications,id}')))=${subscriptionId}
      AND COALESCE((communications_result #>> '{communications,report,query,from}'), jsonb_typeof((communications_result #> '{communications,report,query,from}')))=${from}
      AND COALESCE((communications_result #>> '{communications,report,query,until}'), jsonb_typeof((communications_result #> '{communications,report,query,until}')))=${until} LIMIT 2`);
    if (rows.length > 1) throw new MultimodalError("operation_conflict", "同一订阅周期存在重复原结果，请保留原操作号核对");
    const row = rows[0];
    if (!row) return;
    try {
      await assertLegacyMultimodalOperation(this.tx, this.tenantId, row.id, row);
      const stored = decodePublishingReceipt(this.tenantId, row.id, row);
      if (!stored) throw new Error("缺少原周期报告收据");
      const { actorId, fingerprint: _fingerprint, ...receipt } = stored;
      const { subscription, report } = await readRecordedReportSubscription(this, receipt, actorId);
      if (subscription.id !== subscriptionId || report.query.from !== from || report.query.until !== until)
        throw new Error("原周期报告与本次查询期间不符");
      return receipt.operationId;
    } catch (error) { rethrowMultimodalPostgresFailure(error);
      throw new MultimodalError("operation_conflict", "此前周期报告的原操作尚不能完整核对，请保留原操作号");
    }
  }
  async reportSchedule(subscription: ReportSubscription, now: Date, range?: ReportCalendarWindow): Promise<ReportSchedule> {
    const { job } = subscription;
    const unverified: ReportSchedule = { issue: "rule_unverified", next: null, occurrences: [] };
    if (!job || subscription.state !== "active" || subscription.tenantId !== this.tenantId) return unverified;
    const rows = await readMultimodalPlatformFact<Array<{ enabled: boolean; paused: boolean; definitionHash: string }>>(
      this.tx, "communications.report_jobs.schedule", [this.tenantId, job.ruleId, job.revision, subscription.userId]);
    if (rows.length !== 1) return unverified;
    const definition = reportRuleDefinition(reportConfirmation(subscription));
    if (definition.trigger.kind !== "schedule" || requestFingerprint(definition) !== rows[0].definitionHash) return unverified;
    if (rows[0].paused === true) return { issue: "tenant_paused", next: null, occurrences: [] };
    if (rows[0].enabled === false) return { issue: "rule_disabled", next: null, occurrences: [] };
    if (rows[0].enabled !== true || rows[0].paused !== false) return unverified;
    // 沿原发布日历预览下一次，月报覆盖最长自然月。计划时刻不代表宿主已经领取。
    const days = { daily: 2, weekly: 8, monthly: 32 }[subscription.criteria.period];
    const through = new Date(now.getTime() + days * 86_400_000).toISOString();
    const schedule = definition.trigger.schedule;
    const next = previewAutomationSchedule(schedule, now.toISOString(), through, 1).occurrences[0]?.at ?? null;
    if (!next) return { issue: "no_next_time", next: null, occurrences: [] };
    // 底座取 (after, through]，页面取 [from, until)。只预览当前仍有效的发布版本。
    const before = (at: string) => new Date(Date.parse(at) - 1).toISOString();
    const occurrences = range ? previewAutomationSchedule(schedule, before(range.from), before(range.until), 42).occurrences.map(row => row.at) : [];
    return { next, occurrences };
  }
  async latestReportDeliveries(userId: string, audience: "operator" | "client") {
    // 整个日历只选一次候选。生成时刻沿报告快照，向调用者展示前仍核原投递、历史订阅、当前报告权和收件人。
    const rows = await this.tx.$queryRaw<Array<{ subscriptionId: string; operationId: string; generatedAt: string }>>(sql`
      SELECT DISTINCT ON (op.communications_result #>> '{communications,id}')
        op.communications_result #>> '{communications,id}' AS "subscriptionId", op.operation_id AS "operationId",
        snapshot.body #>> '{output,generatedAt}' AS "generatedAt"
      FROM "multimodal_operations" op LEFT JOIN "multimodal_report_snapshots" snapshot
        ON snapshot.tenant_id=op.tenant_id AND snapshot.enterprise_id=op.enterprise_id
        AND snapshot.id=op.communications_result #>> '{communications,report,source,id}'
      WHERE op.tenant_id=${this.tenantId} AND op.actor_id=${userId}
        AND op.communications_result #>> '{communications,action}'='report.generated'
        AND op.communications_result #>> '{communications,actorAudience}'=${audience}
      ORDER BY op.communications_result #>> '{communications,id}', snapshot.body #>> '{output,generatedAt}' DESC, op.operation_id DESC LIMIT 1001`);
    return new Map(bounded(rows).map(row => [row.subscriptionId, row]));
  }
  async reportDeliveryOperations(subscriptionId: string, userId: string, audience: "operator" | "client", input: ReportDeliveryQuery) {
    const query = parseReportDeliveryQuery(input);
    // 先读有界候选，再按每份原报告的当前字段权限分页；SQL计数不能冒充当前可读报告数量。
    const rows = await this.tx.$queryRaw<Array<{ id: string } & LegacyOperation>>(sql`SELECT operation_id AS id,actor_id AS "actorId",fingerprint,enterprise_id AS "enterpriseId",result FROM "multimodal_operations"
      WHERE tenant_id=${this.tenantId} AND actor_id=${userId}
      AND COALESCE((communications_result #>> '{communications,action}'), jsonb_typeof((communications_result #> '{communications,action}')))='report.generated'
      AND COALESCE((communications_result #>> '{communications,id}'), jsonb_typeof((communications_result #> '{communications,id}')))=${subscriptionId}
      AND COALESCE((communications_result #>> '{communications,actorAudience}'), jsonb_typeof((communications_result #> '{communications,actorAudience}')))=${audience}
      ${query.from ? sql`AND COALESCE((communications_result #>> '{communications,report,query,cutoff}'), jsonb_typeof((communications_result #> '{communications,report,query,cutoff}')))>=${new Date(query.from).toISOString()}` : empty}
      ${query.until ? sql`AND COALESCE((communications_result #>> '{communications,report,query,cutoff}'), jsonb_typeof((communications_result #> '{communications,report,query,cutoff}')))<=${new Date(query.until).toISOString()}` : empty}
      ORDER BY COALESCE((communications_result #>> '{communications,report,query,cutoff}'), jsonb_typeof((communications_result #> '{communications,report,query,cutoff}'))) DESC,operation_id DESC LIMIT 1001`);
    const candidates = bounded(rows);
    for (const row of candidates) await assertLegacyMultimodalOperation(this.tx, this.tenantId, row.id, row);
    return candidates.map(row => row.id);
  }
  async newsSubscription(userId: string, audience: "operator" | "client") {
    const rows = await this.tx.$queryRaw<NewsSubscriptionRow[]>(sql`SELECT tenant_id AS "tenantId",user_id AS "userId",audience,topic,revision,body FROM "multimodal_message_subscriptions"
      WHERE tenant_id=${this.tenantId} AND user_id=${userId} AND audience=${audience} AND topic='news'`);
    if (rows.length > 1) throw new Error("本人新闻订阅存在重复原行");
    if (!rows[0]) return;
    const { value, recipient } = this.newsSubscriptionRow(rows[0]);
    if (recipient.userId !== userId || recipient.audience !== audience) throw new Error("原新闻订阅与本人收件身份不符");
    return value;
  }
  private newsSubscriptionRow(row: NewsSubscriptionRow) {
    const value = NewsSubscription.parse(row.body), recipient = NotificationRecipient.parse({ userId: row.userId, audience: row.audience });
    if (row.tenantId !== this.tenantId || row.topic !== value.topic || recipient.userId !== row.userId
      || !Number.isSafeInteger(Number(row.revision)) || value.revision !== Number(row.revision))
      throw new Error("原新闻订阅正文与租户、身份、主题或修订索引不符");
    return { value, recipient };
  }
  async saveNewsSubscription(userId: string, audience: "operator" | "client", value: NewsSubscription, expectedRevision: number) {
    this.write(); NewsSubscription.parse(value); if (value.revision !== expectedRevision + 1) throw new Error("新闻订阅修订不连续");
    if (!expectedRevision) {
      const inserted = await this.tx.$executeRaw(sql`INSERT INTO "multimodal_message_subscriptions" (tenant_id,user_id,audience,topic,revision,body)
        VALUES (${this.tenantId},${userId},${audience},'news',${value.revision},CAST(${JSON.stringify(value)} AS JSONB))`);
      if (inserted !== 1) throw new MultimodalError("state_conflict", "原新闻订阅未完整保存");
    } else {
      const changed = await this.tx.$executeRaw(sql`UPDATE "multimodal_message_subscriptions" SET revision=${value.revision},body=CAST(${JSON.stringify(value)} AS JSONB)
        WHERE tenant_id=${this.tenantId} AND user_id=${userId} AND audience=${audience} AND topic='news' AND revision=${expectedRevision}`);
      if (changed !== 1) throw new MultimodalError("revision_conflict", "原新闻订阅已变化");
    }
  }
  async newsSubscribers(categoryId: string) {
    const rows = await this.tx.$queryRaw<NewsSubscriptionRow[]>(sql`SELECT tenant_id AS "tenantId",user_id AS "userId",audience,topic,revision,body FROM "multimodal_message_subscriptions"
      WHERE tenant_id=${this.tenantId} AND topic='news' AND (body #> '{enabled}') = 'true'::jsonb
      AND ((body #> '{categoryIds}') IS NULL OR jsonb_typeof((body #> '{categoryIds}'))='null'
        OR ((body #> '{categoryIds}') @> CAST(to_jsonb(CAST(${categoryId} AS TEXT)) AS JSONB))) ORDER BY user_id,audience LIMIT 501`);
    if (rows.length > 500) throw new MultimodalError("state_conflict", "新闻订阅超过原单次投递上限，需由原作业分批办理");
    // 候选与本人设置共用原行核对，坏修订不能被筛选成空集合或当作已订阅。
    const decoded = rows.map(row => this.newsSubscriptionRow(row));
    if (new Set(decoded.map(({ recipient }) => JSON.stringify([recipient.userId, recipient.audience]))).size !== decoded.length)
      throw new Error("新闻订阅候选存在重复原收件身份");
    return decoded.filter(({ value }) => value.enabled && value.channels.includes("in_app")
      && (value.categoryIds === null || value.categoryIds.includes(categoryId))).map(({ recipient }) => recipient);
  }
  operation(operationId: string) { return this.original.operation(operationId); }
  async saveReceipt(value: StoredPublishingReceipt) {
    this.write(value.tenantId); const { actorId: _actor, fingerprint: _fingerprint, ...receipt } = value;
    parsePublishingReceipt(receipt); await this.original.saveReceipt(value);
  }
  async append(event: Parameters<PublishingOperationPort["append"]>[0]) { this.write(event.tenantId); await this.original.append(event); }
  async assertReceived(eventId: string, recipients: readonly NotificationRecipient[]) {
    const original = (await readMultimodalPlatformEvents(this.tx, this.tenantId, [eventId])).get(eventId);
    if (!original || original.state !== "recorded" || original.handoff !== "original_receipt")
      throw new MultimodalError("state_conflict", "原站内事件尚未完整成立");
    const rows = await this.tx.$queryRaw<Array<{ userId: string; audience: string }>>(sql`
      SELECT i.user_id AS "userId",i.audience FROM "multimodal_message_recipients" i
      WHERE i.tenant_id=${this.tenantId} AND i.event_id=${eventId}
      ORDER BY i.user_id,i.audience LIMIT 51`);
    const keys = (items: readonly { userId: string; audience: string }[]) => items.map(value => JSON.stringify([value.userId, value.audience])).sort();
    if (!recipients.length || rows.length !== recipients.length || JSON.stringify(keys(rows)) !== JSON.stringify(keys(recipients)))
      throw new MultimodalError("state_conflict", "原站内事件或接收记录未完整成立");
    // 收件行可以保留到个人清空之后，仍须证明它引用同一次原业务交接。
    let recordedEvent: PublishingEvent;
    try {
      const envelope = CoreEventEnvelopeSchema.parse(parseAutomationJson<unknown>(original.envelope));
      const event = readPublishingEvent(envelope);
      if (envelope.tenantId !== this.tenantId || envelope.id !== eventId || !event || event.operationId !== original.receiptReference)
        throw new Error("原事件定位不一致");
      recordedEvent = event;
    } catch { throw new MultimodalError("state_conflict", "原站内事件与操作引用不符"); }
    await readRecordedPublishingEvent(this, recordedEvent);
  }
}
/** 宿主把原 attachEffect 返回值传入；prepare/commit共享 Core 原tx，重放只读原结果，不再次投递。 */
export function createPostgresPublishingApprovedCall<Tx extends MultimodalSqlTransaction>(input: Pick<PublishingApprovedCall, "context" | "proposal" | "command"> & { effect: PublishingApprovalEffect<Tx> }): PublishingApprovedCall {
  const methods = ["authorize", "recover", "replay", "prepare", "commit"] as const;
  if (!input.effect || methods.some(method => typeof input.effect[method] !== "function"))
    throw new MultimodalError("denied", "原C05批准effect未完整接入");
  // 固定真实attachEffect的方法；创建调用后替换外部input.effect或其方法不能绕过原批准消费。
  const effect: PublishingApprovalEffect<Tx> = { authorize: input.effect.authorize.bind(input.effect), recover: input.effect.recover.bind(input.effect),
    replay: input.effect.replay.bind(input.effect), prepare: input.effect.prepare.bind(input.effect), commit: input.effect.commit.bind(input.effect) };
  const readCommitted: PublishingApprovedCall["readCommitted"] = async binding => {
    const recovered = await effect.recover(binding);
    if (recovered === null) return null;
    if (recovered !== `multimodal:operation:${binding.command.operationId}`)
      throw new MultimodalError("operation_conflict", "C05原消费与通知原操作号不一致");
    await effect.replay(binding, recovered);
    return recovered;
  };
  const inTransaction: PublishingApprovedCall["inTransaction"] = async (repository, binding, work) => {
    const native = natives.get(repository); if (!native) throw new MultimodalError("state_conflict", "通知未参加原Native事务");
    const recovered = await readCommitted(binding);
    if (recovered !== null) {
      const result = await work.readOriginal();
      if (result.resultRef !== recovered) throw new MultimodalError("operation_conflict", "C05原结果引用不一致");
      return result.value;
    }
    // 已有业务结果却无原批准消费不能补认成功，也不能再执行。
    if ((await repository.operation(binding.command.operationId)).status !== "absent") throw new MultimodalError("operation_conflict", "原操作缺少匹配批准消费，请核对");
    work.assertCanExecute();
    await effect.authorize(binding);
    await effect.prepare(native as Tx, binding);
    const result = await work.execute();
    await effect.commit(native as Tx, binding, result.resultRef);
    return result.value;
  };
  return registerPublishingApprovedCall(input, { inTransaction, readCommitted });
}
