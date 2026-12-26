/** MM 宿主的固定平台事实适配。SQL 仅属于宿主，Core 不读取平台物理表。
 * 使用原池和当前 Native；分池宿主可显式提供平台来源，禁止动态切 search_path 或自建账。 */
import { join } from "@prisma/client/runtime/library";
import { multimodalSql as sql } from "@rental-os/multimodal-core/postgres-sql";
import type { MultimodalSqlTransaction } from "@rental-os/multimodal-core/postgres";
import { bindMultimodalPlatformFacts, type MultimodalPlatformFact, type MultimodalPlatformFacts } from "@rental-os/multimodal-core/platform-host";
const specifications = {
  "communications.delivery.platform.1": 2,
  "communications.delivery.platform.2": 2,
  "communications.delivery.postgres.1": 2,
  "communications.delivery.postgres.2": 2,
  "communications.delivery.postgres.3": 2,
  "communications.delivery.postgres.4": 2,
  "communications.platform.1": 2,
  "communications.report_jobs.records.1": 2,
  "communications.report_jobs.records.2": 1,
  "communications.report_jobs.records.3": 6,
  "communications.report_jobs.schedule": 4,
  "communications.work_items.postgres.1": 2,
  "identity.permission_target": 2,
  "employee.organization_unit": 2,
  "portal.account_tenant": 1,
  "portal.account_grant": 1,
  "integrations.carrier_logistics.commission_response_original.1": 4,
  "integrations.carrier_logistics.outbound_original_resolvers.1": 2,
  "integrations.carrier_logistics.outbound_reads.1": 2,
  "integrations.carrier_logistics.webhook_history_operator.1": 4,
  "integrations.carrier_logistics.webhook_history.1": 4,
  "integrations.carrier_logistics.webhook_repair_locator.1": 4,
  "integrations.carrier_logistics.webhook_support_closure.1": 3,
  "integrations.carrier_outbound_results.basis.1": 2,
  "integrations.carrier_outbound_results.event_original.1": 2,
  "integrations.carrier_outbound_results.event_original.2": 2,
  "integrations.carrier_outbound_results.relations.1": 2,
  "integrations.carrier_sources.source.1": 1,
  "integrations.carrier_webhook_results.storage.1": 2,
  "integrations.carrier_webhook_results.storage.2": 3,
  "integrations.carrier_webhook_results.storage.3": 2,
  "integrations.carrier_webhook_results.storage.4": 2,
  "integrations.carrier_webhooks.source.1": 2,
  "integrations.carrier_webhooks.source.2": 2,
  "accounts.staff_by_ids": 2,
  "accounts.staff_match": 4,
  "accounts.customers_by_ids": 2,
  "accounts.organization": 2,
  "platform_host.1": 1,
  "platform_host.2": 1,
  "platform_host.3": 2,
  "portal.scheduled_publishing.records.1": 2,
  "portal.scheduled_publishing.records.2": 2,
  "portal.scheduled_publishing.records.3": 3,
  "portal.scheduled_publishing.records.4": 1,
  "portal.scheduled_publishing.records.5": 5,
  "portal.scheduled_publishing.service.1": 5,
  "events.by_ids": 2,
} as const;
type ReadFact = keyof typeof specifications;

import { assertPlatformFactObservation, PlatformBridgeError, PlatformFactRequestSchema,
  type PlatformFactBridge, type PlatformFactRequest } from "@rental-os/core-contracts/platform-bridge";

