/** 出站关闭复核双份原结果、原作业和当前领域对象；不把队列成功或人工说明当作业务完成。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import type { z } from "zod";
import type { CarrierBusinessOutcome, CarrierConnection } from "../carriers/contracts";
import type { CarrierContext } from "../carriers/ports";
import type { CarrierSourceNative } from "../carrier-sources/ports";
import type { LogisticsAuthority } from "./authority";
import type { CarrierLogisticsOptions } from "./ports";
import { OutboundOriginalQuery } from "./outbound-contracts";
import { createCarrierOutboundReader } from "./outbound-reads";
import { originalRecordIn } from "./records";
import { currentTransportRecord, exchangeRecordAllowed, transportFamily } from "./record-access";
import type { LogisticsAnchor } from "./contracts";
export function createCarrierOutboundClosure<Native extends CarrierSourceNative>(options: CarrierLogisticsOptions<Native>, authority: LogisticsAuthority<Native>) {
  const reader = createCarrierOutboundReader(options, authority);
  return async (context: CarrierContext<Native>, connection: CarrierConnection, userId: string, query: z.infer<typeof OutboundOriginalQuery>) => {
    const original = await reader.evidenceIn(context, connection, userId, query), view = original?.view, evidence = original?.evidence;
    const pending = (reason: string) => ({ status: "pending_authority" as const, reason, evidenceDigest: view?.evidenceDigest ?? null });
    if (!view || !view.job?.originalOperationId || !evidence || view.issues.length
      || !["completed", "rejected"].includes(view.business)) return pending("原出站作业、远端及本地业务依据尚未核齐");
    return verifyCarrierOutboundBusiness(context, connection, userId, query.anchor, authority, evidence, view.evidenceDigest);
  };
}
/** 事件与命令共用完整对象集合、同号领域收据及当前原对象检查。 */
export async function verifyCarrierOutboundBusiness<Native extends CarrierSourceNative>(context: CarrierContext<Native>, connection: CarrierConnection,
  userId: string, anchor: LogisticsAnchor, authority: LogisticsAuthority<Native>,
  evidence: { operationId: string; remote: { business: CarrierBusinessOutcome | null }; local: CarrierBusinessOutcome }, evidenceDigest: string) {
    const pending = (reason: string) => ({ status: "pending_authority" as const, reason, evidenceDigest });
    const remote = evidence.remote.business, local = evidence.local;
    if (!remote || remote.state !== local.state || !["completed", "rejected"].includes(local.state) || !local.records.length || remote.records.length !== local.records.length
      || requestFingerprint(remote.originalReference) !== requestFingerprint(local.originalReference))
      return pending("原远端与本地对象集合或终态不一致");
    const facts = await authority.anchorIn(context, connection, anchor), sourceRefs = [];
    const localKeys = local.records.map(record => { const ref = transportFamily(record.type, Boolean(facts.scope.projectId)); return `${ref?.family}:${ref?.kind}:${record.id}:${record.revision}`; });
    if (new Set(localKeys).size !== localKeys.length) return pending("原出站本地对象重复，不能核定完整结果");
    for (const record of local.records) {
      const matching = remote.records.filter(item => item.type === record.type && item.id === record.id && item.revision === record.revision && item.state === record.state);
      const ref = transportFamily(record.type, Boolean(facts.scope.projectId));
      if (matching.length !== 1 || !ref) return pending("原远端与本地对象修订、状态未对应");
      const value = await originalRecordIn(facts.source, ref.family, ref.kind, record.id, record.revision, facts);
      if (!value || !("state" in value.record.value) || value.record.value.state !== record.state || !await exchangeRecordAllowed(context, authority, facts, userId, value))
        return pending("原出站结果缺少获权领域版本");
      const repository = ref.family === "project_plans" ? facts.source.plans.projects : facts.source[ref.family], operation = await repository.operation(evidence.operationId);
      const expected = local.records.filter(item => transportFamily(item.type, Boolean(facts.scope.projectId))?.family === ref.family);
      if (operation.status !== "recorded" || operation.receipt.tenantId !== context.tenantId || operation.receipt.operationId !== evidence.operationId
        || operation.receipt.records.length !== expected.length
        || !operation.receipt.records.some(item => item.kind === ref.kind && item.id === record.id && item.revision === record.revision && (!("state" in item) || item.state === record.state)))
        return pending("出站结果缺少完整的同号原领域收据");
      const current = await currentTransportRecord(facts, value);
      if (!current || !await exchangeRecordAllowed(context, authority, facts, userId, current)) return pending("出站当前原对象或读取范围未核齐");
      if (requestFingerprint(current) !== requestFingerprint(value)) return { status: "different" as const, reason: "出站当前原对象已变化，须核修复关联", evidenceDigest };
      sourceRefs.push(record);
    }
    return { status: "ready" as const, reason: "原出站、作业、双方业务结果与当前原对象相符", evidenceDigest: requestFingerprint({ view: evidenceDigest, evidence, sourceRefs }) };
}
