/** 保存和提交均在原订单事务读取地址权威；已提交需求/报价/合同不追随地址簿后续变更。 */
import type { z } from "zod";
import { DemandPayload, type DemandDraftInput } from "./contracts";
import type { DemandAddressSelections, DemandAddressSnapshots } from "./address-selection";
import { DemandAddressSnapshots as Snapshots } from "./address-selection";
import type { OrdersContext } from "./ports";
import { orderConflict, type OrdersWorkflow } from "./context";
export async function resolveDemandAddressesIn(workflow: OrdersWorkflow, context: OrdersContext, input: z.infer<typeof DemandDraftInput>, selections: DemandAddressSelections | undefined, previous?: DemandAddressSnapshots) {
  const payload = structuredClone(input) as Record<string, unknown>, snapshots: DemandAddressSnapshots = {}, keys = input.kind === "transport" ? ["origin", "destination"] as const : ["contact"] as const;
  if (selections && Object.keys(selections).some(key => !keys.includes(key as never))) orderConflict("地址选择与本需求类型不符");
  for (const key of keys) {
    const selected = selections?.[key], prior = previous?.[key];
    if (selected?.kind === "manual") continue;
    if (!selected && !prior) continue;
    const addresses = workflow.dependencies.addresses;
    if (!addresses) orderConflict("原地址快照参加者未接，不能把前端地址字段冒充地址簿快照");
    const purpose = key === "origin" || key === "contact" ? "sender" : "recipient";
    const reference = selected?.kind === "default" ? await addresses!.defaultAddressReferenceIn(context, selected.book, purpose)
      : selected?.kind === "reference" ? selected.reference : prior!.reference;
    if (!reference || reference.purpose !== purpose) orderConflict("当前没有该用途的默认地址或引用用途不符，请明确选择地址");
    const snapshot = await addresses!.addressSnapshotIn(context, reference!);
    if (snapshot.tenantId !== context.access.tenantId || snapshot.reference.id !== reference!.id || snapshot.reference.revision !== reference!.revision || snapshot.reference.purpose !== purpose
      || JSON.stringify(snapshot.reference.book) !== JSON.stringify(reference!.book)) orderConflict("原地址快照与所选引用不符");
    const book = reference!.book, owner = snapshot.owner;
    if (book.kind === "personal" ? owner.kind !== "personal" || owner.userId !== context.access.userId
      : owner.kind !== "customer" || owner.enterpriseId !== book.enterpriseId || owner.customerId !== book.customerId) orderConflict("原地址快照归属与所选地址簿不符");
    if (!selected && prior && payload[key] && JSON.stringify(payload[key]) !== JSON.stringify(prior.demandAddress)) orderConflict("草稿仍绑定地址簿引用；更换地址须重新选择或明确改为手填");
    snapshots[key] = snapshot; payload[key] = snapshot.demandAddress;
  }
  return { payload: DemandPayload.parse(payload), addressSnapshots: Object.keys(snapshots).length ? Snapshots.parse(snapshots) : undefined };
}