export interface MultimodalPlatformFactSource {
  targetVersion: string; bridge: PlatformFactBridge;
  /** 按租户 code 查找时须由原绑定明确供给 tenantId，不能把 code 冒充身份。 */
  tenantId?: string;
}
type PlatformSource = MultimodalSqlTransaction | MultimodalPlatformFactSource | undefined;
const unavailable = () => new PlatformBridgeError("unavailable", "多式联运平台事实来源不可用");
function timestamp(value: unknown): Date {
  if (value instanceof Date && Number.isFinite(value.getTime())) return value;
  if (typeof value !== "string") throw unavailable();
  const result = new Date(value);
  if (!Number.isFinite(result.getTime()) || result.toISOString() !== value) throw unavailable(); return result;
}
const timeParameters: Partial<Record<ReadFact, readonly number[]>> = {
  "communications.report_jobs.records.3": [2],
  "integrations.carrier_logistics.webhook_history_operator.1": [2, 3],
  "integrations.carrier_logistics.webhook_history.1": [2, 3]
};
function requiresOriginalTransaction(fact: MultimodalPlatformFact): boolean {
  return fact === "identity.permission_target" || fact === "portal.account_tenant" || fact === "portal.account_grant";
}
function validate(fact: MultimodalPlatformFact, values: readonly unknown[]): asserts fact is ReadFact {
  if (!Object.hasOwn(specifications, fact)) throw new Error("未登记的平台读取接点");
  if (values.length !== specifications[fact as ReadFact]) throw unavailable();
  const accountsById = fact === "accounts.staff_by_ids" || fact === "accounts.customers_by_ids";
  const list = accountsById || fact === "events.by_ids";
  if (list && (!Array.isArray(values[1]) || !values[1].length || values[1].length > (accountsById ? 100 : 1001)
    || !values[1].every(id => typeof id === "string" && id.length > 0))) throw unavailable();
  const accountFact = fact.startsWith("accounts.") || fact === "employee.organization_unit" || requiresOriginalTransaction(fact);
  if (accountFact && values.some((value, index) => !(accountsById && index === 1)
    && (typeof value !== "string" || !value.trim()))) throw unavailable();
  for (let index = 0; index < values.length; index++) if (values[index] !== null && typeof values[index] === "object"
    && !(list && index === 1)
    && !(values[index] instanceof Date && (timeParameters[fact as ReadFact] ?? []).includes(index))) throw unavailable();
}
function restored<Result>(value: unknown): Result {
  if (!Array.isArray(value) || value.some(row => !row || typeof row !== "object" || Array.isArray(row))) throw unavailable();
  return value.map(original => {
    const row = { ...original };
    // SQL timestamp 字段在远程 DTO 中为 ISO；JSON正文的日期字符串保持原值。
    for (const key of ["createdAt", "updatedAt", "deletedAt", "scheduleCursor", "occurredAt", "recordedAt", "replayUntil",
      "nextAttemptAt", "expiresAt", "finishedAt", "sentAt"])
      if (row[key] != null) row[key] = timestamp(row[key]);
    if (typeof row.sequenceNo === "string") {
      if (!/^-?\d+$/u.test(row.sequenceNo)) throw unavailable(); row.sequenceNo = BigInt(row.sequenceNo);
    }
    return row;
  }) as Result;
}

/** 平台节点登记的固定目录；不接收 SQL，原绑定/Auth负责授权，只有普通数据进入查询。 */
export function createMultimodalPlatformFactHandlers(native: MultimodalSqlTransaction): Record<ReadFact, (request: PlatformFactRequest) => Promise<unknown>> {
  return Object.fromEntries((Object.keys(specifications) as ReadFact[]).map(fact => [fact, async (value: PlatformFactRequest) => {
    const request = PlatformFactRequestSchema.parse(value), values: unknown[] = [...request.parameters];
    validate(fact, values);
    if (requiresOriginalTransaction(fact) || request.coreId !== "multimodal" || request.fact !== fact
      || fact !== "platform_host.2" && values[0] !== request.tenantId
      || fact === "platform_host.3" && values[1] !== request.coreId) throw unavailable();
    for (const index of timeParameters[fact] ?? []) values[index] = timestamp(values[index]);
    if (fact === "platform_host.2") return native.$queryRaw(sql`SELECT id,code,UPPER(status::text) AS status FROM "Tenant"
      WHERE code=${values[0]} AND id=${request.tenantId} FOR SHARE`);
    return readNativeFact(native, fact, values);
  }])) as Record<ReadFact, (request: PlatformFactRequest) => Promise<unknown>>;
}

