/** 企业货源统计以本企业获邀关系定范围，以第一次提交需求的收据和版本定发布。后续派单只扩大获邀范围。 */
import type { financeContext } from "../finance-sources";
import { assertOperationsObject } from "../operations-sources";
import { assertStatisticalObject, usesStatisticalScope } from "./statistics-scope";
import type { InquiryTarget } from "../orders/contracts";
import type { StoredOrdersReceipt } from "../orders/ports";
import { ReportingId, type ReportReference } from "./contracts";
import { knownBy, reportReference, reportingConflict } from "./rules";
import type { ReportingDataset } from "./sources";
import type { ReportServices } from "./transport-facts";

type Context = ReturnType<typeof financeContext>;
export const publicationPrefix = "publication-";

async function authorize(context: Context, services: ReportServices, enterpriseId: string, invitation: InquiryTarget) {
  if (invitation.tenantId !== context.access.tenantId || invitation.enterpriseId !== enterpriseId)
    return reportingConflict("原询价不属于本次获权企业");
  if (context.access.operationsRead) assertOperationsObject(context.access, enterpriseId, invitation);
  else await services.orders.assertReadIn(context, { kind: "inquiry", value: invitation }, "enterprise", enterpriseId);
}

async function submittedIn(context: Context, receipt: StoredOrdersReceipt) {
  const [record, root, target] = receipt.records, { orders } = context.store;
  if (receipt.tenantId !== context.access.tenantId || receipt.enterpriseId !== null || receipt.action !== "submit_demand"
    || record.kind !== "demand" || root?.kind !== "share" || root.state !== "open" || receipt.records.length !== (target ? 3 : 2)
    || record.state !== (target ? "assigned" : "submitted")) return reportingConflict("原提交缺少需求和首份额依据");
  const demand = await orders.version("demand", record.id, record.revision);
  if (!demand?.submittedAt || demand.tenantId !== receipt.tenantId || demand.state !== record.state
    || demand.requesterUserId !== receipt.requesterUserId || demand.updatedBy !== receipt.actorId)
    return reportingConflict("货源发布的原提交版本、时间或办理人不一致");
  if (demand.payload.kind !== "transport") return undefined;
  const share = await orders.version("share", root.id, root.revision);
  if (!share || share.tenantId !== receipt.tenantId || share.demandId !== demand.id || share.parentShareId !== null || share.state !== root.state)
    return reportingConflict("发布原份额与需求不一致");
  if (target) {
    const invited = target.kind === "inquiry" && await orders.version("inquiry", target.id, target.revision);
    if (!invited || invited.tenantId !== receipt.tenantId || invited.shareId !== root.id || invited.demandId !== demand.id
      || invited.state !== "invited" || invited.state !== target.state) return reportingConflict("指定受理的原询价与发布份额不符");
  }
  return { demandId: demand.id, revision: demand.revision, submittedAt: demand.submittedAt, updatedAt: demand.updatedAt,
    scope: target ? "targeted" as const : "pool" as const, originRegion: demand.payload.origin.region,
    destinationRegion: demand.payload.destination.region, routeId: demand.payload.serviceRoute?.id ?? null };
}

export async function publicationsIn(context: Context, services: ReportServices, enterpriseId: string, cutoff: string,
  invitations: AsyncIterable<InquiryTarget[]>) {
  const { orders } = context.store, seen = new Set<string>(), rows: ReportingDataset["freight"] = [];
  if (!orders.demandSubmissions) return { rows, complete: false };
  let complete = true;
  for await (const page of invitations) {
    const ids: string[] = [];
    for (const invitation of page) {
      if (!knownBy(invitation.createdAt, cutoff) || seen.has(invitation.demandId)) continue;
      if (usesStatisticalScope(context)) assertStatisticalObject(context, enterpriseId, invitation);
      else await authorize(context, services, enterpriseId, invitation);
      ids.push(invitation.demandId);
      seen.add(invitation.demandId);
    }
    if (!ids.length) continue;
    const receipts = await orders.demandSubmissions(ids);
    if (receipts.length !== ids.length) complete = false;
    const remaining = new Set(ids);
    for (const receipt of receipts) {
      if (!remaining.delete(receipt.records[0].id)) return reportingConflict("发布收据重复或越出获邀范围");
      const original = await submittedIn(context, receipt);
      if (!original || !knownBy(original.submittedAt, cutoff) || !knownBy(original.updatedAt, cutoff)) continue;
      const { demandId, revision, scope, routeId, destinationRegion } = original;
      rows.push({ reference: reportReference(enterpriseId, "freight", publicationPrefix + demandId, revision),
        business: null, kind: "published", at: original.submittedAt, eventKey: receipt.operationId, quantityTonnes: null,
        region: original.originRegion, publication: { demandId, scope, routeId, destinationRegion } });
    }
  }
  return { rows, complete };
}

export async function publicationReferenceIn(context: Context, services: ReportServices, reference: ReportReference) {
  const { orders } = context.store, { enterpriseId } = reference;
  const id = ReportingId.safeParse(reference.id.slice(publicationPrefix.length));
  if (!id.success || !orders.demandSubmissions) return undefined;
  const page = await orders.page({ kind: "inquiry", enterpriseId, demandId: id.data, limit: 1, offset: 0 }, { kind: "enterprise", enterpriseId });
  const record = page.rows[0];
  if (record?.kind !== "inquiry" || record.value.demandId !== id.data) return undefined;
  await authorize(context, services, enterpriseId, record.value);
  const [receipt] = await orders.demandSubmissions([id.data]);
  const original = receipt && await submittedIn(context, receipt);
  if (!original || original.demandId !== id.data || String(original.revision) !== reference.version) return undefined;
  return { tenantId: receipt.tenantId, enterpriseId, reference, sourceVersion: reference.version, attachments: [],
    fields: [{ label: "原需求", value: original.demandId }, { label: "发布版本", value: reference.version },
      { label: "提交时间", value: original.submittedAt }, { label: "提交范围", value: original.scope === "pool" ? "待受理池" : "指定企业" },
      { label: "起点区域", value: original.originRegion }, { label: "终点区域", value: original.destinationRegion }] };
}
