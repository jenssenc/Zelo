/** 报表仓储只持久期间补充、不可变报告与监管意见；业务明细仍读原费用、票据和运输仓储。 */
import { createHash } from "node:crypto";
import { empty, join, type Sql } from "@prisma/client/runtime/library";
import { multimodalSql as sql } from "../postgres-sql";
import type { z } from "zod";
import { MultimodalError } from "../contracts";
import type { MultimodalSqlTransaction } from "../postgres";
import { PerformancePolicySchema, PerformanceReviewSchema, PeriodDataSchema, ReportSnapshotSchema, SupervisionCaseEventSchema, SupervisionCaseSchema, SupervisionNoteSchema,
  type PerformancePolicy, type PerformanceReview, type PeriodData, type ReportReference, type ReportSnapshot, type ReportingQuery, type SupervisionCase, type SupervisionCaseEvent, type SupervisionNote } from "./contracts";
import type { ReportingRepository } from "./ports";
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
  private async page<Result extends Value>(kind: Kind, schema: z.ZodType<Result, z.ZodTypeDef, unknown>, enterpriseId: string, query: ReportingQuery) {
    const rows = await this.tx.$queryRaw<Array<Row & { total: number | bigint }>>(sql`WITH visible AS (SELECT * FROM ${tables[kind]}
      WHERE tenant_id=${this.tenantId} AND enterprise_id=${enterpriseId}
      ${query.from ? sql`AND created_at>=${new Date(query.from)}` : empty} ${query.until ? sql`AND created_at<${new Date(query.until)}` : empty})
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
  periods(enterpriseId: string, query: ReportingQuery) { return this.page("period", PeriodDataSchema, enterpriseId, query); }
  async period(enterpriseId: string, id: string) { return (await this.list("period", PeriodDataSchema, enterpriseId, sql`id=${id}`))[0]; }
  confirmedPeriods(enterpriseId: string) { return this.list("period", PeriodDataSchema, enterpriseId, sql`state='confirmed'`); }
  async savePeriod(value: PeriodData, expectedRevision: number) {
    PeriodDataSchema.parse(value);
    if (!expectedRevision && value.state !== "draft") throw new MultimodalError("state_conflict", "期间资料须先准备为草稿");
    if (expectedRevision) {
      const previous = await this.period(value.enterpriseId, value.id);
      if (!previous || previous.revision !== expectedRevision) throw new MultimodalError("revision_conflict", "原期间资料修订已变化");
      if (previous.state !== "draft") throw new MultimodalError("state_conflict", "已确认期间资料不可覆盖");
      if (value.state === "confirmed") {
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
  async supervisionBatch(enterpriseIds: readonly string[], offset: number) {
    if (!enterpriseIds.length) return [];
    const rows = await this.tx.$queryRaw<(Row & { enterpriseId: string; state: string })[]>(sql`
      SELECT id,enterprise_id AS "enterpriseId",state,revision,body FROM "multimodal_supervision_cases"
      WHERE tenant_id=${this.tenantId} AND enterprise_id IN (${join([...enterpriseIds])})
      ORDER BY updated_at DESC,enterprise_id,id LIMIT 100 OFFSET ${offset}`);
    return rows.map(row => {
      const value = this.decode(SupervisionCaseSchema, row, row.enterpriseId);
      if (value.state !== row.state || value.reference.enterpriseId !== row.enterpriseId)
        throw new MultimodalError("state_conflict", "监管事项与原企业或状态不一致");
      return value;
    });
  }
  async supervisionCase(enterpriseId: string, id: string) { return (await this.list("supervision", SupervisionCaseSchema, enterpriseId, sql`id=${id}`))[0]; }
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
