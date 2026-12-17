/** 同一获权服务连接内的原合同Webhook历史；完整性只说明原引用集合，不说明业务完成。
 * 普通后台另须核原人工及企业连接范围；本文件不建身份/队列/收据，不重投或释放目标配置。 */
import { z } from "zod";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import type { ServiceIdentityLease } from "@rental-os/core-contracts/service-identities";
import { serviceClock } from "@rental-os/platform-server/service-identities";
import { Id } from "../../enterprise-contracts";
import { fail } from "../carriers/rules";
import type { CarrierSourceNative } from "../carrier-sources/ports";
import { carrierWebhookScope } from "../carrier-webhooks/contracts";
import { CarrierWebhookOriginalResult, CarrierWebhookResultRequest } from "../carrier-webhook-results/contracts";
import type { CarrierWebhookResultOptions } from "../carrier-webhook-results/ports";
import { createCarrierWebhookResultReader } from "../carrier-webhook-results/service";
import { createCarrierWebhookResultStorage, PendingCarrierWebhookAuthority } from "../carrier-webhook-results/storage";
import { CarrierWebhookHistoryRequest, CarrierWebhookHistoryPage as HistoryPage,
  type CarrierWebhookHistoryGap, type CarrierWebhookHistoryPage } from "./webhook-read-contracts";
export { CarrierWebhookHistoryRequest, type CarrierWebhookHistoryGap, type CarrierWebhookHistoryPage } from "./webhook-read-contracts";

const hash = z.string().regex(/^[a-f0-9]{64}$/);
const sourceLimit = 1000, windowMillis = 31 * 24 * 60 * 60 * 1000;
const IndexRow = z.object({ id: CarrierWebhookResultRequest.shape.deliveryId, tenantId: z.string(), connectionId: CarrierWebhookResultRequest.shape.connectionId,
  targetVersion: CarrierWebhookResultRequest.shape.targetVersion, eventId: CarrierWebhookResultRequest.shape.eventId, createdAt: z.date(),
  eventFingerprint: hash.nullable(), sourceReceiptReference: z.string().nullable(), sourceState: z.string().nullable() }).strip();
const snapshot = (value: unknown) => requestFingerprint(JSON.parse(JSON.stringify(value ?? null)));

