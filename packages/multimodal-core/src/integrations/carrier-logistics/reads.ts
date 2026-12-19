/** 服务与普通后台共享读取主体，scope、截止、版本与完整性均来自同Native原记录。 */
import { serviceClock } from "@rental-os/platform-server/service-identities";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import type { CarrierConnection } from "../carriers/contracts";
import type { CarrierContext } from "../carriers/ports";
import type { CarrierSourceNative } from "../carrier-sources/ports";
import { assertConnectionScope } from "../carrier-sources/objects";
import { fail } from "../carriers/rules";
import { LogisticsPage, LogisticsQuery, type LogisticsField } from "./contracts";
import type { LogisticsAuthority } from "./authority";
import { LOGISTICS_SOURCE_LIMIT, scanLogisticsIn } from "./postgres";
import { assertOriginalRecordIn, type SourceRecord } from "./records";
import { projectLogisticsRows, recordDigest } from "./projections";
import { trackingSourcesIn } from "./tracking";
export function createLogisticsReader<Native extends CarrierSourceNative>(authority: LogisticsAuthority<Native>) {
  return async function readIn(context: CarrierContext<Native>, connections: readonly [CarrierConnection, CarrierConnection], userId: string, fields: readonly LogisticsField[], input: unknown): Promise<LogisticsPage> {
    const query = LogisticsQuery.parse(input), [connection, current] = connections;
    const railway = query.kind === "railway_booking", memberKind = railway ? "booking" : query.kind;
    if (railway && !fields.includes("booking_id")) return fail("denied", "此连接未获权读取铁路请车");
    await authority.memberIn(context, current.enterpriseId, userId, memberKind);
    const facts = await authority.anchorIn(context, current, query.anchor); assertConnectionScope(connection, facts.scope);
    const now = await serviceClock(context.native), cutoffAt = query.cutoffAt ? new Date(query.cutoffAt).toISOString() : now.toISOString();
    const earliest = Math.max(...connections.map(value => value.historyFrom ? Date.parse(value.historyFrom) : 0));
    const from = query.mode === "history" ? query.from ? new Date(query.from).toISOString() : earliest ? new Date(earliest).toISOString() : undefined : undefined;
    if (Date.parse(cutoffAt) > now.getTime() || query.mode === "history" && (!from || Date.parse(from) >= Date.parse(cutoffAt) || Date.parse(cutoffAt) - Date.parse(from) > 31 * 86400000)
      || from && Date.parse(from) < earliest || Date.parse(cutoffAt) <= earliest) return fail("denied", "历史查询须为获准起点后的至多31日窗口，截止不能晚于当前时间");
    if (query.cursor && !query.cutoffAt) return fail("state_conflict", "翻页须保留原截止时间");
    const effective = { ...query, from: railway && earliest && !from ? new Date(earliest).toISOString() : from, cutoffAt };
    const page = query.kind === "tracking" ? await trackingSourcesIn(context, facts, authority, effective) : await scanLogisticsIn(context, facts, effective);
    const allowed: SourceRecord[] = [];
    let pending = false;
    for (const row of page.records) {
      const permitted = query.kind === "tracking" || await authority.recordAllowedIn(facts, row);
      if (Date.parse(row.record.value.updatedAt) < earliest) continue;
      if (!permitted) {
        if (railway) pending = true;
        continue;
      }
      await assertOriginalRecordIn(facts.source, row, facts); allowed.push(row);
    }
    const complete = page.complete && !pending;
    const reason = pending ? "booking_source_unavailable" : complete ? null : "bounded_source_limit";
    const sorted = allowed.sort((a, b) => a.record.value.id.localeCompare(b.record.value.id) || a.record.value.revision - b.record.value.revision);
    const scopeDigest = requestFingerprint({ tenantId: context.tenantId, enterpriseId: current.enterpriseId, connections: connections.map(value => ({ id: value.id, revision: value.revision })),
      userId, scope: facts.scope, orderRevision: facts.order.revision, projectRevision: facts.project?.revision ?? null, fields, kind: query.kind, mode: query.mode, id: query.id ?? null, from: from ?? null, cutoffAt });
    const snapshot = requestFingerprint({ scopeDigest, complete, proof: "proof" in page ? page.proof : null, ...(railway ? { reason } : {}),
      records: sorted.map(row => ({ id: row.record.value.id, revision: row.record.value.revision, digest: recordDigest(row) })) });
    const projected = [];
    for (const row of sorted) {
      const values = await projectLogisticsRows(row, fields, facts);
      if (projected.length + values.length > 20000) return fail("state_conflict", "运输明细超出有界投影，请指定原对象或缩小历史窗口");
      projected.push(...values);
    }
    let offset = 0;
    if (query.cursor) {
      if (pending) return fail("revision_conflict", "原铁路请车依据待核，请重新读取本窗口");
      const parts = query.cursor.split(":");
      if (parts.length !== 2 || parts[0] !== snapshot || !/^\d+$/.test(parts[1]) || !Number.isSafeInteger(Number(parts[1])) || Number(parts[1]) >= projected.length)
        return fail("revision_conflict", "原页水位或读取范围已变化，请重新读取本窗口");
      offset = Number(parts[1]);
    }
    const selected = projected.slice(offset, offset + query.limit);
    await authority.memberIn(context, current.enterpriseId, userId, memberKind);
    await authority.anchorIn(context, current, query.anchor);
    return LogisticsPage.parse({ rows: selected, window: { cutoffAt, from: from ?? null, scopeDigest,
      anchor: query.anchor, watermark: complete ? snapshot : null, complete, reason, basis: "persisted_versions",
      total: complete ? projected.length : null, sourceCount: sorted.length, sourceLimit: LOGISTICS_SOURCE_LIMIT,
      nextCursor: !pending && offset + selected.length < projected.length ? `${snapshot}:${offset + selected.length}` : null } });
  };
}
