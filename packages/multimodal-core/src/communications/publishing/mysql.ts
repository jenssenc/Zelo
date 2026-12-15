/** 原Native事务内的发布草稿/订阅仓储。操作、审计、事件及收件仍委托原消息域；不连接DB、不创建事务。 */
import { empty, sqltag as sql } from "@prisma/client/runtime/library";
import { EnterpriseSchema, MultimodalError } from "../../contracts";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import type { MultimodalSqlTransaction } from "../../mysql";
import { NewsSubscription, NotificationDraft, PublishingReceipt, ReportSubscription, type NotificationQuery, type NotificationRecipient, type NotificationSourceSnapshot } from "./contracts";
import type { PublishingApprovalEffect, PublishingApprovedCall, PublishingOperationPort, PublishingRepository, StoredPublishingReceipt } from "./ports";
type Row = { id: string; revision: number | bigint; body: unknown };
const natives = new WeakMap<PublishingRepository, MultimodalSqlTransaction>();
function assertNotification(value: NotificationDraft) {
  for (const review of [value.prepared, value.review, value.publication?.review]) if (review) {
    if (review.preview.draftId !== value.id || review.preview.enterpriseId !== value.enterpriseId || review.previewHash !== requestFingerprint(review.preview)
      || review.preview.sourceVersion !== requestFingerprint({ source: review.source, recipients: review.recipients,
        templateId: review.preview.templateId, templateRevision: review.preview.templateRevision })
      || review.preview.title !== review.source.title || review.preview.text !== review.source.text
      || JSON.stringify(review.preview.recipientIds) !== JSON.stringify(review.recipients.map(row => row.userId))
      || new Set(review.recipients.map(row => row.userId)).size !== review.recipients.length) throw new Error("通知审核摘要或接收范围损坏");
  }
  if (value.state === "reviewed" && (!value.review || value.review.preview.revision !== value.revision)
    || ["published", "withdrawn"].includes(value.state) && !value.publication
    || value.publication && value.publication.review.preview.revision + 1 !== value.publication.revision) throw new Error("通知审核与发布修订不符");
}
function bounded<T>(rows: T[]): T[] {
  if (rows.length > 1000) throw new MultimodalError("state_conflict", "当前查询超过可核范围，请缩小日期或条件"); return rows;
}
export function decodePublishingReceipt(tenantId: string, operationId: string, row: {
  actorId: string; fingerprint: string; enterpriseId: string | null; result: unknown; communicationResult: unknown
}): StoredPublishingReceipt | undefined {
  if (row.communicationResult === null) return;
  const parsed = PublishingReceipt.safeParse(row.communicationResult); if (!parsed.success) return;
  const receipt = parsed.data;
  if (receipt.tenantId !== tenantId || receipt.operationId !== operationId || receipt.enterpriseId !== row.enterpriseId
    || !row.actorId || !/^[a-f0-9]{64}$/.test(row.fingerprint)) throw new Error("发布原收据与索引不符");
  if (receipt.enterpriseId === null) { if (row.result !== null) throw new Error("公共发布不能伪造企业快照"); }
  else { const enterprise = EnterpriseSchema.parse(row.result); if (enterprise.tenantId !== tenantId || enterprise.id !== receipt.enterpriseId) throw new Error("发布原收据企业不符"); }
  return { ...receipt, actorId: row.actorId, fingerprint: row.fingerprint };
}
export class MysqlPublishingRepository implements PublishingRepository {
  constructor(private readonly tx: MultimodalSqlTransaction, private readonly tenantId: string, private readonly writable: boolean,
    private readonly original: PublishingOperationPort) { natives.set(this, tx); }
  private write(tenantId = this.tenantId) { if (!this.writable || tenantId !== this.tenantId) throw new MultimodalError("denied", "当前事务不能修改发布范围"); }
  private notificationRow(row: Row) {
    const value = NotificationDraft.parse(row.body);
    if (value.tenantId !== this.tenantId || value.id !== row.id || value.revision !== Number(row.revision) || value.enterpriseId !== value.selection.enterpriseId) throw new Error("发布正文与索引不符");
    assertNotification(value);
    return value;
  }
  private subscriptionRow(row: Row) {
    const value = ReportSubscription.parse(row.body);
    if (value.tenantId !== this.tenantId || value.id !== row.id || value.revision !== Number(row.revision)) throw new Error("订阅正文与索引不符");
    return value;
  }
  async notification(id: string) {
    const rows = await this.tx.$queryRaw<Row[]>`SELECT id,revision,body FROM multimodal_notification_drafts WHERE tenant_id=${this.tenantId} AND id=${id}`;
    return rows[0] && this.notificationRow(rows[0]);
  }
  async notificationVersion(id: string, revision: number) {
    const rows = await this.tx.$queryRaw<Row[]>`SELECT id,revision,body FROM multimodal_notification_versions WHERE tenant_id=${this.tenantId} AND id=${id} AND revision=${revision}`;
    return rows[0] && this.notificationRow(rows[0]);
  }
  async notifications(query: NotificationQuery) {
    const rows = await this.tx.$queryRaw<Row[]>(sql`SELECT id,revision,body FROM multimodal_notification_drafts WHERE tenant_id=${this.tenantId}
      ${query.enterpriseId ? sql`AND enterprise_id=${query.enterpriseId}` : empty} ${query.state ? sql`AND state=${query.state}` : empty}
      ${query.search ? sql`AND LOCATE(${query.search},title)>0` : empty} ${query.from ? sql`AND updated_at>=${new Date(query.from)}` : empty}
      ${query.until ? sql`AND updated_at<=${new Date(query.until)}` : empty} ORDER BY updated_at DESC,id DESC LIMIT 1001`);
    return bounded(rows).map(row => this.notificationRow(row));
  }
  async saveNotification(value: NotificationDraft, expectedRevision: number) {
    this.write(value.tenantId); NotificationDraft.parse(value); assertNotification(value);
    if (value.revision !== expectedRevision + 1) throw new Error("通知修订不连续");
    const title = (value.review?.preview.title ?? value.prepared?.preview.title ?? value.selection.content?.title ?? value.selection.intent).slice(0, 160);
    if (expectedRevision === 0) await this.tx.$executeRaw`INSERT INTO multimodal_notification_drafts
      (tenant_id,id,enterprise_id,state,title,revision,updated_at,body)
      VALUES (${this.tenantId},${value.id},${value.enterpriseId},${value.state},${title},${value.revision},${new Date(value.updatedAt)},${JSON.stringify(value)})`;
    else {
      const changed = await this.tx.$executeRaw`UPDATE multimodal_notification_drafts SET state=${value.state},title=${title},revision=${value.revision},updated_at=${new Date(value.updatedAt)},body=${JSON.stringify(value)}
        WHERE tenant_id=${this.tenantId} AND id=${value.id} AND revision=${expectedRevision} AND enterprise_id <=> ${value.enterpriseId}`;
      if (changed !== 1) throw new MultimodalError("revision_conflict", "通知已变化");
    }
    await this.tx.$executeRaw`INSERT INTO multimodal_notification_versions (tenant_id,id,revision,body) VALUES (${this.tenantId},${value.id},${value.revision},${JSON.stringify(value)})`;
  }
  async notificationDeliveryOperation(source: NotificationSourceSnapshot, templateId: string, recipients: readonly NotificationRecipient[]) {
    const rows = await this.tx.$queryRaw<Row[]>`SELECT v.id,v.revision,v.body FROM multimodal_notification_versions v
      JOIN multimodal_operations o ON o.tenant_id=v.tenant_id AND o.operation_id=JSON_UNQUOTE(JSON_EXTRACT(v.body,'$.publication.operationId'))
      WHERE v.tenant_id=${this.tenantId}
      AND JSON_UNQUOTE(JSON_EXTRACT(o.communications_result,'$.communications.action'))='notification.sent'
      AND v.revision=CAST(JSON_UNQUOTE(JSON_EXTRACT(v.body,'$.publication.revision')) AS UNSIGNED)
      AND JSON_UNQUOTE(JSON_EXTRACT(v.body,'$.publication.review.source.source.kind'))=${source.source.kind}
      AND JSON_UNQUOTE(JSON_EXTRACT(v.body,'$.publication.review.source.source.id'))=${source.source.id}
      AND JSON_UNQUOTE(JSON_EXTRACT(v.body,'$.publication.review.source.source.revision'))=${String(source.source.revision)}
      AND JSON_UNQUOTE(JSON_EXTRACT(v.body,'$.publication.review.source.sourceVersion'))=${source.sourceVersion}
      AND JSON_UNQUOTE(JSON_EXTRACT(v.body,'$.publication.review.preview.templateId'))=${templateId} LIMIT 1001`;
    const keys = new Set(recipients.map(row => JSON.stringify([row.userId, row.audience]))), fingerprint = requestFingerprint(source);
    for (const row of bounded(rows)) {
      const publication = this.notificationRow(row).publication;
      if (publication && requestFingerprint(publication.review.source) === fingerprint
        && publication.review.recipients.some(recipient => keys.has(JSON.stringify([recipient.userId, recipient.audience])))) return publication.operationId;
    }
  }
  async subscription(id: string) {
    const rows = await this.tx.$queryRaw<Row[]>`SELECT id,revision,body FROM multimodal_report_subscriptions WHERE tenant_id=${this.tenantId} AND id=${id}`;
    return rows[0] && this.subscriptionRow(rows[0]);
  }
  async subscriptions(userId: string, audience: "operator" | "client") {
    const rows = await this.tx.$queryRaw<Row[]>`SELECT id,revision,body FROM multimodal_report_subscriptions
      WHERE tenant_id=${this.tenantId} AND user_id=${userId} AND audience=${audience} ORDER BY updated_at DESC,id DESC LIMIT 1001`;
    return bounded(rows).map(row => this.subscriptionRow(row));
  }
  async saveReportSubscription(value: ReportSubscription, expectedRevision: number) {
    this.write(value.tenantId); ReportSubscription.parse(value);
    if (value.revision !== expectedRevision + 1) throw new Error("报告订阅修订不连续");
    if (expectedRevision === 0) await this.tx.$executeRaw`INSERT INTO multimodal_report_subscriptions
      (tenant_id,id,user_id,audience,enterprise_id,state,revision,updated_at,body)
      VALUES (${this.tenantId},${value.id},${value.userId},${value.audience},${value.criteria.enterpriseId},${value.state},${value.revision},${new Date(value.updatedAt)},${JSON.stringify(value)})`;
    else {
      const changed = await this.tx.$executeRaw`UPDATE multimodal_report_subscriptions SET state=${value.state},revision=${value.revision},updated_at=${new Date(value.updatedAt)},body=${JSON.stringify(value)}
        WHERE tenant_id=${this.tenantId} AND id=${value.id} AND user_id=${value.userId} AND audience=${value.audience} AND enterprise_id=${value.criteria.enterpriseId} AND revision=${expectedRevision}`;
      if (changed !== 1) throw new MultimodalError("revision_conflict", "报告订阅已变化");
    }
    await this.tx.$executeRaw`INSERT INTO multimodal_report_subscription_versions (tenant_id,id,revision,body) VALUES (${this.tenantId},${value.id},${value.revision},${JSON.stringify(value)})`;
  }
  async reportPeriodOperation(subscriptionId: string, from: string, until: string) {
    // 原租户写锁串行围栏下查询唯一操作账，不增加第二份报告发送/操作台账。
    const rows = await this.tx.$queryRaw<Array<{ id: string }>>`SELECT operation_id AS id FROM multimodal_operations WHERE tenant_id=${this.tenantId}
      AND JSON_UNQUOTE(JSON_EXTRACT(communications_result,'$.communications.action'))='report.generated'
      AND JSON_UNQUOTE(JSON_EXTRACT(communications_result,'$.communications.id'))=${subscriptionId}
      AND JSON_UNQUOTE(JSON_EXTRACT(communications_result,'$.communications.report.query.from'))=${from}
      AND JSON_UNQUOTE(JSON_EXTRACT(communications_result,'$.communications.report.query.until'))=${until} LIMIT 2`;
    if (rows.length > 1) throw new Error("同一订阅周期存在重复原结果"); return rows[0]?.id;
  }
  async newsSubscription(userId: string, audience: "operator" | "client") {
    const rows = await this.tx.$queryRaw<Array<{ revision: bigint | number; body: unknown }>>`SELECT revision,body FROM multimodal_message_subscriptions
      WHERE tenant_id=${this.tenantId} AND user_id=${userId} AND audience=${audience} AND topic='news'`;
    if (!rows[0]) return; const value = NewsSubscription.parse(rows[0].body);
    if (value.revision !== Number(rows[0].revision)) throw new Error("原新闻订阅修订不符"); return value;
  }
  async saveNewsSubscription(userId: string, audience: "operator" | "client", value: NewsSubscription, expectedRevision: number) {
    this.write(); NewsSubscription.parse(value); if (value.revision !== expectedRevision + 1) throw new Error("新闻订阅修订不连续");
    if (!expectedRevision) await this.tx.$executeRaw`INSERT INTO multimodal_message_subscriptions (tenant_id,user_id,audience,topic,revision,body)
      VALUES (${this.tenantId},${userId},${audience},'news',${value.revision},${JSON.stringify(value)})`;
    else {
      const changed = await this.tx.$executeRaw`UPDATE multimodal_message_subscriptions SET revision=${value.revision},body=${JSON.stringify(value)}
        WHERE tenant_id=${this.tenantId} AND user_id=${userId} AND audience=${audience} AND topic='news' AND revision=${expectedRevision}`;
      if (changed !== 1) throw new MultimodalError("revision_conflict", "原新闻订阅已变化");
    }
  }
  async newsSubscribers(categoryId: string) {
    const rows = await this.tx.$queryRaw<Array<{ userId: string; audience: "operator" | "client"; body: unknown }>>`SELECT user_id AS userId,audience,body FROM multimodal_message_subscriptions
      WHERE tenant_id=${this.tenantId} AND topic='news' AND JSON_EXTRACT(body,'$.enabled')=TRUE
      AND (JSON_EXTRACT(body,'$.categoryIds') IS NULL OR JSON_TYPE(JSON_EXTRACT(body,'$.categoryIds'))='NULL'
        OR JSON_CONTAINS(JSON_EXTRACT(body,'$.categoryIds'),JSON_QUOTE(${categoryId}))) ORDER BY user_id,audience LIMIT 501`;
    if (rows.length > 500) throw new MultimodalError("state_conflict", "新闻订阅超过原单次投递上限，需由原作业分批办理");
    return rows.filter(row => { const value = NewsSubscription.parse(row.body); return value.enabled && value.channels.includes("in_app")
      && (value.categoryIds === null || value.categoryIds.includes(categoryId)); }).map(({ userId, audience }) => ({ userId, audience }));
  }
  operation(operationId: string) { return this.original.operation(operationId); }
  async saveReceipt(value: StoredPublishingReceipt) {
    this.write(value.tenantId); const { actorId: _actor, fingerprint: _fingerprint, ...receipt } = value;
    PublishingReceipt.parse(receipt); await this.original.saveReceipt(value);
  }
  async append(event: Parameters<PublishingOperationPort["append"]>[0]) { this.write(event.tenantId); await this.original.append(event); }
  async assertReceived(eventId: string, recipients: readonly NotificationRecipient[]) {
    const rows = await this.tx.$queryRaw<Array<{ userId: string; audience: string }>>`SELECT user_id AS userId,audience FROM multimodal_message_recipients
      WHERE tenant_id=${this.tenantId} AND event_id=${eventId} ORDER BY user_id,audience LIMIT 51`;
    const keys = (items: readonly { userId: string; audience: string }[]) => items.map(value => JSON.stringify([value.userId, value.audience])).sort();
    if (!recipients.length || rows.length !== recipients.length || JSON.stringify(keys(rows)) !== JSON.stringify(keys(recipients)))
      throw new MultimodalError("state_conflict", "原站内接收记录未完整成立，发布事务已拒绝");
  }
}
/** 宿主把原 attachEffect 返回值传入；prepare/commit共享 Core 原tx，重放只读原结果，不再次投递。 */
export function createMysqlPublishingApprovedCall<Tx extends MultimodalSqlTransaction>(input: Omit<PublishingApprovedCall, "inTransaction"> & { effect: PublishingApprovalEffect<Tx> }): PublishingApprovedCall {
  return { context: input.context, proposal: input.proposal, command: input.command,
    async inTransaction(repository, binding, work) {
      const native = natives.get(repository); if (!native) throw new MultimodalError("state_conflict", "通知未参加原Native事务");
      await input.effect.authorize(binding);
      const recovered = await input.effect.recover(binding);
      if (recovered !== null) {
        const existing = await repository.operation(binding.command.operationId);
        if (existing.status !== "recorded" || recovered !== `multimodal:operation:${binding.command.operationId}`) throw new Error("C05原消费与通知原结果不一致");
        await input.effect.replay(binding, recovered);
        const result = await work(); if (result.resultRef !== recovered) throw new Error("C05重放引用不符"); return result.value;
      }
      // 已有业务结果却无原批准消费不能补认成功，也不能再执行。
      if ((await repository.operation(binding.command.operationId)).status !== "absent") throw new MultimodalError("operation_conflict", "原操作缺少匹配批准消费，请核对");
      await input.effect.prepare(native as Tx, binding);
      const result = await work();
      await input.effect.commit(native as Tx, binding, result.resultRef);
      return result.value;
    }
  };
}
