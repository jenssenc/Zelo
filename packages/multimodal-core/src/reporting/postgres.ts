/** 报表仓储只持久期间补充、不可变报告与监管意见；业务明细仍读原费用、票据和运输仓储。 */
import { createHash } from "node:crypto";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { communicationEventId } from "../communications/events";
import { supervisionEvent } from "./supervision-events";
import { empty, join, type Sql } from "@prisma/client/runtime/library";
import { multimodalInstant, multimodalSql as sql } from "../postgres-sql";
import type { z } from "zod";
import { MultimodalError } from "../contracts";
import type { MultimodalSqlTransaction } from "../postgres";
import { PerformancePolicySchema, PerformanceReviewSchema, PeriodDataSchema, ReportSnapshotSchema, SupervisionCaseEventSchema, SupervisionCaseSchema, SupervisionNoteSchema,
  type PerformancePolicy, type PerformanceReview, type PeriodData, type ReportReference, type ReportSnapshot, type ReportingQuery, type SupervisionCase, type SupervisionCaseEvent, type SupervisionNote } from "./contracts";
import type { ReportingRepository, SupervisionStepIndex } from "./ports";
import { ReplyWorkIndex, SupervisionReminder, type PeriodListQuery, type ReportQuery } from "./contracts";
type Value = PeriodData | ReportSnapshot | SupervisionNote | SupervisionCase | SupervisionCaseEvent | PerformancePolicy | PerformanceReview;
type Row = { id: string; revision: number | bigint; body: unknown };
const tables = { period: sql`"multimodal_period_financials"`, report: sql`"multimodal_report_snapshots"`, note: sql`"multimodal_supervision_notes"`,
  supervision: sql`"multimodal_supervision_cases"`, event: sql`"multimodal_supervision_case_events"`, policy: sql`"multimodal_performance_policies"`, review: sql`"multimodal_performance_reviews"` };
