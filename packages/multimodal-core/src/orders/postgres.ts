/** 需求、询价、合同版本和唯一份额成交的原仓储；业务历史与原收据分开，全域操作号索引与收据同事务。 */
import { empty, join, type Sql } from "@prisma/client/runtime/library";
import { isMultimodalUniqueViolation as duplicate } from "../postgres-errors";
import { multimodalSql as sql } from "../postgres-sql";
import { EnterpriseSchema, MultimodalError, type Enterprise } from "../contracts";
import type { MultimodalSqlTransaction } from "../postgres";
import { assertLegacyMultimodalOperation, hasIndependentMultimodalOperation, saveMultimodalOperationIndex } from "../operation-index";
import { OrderDocumentSchema, OrdersReceiptSchema, type OrderDocument, type OrderRecordKind, type OrderRecordOf } from "./contracts";
import type { OrderPageQuery, OrdersReadScope, OrdersRepository, ProjectPageQuery, StoredOrdersReceipt } from "./ports";
import { OrderProjectsPostgres } from "./project-postgres";
import type { TransportProject } from "./project-contracts";

type Indexed = { id: string; kind: OrderRecordKind; revision: bigint | number; enterpriseId: string | null; requesterUserId: string; body: unknown };
export interface OrdersOperationRow { actorId: string; fingerprint: string; enterpriseId: string | null; result: unknown; ordersResult: unknown }
const columns = sql`c.id,c.kind,c.revision,c.enterprise_id AS "enterpriseId",c.requester_user_id AS "requesterUserId",v.body`;
export function decodeOrdersReceipt(tenantId: string, operationId: string, row: OrdersOperationRow): StoredOrdersReceipt | undefined {
  if (row.ordersResult === null) return undefined;
  const receipt = OrdersReceiptSchema.parse(row.ordersResult);
  if (receipt.tenantId !== tenantId || receipt.operationId !== operationId || receipt.enterpriseId !== row.enterpriseId || !row.actorId || !/^[a-f0-9]{64}$/.test(row.fingerprint)) throw new Error("订单原收据与索引不符");
  if (row.enterpriseId === null) {
    if (row.result !== null || !["demand", "share", "template"].includes(receipt.records[0].kind)) throw new Error("公共需求原收据不能冒用企业或缺少需求依据");
  } else {
    const enterprise = EnterpriseSchema.parse(row.result);
    if (enterprise.tenantId !== tenantId || enterprise.id !== row.enterpriseId) throw new Error("订单原收据企业归属不符");
  }
  return { ...receipt, actorId: row.actorId, fingerprint: row.fingerprint };
}
export class PostgresOrdersRepository implements OrdersRepository {
  private projects() { return new OrderProjectsPostgres(this.tx, this.tenantId, this.writable); }
  project(id: string) { return this.projects().get(id); }
  projectVersion(id: string, revision: number) { return this.projects().version(id, revision); }
  projectForSource(id: string) { return this.projects().forSource(id); }
  projectPage(enterpriseId: string, query: ProjectPageQuery, at: Date) { return this.projects().page(enterpriseId, query, at); }
  lockProject(id: string) { return this.projects().lock(id); }
  saveProject(value: TransportProject, revision: number) { return this.projects().save(value, revision); }
  projectShares(id: string) { return this.related("share", sql`COALESCE((v.body #>> '{value,projectScope,projectId}'), jsonb_typeof((v.body #> '{value,projectScope,projectId}')))=${id}`); }
  projectOrders(id: string) { return this.related("order", sql`COALESCE((v.body #>> '{value,projectScope,projectId}'), jsonb_typeof((v.body #> '{value,projectScope,projectId}')))=${id}`); }
  constructor(private readonly tx: MultimodalSqlTransaction, private readonly tenantId: string, private readonly writable: boolean,
    private readonly original: { enterprise(id: string): Promise<Enterprise | undefined>; audit(receipt: StoredOrdersReceipt): Promise<void> }) {}
  private write(tenantId = this.tenantId) { if (!this.writable || tenantId !== this.tenantId) throw new MultimodalError("denied", "当前事务不能修改该需求或订单"); }
  private decode(row: Indexed): OrderDocument {
    const document = OrderDocumentSchema.parse(row.body), value = document.value;
    if (document.kind !== row.kind || value.tenantId !== this.tenantId || value.id !== row.id || value.revision !== Number(row.revision)
      || ("enterpriseId" in value ? value.enterpriseId : null) !== row.enterpriseId
      || ("requesterUserId" in value ? value.requesterUserId : "customerUserId" in value ? value.customerUserId : row.requesterUserId) !== row.requesterUserId) throw new Error("订单对象与原版本索引不符");
    return document;
  }
  async get<Kind extends OrderRecordKind>(kind: Kind, id: string): Promise<OrderRecordOf<Kind> | undefined> {
    const rows = await this.tx.$queryRaw<Indexed[]>(sql`SELECT ${columns} FROM "multimodal_order_records" c JOIN "multimodal_order_versions" v
      ON v.tenant_id=c.tenant_id AND v.id=c.id AND v.revision=c.revision WHERE c.tenant_id=${this.tenantId} AND c.id=${id} AND c.kind=${kind}`);
    return rows[0] ? this.decode(rows[0]).value as OrderRecordOf<Kind> : undefined;
  }
  async version<Kind extends OrderRecordKind>(kind: Kind, id: string, revision: number): Promise<OrderRecordOf<Kind> | undefined> {
    const rows = await this.tx.$queryRaw<Indexed[]>(sql`SELECT c.id,c.kind,v.revision,c.enterprise_id AS "enterpriseId",c.requester_user_id AS "requesterUserId",v.body
      FROM "multimodal_order_records" c JOIN "multimodal_order_versions" v ON v.tenant_id=c.tenant_id AND v.id=c.id AND v.kind=c.kind
      WHERE c.tenant_id=${this.tenantId} AND c.id=${id} AND c.kind=${kind} AND v.revision=${revision}`);
    return rows[0] ? this.decode(rows[0]).value as OrderRecordOf<Kind> : undefined;
  }
  async page(query: OrderPageQuery, scope: OrdersReadScope) {
    const visibility = scope.kind === "customer" ? sql`c.requester_user_id=${scope.userId} AND c.kind<>'inquiry'
      AND (c.kind<>'quote' OR c.state IN ('approved','accepted','expired','superseded') AND jsonb_typeof((v.body #> '{value,releasedAt}'))='string')
      AND (c.enterprise_id IS NULL OR EXISTS (SELECT 1 FROM "multimodal_customer_members" member JOIN "multimodal_parties" party
        ON party.tenant_id=member.tenant_id AND party.enterprise_id=member.enterprise_id AND party.id=member.party_id
        WHERE member.tenant_id=c.tenant_id AND member.enterprise_id=c.enterprise_id AND member.party_id=c.customer_id
          AND member.user_id=${scope.userId} AND (member.body #> '{active}') = 'true'::jsonb AND party.kind='customer' AND party.state<>'deleted'))`
      : scope.kind === "pool" ? sql`c.kind='demand' AND c.state IN ('submitted','assigned','partially_accepted')`
        : sql`(c.enterprise_id=${scope.enterpriseId} OR c.kind IN ('demand','share') AND EXISTS (SELECT 1 FROM "multimodal_order_records" invitation
          WHERE invitation.tenant_id=c.tenant_id AND invitation.kind='inquiry' AND invitation.enterprise_id=${scope.enterpriseId}
            AND invitation.demand_id=CASE WHEN c.kind='demand' THEN c.id ELSE c.demand_id END AND (c.kind='demand' OR invitation.share_id=c.id)))`;
    const rows = await this.tx.$queryRaw<Array<Indexed & { total: number | bigint }>>(sql`WITH visible AS (SELECT ${columns},c.updated_at AS "updatedAt"
      FROM "multimodal_order_records" c JOIN "multimodal_order_versions" v ON v.tenant_id=c.tenant_id AND v.id=c.id AND v.revision=c.revision
      WHERE c.tenant_id=${this.tenantId} AND c.kind=${query.kind} AND ${visibility}
        ${query.recordId ? sql`AND c."id" = ${query.recordId}` : empty}
        ${query.from ? sql`AND c."updated_at" >= ${new Date(query.from)}` : empty}
        ${query.until ? sql`AND c."updated_at" < ${new Date(query.until)}` : empty}
        ${query.search ? sql`AND strpos(v."body" #>> '{value,internalNumber}', ${query.search}) > 0` : empty}
        ${query.projectId ? sql`AND v."body" #>> '{value,projectScope,projectId}' = ${query.projectId}` : empty}
        ${query.mode ? sql`AND v."body" #>> '{value,projectScope,mode}' = ${query.mode}` : empty}
        ${query.customerId ? sql`AND c."customer_id" = ${query.customerId}` : empty}
        ${query.region ? sql`AND (v."body" #>> '{value,payload,origin,region}' = ${query.region}
          OR v."body" #>> '{value,payload,destination,region}' = ${query.region})` : empty}
        ${query.enterpriseId ? sql`AND c.enterprise_id=${query.enterpriseId}` : empty} ${query.demandId ? sql`AND c.demand_id=${query.demandId}` : empty}
        ${query.shareId ? sql`AND c.share_id=${query.shareId}` : empty} ${query.orderId ? sql`AND c.order_id=${query.orderId}` : empty}
        ${query.recurringTemplateId ? sql`AND c.template_id=${query.recurringTemplateId}` : empty}
        ${query.state ? sql`AND c.state=${query.state}` : empty})
      SELECT page.*,totals.total FROM (SELECT COUNT(*)::int AS total FROM visible) totals LEFT JOIN
        (SELECT * FROM visible ORDER BY "updatedAt" DESC NULLS LAST,id DESC LIMIT ${query.limit} OFFSET ${query.offset}) page ON TRUE ORDER BY page."updatedAt" DESC NULLS LAST,page.id DESC`);
    if (!rows.length) throw new Error("订单分页缺少总数观察");
    return { rows: rows.filter(row => row.id).map(row => this.decode(row)), total: Number(rows[0].total) };
  }
  private async related<Kind extends OrderRecordKind>(kind: Kind, filter: Sql): Promise<OrderRecordOf<Kind>[]> {
    const rows = await this.tx.$queryRaw<Indexed[]>(sql`SELECT ${columns} FROM "multimodal_order_records" c JOIN "multimodal_order_versions" v
      ON v.tenant_id=c.tenant_id AND v.id=c.id AND v.revision=c.revision WHERE c.tenant_id=${this.tenantId} AND c.kind=${kind} AND ${filter} ORDER BY c.id`);
    return rows.map(row => this.decode(row).value as OrderRecordOf<Kind>);
  }
  async inquirySources(rows: readonly OrderRecordOf<"inquiry">[]) {
    if (!rows.length) return { shares: [], demands: [], projects: [] };
    if (rows.length > 100 || rows.some(row => row.tenantId !== this.tenantId || row.enterpriseId !== rows[0].enterpriseId || row.state !== "invited"))
      throw new MultimodalError("denied", "只可读取本企业当前页的有效询价");
    const shares = await this.related("share", sql`c.id IN (${join([...new Set(rows.map(row => row.shareId))])})`);
    const demands = await this.related("demand", sql`c.id IN (${join([...new Set(rows.map(row => row.demandId))])})`);
    const ids = shares.flatMap(row => row.state === "open" && row.projectScope ? [row.projectScope.projectId] : []);
    return { shares, demands, projects: await this.projects().forInquiries([...new Set(ids)]) };
  }
  shares(demandId: string) { return this.related("share", sql`c.demand_id=${demandId}`); }
  demandInquiries(demandId: string) { return this.related("inquiry", sql`c.demand_id=${demandId}`); }
  inquiries(shareId: string) { return this.related("inquiry", sql`c.share_id=${shareId}`); }
  deliveries(orderId: string) { return this.related("delivery", sql`c.order_id=${orderId}`); }
  recurringBatches(templateId: string) { return this.related("demand", sql`c.template_id=${templateId}`); }
  async latestQuote(inquiryId: string) {
    const quotes = await this.related("quote", sql`c.quote_inquiry_id=${inquiryId}`);
    return quotes.sort((left, right) => right.version - left.version)[0];
  }
  async publishedQuote(inquiryId: string) {
    const rows = await this.related("quote", sql`c.quote_inquiry_id=${inquiryId} AND c.state='approved'`);
    if (rows.length > 1 || rows.some(quote => quote.inquiryId !== inquiryId || quote.state !== "approved" || !quote.releasedAt))
      throw new MultimodalError("state_conflict", "当前正式报价版本不一致，请核对原发送记录");
    return rows[0];
  }
  async previousPublishedQuote(inquiryId: string, version: number) {
    const rows = await this.tx.$queryRaw<Indexed[]>(sql`SELECT ${columns} FROM "multimodal_order_records" c JOIN "multimodal_order_versions" v
      ON v.tenant_id=c.tenant_id AND v.id=c.id AND v.revision=c.revision
      WHERE c.tenant_id=${this.tenantId} AND c.kind='quote' AND c.quote_inquiry_id=${inquiryId} AND c.quote_version<${version}
        AND c.state IN ('approved','accepted','expired','superseded') AND jsonb_typeof((v.body #> '{value,releasedAt}'))='string'
      ORDER BY c.quote_version DESC LIMIT 1`);
    if (!rows[0]) return undefined;
    const document = this.decode(rows[0]);
    if (document.kind !== "quote" || document.value.inquiryId !== inquiryId || document.value.version >= version || !document.value.releasedAt
      || !["approved", "accepted", "expired", "superseded"].includes(document.value.state))
      throw new MultimodalError("state_conflict", "上一正式报价与版本索引不一致");
    return document.value;
  }
  async orderForShare(enterpriseId: string, shareId: string) { return (await this.related("order", sql`c.enterprise_id=${enterpriseId} AND c.share_id=${shareId}`))[0]; }
  async acceptedOrder(shareId: string) { return (await this.related("order", sql`c.accepted_share_id=${shareId}`))[0]; }
  async lockShare(id: string) {
    this.write();
    const rows = await this.tx.$queryRaw<Array<{ id: string }>>(sql`SELECT id FROM "multimodal_order_records"
      WHERE tenant_id=${this.tenantId} AND kind='share' AND id=${id} FOR UPDATE`);
    if (rows.length !== 1) throw new MultimodalError("not_found", "需求份额不存在");
  }
  async save(document: OrderDocument, expectedRevision: number) {
    OrderDocumentSchema.parse(document); const { kind, value } = document; this.write(value.tenantId);
    if (value.revision !== expectedRevision + 1) throw new Error("订单修订必须连续");
    const enterpriseId = "enterpriseId" in value ? value.enterpriseId : null;
    const demandId = "demandId" in value ? value.demandId : kind === "demand" ? value.id : null;
    const demand = demandId ? kind === "demand" ? document.value as OrderRecordOf<"demand"> : await this.get("demand", demandId) : undefined;
    const orderId = "orderId" in value ? value.orderId : kind === "order" ? value.id : null;
    const order = kind === "delivery" ? await this.get("order", document.value.orderId) : undefined;
    const requester = "requesterUserId" in value ? value.requesterUserId : "customerUserId" in value ? value.customerUserId : demand?.requesterUserId ?? order?.customerUserId;
    if (!requester || demandId && !demand || kind === "delivery" && (!order || order.enterpriseId !== enterpriseId)) throw new Error("订单关系缺少真实来源");
    const shareId = "shareId" in value ? value.shareId : kind === "share" ? value.id : null;
    const acceptedShare = kind === "order" && document.value.acceptedAt !== null ? document.value.shareId : null;
    const customerId = "customerId" in value ? value.customerId : kind === "inquiry" ? document.value.customerPartyId : null;
    const quoteInquiry = kind === "quote" ? document.value.inquiryId : null, quoteVersion = kind === "quote" ? document.value.version : null;
    const templateId = kind === "demand" ? document.value.recurringTemplateId : null, batch = kind === "demand" ? document.value.recurringBatch : null;
    try {
      if (!expectedRevision) await this.tx.$executeRaw(sql`INSERT INTO "multimodal_order_records"
        (tenant_id,id,kind,enterprise_id,requester_user_id,customer_id,demand_id,share_id,order_id,state,revision,updated_at,
          inquiry_key,received_share_id,accepted_share_id,quote_inquiry_id,quote_version,template_id,template_batch)
        VALUES (${this.tenantId},${value.id},${kind},${enterpriseId},${requester},${customerId},${demandId},${shareId},${orderId},${value.state},${value.revision},${new Date(value.updatedAt)},
          ${kind === "inquiry" ? shareId : null},${kind === "order" ? shareId : null},${acceptedShare},${quoteInquiry},${quoteVersion},${templateId},${batch})`);
      else {
        const changed = await this.tx.$executeRaw(sql`UPDATE "multimodal_order_records" SET state=${value.state},revision=${value.revision},updated_at=${new Date(value.updatedAt)},
          customer_id=${customerId},accepted_share_id=${acceptedShare} WHERE tenant_id=${this.tenantId} AND id=${value.id} AND kind=${kind}
          AND enterprise_id IS NOT DISTINCT FROM ${enterpriseId} AND requester_user_id=${requester} AND revision=${expectedRevision}`);
        if (changed !== 1) throw new MultimodalError("revision_conflict", "需求、报价或订单版本已变化");
      }
    } catch (error) { if (duplicate(error)) throw new MultimodalError("state_conflict", "需求份额、询价、报价版本或周期批次已被其他办理占用"); throw error; }
    await this.tx.$executeRaw(sql`INSERT INTO "multimodal_order_versions" (tenant_id,id,revision,kind,body)
      VALUES (${this.tenantId},${value.id},${value.revision},${kind},CAST(${JSON.stringify(document)} AS JSONB))`);
    const targets = [...new Set([demandId, shareId, orderId, templateId, kind === "quote" ? document.value.inquiryId : null,
      kind === "quote" ? document.value.baseQuoteId : null, kind === "order" ? document.value.quoteId : null, kind === "share" ? document.value.parentShareId : null].filter((id): id is string => Boolean(id) && id !== value.id))];
    for (const target of targets) {
      const inserted = await this.tx.$executeRaw(sql`INSERT INTO "multimodal_order_references" (tenant_id,source_id,source_revision,target_id,target_revision)
        SELECT tenant_id,${value.id},${value.revision},id,revision FROM "multimodal_order_records" WHERE tenant_id=${this.tenantId} AND id=${target}`);
      if (inserted !== 1) throw new Error("订单引用缺少原对象版本");
    }
  }
  async operation(operationId: string) {
    const rows = await this.tx.$queryRaw<OrdersOperationRow[]>(sql`SELECT actor_id AS "actorId",fingerprint,enterprise_id AS "enterpriseId",result,orders_result AS "ordersResult"
      FROM "multimodal_operations" WHERE tenant_id=${this.tenantId} AND operation_id=${operationId}`);
    if (!rows.length) return await hasIndependentMultimodalOperation(this.tx, this.tenantId, operationId) ? { status: "other" } as const : { status: "absent" } as const;
    await assertLegacyMultimodalOperation(this.tx, this.tenantId, operationId, rows[0]);
    const receipt = decodeOrdersReceipt(this.tenantId, operationId, rows[0]);
    return receipt ? { status: "recorded", receipt } as const : { status: "other" } as const;
  }
  async demandSubmissions(demandIds: readonly string[]) {
    if (!demandIds.length) return [];
    if (demandIds.length > 100) throw new MultimodalError("state_conflict", "一次仅核对一页原需求发布");
    const rows = await this.tx.$queryRaw<Array<OrdersOperationRow & { operationId: string }>>(sql`SELECT "operation_id" AS "operationId",
      "actor_id" AS "actorId", "fingerprint", "enterprise_id" AS "enterpriseId", "result", "orders_result" AS "ordersResult"
      FROM "multimodal_operations" WHERE "tenant_id"=${this.tenantId} AND "enterprise_id" IS NULL
        AND "orders_result" ->> 'action' = 'submit_demand' AND "orders_result" #>> '{records,0,id}' IN (${join([...demandIds])})
      ORDER BY "operation_id" LIMIT 101`);
    const seen = new Set<string>(), receipts: StoredOrdersReceipt[] = [];
    for (const row of rows) {
      await assertLegacyMultimodalOperation(this.tx, this.tenantId, row.operationId, row);
      const receipt = decodeOrdersReceipt(this.tenantId, row.operationId, row), demand = receipt?.records[0];
      if (!receipt || receipt.action !== "submit_demand" || demand?.kind !== "demand" || !demandIds.includes(demand.id) || seen.has(demand.id))
        throw new MultimodalError("state_conflict", "需求与原提交收据不符或重复");
      seen.add(demand.id);
      receipts.push(receipt);
    }
    return receipts;
  }
  async receiptForRecord(enterpriseId: string, action: "receive_inquiry" | "accept_quote", record: { kind: "order" | "quote"; id: string; revision: number }) {
    const rows = await this.tx.$queryRaw<Array<OrdersOperationRow & { operationId: string }>>(sql`SELECT operation_id AS "operationId",
      actor_id AS "actorId",fingerprint,enterprise_id AS "enterpriseId",result,orders_result AS "ordersResult"
      FROM "multimodal_operations" WHERE tenant_id=${this.tenantId} AND enterprise_id=${enterpriseId}
        AND COALESCE((orders_result #>> '{action}'), jsonb_typeof((orders_result #> '{action}')))=${action}
        AND ((orders_result #> '{records}') @> CAST(${JSON.stringify([{ kind: record.kind, id: record.id, revision: record.revision }])} AS JSONB))
      LIMIT 2`);
    if (rows.length > 1) throw new MultimodalError("operation_conflict", "同一原对象修订存在多个受理或成交收据，不能择新覆盖");
    const row = rows[0]; if (!row) return undefined;
    await assertLegacyMultimodalOperation(this.tx, this.tenantId, row.operationId, row);
    const receipt = decodeOrdersReceipt(this.tenantId, row.operationId, row);
    if (!receipt || receipt.enterpriseId !== enterpriseId || receipt.action !== action
      || !receipt.records.some(value => value.kind === record.kind && value.id === record.id && value.revision === record.revision))
      throw new MultimodalError("operation_conflict", "原受理或成交查询与完整收据不符");
    return receipt;
  }
  async saveReceipt(value: StoredOrdersReceipt) {
    this.write(value.tenantId); const { actorId, fingerprint, ...receipt } = value;
    const enterprise = value.enterpriseId ? await this.original.enterprise(value.enterpriseId) : null;
    decodeOrdersReceipt(this.tenantId, value.operationId, { actorId, fingerprint, enterpriseId: value.enterpriseId, result: enterprise, ordersResult: receipt });
    for (const reference of value.records) {
      const record = await this.get(reference.kind, reference.id);
      if (!record || record.tenantId !== value.tenantId || record.revision !== reference.revision || record.state !== reference.state) throw new Error("订单收据缺少同事务原结果");
    }
    for (const reference of value.projects ?? []) {
      const project = await this.project(reference.id);
      if (!project || project.revision !== reference.revision || project.requesterUserId !== receipt.requesterUserId) throw new Error("订单收据缺少同事务项目结果");
    }
    if ((await this.operation(value.operationId)).status !== "absent") throw new MultimodalError("operation_conflict", "原操作号已用于其他办理");
    await saveMultimodalOperationIndex(this.tx, this.tenantId, "legacy", { operationId: value.operationId, actorId, fingerprint,
      enterpriseId: value.enterpriseId, enterprise: enterprise ?? null });
    try {
      await this.tx.$executeRaw(sql`INSERT INTO "multimodal_operations" (tenant_id,operation_id,actor_id,fingerprint,enterprise_id,result,orders_result)
        VALUES (${this.tenantId},${value.operationId},${actorId},${fingerprint},${value.enterpriseId},CAST(${enterprise ? JSON.stringify(enterprise) : null} AS JSONB),CAST(${JSON.stringify(receipt)} AS JSONB))`);
    } catch (error) { if (duplicate(error)) throw new MultimodalError("operation_conflict", "原操作号已用于其他办理"); throw error; }
    await this.original.audit(value);
  }
}
