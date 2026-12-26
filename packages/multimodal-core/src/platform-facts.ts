/** 平台事实的宿主注入端口；只允许固定读取/写入接点，不接收 SQL、身份或数据库凭据。
 * 业务对象与原收据继续由 Core 裁定；未装配端口必须 unavailable，不能回落跨界裸 SQL。 */
import { MultimodalError } from "./contracts";
export type MultimodalPlatformFact = "communications.delivery.platform.1" |
  "communications.delivery.platform.2" |
  "communications.delivery.postgres.1" |
  "communications.delivery.postgres.2" |
  "communications.delivery.postgres.3" |
  "communications.delivery.postgres.4" |
  "communications.delivery.postgres.5" |
  "communications.delivery.postgres.6" |
  "communications.delivery.postgres.7" |
  "communications.platform.1" |
  "communications.report_jobs.records.1" |
  "communications.report_jobs.records.2" |
  "communications.report_jobs.records.3" |
  "communications.report_jobs.schedule" |
  "communications.work_items.postgres.1" |
  "identity.permission_target" |
  "employee.organization_unit" |
  "portal.account_tenant" |
  "portal.account_grant" |
  "integrations.carrier_logistics.commission_response_original.1" |
  "integrations.carrier_logistics.outbound_original_resolvers.1" |
  "integrations.carrier_logistics.outbound_reads.1" |
  "integrations.carrier_logistics.webhook_history_operator.1" |
  "integrations.carrier_logistics.webhook_history.1" |
  "integrations.carrier_logistics.webhook_repair_locator.1" |
  "integrations.carrier_logistics.webhook_support_closure.1" |
  "integrations.carrier_outbound_results.basis.1" |
  "integrations.carrier_outbound_results.event_original.1" |
  "integrations.carrier_outbound_results.event_original.2" |
  "integrations.carrier_outbound_results.relations.1" |
  "integrations.carrier_sources.source.1" |
  "integrations.carrier_webhook_results.storage.1" |
  "integrations.carrier_webhook_results.storage.2" |
  "integrations.carrier_webhook_results.storage.3" |
  "integrations.carrier_webhook_results.storage.4" |
  "integrations.carrier_webhooks.source.1" |
  "integrations.carrier_webhooks.source.2" |
  "accounts.staff_by_ids" |
  "accounts.staff_match" |
  "accounts.customers_by_ids" |
  "accounts.organization" |
  "platform_host.1" |
  "platform_host.2" |
  "platform_host.3" |
  "portal.scheduled_publishing.records.1" |
  "portal.scheduled_publishing.records.2" |
  "portal.scheduled_publishing.records.3" |
  "portal.scheduled_publishing.records.4" |
  "portal.scheduled_publishing.records.5" |
  "portal.scheduled_publishing.service.1" |
  "events.by_ids";
export interface MultimodalPlatformFacts {
  read<Result>(fact: MultimodalPlatformFact, values: readonly unknown[]): Promise<Result>;
  execute(fact: MultimodalPlatformFact, values: readonly unknown[]): Promise<number>;
}
const facts = new WeakMap<object, MultimodalPlatformFacts>();
export function bindMultimodalPlatformFacts(native: object, source: MultimodalPlatformFacts): void {
  if (!native || !source || typeof source.read !== "function" || typeof source.execute !== "function") throw new MultimodalError("state_conflict", "平台事实宿主未装配");
  const current = facts.get(native);
  if (current && current !== source) throw new MultimodalError("denied", "原事务的平台事实宿主不可替换");
  facts.set(native, source);
}
function source(native: object) { const current = facts.get(native); if (!current) throw new MultimodalError("state_conflict", "平台事实宿主不可用"); return current; }
export function readMultimodalPlatformFact<Result>(native: object, fact: MultimodalPlatformFact, values: readonly unknown[]): Promise<Result> { return source(native).read<Result>(fact, values); }
export function executeMultimodalPlatformFact(native: object, fact: MultimodalPlatformFact, values: readonly unknown[]): Promise<number> { return source(native).execute(fact, values); }
type PlatformEvent = { id: string; envelope: unknown; state: string; handoff: string; receiptReference: string | null };
export async function readMultimodalPlatformEvents(native: object, tenantId: string, ids: readonly string[]): Promise<Map<string, PlatformEvent>> {
  if (!ids.length) return new Map();
  if (ids.length > 1001) throw new MultimodalError("state_conflict", "原事件读取超出有界范围");
  // 固定发出查询时的范围。每个原号只可返回一次，缺失原件仍由调用方按业务语义处理。
  const requested = new Set(ids);
  const rows = await readMultimodalPlatformFact<Array<PlatformEvent & { tenantId: string }>>(native, "events.by_ids", [tenantId, [...requested]]);
  const events = new Map<string, PlatformEvent>();
  for (const row of rows) {
    if (row.tenantId !== tenantId || !requested.delete(row.id))
      throw new MultimodalError("state_conflict", "平台原事件与请求范围不符");
    events.set(row.id, row);
  }
  return events;
}