type Kind = keyof typeof tables;
type Column = [Sql, string | number | Date | null | Sql];
export class PostgresReportingRepository implements ReportingRepository {
  constructor(private readonly tx: MultimodalSqlTransaction, private readonly tenantId: string, private readonly writable: boolean) {}
  private decode<Result extends Value>(schema: z.ZodType<Result, z.ZodTypeDef, unknown>, row: Row, enterpriseId: string) {
    const value = schema.parse(row.body);
    if (value.id !== row.id || value.revision !== Number(row.revision) || value.tenantId !== this.tenantId || value.enterpriseId !== enterpriseId) throw new Error("报表索引与正文范围或修订不符"); return value;
  }
  private async list<Result extends Value>(kind: Kind, schema: z.ZodType<Result, z.ZodTypeDef, unknown>, enterpriseId: string, predicate: Sql) {
    const rows = await this.tx.$queryRaw<Row[]>(sql`SELECT id,revision,body FROM ${tables[kind]} WHERE tenant_id=${this.tenantId} AND enterprise_id=${enterpriseId} AND (${predicate}) ORDER BY created_at,id`);
    return rows.map(row => this.decode(schema, row, enterpriseId));
  }
  private async page<Result extends Value>(kind: Kind, schema: z.ZodType<Result, z.ZodTypeDef, unknown>, enterpriseId: string, query: ReportingQuery, filters: Sql = empty) {
    const rows = await this.tx.$queryRaw<Array<Row & { total: number | bigint }>>(sql`WITH visible AS (SELECT * FROM ${tables[kind]}
      WHERE tenant_id=${this.tenantId} AND enterprise_id=${enterpriseId}
      ${query.from ? sql`AND created_at>=${new Date(query.from)}` : empty} ${query.until ? sql`AND created_at<${new Date(query.until)}` : empty}
      ${filters})
      SELECT page.*,totals.total FROM (SELECT COUNT(*)::int AS total FROM visible) totals LEFT JOIN
      (SELECT * FROM visible ORDER BY created_at DESC,id DESC LIMIT ${query.limit} OFFSET ${query.offset}) page ON TRUE ORDER BY page.created_at DESC,page.id DESC`);
    if (!rows.length) throw new Error("报表分页缺少同范围总数");
    return { rows: rows.filter(row => row.id).map(row => this.decode(schema, row, enterpriseId)), total: Number(rows[0].total) };
  }
  private async save(kind: Kind, value: Value, expectedRevision: number, columns: Column[]) {
    if (!this.writable || value.tenantId !== this.tenantId) throw new MultimodalError("denied", "当前事务不能写入该报表范围");
    if (value.revision !== expectedRevision + 1) throw new MultimodalError("revision_conflict", "报表修订不连续");
    const fields: Column[] = [...columns, [sql`revision`, value.revision], [sql`updated_at`, new Date(value.updatedAt)], [sql`body`, sql`CAST(${JSON.stringify(value)} AS JSONB)`]];
    if (!expectedRevision) await this.tx.$executeRaw(sql`INSERT INTO ${tables[kind]} (tenant_id,enterprise_id,id,created_at,${join(fields.map(([column]) => column))})
      VALUES (${this.tenantId},${value.enterpriseId},${value.id},${new Date(value.createdAt)},${join(fields.map(([, field]) => field))})`);
    else {
      const count = await this.tx.$executeRaw(sql`UPDATE ${tables[kind]} SET ${join(fields.map(([column, field]) => sql`${column}=${field}`))}
        WHERE tenant_id=${this.tenantId} AND enterprise_id=${value.enterpriseId} AND id=${value.id} AND revision=${expectedRevision}`);
      if (count !== 1) throw new MultimodalError("revision_conflict", "报表记录已变化");
    }
  }
  periods(enterpriseId: string, query: PeriodListQuery) {
    const filters = sql`
      ${query.state ? sql`AND "state" = ${query.state}` : empty}
      ${query.supplementStatus === "pending" ? sql`AND "body"->'supplement'->'reply' = 'null'::jsonb` : empty}
      ${query.supplementStatus === "replied" ? sql`AND jsonb_typeof("body"->'supplement'->'reply') = 'object'` : empty}
      ${query.replacesId ? sql`AND "replaces_id" = ${query.replacesId}` : empty}
      ${query.periodFrom ? sql`AND "until_at" > ${new Date(query.periodFrom)}` : empty}
      ${query.periodUntil ? sql`AND "from_at" < ${new Date(query.periodUntil)}` : empty}
      ${query.revision ? sql`AND "revision" = ${query.revision}` : empty}
      ${query.currency ? sql`AND "body"->>'currency' = ${query.currency}` : empty}
      ${query.sourceReference ? sql`AND EXISTS (
        SELECT 1 FROM jsonb_array_elements("body"->'items') AS line
        WHERE strpos(lower(line->>'sourceReference'), lower(${query.sourceReference})) > 0
      )` : empty}`;
    return this.page("period", PeriodDataSchema, enterpriseId, query, filters);
  }
  async period(enterpriseId: string, id: string) { return (await this.list("period", PeriodDataSchema, enterpriseId, sql`id=${id}`))[0]; }
  confirmedPeriods(enterpriseId: string) { return this.list("period", PeriodDataSchema, enterpriseId, sql`state='confirmed'`); }
  // 已核准但尚未入账的费用不会出现在分摊流水。仅取原版本定位，按截止时点比对，金额仍由原仓储核算。
  async periodSources(enterpriseId: string, query: ReportQuery, businessIds: string[]) {
    const cutoff = multimodalInstant(new Date(query.cutoff));
    const rows = await this.tx.$queryRaw<Array<{ businessId: string; kind: string; id: string; revision: string }>>(sql`
      WITH "changes" ("businessId", "kind", "id", "revision", "occurred") AS (
        SELECT "item" #>> '{business,id}', 'cost', "id", "version", ("body" #>> '{fields,occurredAt}')::timestamptz
        FROM "multimodal_direct_cost_bases", jsonb_array_elements("body" #> '{fields,items}') AS "item"
        WHERE "tenant_id"=${this.tenantId} AND "enterprise_id"=${enterpriseId} AND "confirmed_at"<=${new Date(query.cutoff)}
        UNION ALL
        SELECT "business_id", 'additional', "id", "version", ("body" #>> '{details,occurredAt}')::timestamptz
        FROM "multimodal_additional_charge_bases"
        WHERE "tenant_id"=${this.tenantId} AND "enterprise_id"=${enterpriseId} AND "confirmed_at"<=${new Date(query.cutoff)}
        UNION ALL
        SELECT "c"."order_id", 'commission', "v"."id", "v"."revision", ("v"."body" #>> '{value,updatedAt}')::timestamptz
        FROM "multimodal_plan_records" AS "c" JOIN "multimodal_plan_versions" AS "v" USING ("tenant_id", "id", "kind")
        WHERE "c"."tenant_id"=${this.tenantId} AND "c"."enterprise_id"=${enterpriseId} AND "c"."kind"='commission'
          AND "v"."body" #>> '{value,arrangement}'='delegated' AND ("v"."body" #>> '{value,updatedAt}')::timestamptz<=${cutoff}
        UNION ALL
        SELECT "c"."order_id", 'claim', "v"."id", "v"."revision", ("v"."body" #>> '{value,updatedAt}')::timestamptz
        FROM "multimodal_exception_records" AS "c" JOIN "multimodal_exception_versions" AS "v" USING ("tenant_id", "id", "kind")
        WHERE "c"."tenant_id"=${this.tenantId} AND "c"."enterprise_id"=${enterpriseId} AND "c"."kind"='claim'
          AND ("v"."body" #>> '{value,updatedAt}')::timestamptz<=${cutoff}
        UNION ALL
        SELECT "c"."business_id", 'review', "e"."statement_id", "e"."revision", ("e"."body" #>> '{record,updatedAt}')::timestamptz
        FROM "multimodal_statement_review_events" AS "e" JOIN "multimodal_statement_review_items" AS "i" USING ("tenant_id", "enterprise_id", "statement_id")
        JOIN "multimodal_charges" AS "c" ON "c"."tenant_id"="i"."tenant_id" AND "c"."enterprise_id"="i"."enterprise_id" AND "c"."id"="i"."charge_id"
        WHERE "e"."tenant_id"=${this.tenantId} AND "e"."enterprise_id"=${enterpriseId} AND ("e"."body" #>> '{record,updatedAt}')::timestamptz<=${cutoff}
      ), "scope" AS (
        SELECT jsonb_array_elements_text(CAST(${JSON.stringify(businessIds)} AS JSONB)) AS "businessId"
        UNION SELECT "businessId" FROM "changes" WHERE "occurred">=${multimodalInstant(new Date(query.from))} AND "occurred"<${multimodalInstant(new Date(query.until))}
      )
      SELECT "businessId", "kind", "id", MAX("revision")::text AS "revision" FROM "changes" JOIN "scope" USING ("businessId")
      GROUP BY "businessId", "kind", "id" ORDER BY "businessId", "kind", "id"`);
    return { businessIds: [...new Set([...businessIds, ...rows.map(row => row.businessId)])].sort(), fingerprint: requestFingerprint(rows) };
  }
  async savePeriod(value: PeriodData, expectedRevision: number) {
    PeriodDataSchema.parse(value);
    if (!expectedRevision && value.state !== "draft") throw new MultimodalError("state_conflict", "期间资料须先准备为草稿");
    if (expectedRevision) {
      const previous = await this.period(value.enterpriseId, value.id);
      if (!previous || previous.revision !== expectedRevision) throw new MultimodalError("revision_conflict", "原期间资料修订已变化");
      if (previous.state !== "draft") throw new MultimodalError("state_conflict", "已确认期间资料不可覆盖");
      if (value.state === "confirmed") {
        if (previous.supplement?.reply === null || JSON.stringify(previous.supplement) !== JSON.stringify(value.supplement))
          throw new MultimodalError("state_conflict", "确认须沿用已补正的原稿及退补依据");
        const content = (record: PeriodData) => JSON.stringify([record.from, record.until, record.timeZone, record.currency, record.accountingBasis, record.coverage, record.items, record.replacesId]);
        if (content(previous) !== content(value)) throw new MultimodalError("state_conflict", "确认时不能改写原期间金额与来源");
      }
    }
    await this.save("period", value, expectedRevision, [[sql`state`, value.state], [sql`from_at`, new Date(value.from)], [sql`until_at`, new Date(value.until)], [sql`replaces_id`, value.replacesId]]);
  }
  reports(enterpriseId: string, query: ReportingQuery) { return this.page("report", ReportSnapshotSchema, enterpriseId, query); }
  async report(enterpriseId: string, id: string) { return (await this.list("report", ReportSnapshotSchema, enterpriseId, sql`id=${id}`))[0]; }
  appendReport(value: ReportSnapshot) {
    ReportSnapshotSchema.parse(value); return this.save("report", value, 0, [[sql`kind`, value.kind], [sql`cutoff_at`, new Date(value.query.cutoff)]]);
  }
  notes(enterpriseId: string, reference: ReportReference) {
    return this.list("note", SupervisionNoteSchema, enterpriseId, sql`reference_kind=${reference.kind} AND reference_id=${reference.id}`);
  }
  appendNote(value: SupervisionNote) {
    SupervisionNoteSchema.parse(value); return this.save("note", value, 0, [[sql`reference_kind`, value.reference.kind], [sql`reference_id`, value.reference.id], [sql`previous_id`, value.previousId]]);
  }
  supervisionCases(enterpriseId: string, query: ReportingQuery) { return this.page("supervision", SupervisionCaseSchema, enterpriseId, query); }
  /** 监管工作台按当前授权企业集合取原件。先查非空批次，再由领域服务核每条引用并分页。 */
  async supervisionBatch(enterpriseIds: readonly string[], offset: number, window: Pick<ReportingQuery, "from" | "until"> = {}) {
    if (!enterpriseIds.length) return [];
    const rows = await this.tx.$queryRaw<(Row & { enterpriseId: string; state: string; issuedAt: Date })[]>(sql`
      SELECT "id", "enterprise_id" AS "enterpriseId", "state", "revision", "body", "created_at" AS "issuedAt"
      FROM "multimodal_supervision_cases"
      WHERE "tenant_id"=${this.tenantId} AND "enterprise_id" IN (${join([...enterpriseIds])})
        ${window.from ? sql`AND "created_at" >= ${new Date(window.from)}` : empty}
        ${window.until ? sql`AND "created_at" < ${new Date(window.until)}` : empty}
      ORDER BY "updated_at" DESC, "enterprise_id", "id" LIMIT 100 OFFSET ${offset}`);
    return rows.map(row => {
      const value = this.decode(SupervisionCaseSchema, row, row.enterpriseId);
      if (value.state !== row.state || value.reference.enterpriseId !== row.enterpriseId || Date.parse(value.createdAt) !== row.issuedAt.getTime())
        throw new MultimodalError("state_conflict", "监管事项与原企业、签发时间或状态不一致");
      return value;
    });
  }
  /** 只查本页获权事项的往返索引。正文、经办人、内审与附件均留在原办理入口。 */
  async supervisionSteps(records: readonly Pick<SupervisionCase, "enterpriseId" | "id">[]): Promise<SupervisionStepIndex[]> {
    if (!records.length) return [];
    const keys = records.map(record => sql`(${record.enterpriseId}, ${record.id})`);
    const rows = await this.tx.$queryRaw<Array<{ enterpriseId: string; caseId: string; revision: bigint; kind: string; createdAt: Date; step: unknown }>>(sql`
      SELECT "enterprise_id" AS "enterpriseId", "case_id" AS "caseId", "case_revision" AS "revision", "kind", "created_at" AS "createdAt",
        jsonb_build_object('tenantId', "body" -> 'tenantId', 'enterpriseId', "body" -> 'enterpriseId', 'caseId', "body" -> 'caseId',
          'caseRevision', "body" -> 'caseRevision', 'kind', "body" -> 'kind', 'actorKind', "body" -> 'actorKind', 'createdAt', "body" -> 'createdAt') AS "step"
      FROM "multimodal_supervision_case_events"
      WHERE "tenant_id" = ${this.tenantId} AND ("enterprise_id", "case_id") IN (${join(keys)})
      ORDER BY "enterprise_id", "case_id", "case_revision"`);
    const schema = SupervisionCaseEventSchema.pick({ tenantId: true, enterpriseId: true, caseId: true, caseRevision: true,
      kind: true, actorKind: true, createdAt: true });
    return rows.map(row => {
      const step = schema.parse(row.step);
      if (step.tenantId !== this.tenantId || step.enterpriseId !== row.enterpriseId || step.caseId !== row.caseId
        || step.caseRevision !== Number(row.revision) || step.kind !== row.kind || Date.parse(step.createdAt) !== row.createdAt.getTime())
        throw new MultimodalError("state_conflict", "监管往返索引与原办理记录不符");
      return step;
    });
  }
  async supervisionCase(enterpriseId: string, id: string) { return (await this.list("supervision", SupervisionCaseSchema, enterpriseId, sql`id=${id}`))[0]; }
  /** 每次往返只取首次进入对方站内收件箱的时间。个人清空保留已送达的事实，不提供名单或已读状态。 */
  async caseInboxTimes(record: SupervisionCase, steps: readonly SupervisionCaseEvent[]) {
    const rows = await this.tx.$queryRaw<Array<{ operationId: string; actor: string; body: unknown }>>(sql`
      SELECT "operation_id" AS "operationId", "actor_id" AS "actor", "reporting_result" -> 'value' AS "body"
      FROM "multimodal_operations"
      WHERE "tenant_id"=${this.tenantId} AND "enterprise_id"=${record.enterpriseId}
        AND "reporting_result" ->> 'kind'='supervision_case' AND "reporting_result" #>> '{value,id}'=${record.id}`);
    const revisionByEvent = new Map<string, number>();
    const revisions = new Set<number>();
    for (const row of rows) {
      const saved = SupervisionCaseSchema.parse(row.body), step = steps[saved.revision - 1];
      const event = supervisionEvent(row.operationId, saved);
      if (!step || saved.tenantId !== this.tenantId || saved.enterpriseId !== record.enterpriseId || saved.id !== record.id
        || saved.updatedBy !== row.actor || step.updatedBy !== row.actor || step.caseRevision !== saved.revision
        || saved.sourceVersion !== record.sourceVersion || requestFingerprint(saved.reference) !== requestFingerprint(record.reference)
        || event.type !== "supervision_" + step.kind || revisions.has(saved.revision))
        throw new MultimodalError("state_conflict", "监管往返收据与原要求、办理人或版本不符");
      revisions.add(saved.revision);
      revisionByEvent.set(communicationEventId(event), saved.revision);
    }
    const times = new Map<number, string>();
    if (!revisionByEvent.size) return times;
    const deliveries = await this.tx.$queryRaw<Array<{ eventId: string; firstAt: Date }>>(sql`
      SELECT "event_id" AS "eventId", MIN("received_at") AS "firstAt" FROM "multimodal_message_recipients"
      WHERE "tenant_id"=${this.tenantId} AND "audience"='operator' AND "event_id" IN (${join([...revisionByEvent.keys()])})
      GROUP BY "event_id"`);
    for (const row of deliveries) {
      const revision = revisionByEvent.get(row.eventId);
      if (!revision) throw new MultimodalError("state_conflict", "站内收件记录缺少对应的监管往返");
      times.set(revision, row.firstAt.toISOString());
    }
    return times;
  }
  async reminders(enterpriseId: string, caseId: string) {
    const rows = await this.tx.$queryRaw<Array<{ actor: string; body: unknown }>>(sql`
      SELECT "actor_id" AS "actor", "reporting_result" -> 'value' AS "body"
      FROM "multimodal_operations"
      WHERE "tenant_id"=${this.tenantId} AND "enterprise_id"=${enterpriseId}
        AND "reporting_result" ->> 'kind'='supervision_reminder'
        AND "reporting_result" #>> '{value,caseId}'=${caseId}
      ORDER BY ("reporting_result" #>> '{value,caseRevision}')::bigint, ("reporting_result" #>> '{value,revision}')::bigint`);
    return rows.map(row => {
      const value = SupervisionReminder.parse(row.body);
      if (value.tenantId !== this.tenantId || value.enterpriseId !== enterpriseId || value.caseId !== caseId || value.updatedBy !== row.actor)
        throw new MultimodalError("state_conflict", "催办收据与原事项或办理人不符");
      return value;
    });
  }
  async replyAssignments(enterpriseId: string, caseIds: readonly string[]) {
    if (!caseIds.length) return [];
    // 原租户锁串行化认领与报送。每轮从企业原操作中定位最新一版，列表不取草稿、内审或附件。
    const rows = await this.tx.$queryRaw<Array<{ assignment: unknown }>>(sql`
      WITH work AS (
        SELECT "operation_id", "reporting_result" -> 'value' AS "result"
        FROM "multimodal_operations"
        WHERE "tenant_id"=${this.tenantId} AND "enterprise_id"=${enterpriseId}
          AND "reporting_result" ->> 'kind'='supervision_reply_work'
          AND "reporting_result" #>> '{value,caseId}' IN (${join([...caseIds])})
      ), ranked AS (
        SELECT "operation_id", "result", rank() OVER (PARTITION BY "result" ->> 'caseId'
          ORDER BY ("result" ->> 'caseRevision')::bigint DESC, ("result" ->> 'revision')::bigint DESC) AS "position"
        FROM work
      )
      SELECT jsonb_build_object('operationId', "operation_id", 'id', "result" -> 'id', 'tenantId', "result" -> 'tenantId',
        'enterpriseId', "result" -> 'enterpriseId', 'caseId', "result" -> 'caseId', 'caseRevision', "result" -> 'caseRevision',
        'revision', "result" -> 'revision', 'assigneeId', "result" -> 'assigneeId', 'assigneeName', "result" -> 'assigneeName',
        'updatedBy', "result" -> 'updatedBy') AS "assignment"
      FROM ranked WHERE "position" = 1`);
    const assignments = rows.map(row => ReplyWorkIndex.parse(row.assignment));
    if (new Set(assignments.map(item => item.caseId)).size !== assignments.length
      || assignments.some(item => item.tenantId !== this.tenantId || item.enterpriseId !== enterpriseId || !caseIds.includes(item.caseId)))
      throw new MultimodalError("state_conflict", "企业说明经办记录重复或归属不符");
    return assignments;
  }
  caseEvents(enterpriseId: string, caseId: string) { return this.list("event", SupervisionCaseEventSchema, enterpriseId, sql`case_id=${caseId}`).then(values => values.sort((left, right) => left.caseRevision - right.caseRevision)); }
  async saveCase(value: SupervisionCase, event: SupervisionCaseEvent, expectedRevision: number) {
    SupervisionCaseSchema.parse(value); SupervisionCaseEventSchema.parse(event);
    if (event.caseId !== value.id || event.caseRevision !== value.revision || event.tenantId !== value.tenantId || event.enterpriseId !== value.enterpriseId
      || event.revision !== 1) throw new MultimodalError("state_conflict", "监管事件与原事项不符");
    const previous = expectedRevision ? await this.supervisionCase(value.enterpriseId, value.id) : undefined;
    if (expectedRevision && (!previous || previous.revision !== expectedRevision)) throw new MultimodalError("revision_conflict", "监管事项已变化");
    const expected = event.kind === "requested" ? [undefined, "awaiting_reply", "government"] : event.kind === "replied" ? ["awaiting_reply", "awaiting_review", "enterprise"]
      : event.kind === "closed" ? ["awaiting_review", "closed", "government"] : ["awaiting_review", "awaiting_reply", "government"];
    if (previous?.state !== expected[0] || value.state !== expected[1] || event.actorKind !== expected[2]) throw new MultimodalError("state_conflict", "监管事项阶段不符");
    if (previous && JSON.stringify([previous.reference, previous.sourceVersion, previous.question, previous.evidence]) !== JSON.stringify([value.reference, value.sourceVersion, value.question, value.evidence]))
      throw new MultimodalError("state_conflict", "原监管说明要求不可覆盖");
    await this.save("supervision", value, expectedRevision, [[sql`state`, value.state], [sql`reference_kind`, value.reference.kind], [sql`reference_id`, value.reference.id]]);
    await this.save("event", event, 0, [[sql`case_id`, event.caseId], [sql`case_revision`, event.caseRevision], [sql`kind`, event.kind]]);
  }
  performancePolicies(enterpriseId: string) { return this.list("policy", PerformancePolicySchema, enterpriseId, sql`TRUE`); }
  appendPerformancePolicy(value: PerformancePolicy) {
    PerformancePolicySchema.parse(value); return this.save("policy", value, 0, [[sql`effective_at`, new Date(value.effectiveAt)], [sql`replaces_id`, value.replacesId], [sql`predecessor_key`, value.replacesId ?? "root"]]);
  }
  performanceReviews(enterpriseId: string, query: ReportingQuery) { return this.page("review", PerformanceReviewSchema, enterpriseId, query); }
  async performanceReview(enterpriseId: string, id: string) { return (await this.list("review", PerformanceReviewSchema, enterpriseId, sql`id=${id}`))[0]; }
  appendPerformanceReview(value: PerformanceReview) {
    PerformanceReviewSchema.parse(value);
    const decisionKey = createHash("sha256").update(JSON.stringify(value.replacesId ? ["replacement", value.replacesId] : ["first", value.reportId, value.subjectKind, value.subjectId, value.action])).digest("hex");
    return this.save("review", value, 0, [[sql`report_id`, value.reportId], [sql`subject_kind`, value.subjectKind], [sql`subject_id`, value.subjectId],
      [sql`action`, value.action], [sql`replaces_id`, value.replacesId], [sql`decision_key`, decisionKey]]);
  }
}
