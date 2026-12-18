/** MM 宿主的固定平台事实适配。SQL 仅属于宿主，Core 不读取平台物理表。
 * 使用原池和当前 Native；分池宿主可显式提供平台来源，禁止动态切 search_path 或自建账。 */
import { join } from "@prisma/client/runtime/library";
import { multimodalSql as sql } from "@rental-os/multimodal-core/postgres-sql";
import type { MultimodalSqlTransaction } from "@rental-os/multimodal-core/postgres";
import { bindMultimodalPlatformFacts, type MultimodalPlatformFact, type MultimodalPlatformFacts } from "@rental-os/multimodal-core/platform-host";
export function withMultimodalPlatformFacts<Client extends object>(database: Client, platformNative: (native: MultimodalSqlTransaction) => MultimodalSqlTransaction = native => native): Client {
  const sources = new WeakMap<object, MultimodalPlatformFacts>();
  const bind = (transaction: MultimodalSqlTransaction) => {
    let source = sources.get(transaction);
    if (!source) {
      const native = platformNative(transaction);
      source = { async read<Result>(fact: MultimodalPlatformFact, values: readonly unknown[]): Promise<Result> {
        switch (fact) {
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
      case "communications.report_jobs.records.3": return native.$queryRaw<Result>(sql`
    SELECT v.definition,v."definitionHash" FROM "automation_executions" e
    JOIN "automation_rule_versions" v ON v."tenantId"=e."tenantId" AND v."ruleId"=e."ruleId" AND v.version=e."ruleVersion"
    JOIN "AsyncJob" j ON j."tenantId"=e."tenantId" AND j.id=e.id
    WHERE e."tenantId"=${values[0]} AND e.id<>${values[1]}
      AND e."scheduledFor"=${values[2]} AND e."dispatchedAt" IS NOT NULL AND j."jobType"='automation.execute'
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
      case "events.by_ids": return native.$queryRaw<Result>(sql`SELECT * FROM "automation_events" WHERE "tenantId"=${values[0]} AND id IN (${join(values[1] as string[])})`);
          default: throw new Error("未登记的平台读取接点");
        }
      }, async execute(fact, values) {
        if ("$transaction" in transaction || "$transaction" in native || native !== transaction) throw new Error("平台事实写入只能参加同一原 Native；独立来源须由正式 Outbox 宿主接入");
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
