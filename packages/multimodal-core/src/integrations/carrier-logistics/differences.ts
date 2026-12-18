/** 原交换/原业务收据的普通核对。比较不写状态、不重发；MM20受理与差异关闭分别表示。 */
import { empty } from "@prisma/client/runtime/library";
import { multimodalSql as sql } from "../../postgres-sql";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { serviceClock } from "@rental-os/platform-server/service-identities";
import { CarrierInbox, type CarrierConnection } from "../carriers/contracts";
import type { CarrierManagementContext } from "../carriers/ports";
import type { CarrierSourceNative } from "../carrier-sources/ports";
import { assertConnectionScope } from "../carrier-sources/objects";
import { fail } from "../carriers/rules";
import { ExchangePage, ExchangeQuery, ExchangeReview, ExchangeReviewRequest, ExchangeSummary, type LogisticsField } from "./contracts";
import type { LogisticsAuthority, LogisticsFacts } from "./authority";
import type { CarrierLogisticsOptions, ExchangeIntakeBasis } from "./ports";
import { originalRecordIn } from "./records";
import { exchangeRecordAllowed, transportFamily } from "./record-access";
import { createLogisticsOriginalReader } from "./results";
import { projectBusinessResult } from "./projections";
const summary = (row: CarrierInbox) => ExchangeSummary.parse({ id: row.id, operationId: row.operationId, connectionId: row.connectionId, connectionRevision: row.connectionRevision,
  disposition: row.disposition, reason: row.reason, receivedAt: row.receivedAt, capability: row.capability.id, objectType: row.object.type,
  objectId: row.object.id, objectRevision: row.object.expectedRevision, digest: row.digest });
