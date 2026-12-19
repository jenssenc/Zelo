/** 同租户查重在授权/配置观察锁内读取。先按对象与字段资格过滤，再作稳定分页；不返回隐藏计数。 */
import { empty, join, sqltag as sql, type Sql } from "@prisma/client/runtime/library";
import type { CoreHostSqlClient } from "@rental-os/core-host/postgres";
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { PlatformCoreTransaction } from "@rental-os/platform-core-host";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { CrmError } from "./contracts";
import { CrmCustomerSchema } from "./customer-contracts";
import { crmCustomerProfilePredicate } from "./customer-postgres";
import { CrmLeadSchema } from "./lead-contracts";
import { crmLeadReadPredicate } from "./lead-postgres";
import { CrmContactSchema } from "./contact-contracts";
import { CrmContactPointSchema } from "./contact-point-contracts";
import { CrmLeadContactPointSchema } from "./lead-contact-point-contracts";
import { normalizeCrmContactPoint } from "./contact-point-service";
import { crmContactDestinationKey } from "./contact-destination-postgres";
import { PostgresCrmRepository } from "./postgres";
import { CrmDuplicateCandidateSchema, type CrmDuplicateCandidate, type CrmDuplicateQuery } from "./duplicate-contracts";
import type { CrmDuplicateAccess } from "./duplicate-platform";
import type { CrmDuplicateExecution } from "./duplicate-service";

const json = (value: unknown) => typeof value === "string" ? JSON.parse(value) : value;
type Row = { recordType: "customer" | "lead"; id: string; ownerId: string | null; historyOwnerId: string | null;
  kind: string; name: string; state: string; archived: boolean | number | bigint; revision: number | bigint;
  nameMatch: number | bigint; emailMatch: number | bigint; phoneMatch: number | bigint; value: unknown };
type PointRow = { recordId: string; id: string; contactId: string | null; kind: "email" | "phone"; normalized: string;
  destinationKey: string; active: boolean | number | bigint; revision: number | bigint; value: unknown; relation: unknown };
