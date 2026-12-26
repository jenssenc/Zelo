/** 客服版本、原事件收件关系和个人状态；只使用调用者Native事务，不创建连接或通用消息账。 */
import { readMultimodalPlatformEvents } from "../platform-facts";
import { randomUUID } from "node:crypto";
import { empty } from "@prisma/client/runtime/library";
import { multimodalSql as sql } from "../postgres-sql";
import { CoreEventEnvelopeSchema, type CoreEventEnvelope } from "@rental-os/core-contracts/events";
import { EnterpriseSchema, MultimodalError } from "../contracts";
import type { MultimodalSqlTransaction } from "../postgres";
import { CommunicationEvent, CommunicationReceipt, MessageSubscription, ReportRedeliveryQuery, SupportCase, SupportEntry, type CommunicationAudience, type MessageQuery, type OperatorSupportQuery } from "./contracts";
import type { CommunicationRepository, InboxRecord, StoredCommunicationReceipt } from "./ports";
import { communicationEventIdentity } from "./events";
import { assertLegacyMultimodalOperation, hasIndependentMultimodalOperation, saveMultimodalOperationIndex } from "../operation-index";
export interface CommunicationOperationRow { actorId: string; fingerprint: string; enterpriseId: string | null; result: unknown; communicationResult: unknown }
export function decodeCommunicationReceipt(tenantId: string, operationId: string, row: CommunicationOperationRow): StoredCommunicationReceipt | undefined {
  if (row.communicationResult === null) return;
  if (["notification", "report_subscription", "news_subscription", "support_reply_draft"].includes((row.communicationResult as { communications?: { kind?: string } })?.communications?.kind ?? "")) return;
  const receipt = CommunicationReceipt.parse(row.communicationResult);
  if (receipt.operationId !== operationId || receipt.tenantId !== tenantId || receipt.enterpriseId !== row.enterpriseId || !row.actorId || !/^[a-f0-9]{64}$/.test(row.fingerprint))
    throw new Error("消息原收据与索引不符");
  if (row.enterpriseId === null) { if (row.result !== null) throw new Error("个人或公共消息不能伪造企业快照"); }
  else { const enterprise = EnterpriseSchema.parse(row.result); if (enterprise.tenantId !== tenantId || enterprise.id !== row.enterpriseId) throw new Error("客服原收据的企业归属不符"); }
  return { ...receipt, actorId: row.actorId, fingerprint: row.fingerprint };
}
type CaseRow = { id: string; enterpriseId: string | null; pendingEnterpriseId?: string | null; pendingUserId?: string | null; revision: bigint | number; body: unknown };
type InboxRow = { id: string; userId: string; audience: CommunicationAudience; eventId: string; revision: bigint | number; envelope: unknown;
  receivedAt: Date; readAt: Date | null; archivedAt: Date | null; clearedAt: Date | null };
const inboxColumns = sql`i.id,i.user_id AS "userId",i.audience,i.event_id AS "eventId",i.revision,
  i.received_at AS "receivedAt",i.read_at AS "readAt",i.archived_at AS "archivedAt",i.cleared_at AS "clearedAt"`;
const bounded = <T>(rows: T[]) => { if (rows.length > 1000) throw new MultimodalError("state_conflict", "当前查询超过可核范围，请缩小日期或分类条件"); return rows; };

// 先按索引和原工单缩小候选，授权、原材料类别和可见总数仍由服务逐份核对。
function supportOrigin(query: OperatorSupportQuery) {
  if (query.origin === "governance") return sql`AND "body" -> 'governance' IS NOT NULL`;
  if (query.origin === "client" || query.origin === "operator")
    return sql`AND "requester_audience" = ${query.origin} AND "body" -> 'governance' IS NULL`;
  if (query.origin === "all" && query.category) return sql`AND "body" -> 'governance' IS NULL`;
  return empty;
}