export function exchangeIntakeBasis<Native extends CarrierSourceNative>(facts: LogisticsFacts<Native>): ExchangeIntakeBasis {
  return { anchor: facts.anchor, source: { kind: facts.order.kind === "service" ? "service" : "order", id: facts.order.id } };
}
export function createLogisticsDifferences<Native extends CarrierSourceNative>(options: CarrierLogisticsOptions<Native>, authority: LogisticsAuthority<Native>) {
  const originalReader = createLogisticsOriginalReader(authority);
  const permitted = async (context: CarrierManagementContext<Native>, connection: CarrierConnection, facts: LogisticsFacts<Native>, row: CarrierInbox) => {
    if (row.tenantId !== context.tenantId || row.enterpriseId !== connection.enterpriseId || row.connectionId !== connection.id) return fail("denied", "原交换企业范围不符");
    const version = await context.store.carriers.version(row.connectionId, row.connectionRevision);
    if (!version || version.tenantId !== context.tenantId || version.enterpriseId !== connection.enterpriseId) return fail("state_conflict", "原交换连接版本缺失");
    assertConnectionScope(version, facts.scope); assertConnectionScope(connection, facts.scope);
    if ([connection, version].some(value => value.historyFrom && Date.parse(row.receivedAt) < Date.parse(value.historyFrom))) return false;
    const saved = await context.store.carriers.operation(row.operationId);
    if (saved.status !== "recorded") return false;
    const r = saved.receipt;
    if (r.tenantId !== row.tenantId || r.enterpriseId !== row.enterpriseId || r.operationId !== row.operationId
      || r.action !== "carrier_command" || r.connectionId !== row.connectionId || r.connectionRevision !== row.connectionRevision || r.record.id !== row.id || r.record.kind !== "inbox"
      || r.digest !== row.digest || r.actor.kind !== "service" || r.actor.id !== version.serviceIdentityId || r.externalRequestId !== row.externalRequestId)
      return fail("state_conflict", "原交换、服务主体与唯一收据不一致");
    if (row.object.type === "order" && row.object.id === facts.order.id && !facts.commission) return true;
    if (row.object.type === "commission" && row.object.id === facts.commission?.id) return true;
    const ref = transportFamily(row.object.type, Boolean(facts.scope.projectId));
    if (!ref || !row.object.id || !row.object.expectedRevision) return false;
    const record = await originalRecordIn(facts.source, ref.family, ref.kind, row.object.id, row.object.expectedRevision, facts);
    return Boolean(record && await exchangeRecordAllowed(context, authority, facts, context.access.userId, record));
  };
  return {
    async pageIn(context: CarrierManagementContext<Native>, connection: CarrierConnection, input: unknown) {
      const query = ExchangeQuery.parse(input), facts = await authority.anchorIn(context, connection, query.anchor), now = await serviceClock(context.native), cutoffAt = query.cutoffAt ? new Date(query.cutoffAt).toISOString() : now.toISOString();
      if (Date.parse(cutoffAt) > now.getTime() || query.after && !query.cutoffAt) return fail("state_conflict", "交换翻页须保留有效原截止");
      const rows = await context.native.$queryRaw<Array<{ body: unknown }>>(sql`SELECT body FROM "multimodal_carrier_inbox" WHERE tenant_id=${context.tenantId}
        AND connection_id=${connection.id} AND received_at<${new Date(cutoffAt)} ${query.after ? sql`AND id>${query.after}` : empty} ORDER BY id LIMIT ${query.limit + 1}`);
      const candidates = rows.slice(0, query.limit).map(row => CarrierInbox.parse(row.body)), visible = [];
      for (const row of candidates) if (await permitted(context, connection, facts, row)) visible.push(summary(row));
      return ExchangePage.parse({ rows: visible, cutoffAt, next: rows.length > query.limit ? candidates.at(-1)!.id : null, complete: rows.length <= query.limit });
    },
    async reviewIn(context: CarrierManagementContext<Native>, connection: CarrierConnection, fields: readonly LogisticsField[], input: unknown): Promise<ExchangeReview> {
      const query = ExchangeReviewRequest.parse(input), facts = await authority.anchorIn(context, connection, query.anchor);
      if (query.connectionRevision !== connection.revision || query.exchangeOperationId !== query.original.operationId || requestFingerprint(query.anchor) !== requestFingerprint(query.original.anchor)
        || query.original.offset !== 0) return fail("revision_conflict", "核对必须保留同一原动作、连接版本及业务范围");
      const saved = await context.store.carriers.operation(query.exchangeOperationId);
      if (saved.status !== "recorded" || saved.receipt.externalRequestId === null) return fail("not_found", "原交换收据不可见");
      const candidates = await context.store.carriers.inboxKey(connection.id, query.exchangeOperationId, saved.receipt.externalRequestId);
      const row = candidates.find(value => value.operationId === query.exchangeOperationId);
      if (!row || candidates.length !== 1 || row.digest !== query.expectedDigest || !await permitted(context, connection, facts, row)) return fail("denied", "原交换摘要或当前合同范围不符");
      const version = await context.store.carriers.version(connection.id, row.connectionRevision);
      const original = await originalReader(context, [version!, connection], context.access.userId, fields, query.original);
      const business = saved.receipt.business, reasons: string[] = [];
      if (business && business.originalOperationId !== query.exchangeOperationId) return fail("state_conflict", "原交换业务结果操作号不符");
      if (original.status === "unavailable") reasons.push("尚未取得此领域的原业务收据");
      if (original.nextOffset !== null) reasons.push("原结果超过单次核对范围，继续分页查看，不能标为一致");
      if (row.disposition !== "applied") reasons.push("原交换仍需核对或已抑制回环，不能据此重做业务");
      if (!business || !["accepted", "completed", "rejected"].includes(business.state)) reasons.push("原交换没有确定的业务接受、完成或拒绝依据");
      // 展开的数量行携同一原对象号；只用主记录比较对象集合，明细不能冒充另一业务对象。
      const originalKeys = original.rows.filter(record => record.type.startsWith(`${query.original.family}.`) && record.type.split(".").length === 2)
        .map(record => requestFingerprint([query.original.family, record.type.split(".")[1], record.id, record.revision]));
      const businessKeys: string[] = [];
      let completeEvidence = Boolean(business && ["accepted", "completed", "rejected"].includes(business.state)), businessVisible = true;
      // 原结果逐对象投影可能只留下本合同的一部分；不能据此核定整份交换或释放综合业务状态。
      for (const reference of business?.records ?? []) {
        const type = transportFamily(reference.type, Boolean(facts.scope.projectId));
        if (!type) { completeEvidence = false; businessVisible = false; reasons.push("原交换业务对象的领域来源尚未核齐"); break; }
        businessKeys.push(requestFingerprint([type.family, type.kind, reference.id, reference.revision]));
        const record = await originalRecordIn(facts.source, type.family, type.kind, reference.id, reference.revision, facts);
        if (!record || !await exchangeRecordAllowed(context, authority, facts, context.access.userId, record)
          || [version!, connection].some(value => value.historyFrom && Date.parse(record.record.value.updatedAt) < Date.parse(value.historyFrom))) {
          completeEvidence = false; businessVisible = false; reasons.push("原交换业务结果未在当前合同或受托范围核齐"); break;
        }
        // 核对原领域版本的状态，不依赖本次是否获权投影state字段。
        if (!("state" in record.record.value)) { completeEvidence = false; businessVisible = false; reasons.push("原业务对象未提供可核状态"); break; }
        if (record.record.value.state !== reference.state) reasons.push("原业务对象版本或状态与交换快照有差异");
      }
      if (new Set(originalKeys).size !== originalKeys.length || new Set(businessKeys).size !== businessKeys.length) {
        completeEvidence = false; businessVisible = false; reasons.push("原领域或交换对象重复，不能核定完整比较");
      }
      if (completeEvidence && (originalKeys.length !== businessKeys.length || businessKeys.some(key => !originalKeys.includes(key))))
        reasons.push("原领域和交换的完整对象集合不一致");
      const comparison = original.status === "unavailable" || original.nextOffset !== null || !completeEvidence ? "unavailable" : reasons.length ? "different" : "consistent";
      const intake = options.discrepancy ? await options.discrepancy.readinessIn(context, connection.enterpriseId, exchangeIntakeBasis(facts)) : "not_connected";
      const closed = options.closure && await options.closure.readIn(context, connection, context.access.userId, { anchor: query.anchor,
        exchangeOperationId: query.exchangeOperationId, expectedDigest: query.expectedDigest, family: query.original.family });
      const view = { exchange: summary(row), original, businessResult: businessVisible ? projectBusinessResult(business) : null, comparison, reasons, closure: closed?.status ?? "pending_authority", closureReasons: closed?.reasons ?? ["原差异关闭依据尚未装配"], intake };
      return ExchangeReview.parse({ ...view, evidenceDigest: requestFingerprint({ ...view, connectionRevision: connection.revision, anchor: query.anchor,
        businessEvidenceDigest: requestFingerprint(business ?? null), closureEvidenceDigest: closed?.evidenceDigest ?? null }) });
    }
  };
}