const normalizedName = (name: Sql) => sql`LOWER(TRIM(REGEXP_REPLACE(${name}, '[[:space:]]+', ' ')))`;
/** 获客内部阻断疑似重复，仅回需人工处理的布尔值。调用者须已核原查重授权；不扩大公开候选投影。 */
export async function readCrmAcquisitionDuplicateSuspect<Tx extends PlatformCoreTransaction>(tx: Tx, tenantId: string, query: CrmDuplicateQuery) {
  const name = query.name ? normalizedName(sql`${query.name}`) : undefined, keys = pointKeys(query);
  const rows = await tx.$queryRaw<Array<{ suspect: number | bigint }>>(sql`SELECT (
    EXISTS(SELECT 1 FROM "crm_customers" c WHERE c."tenant_id"=${tenantId}
      ${query.kind === "unknown" ? empty : sql`AND c.kind=${query.kind}`}
      AND (${name ? sql`${normalizedName(sql`c.name`)}=${name}` : sql`FALSE`}
        ${keys.length ? sql`OR EXISTS(SELECT 1 FROM "crm_contact_points" p LEFT JOIN "crm_contact_relations" r
          ON r."tenant_id"=p."tenant_id" AND r."customer_id"=p."customer_id" AND r.id=p."contact_id"
          WHERE p."tenant_id"=c."tenant_id" AND p."customer_id"=c.id AND p.active=TRUE AND p."destination_key" IN (${join(keys)})
            AND ((c.kind='person' AND p."contact_id" IS NULL AND p."relation_key"='customer') OR
              (c.kind='organization' AND p."contact_id" IS NOT NULL AND p."relation_key"=CONCAT('contact:',p."contact_id") AND r.active=TRUE)))` : empty}))
    OR EXISTS(SELECT 1 FROM "crm_leads" l WHERE l."tenant_id"=${tenantId}
      ${query.kind === "unknown" ? empty : sql`AND (l.kind=${query.kind} OR l.kind='unknown')`}
      AND (${name ? sql`${normalizedName(sql`l.name`)}=${name}` : sql`FALSE`}
        ${keys.length ? sql`OR EXISTS(SELECT 1 FROM "crm_lead_contact_points" p WHERE p."tenant_id"=l."tenant_id" AND p."lead_id"=l.id
          AND p.active=TRUE AND p."destination_key" IN (${join(keys)}))` : empty}))) AS suspect`);
  if (rows.length !== 1 || ![0,1].includes(Number(rows[0].suspect))) throw new CrmError("state_conflict", "获客重复处理结果不可核定");
  return Number(rows[0].suspect) === 1;
}
function pointKeys(query: CrmDuplicateQuery, kind?: "email" | "phone") {
  return query.points.filter(point => !kind || point.kind === kind)
    .map(point => crmContactDestinationKey(point.kind, normalizeCrmContactPoint(point.kind, point.value)));
}
function customerPointRelation(access: CrmDuplicateAccess) {
  return sql`((c.kind='person' AND p."contact_id" IS NULL AND p."relation_key"='customer') OR
    (${access.coverage.customerContactRelationships} AND c.kind='organization' AND p."contact_id" IS NOT NULL
      AND p."relation_key"=CONCAT('contact:',p."contact_id") AND r.id=p."contact_id" AND r.active=TRUE))`;
}
async function branches(tx: PlatformCoreTransaction, query: CrmDuplicateQuery, access: CrmDuplicateAccess) {
  const name = query.name ? normalizedName(sql`${query.name}`) : undefined;
  const keys = pointKeys(query), customerPoints = keys.length > 0 && access.coverage.customerContactPoints,
    leadPoints = keys.length > 0 && access.coverage.leadContactPoints;
  const result: Sql[] = [];
  if (access.coverage.customers !== "unavailable") result.push(sql`SELECT 'customer' AS "recordType",c.id,c."owner_id" AS "ownerId",
    NULL AS "historyOwnerId",c.kind,c.name,c.lifecycle AS state,c.archived,c.revision,c.value,
    ${name ? sql`${normalizedName(sql`c.name`)}=${name}` : sql`FALSE`} AS "nameMatch",
    ${customerPoints ? sql`BOOL_OR(p.kind='email' AND ${customerPointRelation(access)})` : sql`FALSE`} AS "emailMatch",
    ${customerPoints ? sql`BOOL_OR(p.kind='phone' AND ${customerPointRelation(access)})` : sql`FALSE`} AS "phoneMatch"
    FROM "crm_customers" c ${customerPoints ? sql`LEFT JOIN "crm_contact_points" p ON p."tenant_id"=c."tenant_id" AND p."customer_id"=c.id
      AND c."owner_id"=${access.userId} AND p.active=TRUE AND p."destination_key" IN (${join(keys)})
      LEFT JOIN "crm_contact_relations" r ON r."tenant_id"=p."tenant_id" AND r."customer_id"=p."customer_id" AND r.id=p."contact_id"` : empty}
    WHERE c."tenant_id"=${access.tenantId}
      AND ${await crmCustomerProfilePredicate(tx, access.tenantId, access.userId, access.coverage.customers === "own" ? undefined : access.coverage.customers)}
      ${query.kind === "unknown" ? empty : sql`AND c.kind=${query.kind}`}
      ${query.exclude?.recordType === "customer" ? sql`AND c.id<>${query.exclude.id}` : empty}
      ${customerPoints ? sql`GROUP BY c."tenant_id",c.id` : empty}`);
  // 历史管理归属只开放线索历史；原联系点仍按原销售负责人核权。
  if (access.coverage.leads !== "unavailable") result.push(sql`SELECT 'lead' AS "recordType",l.id,l."owner_id" AS "ownerId",
    l."history_owner_id" AS "historyOwnerId",l.kind,l.name,l.state,l.archived,l.revision,l.value,
    ${name ? sql`${normalizedName(sql`l.name`)}=${name}` : sql`FALSE`} AS "nameMatch",
    ${leadPoints ? sql`BOOL_OR(p.kind='email')` : sql`FALSE`} AS "emailMatch",
    ${leadPoints ? sql`BOOL_OR(p.kind='phone')` : sql`FALSE`} AS "phoneMatch"
    FROM "crm_leads" l ${leadPoints ? sql`LEFT JOIN "crm_lead_contact_points" p ON p."tenant_id"=l."tenant_id" AND p."lead_id"=l.id
      AND l."owner_id"=${access.userId} AND p.active=TRUE AND p."destination_key" IN (${join(keys)})` : empty}
    WHERE l."tenant_id"=${access.tenantId} AND ${crmLeadReadPredicate(access.userId, access.coverage.leads === "tenant")}
      ${query.kind === "unknown" ? empty : sql`AND (l.kind=${query.kind} OR l.kind='unknown')`}
      ${query.exclude?.recordType === "lead" ? sql`AND l.id<>${query.exclude.id}` : empty}
      ${leadPoints ? sql`GROUP BY l."tenant_id",l.id` : empty}`);
  return result;
}