function readNativeFact<Result>(native: MultimodalSqlTransaction, fact: ReadFact, values: readonly unknown[]): Promise<Result> {
        switch (fact) {
      case "identity.permission_target": return native.$queryRaw<Result>(sql`SELECT u."tenantId", u."id" AS "userId",
        a."state", a."revision"::text AS "revision", a."operation_id" AS "operationId"
        FROM "User" u LEFT JOIN "platform_member_core_assignments" a
          ON a."tenant_id" = u."tenantId" AND a."user_id" = u."id" AND a."core_id" = 'multimodal'
        WHERE u."tenantId" = ${values[0]} AND u."id" = ${values[1]} AND u."isSaasAdmin" = FALSE`);
      case "portal.account_tenant": return native.$queryRaw<Result>(sql`SELECT "id", "status"::text AS "status"
        FROM "Tenant" WHERE "id" = ${values[0]} FOR SHARE`);
      case "portal.account_grant": return native.$queryRaw<Result>(sql`SELECT "tenant_id" AS "tenantId", "core_id" AS "coreId",
        "state", "revision"::text AS "revision", "operation_id" AS "operationId" FROM "platform_tenant_core_grants"
        WHERE "tenant_id" = ${values[0]} AND "core_id" = 'multimodal' FOR SHARE`);
      case "communications.delivery.platform.1": return native.$queryRaw<Result>(sql`SELECT id FROM "NotificationSendLog"
      WHERE "tenantId"=${values[0]} AND "businessType"='multimodal.sms' AND "businessId"=${values[1]} LIMIT 1`);
      case "communications.delivery.platform.2": return native.$queryRaw<Result>(sql`SELECT id FROM "NotificationSendLog" WHERE "tenantId"=${values[0]}
    AND "businessType"='multimodal.sms' AND provider=${values[1]} AND status IN ('queued','delivery_uncertain','accepted','pending') LIMIT 1`);
      case "communications.delivery.postgres.1": return native.$queryRaw<Result>(sql`
      SELECT envelope,state,"receiptReference" FROM "automation_events" WHERE "tenantId"=${values[0]} AND id=${values[1]} AND "coreId"='multimodal'`);
      case "communications.delivery.postgres.2": return native.$queryRaw<Result>(sql`SELECT id,code,name,category,"trigger",channels,content,enabled,"updatedAt"
        FROM "NotificationTemplate" WHERE "tenantId"=${values[0]} AND code=${values[1]}`);
      case "communications.delivery.postgres.3": return native.$queryRaw<Result>(sql`SELECT id,"businessId",provider,status,"requestJson","responseJson" FROM "NotificationSendLog"
      WHERE "tenantId"=${values[0]} AND id=${values[1]} AND "businessType"='multimodal.sms'`);
      case "communications.delivery.postgres.4": return native.$queryRaw<Result>(sql`SELECT id,"businessId",provider,status,"requestJson","responseJson" FROM "NotificationSendLog"
      WHERE "tenantId"=${values[0]} AND "businessType"='multimodal.sms' AND "businessId"=${values[1]} ORDER BY id LIMIT 101`);
      case "communications.platform.1": return native.$queryRaw<Result>(sql`SELECT envelope FROM "automation_events" WHERE "tenantId"=${values[0]} AND id=${values[1]}`);
      case "communications.report_jobs.records.1": return native.$queryRaw<Result>(sql`SELECT * FROM "automation_rules" WHERE "tenantId"=${values[0]} AND id=${values[1]} FOR UPDATE`);
      case "communications.report_jobs.records.2": return native.$queryRaw<Result>(sql`SELECT paused FROM "automation_tenants" WHERE "tenantId"=${values[0]}`);
      case "communications.report_jobs.schedule": return native.$queryRaw<Result>(sql`
        SELECT r.enabled,t.paused,v."definitionHash" FROM "automation_rules" r
        JOIN "automation_tenants" t ON t."tenantId"=r."tenantId"
        JOIN "automation_rule_versions" v ON v."tenantId"=r."tenantId" AND v."ruleId"=r.id AND v.version=r."publishedVersion"
        WHERE r."tenantId"=${values[0]} AND r.id=${values[1]} AND r."publishedVersion"=${values[2]}
          AND r."createdBy"=${values[3]} AND v."delegateUserId"=${values[3]}
          AND v.definition #>> '{action,coreId}'='multimodal' AND v.definition #>> '{action,id}'='report.subscription.generate'`);
      case "communications.report_jobs.records.3": return native.$queryRaw<Result>(sql`
    SELECT v.definition,v."definitionHash" FROM "automation_executions" e
    JOIN "automation_rule_versions" v ON v."tenantId"=e."tenantId" AND v."ruleId"=e."ruleId" AND v.version=e."ruleVersion"
    JOIN "AsyncJob" j ON j."tenantId"=e."tenantId" AND j.id=e.id
    WHERE e."tenantId"=${values[0]} AND e.id<>${values[1]}
      AND e."scheduledFor"=(CAST(${values[2]} AS TIMESTAMPTZ) AT TIME ZONE 'UTC') AND e."dispatchedAt" IS NOT NULL AND j."jobType"='automation.execute'
      AND v."delegateUserId"=${values[3]}
      AND COALESCE((v.definition #>> '{action,coreId}'), jsonb_typeof((v.definition #> '{action,coreId}')))='multimodal'
      AND COALESCE((v.definition #>> '{action,id}'), jsonb_typeof((v.definition #> '{action,id}')))='report.subscription.generate'
      AND COALESCE((v.definition #>> '{action,input,subscriptionId,value}'), jsonb_typeof((v.definition #> '{action,input,subscriptionId,value}')))=${values[4]}
      AND COALESCE((v.definition #>> '{action,input,period,value}'), jsonb_typeof((v.definition #> '{action,input,period,value}')))=${values[5]}
    ORDER BY e."dispatchedAt",e.id LIMIT 1 FOR UPDATE`);
      case "communications.work_items.postgres.1": return native.$queryRaw<Result>(sql`SELECT * FROM "automation_events"
        WHERE "tenantId"=${values[0]} AND id=${values[1]}`);
      case "integrations.carrier_logistics.commission_response_original.1": return native.$queryRaw<Result>(sql`SELECT * FROM "automation_events" WHERE "tenantId"=${values[0]}
    AND "coreId"=${values[1]} AND "receiptReference"=${values[2]} AND "eventType"=${values[3]} AND "eventVersion"=1 LIMIT 2`);
      case "integrations.carrier_logistics.outbound_original_resolvers.1": return native.$queryRaw<Result>(sql`SELECT * FROM "automation_events" WHERE "tenantId"=${values[0]} AND id=${values[1]} LIMIT 2`);
      case "integrations.carrier_logistics.outbound_reads.1": return native.$queryRaw<Result>(sql`SELECT * FROM "automation_events" WHERE "tenantId"=${values[0]} AND id=${values[1]}`);
      case "integrations.carrier_logistics.webhook_history_operator.1": return native.$queryRaw<Result>(sql`SELECT d.id,d."tenantId",d."connectionId",d."targetVersion",d."eventId",d."createdAt",
      e.fingerprint AS "eventFingerprint",e."receiptReference" AS "sourceReceiptReference",e.state AS "sourceState"
      FROM "webhook_deliveries" d LEFT JOIN "automation_events" e ON e."tenantId"=d."tenantId" AND e.id=d."eventId"
      WHERE d."tenantId"=${values[0]} AND d."connectionId"=${values[1]} AND d."createdAt">=${values[2]} AND d."createdAt"<${values[3]}
      ORDER BY d."createdAt",d.id LIMIT 1001`);
      case "integrations.carrier_logistics.webhook_history.1": return native.$queryRaw<Result>(sql`SELECT d.id,d."tenantId",d."connectionId",d."targetVersion",d."eventId",d.state,d.attempt,
      d."nextAttemptAt",d."expiresAt",d."payloadHash",d."lastStatus",d."originalReceiptId",d."originalResult",d."finishedAt",d."createdAt",
      e.fingerprint AS "eventFingerprint",e."receiptReference" AS "sourceReceiptReference",e.state AS "sourceState"
      FROM "webhook_deliveries" d LEFT JOIN "automation_events" e ON e."tenantId"=d."tenantId" AND e.id=d."eventId"
      WHERE d."tenantId"=${values[0]} AND d."connectionId"=${values[1]} AND d."createdAt">=${values[2]} AND d."createdAt"<${values[3]}
      ORDER BY d."createdAt",d.id LIMIT 1001`);
      case "integrations.carrier_logistics.webhook_repair_locator.1": return native.$queryRaw<Result>(sql`SELECT "tenantId",id AS "deliveryId","eventId","connectionId","targetVersion"
      FROM "webhook_deliveries" WHERE "tenantId"=${values[0]} AND "connectionId"=${values[1]}
        AND "targetVersion"=${values[2]} AND "eventId"=${values[3]} LIMIT 2`);
      case "integrations.carrier_logistics.webhook_support_closure.1": return native.$queryRaw<Result>(sql`SELECT id, "tenantId", "coreId", state, handoff, "receiptReference", fingerprint, envelope
          FROM "automation_events" WHERE "tenantId"=${values[0]} AND id IN (${values[1]},${values[2]}) LIMIT 3`);
      case "integrations.carrier_outbound_results.basis.1": return native.$queryRaw<Result>(sql`SELECT * FROM "automation_events" WHERE "tenantId"=${values[0]} AND id=${values[1]}`);
      case "integrations.carrier_outbound_results.event_original.1": return native.$queryRaw<Result>(sql`SELECT * FROM "automation_events" WHERE "tenantId"=${values[0]} AND id=${values[1]}`);
      case "integrations.carrier_outbound_results.event_original.2": return native.$queryRaw<Result>(sql`SELECT * FROM "automation_events" WHERE "tenantId"=${values[0]} AND id=${values[1]}`);
      case "integrations.carrier_outbound_results.relations.1": return native.$queryRaw<Result>(sql`SELECT * FROM "automation_events" WHERE "tenantId"=${values[0]} AND id=${values[1]}`);
      case "integrations.carrier_sources.source.1": return native.$queryRaw<Result>(sql`SELECT id FROM "service_identities" WHERE "tenantId"=${values[0]}
        AND "revokedAt" IS NULL AND "expiresAt">(CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC') ORDER BY id LIMIT 101`);
      case "integrations.carrier_webhook_results.storage.1": return native.$queryRaw<Result>(sql`SELECT id,"tenantId","serviceId",revision,version,enabled,direction
        FROM "webhook_connections" WHERE "tenantId"=${values[0]} AND id=${values[1]} FOR UPDATE`);
      case "integrations.carrier_webhook_results.storage.2": return native.$queryRaw<Result>(sql`SELECT "tenantId","connectionId",version,definition,"configurationHash"
        FROM "webhook_connection_versions" WHERE "tenantId"=${values[0]} AND "connectionId"=${values[1]} AND version=${values[2]}`);
      case "integrations.carrier_webhook_results.storage.3": return native.$queryRaw<Result>(sql`SELECT id,"tenantId","connectionId","targetVersion","eventId",state,attempt,
        "nextAttemptAt","expiresAt","payloadHash","lastStatus","originalReceiptId","originalResult","finishedAt","createdAt"
        FROM "webhook_deliveries" WHERE "tenantId"=${values[0]} AND id=${values[1]} FOR UPDATE`);
      case "integrations.carrier_webhook_results.storage.4": return native.$queryRaw<Result>(sql`SELECT envelope,fingerprint,"receiptReference",state
        FROM "automation_events" WHERE "tenantId"=${values[0]} AND id=${values[1]}`);
      case "integrations.carrier_webhooks.source.1": return native.$queryRaw<Result>(sql`SELECT * FROM "automation_events" WHERE "tenantId"=${values[0]} AND id=${values[1]}`);
      case "integrations.carrier_webhooks.source.2": return native.$queryRaw<Result>(sql`SELECT * FROM "automation_events" WHERE "tenantId"=${values[0]} AND id=${values[1]}`);
      // 平台端按租户和业务已限定的账号集合投影，保持复读顺序稳定。
      case "accounts.staff_by_ids": return native.$queryRaw<Result>(sql`SELECT "tenantId", "id", "displayName", "isActive", "mustChangePassword", "isSaasAdmin"
        FROM "User" WHERE "tenantId"=${values[0]} AND NOT "isSaasAdmin" AND "id" IN (${join(values[1] as string[])}) ORDER BY "id"`);
      case "accounts.staff_match": return native.$queryRaw<Result>(sql`SELECT "tenantId", "id", "displayName", "isActive", "mustChangePassword", "isSaasAdmin"
        FROM "User" WHERE "tenantId"=${values[0]} AND "organizationId"=${values[1]} AND "account"=${values[2]} AND "displayName"=${values[3]}
          AND "isActive" AND NOT "mustChangePassword" AND NOT "isSaasAdmin" AND NOT "isPlatformAdmin"`);
      case "accounts.customers_by_ids": return native.$queryRaw<Result>(sql`SELECT "tenantId", "id", "displayName", "account", "phone", "createdAt", "isActive", "mustChangePassword", "isSaasAdmin"
        FROM "User" WHERE "tenantId"=${values[0]} AND NOT "isSaasAdmin" AND "id" IN (${join(values[1] as string[])}) ORDER BY "id"`);
      case "employee.organization_unit":
      case "accounts.organization": return native.$queryRaw<Result>(sql`SELECT "tenantId", "id", "code", "name", "status"
        FROM "OrganizationUnit" WHERE "tenantId"=${values[0]} AND "id"=${values[1]} AND "status"='enabled'`);
      case "platform_host.1": return native.$queryRaw<Result>(sql`SELECT code FROM "Tenant" WHERE id = ${values[0]} AND status::text = 'active'`);
      case "platform_host.2": return native.$queryRaw<Result>(sql`SELECT id, code, UPPER(status::text) AS status FROM "Tenant"
      WHERE code = ${values[0]} FOR SHARE`);
      case "platform_host.3": return native.$queryRaw<Result>(sql`SELECT state FROM "platform_tenant_core_grants"
      WHERE tenant_id = ${values[0]} AND core_id = ${values[1]} FOR SHARE`);
      case "portal.scheduled_publishing.records.1": return native.$queryRaw<Result>(sql`SELECT * FROM "automation_rules" WHERE "tenantId"=${values[0]} AND id=${values[1]} FOR UPDATE`);
      case "portal.scheduled_publishing.records.2": return native.$queryRaw<Result>(sql`SELECT v."ruleId",v.version,v."definitionHash" FROM "automation_rule_versions" v
    WHERE v."tenantId"=${values[0]}
      AND COALESCE((v.definition #>> '{action,coreId}'), jsonb_typeof((v.definition #> '{action,coreId}')))='multimodal'
      AND COALESCE((v.definition #>> '{action,id}'), jsonb_typeof((v.definition #> '{action,id}')))='portal.content.publish'
      AND COALESCE((v.definition #>> '{action,input,scheduleOperationId,value}'), jsonb_typeof((v.definition #> '{action,input,scheduleOperationId,value}')))=${values[1]}
    ORDER BY v."ruleId",v.version LIMIT 2 FOR UPDATE`);
      case "portal.scheduled_publishing.records.3": return native.$queryRaw<Result>(sql`SELECT v."ruleId",v.version,v."definitionHash" FROM "automation_rule_versions" v
    WHERE v."tenantId"=${values[0]}
      AND COALESCE((v.definition #>> '{action,coreId}'), jsonb_typeof((v.definition #> '{action,coreId}')))='multimodal'
      AND COALESCE((v.definition #>> '{action,id}'), jsonb_typeof((v.definition #> '{action,id}')))='portal.content.publish'
      AND COALESCE((v.definition #>> '{action,input,id,value}'), jsonb_typeof((v.definition #> '{action,input,id,value}')))=${values[1]}
      AND (v.definition #> '{action,input,revision,value}')=to_jsonb(CAST(${values[2]} AS BIGINT))
    ORDER BY v."ruleId",v.version LIMIT 101 FOR UPDATE`);
      case "portal.scheduled_publishing.records.4": return native.$queryRaw<Result>(sql`SELECT paused FROM "automation_tenants" WHERE "tenantId"=${values[0]}`);
      case "portal.scheduled_publishing.records.5": return native.$queryRaw<Result>(sql`SELECT e.id,e."actionKey",j.attempt
    FROM "automation_executions" e JOIN "AsyncJob" j ON j."tenantId"=e."tenantId" AND j.id=e.id
    WHERE e."tenantId"=${values[0]} AND e."ruleId"=${values[1]} AND e."ruleVersion"=${values[2]}
      AND e."dispatchedAt" IS NOT NULL AND j."jobType"='automation.execute' AND (${values[3]} IS NULL OR e.id<>${values[4]})
    ORDER BY e."dispatchedAt",e.id LIMIT 2 FOR UPDATE`);
      case "portal.scheduled_publishing.service.1": return native.$queryRaw<Result>(sql`
        SELECT v."ruleId",v.version,v."definitionHash" FROM "automation_rule_versions" v
        JOIN "automation_rules" r ON r."tenantId"=v."tenantId" AND r.id=v."ruleId"
        WHERE v."tenantId"=${values[0]} AND v."delegateUserId"=${values[1]} AND r."createdBy"=${values[2]}
          AND COALESCE((v.definition #>> '{action,coreId}'), jsonb_typeof((v.definition #> '{action,coreId}')))='multimodal'
          AND COALESCE((v.definition #>> '{action,id}'), jsonb_typeof((v.definition #> '{action,id}')))='portal.content.publish'
          AND COALESCE((v.definition #>> '{action,input,id,value}'), jsonb_typeof((v.definition #> '{action,input,id,value}')))=${values[3]}
          AND COALESCE((v.definition #>> '{action,input,publisherId,value}'), jsonb_typeof((v.definition #> '{action,input,publisherId,value}')))=${values[4]}
        ORDER BY v."publishedAt" DESC NULLS LAST,v."ruleId",v.version LIMIT 101 FOR UPDATE`);
      // 平台桥按数组顺序复核摘要，PG 堆表的物理顺序可能在两次读取间改变。
      case "events.by_ids": return native.$queryRaw<Result>(sql`SELECT * FROM "automation_events"
        WHERE "tenantId"=${values[0]} AND id IN (${join(values[1] as string[])}) ORDER BY "id"`);
          default: throw new Error("未登记的平台读取接点");
        }
}