export function createCarrierWebhookHistoryReader<Native extends CarrierSourceNative>(options: CarrierWebhookResultOptions<Native>) {
  // 固定同一已核连接器和原读取工厂；没有可替代原领域事实的后备读取器。
  const original = createCarrierWebhookResultReader(options), readOriginal = original.readIn.bind(original);
  return { async readIn(native: Native, lease: ServiceIdentityLease, input: unknown): Promise<CarrierWebhookHistoryPage> {
    if (!native || "$transaction" in native || typeof native.$queryRaw !== "function" || typeof native.$executeRaw !== "function")
      return fail("denied", "原Webhook历史只参加同一Native事务");
    const request = CarrierWebhookHistoryRequest.parse(input), principal = lease.principal, grant = carrierWebhookScope(lease.scope), validate = lease.revalidate;
    if (principal.kind !== "service" || principal.audience !== "service" || !grant.objects.ids.includes(request.contractId)
      || request.fields.some(field => !grant.fields.includes(field))) return fail("denied", "当前服务租约未授权本合同历史及原字段");
    const binding = { input, get principal() { return lease.principal; }, get scope() { return lease.scope; } }, fixed = snapshot(binding);
    const query = native.$queryRaw, execute = native.$executeRaw;
    const observed: Array<{ value: unknown; fingerprint: string }> = [];
    const observe = <T>(value: T): T => { observed.push({ value, fingerprint: snapshot(value) }); return value; };
    const assert = () => {
      if ("$transaction" in native || native.$queryRaw !== query || native.$executeRaw !== execute || lease.principal !== principal
        || lease.revalidate !== validate || snapshot(binding) !== fixed) return fail("denied", "原历史读取的主体、输入或Native变化");
      if (observed.some(value => snapshot(value.value) !== value.fingerprint)) return fail("revision_conflict", "原历史依据在同一读取中变化");
    };
    const read = async <T>(work: () => PromiseLike<T>): Promise<T> => { assert(); const value = await work(); assert(); return value; };
    const revalidate = () => read(() => validate.call(lease));
    const from = new Date(request.from), cutoff = new Date(request.cutoffAt);
    await revalidate();
    const now = await read(() => serviceClock(native));
    if (!Number.isFinite(from.getTime()) || !Number.isFinite(cutoff.getTime()) || from >= cutoff || cutoff.getTime() - from.getTime() > windowMillis
      || cutoff > now) return fail("state_conflict", "原历史窗口须为已发生且不超过31日的固定区间");
    const storage = createCarrierWebhookResultStorage(native, principal.tenantId), missing = new Set<CarrierWebhookHistoryGap>();
    const rows: CarrierWebhookOriginalResult[] = [];
    let scopeDigest = snapshot({ request: { connectionId: request.connectionId, contractId: request.contractId, fields: request.fields,
      from: from.toISOString(), cutoffAt: cutoff.toISOString() }, principal: { ...principal, expiresAt: undefined }, grant });
    let currentProof: string | undefined, windowProof: string | undefined;
    // 不按合同JSON联表过滤：缺源事件必须保留为窗口缺口，不能被JOIN消掉而冒称完整空集合。
    const windowIn = () => native.$queryRaw<unknown[]>`SELECT d.id,d.tenantId,d.connectionId,d.targetVersion,d.eventId,d.state,d.attempt,
      d.nextAttemptAt,d.expiresAt,d.payloadHash,d.lastStatus,d.originalReceiptId,d.originalResult,d.finishedAt,d.createdAt,
      e.fingerprint AS eventFingerprint,e.receiptReference AS sourceReceiptReference,e.state AS sourceState
      FROM webhook_deliveries d LEFT JOIN automation_events e ON e.tenantId=d.tenantId AND e.id=d.eventId
      WHERE d.tenantId=${principal.tenantId} AND d.connectionId=${request.connectionId} AND d.createdAt>=${from} AND d.createdAt<${cutoff}
      ORDER BY d.createdAt,d.id LIMIT 1001`;
    try {
      const current = observe(await read(() => storage.connection(request.connectionId)));
      if (current.serviceId !== principal.serviceId || principal.authentication.kind === "connection"
        && (principal.authentication.id !== current.id || principal.authentication.version !== current.version))
        return fail("denied", "当前服务主体不属于所查原Webhook连接");
      const version = observe(await read(() => storage.version(current.id, current.version, request.fields)));
      if (version.definition.serviceId !== principal.serviceId) return fail("denied", "当前连接的真实服务身份不符");
      currentProof = snapshot({ current, version }); scopeDigest = snapshot({ scopeDigest, currentProof });
      const candidates = observe(await read(windowIn)); windowProof = snapshot(candidates);
      if (candidates.length > sourceLimit) missing.add("history_window_limit");
      else {
        const seen = new Set<string>();
        for (const raw of candidates) {
          const decoded = IndexRow.safeParse(raw);
          if (!decoded.success || decoded.data.tenantId !== principal.tenantId || decoded.data.connectionId !== request.connectionId
            || decoded.data.createdAt < from || decoded.data.createdAt >= cutoff || seen.has(decoded.data.id)) {
            missing.add("history_index_invalid"); continue;
          }
          const row = decoded.data; seen.add(row.id);
          try {
            const event = observe(await read(() => storage.event(row.eventId)));
            if (event.row.fingerprint !== row.eventFingerprint || event.row.receiptReference !== row.sourceReceiptReference || event.row.state !== row.sourceState) {
              missing.add("event_invalid"); continue;
            }
            // 仅在原持久事件已验证后按合同排除；其他合同的原号、状态、数量或总数不向本调用返回。
            const contract = Id.safeParse(event.envelope.payload.orderId);
            if (!contract.success) { missing.add("event_invalid"); continue; }
            if (contract.data !== request.contractId) continue;
            const result = observe(CarrierWebhookOriginalResult.parse(await read(() => readOriginal(native, lease, {
              deliveryId: row.id, eventId: row.eventId, connectionId: row.connectionId, targetVersion: row.targetVersion,
              contractId: request.contractId, fields: request.fields
            }))));
            if (result.availability === "available") {
              if (result.reference.deliveryId !== row.id || result.reference.eventId !== row.eventId || result.reference.connectionId !== row.connectionId
                || result.reference.targetVersion !== row.targetVersion) return fail("state_conflict", "原结果不属于当前历史引用");
            } else missing.add(result.availability === "pending_authority" ? result.reason : "delivery_invalid");
            rows.push(result);
          } catch (error) {
            if (!(error instanceof PendingCarrierWebhookAuthority)) throw error;
            missing.add(error.reason);
          }
        }
      }
    } catch (error) {
      if (!(error instanceof PendingCarrierWebhookAuthority)) throw error;
      missing.add(error.reason);
    }
    if (currentProof !== undefined) {
      const current = await read(() => storage.connection(request.connectionId));
      const version = await read(() => storage.version(current.id, current.version, request.fields));
      if (snapshot({ current, version }) !== currentProof) return fail("revision_conflict", "当前连接或字段在释放历史前变化");
    }
    if (windowProof !== undefined && snapshot(await read(windowIn)) !== windowProof) return fail("revision_conflict", "原投递/事件窗口在读取中变化");
    await revalidate(); assert();
    let offset = 0;
    const watermark = missing.size ? null : snapshot({ scopeDigest, windowProof, rows });
    if (request.cursor !== undefined) {
      const parts = request.cursor.split(":");
      if (parts.length !== 3 || !/^\d{1,4}$/.test(parts[0]) || parts[1] !== scopeDigest || parts[2] !== watermark
        || missing.size || Number(parts[0]) >= rows.length) return fail("revision_conflict", "历史游标的原身份、范围或依据已变化");
      offset = Number(parts[0]);
    }
    const page = rows.slice(offset, offset + request.limit), next = !missing.size && offset + page.length < rows.length
      ? `${offset + page.length}:${scopeDigest}:${watermark}` : null;
    return HistoryPage.parse({ rows: page, window: { from: from.toISOString(), cutoffAt: cutoff.toISOString(), scopeDigest,
      complete: missing.size === 0, total: missing.size ? null : rows.length, sourceLimit, watermark, nextCursor: next }, gaps: [...missing] });
  } };
}