function decode(row: Row, access: CrmDuplicateAccess): CrmDuplicateCandidate {
  const value = row.recordType === "customer" ? CrmCustomerSchema.parse(json(row.value)) : CrmLeadSchema.parse(json(row.value));
  const state = "lifecycle" in value ? value.lifecycle : value.state;
  const historyOwner = "state" in value ? value.historyOwnerId ?? null : null;
  if (value.tenantId !== access.tenantId || value.id !== row.id || value.ownerId !== row.ownerId || value.kind !== row.kind
    || value.name !== row.name || state !== row.state || value.archived !== Boolean(row.archived) || value.revision !== Number(row.revision)
    || ![0, 1].includes(Number(row.archived)) || historyOwner !== row.historyOwnerId
    || "state" in value && (Boolean(value.historyOwnerId) && value.state !== "converted"
      || (value.state === "invalid") !== Boolean(value.invalidReason) || (value.state === "converted") !== Boolean(value.conversionId)
      || value.state === "following" && (!value.ownerId || !value.engagement && !value.contactPath)))
    throw new CrmError("state_conflict", "查重候选与原记录的租户、身份或修订不一致");
  if (row.recordType === "customer" && access.coverage.customers === "own" && row.ownerId !== access.userId
    || row.recordType === "lead" && access.coverage.leads === "own" && row.ownerId !== access.userId
      && !(row.state === "converted" && row.historyOwnerId === access.userId))
    throw new CrmError("denied", "查重候选超出当前对象范围");
  const matches: CrmDuplicateCandidate["matches"] = [];
  for (const [key, input] of [["name", row.nameMatch], ["email", row.emailMatch], ["phone", row.phoneMatch]] as const) {
    if (![0, 1].includes(Number(input))) throw new CrmError("state_conflict", "查重依据不完整");
    if (Number(input) === 1) matches.push(key);
  }
  return CrmDuplicateCandidateSchema.parse({ recordType: row.recordType, id: value.id, kind: value.kind,
    name: value.name, state, revision: value.revision, archived: value.archived, matches });
}