function supportSearch({ search, dataset }: OperatorSupportQuery, operatorId?: string) {
  if (!operatorId) return search ? sql`AND strpos("title", ${search}) > 0` : empty;
  if (!search && !dataset) return empty;
  const term = search?.toLowerCase();
  const common = term ? sql`strpos("title", ${search}) > 0 OR strpos(lower("id"), ${term}) > 0
    OR strpos(lower("body" #>> '{governance,draftId}'), ${term}) > 0 OR strpos(lower("body" #>> '{source,id}'), ${term}) > 0` : empty;
  // 按来源和对象同时搜索时，二者须命中同一条材料，不能拼接两条不同的来源。
  const release = sql`EXISTS (SELECT 1 FROM jsonb_array_elements("body" #> '{governance,releases}') AS material(item)
    WHERE ${dataset ? sql`item #>> '{source,dataset}' = ${dataset}` : sql`TRUE`}
    ${term ? sql`AND (${common} OR strpos(lower(item #>> '{source,id}'), ${term}) > 0)` : empty})`;
  return dataset ? sql`AND ${release}` : sql`AND (${common} OR ${release})`;
}

function supportResponsibility({ responsibility }: OperatorSupportQuery, operatorId?: string) {
  if (!responsibility) return empty;
  if (!operatorId) throw new MultimodalError("denied", "当前身份不能按后台岗位筛选");
  if (responsibility === "assigned") return sql`AND "body" ->> 'assignedUserId' = ${operatorId}`;
  if (responsibility === "pending") return sql`AND "pending_assignee_user_id" = ${operatorId}`;
  return sql`AND "requester_audience" = 'operator' AND "requester_user_id" = ${operatorId}`;
}

function supportRange({ from, until, dateField }: OperatorSupportQuery) {
  // 正文期限是带 Z 的时间点，基线 updated_at 与日期参数均为 UTC 无时区时间。
  const time = dateField === "proposed" ? sql`(CAST("body" #>> '{pendingAssignment,dueAt}' AS TIMESTAMPTZ) AT TIME ZONE 'UTC')`
    : dateField === "due" ? sql`(CAST("body" ->> 'dueAt' AS TIMESTAMPTZ) AT TIME ZONE 'UTC')` : sql`"updated_at"`;
  return sql`${from ? sql`AND ${time} >= ${new Date(from)}` : empty} ${until ? sql`AND ${time} <= ${new Date(until)}` : empty}`;
}
export class PostgresCommunicationRepository implements CommunicationRepository {
  private readonly events: CommunicationEvent[] = [];
  constructor(private readonly tx: MultimodalSqlTransaction, private readonly tenantId: string, private readonly writable: boolean,
    private readonly original: { enterprise(id: string): Promise<unknown>; audit(receipt: StoredCommunicationReceipt): Promise<void>;
      append?(event: CommunicationEvent): Promise<void> }) {}
  private write(tenantId = this.tenantId) { if (!this.writable || tenantId !== this.tenantId) throw new MultimodalError("denied", "当前事务不能修改消息范围"); }
  private decodeCase(row: CaseRow) {
    const value = SupportCase.parse(row.body);
    if (value.tenantId !== this.tenantId || value.id !== row.id || value.revision !== Number(row.revision) || value.enterpriseId !== row.enterpriseId) throw new Error("客服原版本与索引不符");
    if (row.pendingEnterpriseId !== undefined && row.pendingEnterpriseId !== (value.pendingAssignment?.enterpriseId ?? null)
      || row.pendingUserId !== undefined && row.pendingUserId !== (value.pendingAssignment?.assignedUserId ?? null)) throw new Error("客服待接手范围与索引不符");
    return value;
  }
  async support(id: string) {
    const rows = await this.tx.$queryRaw<CaseRow[]>(sql`SELECT id,enterprise_id AS "enterpriseId",pending_enterprise_id AS "pendingEnterpriseId",pending_assignee_user_id AS "pendingUserId",revision,body FROM "multimodal_support_cases" WHERE tenant_id=${this.tenantId} AND id=${id}`);
    return rows[0] && this.decodeCase(rows[0]);
  }
  async supportVersion(id: string, revision: number) {
    const rows = await this.tx.$queryRaw<CaseRow[]>(sql`SELECT id,enterprise_id AS "enterpriseId",revision,body FROM "multimodal_support_versions" WHERE tenant_id=${this.tenantId} AND id=${id} AND revision=${revision}`);
    return rows[0] && this.decodeCase(rows[0]);
  }
  async supportCandidates(query: OperatorSupportQuery, operatorId?: string) {
    const rows = await this.tx.$queryRaw<CaseRow[]>(sql`SELECT id,enterprise_id AS "enterpriseId",pending_enterprise_id AS "pendingEnterpriseId",pending_assignee_user_id AS "pendingUserId",revision,body FROM "multimodal_support_cases" WHERE tenant_id=${this.tenantId}
      ${query.enterpriseId ? sql`AND (enterprise_id=${query.enterpriseId} OR pending_enterprise_id=${query.enterpriseId})` : empty} ${query.category ? sql`AND category=${query.category}` : empty}
      ${query.state ? sql`AND state=${query.state}` : empty} ${supportOrigin(query)} ${supportSearch(query, operatorId)}
      ${supportResponsibility(query, operatorId)} ${supportRange(query)}
      ORDER BY updated_at DESC,id DESC LIMIT 1001`);
    return bounded(rows).map(row => this.decodeCase(row));
  }
  async entries(caseId: string) {
    const rows = await this.tx.$queryRaw<Array<{ body: unknown }>>(sql`SELECT body FROM "multimodal_support_entries" WHERE tenant_id=${this.tenantId} AND case_id=${caseId} ORDER BY revision,id LIMIT 1001`);
    return bounded(rows).map(row => SupportEntry.parse(row.body));
  }
  async saveSupport(value: SupportCase, expectedRevision: number, entry?: SupportEntry) {
    this.write(value.tenantId); SupportCase.parse(value);
    if (value.revision !== expectedRevision + 1) throw new Error("客服修订不连续");
    if (!expectedRevision) await this.tx.$executeRaw(sql`INSERT INTO "multimodal_support_cases"
      (tenant_id,id,enterprise_id,pending_enterprise_id,pending_assignee_user_id,requester_user_id,requester_audience,category,state,title,revision,updated_at,body)
      VALUES (${this.tenantId},${value.id},${value.enterpriseId},${value.pendingAssignment?.enterpriseId ?? null},${value.pendingAssignment?.assignedUserId ?? null},${value.requesterUserId},${value.requesterAudience},${value.category},${value.state},${value.title},${value.revision},${new Date(value.updatedAt)},CAST(${JSON.stringify(value)} AS JSONB))`);
    else {
      const changed = await this.tx.$executeRaw(sql`UPDATE "multimodal_support_cases" SET enterprise_id=${value.enterpriseId},pending_enterprise_id=${value.pendingAssignment?.enterpriseId ?? null},pending_assignee_user_id=${value.pendingAssignment?.assignedUserId ?? null},state=${value.state},revision=${value.revision},updated_at=${new Date(value.updatedAt)},body=CAST(${JSON.stringify(value)} AS JSONB)
        WHERE tenant_id=${this.tenantId} AND id=${value.id} AND revision=${expectedRevision} AND requester_user_id=${value.requesterUserId} AND requester_audience=${value.requesterAudience}`);
      if (changed !== 1) throw new MultimodalError("revision_conflict", "客服工单已变化");
    }
    await this.tx.$executeRaw(sql`INSERT INTO "multimodal_support_versions" (tenant_id,id,revision,enterprise_id,body)
      VALUES (${this.tenantId},${value.id},${value.revision},${value.enterpriseId},CAST(${JSON.stringify(value)} AS JSONB))`);
    if (entry) {
      SupportEntry.parse(entry);
      if (entry.caseId !== value.id || entry.revision !== value.revision) throw new Error("客服办理记录与原工单修订不符");
      await this.tx.$executeRaw(sql`INSERT INTO "multimodal_support_entries" (tenant_id,id,case_id,revision,body)
        VALUES (${this.tenantId},${entry.id},${value.id},${value.revision},CAST(${JSON.stringify(entry)} AS JSONB))`);
    }
  }
  async newsRecipients(categoryId: string) {
    const rows = await this.tx.$queryRaw<Array<{ userId: string; audience: CommunicationAudience; body: unknown }>>(sql`SELECT user_id AS "userId",audience,body FROM "multimodal_message_subscriptions"
      WHERE tenant_id=${this.tenantId} AND topic='news' AND (body #> '{enabled}') = 'true'::jsonb
      AND ((body #> '{categoryIds}') IS NULL OR jsonb_typeof((body #> '{categoryIds}'))='null'
        OR ((body #> '{categoryIds}') @> CAST(to_jsonb(CAST(${categoryId} AS TEXT)) AS JSONB))) ORDER BY user_id,audience LIMIT 501`);
    if (rows.length > 500) throw new MultimodalError("state_conflict", "新闻订阅超过原单次投递上限，需由原作业分批办理");
    return rows.filter(row => { const value = MessageSubscription.parse(row.body); return value.topic === "news" && value.enabled && value.channels.includes("in_app")
      && (value.categoryIds == null || value.categoryIds.includes(categoryId)); }).map(({ userId, audience }) => ({ userId, audience }));
  }
  async subscriptions(userId: string, audience: CommunicationAudience) {
    const rows = await this.tx.$queryRaw<Array<{ body: unknown }>>(sql`SELECT body FROM "multimodal_message_subscriptions" WHERE tenant_id=${this.tenantId} AND user_id=${userId} AND audience=${audience} ORDER BY topic`);
    return rows.map(row => MessageSubscription.parse(row.body));
  }
  async saveSubscription(userId: string, audience: CommunicationAudience, value: MessageSubscription, expectedRevision: number) {
    this.write(); MessageSubscription.parse(value);
    if (value.revision !== expectedRevision + 1) throw new Error("订阅修订不连续");
    if (!expectedRevision) await this.tx.$executeRaw(sql`INSERT INTO "multimodal_message_subscriptions" (tenant_id,user_id,audience,topic,revision,body)
      VALUES (${this.tenantId},${userId},${audience},${value.topic},${value.revision},CAST(${JSON.stringify(value)} AS JSONB))`);
    else {
      const changed = await this.tx.$executeRaw(sql`UPDATE "multimodal_message_subscriptions" SET revision=${value.revision},body=CAST(${JSON.stringify(value)} AS JSONB)
        WHERE tenant_id=${this.tenantId} AND user_id=${userId} AND audience=${audience} AND topic=${value.topic} AND revision=${expectedRevision}`);
      if (changed !== 1) throw new MultimodalError("revision_conflict", "订阅设置已变化");
    }
  }
  private decodeMessage(row: InboxRow): InboxRecord {
    const event = CoreEventEnvelopeSchema.parse(row.envelope);
    if (event.tenantId !== this.tenantId || event.coreId !== "multimodal" || event.id !== row.eventId || !Number.isSafeInteger(Number(row.revision))) throw new Error("收件关系与原事件不符");
    return { id: row.id, userId: row.userId, audience: row.audience, event, revision: Number(row.revision), receivedAt: row.receivedAt.toISOString(),
      readAt: row.readAt?.toISOString() ?? null, archivedAt: row.archivedAt?.toISOString() ?? null, clearedAt: row.clearedAt?.toISOString() ?? null };
  }
  async inbox(userId: string, audience: CommunicationAudience, query: MessageQuery) {
    const rows = await this.tx.$queryRaw<Array<Omit<InboxRow, "envelope">>>(sql`SELECT ${inboxColumns} FROM "multimodal_message_recipients" i
      WHERE i.tenant_id=${this.tenantId} AND i.user_id=${userId} AND i.audience=${audience} AND i.cleared_at IS NULL
      ${query.state === "archived" ? sql`AND i.archived_at IS NOT NULL` : sql`AND i.archived_at IS NULL`}
      ${query.state === "unread" ? sql`AND i.read_at IS NULL` : empty}
      ${query.from ? sql`AND i.received_at>=${new Date(query.from)}` : empty} ${query.until ? sql`AND i.received_at<=${new Date(query.until)}` : empty}
      ORDER BY i.received_at DESC,i.id DESC LIMIT 1001`);
    const current = bounded(rows), events = await readMultimodalPlatformEvents(this.tx, this.tenantId, current.map(row => row.eventId));
    return current.map(row => {
      const event = events.get(row.eventId);
      if (!event) throw new MultimodalError("state_conflict", "原收件事件缺失，无法核定完整消息范围");
      return this.decodeMessage({ ...row, envelope: event.envelope });
    });
  }
  message(userId: string, audience: CommunicationAudience, id: string) {
    return this.inboxRecord(userId, audience, sql`i."id"=${id}`);
  }
  messageByEvent(userId: string, audience: CommunicationAudience, eventId: string) {
    return this.inboxRecord(userId, audience, sql`i."event_id"=${eventId}`);
  }
  private async inboxRecord(userId: string, audience: CommunicationAudience, match: ReturnType<typeof sql>) {
    const rows = await this.tx.$queryRaw<Array<Omit<InboxRow, "envelope">>>(sql`SELECT ${inboxColumns} FROM "multimodal_message_recipients" i
      WHERE i."tenant_id"=${this.tenantId} AND ${match} AND i."user_id"=${userId} AND i."audience"=${audience}`);
    const row = rows[0];
    if (!row) return;
    const event = (await readMultimodalPlatformEvents(this.tx, this.tenantId, [row.eventId])).get(row.eventId);
    return event && this.decodeMessage({ ...row, envelope: event.envelope });
  }
  async reportRedeliveries(userId: string, deliveryOperationId: string, input: ReportRedeliveryQuery) {
    const { offset, limit } = ReportRedeliveryQuery.parse(input);
    // 本人原投递只有一个收件对象。先按原号定位，再核整页收据，缺索引的行不能被内连接悄悄丢弃。
    const match = sql`o."tenant_id"=${this.tenantId} AND o."actor_id"=${userId}
      AND o."communications_result" #>> '{communications,redelivery,deliveryOperationId}'=${deliveryOperationId}`;
    const [count] = await this.tx.$queryRaw<Array<{ total: bigint }>>(sql`SELECT COUNT(*) AS "total" FROM "multimodal_operations" o WHERE ${match}`);
    const total = Number(count.total);
    if (!Number.isSafeInteger(total)) throw new MultimodalError("state_conflict", "本人重送收据数量超出可核范围");
    if (total <= offset) return { total, rows: [] };
    type Row = CommunicationOperationRow & { operationId: string; indexedId: string | null };
    const records = await this.tx.$queryRaw<Row[]>(sql`SELECT o."operation_id" AS "operationId", o."actor_id" AS "actorId", o."fingerprint",
      o."enterprise_id" AS "enterpriseId", o."result", o."communications_result" AS "communicationResult", i."operation_id" AS "indexedId"
      FROM "multimodal_operations" o LEFT JOIN "multimodal_operation_index" i
        ON i."tenant_id"=o."tenant_id" AND i."operation_id"=o."operation_id" AND i."storage_kind"='legacy'
        AND i."actor_id"=o."actor_id" AND i."request_sha256"=o."fingerprint" AND i."enterprise_id" IS NULL AND i."enterprise_snapshot" IS NULL
      WHERE ${match} ORDER BY CAST(o."communications_result" #>> '{communications,revision}' AS BIGINT) DESC, o."operation_id" DESC
      LIMIT ${limit} OFFSET ${offset}`);
    const rows = records.map(row => {
      const receipt = decodeCommunicationReceipt(this.tenantId, row.operationId, row);
      if (!receipt || row.indexedId !== row.operationId || receipt.enterpriseId !== null)
        throw new MultimodalError("state_conflict", "重送收据与原操作号索引不一致");
      return receipt;
    });
    return { total, rows };
  }
  async saveMessage(value: InboxRecord, expectedRevision: number) {
    this.write(value.event.tenantId);
    if (value.revision !== expectedRevision + 1) throw new Error("收件状态修订不连续");
    const changed = await this.tx.$executeRaw(sql`UPDATE "multimodal_message_recipients" SET "revision"=${value.revision},
      "received_at"=${new Date(value.receivedAt)},"read_at"=${value.readAt ? new Date(value.readAt) : null},
      "archived_at"=${value.archivedAt ? new Date(value.archivedAt) : null},"cleared_at"=${value.clearedAt ? new Date(value.clearedAt) : null}
      WHERE "tenant_id"=${this.tenantId} AND "id"=${value.id} AND "event_id"=${value.event.id}
        AND "user_id"=${value.userId} AND "audience"=${value.audience} AND "revision"=${expectedRevision}`);
    if (changed !== 1) throw new MultimodalError("revision_conflict", "个人消息状态已变化");
  }
  async operation(operationId: string) {
    const rows = await this.tx.$queryRaw<CommunicationOperationRow[]>(sql`SELECT actor_id AS "actorId",fingerprint,enterprise_id AS "enterpriseId",result,communications_result AS "communicationResult"
      FROM "multimodal_operations" WHERE tenant_id=${this.tenantId} AND operation_id=${operationId}`);
    if (!rows.length) {
      if (await hasIndependentMultimodalOperation(this.tx, this.tenantId, operationId)) return { status: "other" } as const;
      return { status: "absent" } as const;
    }
    await assertLegacyMultimodalOperation(this.tx, this.tenantId, operationId, rows[0]);
    const receipt = decodeCommunicationReceipt(this.tenantId, operationId, rows[0]);
    return receipt ? { status: "recorded", receipt } as const : { status: "other" } as const;
  }
  async saveReceipt(value: StoredCommunicationReceipt) {
    this.write(value.tenantId); const { actorId, fingerprint, ...receipt } = value;
    const enterprise = value.enterpriseId ? await this.original.enterprise(value.enterpriseId) : null;
    decodeCommunicationReceipt(this.tenantId, value.operationId, { actorId, fingerprint, enterpriseId: value.enterpriseId, result: enterprise, communicationResult: receipt });
    if ((await this.operation(value.operationId)).status !== "absent") throw new MultimodalError("operation_conflict", "操作号已用于其他办理");
    await saveMultimodalOperationIndex(this.tx, this.tenantId, "legacy", { operationId: value.operationId,
      actorId, fingerprint, enterpriseId: value.enterpriseId, enterprise: value.enterpriseId ? EnterpriseSchema.parse(enterprise) : null });
    await this.tx.$executeRaw(sql`INSERT INTO "multimodal_operations" (tenant_id,operation_id,actor_id,fingerprint,enterprise_id,result,communications_result)
      VALUES (${this.tenantId},${value.operationId},${actorId},${fingerprint},${value.enterpriseId},CAST(${enterprise ? JSON.stringify(enterprise) : null} AS JSONB),CAST(${JSON.stringify(receipt)} AS JSONB))`);
    await this.original.audit(value);
  }
  async stageEvent(input: CommunicationEvent) {
    this.write(input.tenantId); if (!this.original.append) throw new MultimodalError("state_conflict", "原事件交接尚未装配，业务未提交");
    const value = CommunicationEvent.parse(input);
    const identity = communicationEventIdentity(value);
    if (this.events.length >= 100 || this.events.some(row => communicationEventIdentity(row) === identity)) throw new Error("同事务通知重复或超过有界批次");
    this.events.push(value);
  }
  async flushEvents() {
    for (const event of this.events) await this.original.append!(event);
    this.events.length = 0;
  }
  /** 仅原handoff的下游参加者调用。去重键不因个人清空而移除；无外发副作用。 */
  async receive(event: CoreEventEnvelope, userId: string, audience: CommunicationAudience) {
    this.write(event.tenantId);
    const previous = await this.tx.$queryRaw<Array<{ id: string }>>(sql`SELECT id FROM "multimodal_message_recipients"
      WHERE tenant_id=${this.tenantId} AND event_id=${event.id} AND user_id=${userId} AND audience=${audience}`);
    if (previous.length) return;
    // 业务事件在事务内形成。以收件语句的起点记时，避免事务起点早于事件发生时间。
    await this.tx.$executeRaw(sql`INSERT INTO "multimodal_message_recipients" ("tenant_id","id","event_id","user_id","audience","revision","received_at","read_at","archived_at","cleared_at")
      VALUES (${this.tenantId},${randomUUID()},${event.id},${userId},${audience},1,(statement_timestamp() AT TIME ZONE 'UTC'),NULL,NULL,NULL)`);
  }
}