export function withMultimodalPlatformFacts<Client extends object>(database: Client, platformNative: (native: MultimodalSqlTransaction) => PlatformSource = native => native): Client {
  const sources = new WeakMap<object, MultimodalPlatformFacts>();
  const bind = (transaction: MultimodalSqlTransaction) => {
    let source = sources.get(transaction);
    if (!source) {
      const selected = platformNative(transaction);
      const native = selected && "$queryRaw" in selected ? selected : undefined;
      const remote = selected && "bridge" in selected
        ? Object.freeze({ targetVersion: selected.targetVersion, bridge: selected.bridge, tenantId: selected.tenantId }) : undefined;
      source = { async read<Result>(fact: MultimodalPlatformFact, values: readonly unknown[]): Promise<Result> {
        validate(fact, values);
        // 目标身份复核和开户准入依赖当前主体锁及租户共享锁，独立连接持有的锁不能覆盖原提交点。
        if (requiresOriginalTransaction(fact) && (native !== transaction || "$transaction" in transaction)) throw unavailable();
        if (native) return readNativeFact<Result>(native, fact, values);
        if (!remote || !remote.targetVersion || !remote.bridge || typeof remote.bridge.read !== "function"
          || typeof remote.bridge.revalidate !== "function") throw unavailable();
        const tenantId = remote.tenantId ?? (fact === "platform_host.2" ? undefined : values[0]);
        if (typeof tenantId !== "string" || !tenantId || fact !== "platform_host.2" && tenantId !== values[0]) throw unavailable();
        const parameters = values.map((value, index) => value instanceof Date && (timeParameters[fact] ?? []).includes(index)
          ? value.toISOString() : value === undefined ? null : value);
        const request = PlatformFactRequestSchema.parse({ tenantId, coreId: "multimodal", targetVersion: remote.targetVersion, fact, parameters });
        const observed = assertPlatformFactObservation(request, await remote.bridge.read<unknown>(request));
        const result = restored<Result>(observed.value);
        await remote.bridge.revalidate(request, observed); return result;
      }, async execute(fact, values) {
        if (!native || "$transaction" in transaction || "$transaction" in native || native !== transaction) throw new Error("平台事实写入只能参加同一原 Native；独立来源须由正式 Outbox 宿主接入");
        switch (fact) {
      case "communications.delivery.postgres.5": return native.$executeRaw(sql`INSERT INTO "NotificationSendLog"
      (id,"tenantId","templateCode","businessType","businessId","targetType","targetMasked",channels,provider,status,"requestJson","responseJson","createdAt")
      VALUES (${values[0]},${values[1]},${values[2]},'multimodal.sms',${values[3]},${values[4]},${values[5]},
        '["SMS"]',${values[6]},${values[7]},CAST(${values[8]} AS JSONB),CAST(${values[9]} AS JSONB),${values[10]})`);
      case "communications.delivery.postgres.6": return native.$executeRaw(sql`UPDATE "NotificationSendLog" SET status=${values[0]},"responseJson"=CAST(${values[1]} AS JSONB),"sentAt"=${values[2]}
      WHERE "tenantId"=${values[3]} AND id=${values[4]} AND "businessType"='multimodal.sms'
        AND COALESCE(("requestJson" #>> '{preparedHash}'), jsonb_typeof(("requestJson" #> '{preparedHash}')))=${values[5]}
        AND CAST(COALESCE(("responseJson" #>> '{revision}'), jsonb_typeof(("responseJson" #> '{revision}'))) AS BIGINT)=${values[6]}`);
      case "communications.delivery.postgres.7": return native.$executeRaw(sql`UPDATE "NotificationSendLog" SET "templateCode"=${values[0]},provider=${values[1]},
      "targetMasked"=${values[2]},status=${values[3]},"requestJson"=CAST(${values[4]} AS JSONB),"responseJson"=CAST(${values[5]} AS JSONB)
      WHERE "tenantId"=${values[6]} AND id=${values[7]} AND "businessType"='multimodal.sms'
        AND COALESCE(("requestJson" #>> '{preparedHash}'), jsonb_typeof(("requestJson" #> '{preparedHash}')))=${values[8]}
        AND CAST(COALESCE(("responseJson" #>> '{revision}'), jsonb_typeof(("responseJson" #> '{revision}'))) AS BIGINT)=${values[9]}
        AND COALESCE(("responseJson" #>> '{dispatchedAt}'), jsonb_typeof(("responseJson" #> '{dispatchedAt}')))='null'`);
          default: throw new Error("未登记的平台写入接点");
        }
      } };
      sources.set(transaction, source);
    }
    bindMultimodalPlatformFacts(transaction, source);
  };
  bind(database as unknown as MultimodalSqlTransaction);
  return new Proxy(database, { get(target, key, receiver) {
    const value = Reflect.get(target, key, receiver);
    if (key === "$transaction") {
      if (typeof value !== "function") throw new Error("原数据库事务端口未装配");
      return (work: unknown, options?: unknown) => {
        if (typeof work !== "function") return Reflect.apply(value, target, [work, options]);
        return Reflect.apply(value, target, [async (native: MultimodalSqlTransaction) => { bind(native); return work(native); }, options]);
      };
    }
    return typeof value === "function" ? value.bind(target) : value;
  } });
}