/** 校验被使用的点和关系原文，避免把损坏或失效的索引字段当作有效匹配。 */
async function validatePoints<Tx extends PlatformCoreTransaction>(tx: Tx, rows: Row[], query: CrmDuplicateQuery, access: CrmDuplicateAccess) {
  const keys = pointKeys(query);
  if (!keys.length) return;
  for (const recordType of ["customer", "lead"] as const) {
    const candidates = rows.filter(row => row.recordType === recordType && (Number(row.emailMatch) || Number(row.phoneMatch)));
    if (!candidates.length) continue;
    const ids = candidates.map(row => row.id);
    const points = recordType === "customer" ? await tx.$queryRaw<PointRow[]>(sql`SELECT p."customer_id" AS "recordId",p.id,p."contact_id" AS "contactId",
      p.kind,p.normalized,p."destination_key" AS "destinationKey",p.active,p.revision,p.value,r.value AS relation
      FROM "crm_contact_points" p INNER JOIN "crm_customers" c ON c."tenant_id"=p."tenant_id" AND c.id=p."customer_id"
      LEFT JOIN "crm_contact_relations" r ON r."tenant_id"=p."tenant_id" AND r."customer_id"=p."customer_id" AND r.id=p."contact_id"
      WHERE p."tenant_id"=${access.tenantId} AND c."owner_id"=${access.userId} AND p."customer_id" IN (${join(ids)})
        AND p.active=TRUE AND p."destination_key" IN (${join(keys)}) AND ${customerPointRelation(access)} ORDER BY p."customer_id",p.id LIMIT 2001`)
      : await tx.$queryRaw<PointRow[]>(sql`SELECT p."lead_id" AS "recordId",p.id,NULL AS "contactId",p.kind,p.normalized,p."destination_key" AS "destinationKey",
        p.active,p.revision,p.value,NULL AS relation FROM "crm_lead_contact_points" p
        INNER JOIN "crm_leads" l ON l."tenant_id"=p."tenant_id" AND l.id=p."lead_id"
        WHERE p."tenant_id"=${access.tenantId} AND l."owner_id"=${access.userId} AND p."lead_id" IN (${join(ids)})
          AND p.active=TRUE AND p."destination_key" IN (${join(keys)}) ORDER BY p."lead_id",p.id LIMIT 2001`);
    if (points.length > 2000) throw new CrmError("state_conflict", "匹配联系点过多，请缩小查重输入后重新查询");
    const observed = new Map<string, Set<string>>();
    for (const row of points) {
      const point = recordType === "customer" ? CrmContactPointSchema.parse(json(row.value)) : CrmLeadContactPointSchema.parse(json(row.value));
      const recordId = "customerId" in point ? point.customerId : point.leadId;
      if (point.id !== row.id || recordId !== row.recordId || point.kind !== row.kind || point.revision !== Number(row.revision)
        || point.retiredAt || Number(row.active) !== 1 || normalizeCrmContactPoint(point.kind, point.value) !== row.normalized
        || crmContactDestinationKey(point.kind, row.normalized) !== row.destinationKey || !keys.includes(row.destinationKey)
        || ("contactId" in point ? point.contactId ?? null : null) !== row.contactId)
        throw new CrmError("state_conflict", "查重联系点与原记录不一致");
      if (row.contactId) {
        const contact = CrmContactSchema.parse(json(row.relation));
        if (contact.id !== row.contactId || contact.customerId !== row.recordId || contact.endedAt)
          throw new CrmError("state_conflict", "查重联系人关系已经变化");
      }
      const matched = observed.get(row.recordId) ?? new Set<string>(); matched.add(point.kind); observed.set(row.recordId, matched);
    }
    for (const row of candidates) if (Boolean(Number(row.emailMatch)) !== Boolean(observed.get(row.id)?.has("email"))
      || Boolean(Number(row.phoneMatch)) !== Boolean(observed.get(row.id)?.has("phone")))
      throw new CrmError("state_conflict", "查重联系点观察不完整");
  }
}
export function createPostgresCrmDuplicateExecution<Tx extends PlatformCoreTransaction>(database: CoreHostSqlClient<Tx>, authority: {
  authorize(tx: Tx, principal: CorePrincipal): Promise<CrmDuplicateAccess>
}): CrmDuplicateExecution {
  return { read: (principal, query) => database.$transaction(async tx => {
    const access = await authority.authorize(tx, principal);
    if (access.tenantId !== principal.tenantId || access.userId !== principal.subjectId)
      throw new CrmError("denied", "查重事务与当前主体不一致");
    await new PostgresCrmRepository(tx, access.tenantId, async () => { throw new Error("Duplicate query cannot write settings"); }).lockSettings();
    const criteriaKey = requestFingerprint(["crm.duplicates.v1", access.tenantId, access.userId, access.coverage,
      query.name ?? null, query.kind, query.points, query.exclude ?? null]);
    if (query.after && query.after.criteriaKey !== criteriaKey) throw new CrmError("state_conflict", "查重条件或当前范围已经变化，请重新查询");
    const sources = await branches(tx, query, access);
    if (!sources.length) throw new CrmError("denied", "当前没有可查询的业务对象范围");
    const after = query.after;
    const rows = await tx.$queryRaw<Row[]>(sql`SELECT * FROM (${join(sources, " UNION ALL ")}) candidates
      WHERE ("nameMatch"=TRUE OR "emailMatch"=TRUE OR "phoneMatch"=TRUE)
        ${after ? sql`AND ("recordType">${after.recordType} OR ("recordType"=${after.recordType} AND id>${after.id}))` : empty}
      ORDER BY "recordType",id LIMIT ${query.limit + 1}`);
    await validatePoints(tx, rows, query, access);
    const candidates = rows.map(row => decode(row, access));
    const page = candidates.slice(0, query.limit), last = page.at(-1);
    await access.revalidate();
    return { rows: page, criteriaKey, coverage: access.coverage, ...(candidates.length > query.limit && last
      ? { next: { recordType: last.recordType, id: last.id, criteriaKey } } : {}) };
  }, { isolationLevel: "ReadCommitted" }) };
}
