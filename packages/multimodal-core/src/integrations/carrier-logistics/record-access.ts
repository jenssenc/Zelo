/** 交换对象名只映射已有运输schema；逐对象复用合同/委托和轨迹保管规则。 */
import { serviceClock } from "@rental-os/platform-server/service-identities";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import type { CarrierContext } from "../carriers/ports";
import type { CarrierSourceNative } from "../carrier-sources/ports";
import type { LogisticsAuthority, LogisticsFacts } from "./authority";
import { WaybillRecordKind } from "../../waybills/contracts";
import { originalRecordIn, SourceRecord } from "./records";
import { trackingSourcesIn } from "./tracking";
import { fail } from "../carriers/rules";
export function transportFamily(type: string, project = false): { family: SourceRecord["family"]; kind: string } | undefined {
  const kind = type.split(".").at(-1)!;
  // 明确的计划单证类型保留原领域；共享document尾名不授予承运单证读取权。
  if (type === "plans.document") return { family: "plans", kind: "document" };
  if (kind === "project_plan" || kind === "project-plan") return { family: "project_plans", kind: "plan" };
  if (WaybillRecordKind.safeParse(kind).success) {
    // document在计划域也存在；限定原waybills命名空间，不将其他领域同名对象当作承运单证。
    if (type.includes(".") && type !== `waybills.${kind}`) return undefined;
    return { family: "waybills", kind };
  }
  if (["handover", "stay", "task"].includes(kind)) return { family: "handovers", kind };
  if (["binding", "tracking"].includes(kind)) return { family: "containers", kind };
  if (["plan", "commission", "position", "movement"].includes(kind)) return { family: project && kind !== "commission" ? "project_plans" : "plans", kind };
  return undefined;
}
export async function currentTransportRecord<Native extends CarrierSourceNative>(facts: LogisticsFacts<Native>, original: SourceRecord) {
  const source = facts.source, kind = original.record.kind, id = original.record.value.id, family = original.family;
  const value = family === "project_plans" ? await source.plans.projects.get(kind as "plan", id) : family === "plans" ? await source.plans.get(kind as "plan", id)
    : family === "waybills" ? await source.waybills.get(WaybillRecordKind.parse(kind), id) : family === "handovers" ? await source.handovers.get(kind as "handover", id) : await source.containers.get(kind as "binding", id);
  if (!value) return undefined;
  const saved = await originalRecordIn(source, family, kind, id, value.revision, facts);
  if (saved && family === "waybills" && requestFingerprint(saved) !== requestFingerprint(SourceRecord.parse({ family, record: { kind, value } })))
    return fail("state_conflict", "承运结果当前对象与原仓储准确版本不符");
  return saved;
}
export async function exchangeRecordAllowed<Native extends CarrierSourceNative>(context: CarrierContext<Native>, authority: LogisticsAuthority<Native>, facts: LogisticsFacts<Native>, userId: string, record: SourceRecord) {
  await authority.memberIn(context, facts.scope.enterpriseId, userId, record.record.kind, record.family);
  if (record.family !== "containers" || record.record.kind !== "tracking") return authority.recordAllowedIn(facts, record);
  const result = await trackingSourcesIn(context, facts, authority, { anchor: facts.anchor, kind: "tracking", mode: "history", id: record.record.value.id,
    limit: 99, cutoffAt: (await serviceClock(context.native)).toISOString() });
  return result.complete && result.records.some(value => value.record.value.id === record.record.value.id && value.record.value.revision === record.record.value.revision);
}
