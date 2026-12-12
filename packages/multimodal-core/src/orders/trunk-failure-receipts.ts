/** 只核原解除的订单、份额、项目及唯一收据；后继订舱或重订不重写当时失败，也不换号补做。 */
import { createHash } from "node:crypto";
import { MultimodalError } from "../contracts";
import type { OrdersContext, OrdersDependencies } from "./ports";
import type { OrdersReceipt } from "./contracts";
import { ReleaseTrunkFailure, type ReleasedTrunkConditionReference } from "./trunk-failure-contracts";
import { assertTrunkReleasedShare } from "./trunk-failure-share";
import type { WaybillsStore } from "../waybills/ports";

const conflict = (message: string): never => { throw new MultimodalError("state_conflict", message); };
export async function assertTrunkFailureReleaseIn(context: OrdersContext, reference: ReleasedTrunkConditionReference, receipt?: OrdersReceipt, participant?: OrdersDependencies["trunkFailures"]) {
  const operation = await context.store.orders.operation(reference.operationId),
    order = await context.store.orders.version("order", reference.orderId, reference.orderRevision), release = order?.trunkFailureRelease;
  if (operation.status !== "recorded" || !order || !release) return conflict("原成团解除收据或准确订单历史缺失");
  const stored = operation.receipt, command = ReleaseTrunkFailure.parse({ operationId: release.operationId, expectedRevision: release.previousOrderRevision,
    failure: release.source.failure, evidence: release.evidence }), fingerprint = createHash("sha256").update(JSON.stringify([
      order.tenantId, release.appliedBy, "operator", "orders:manage", "release_trunk_failure", `${order.enterpriseId}:${order.id}`, command])).digest("hex");
  const before = await context.store.orders.version("order", order.id, release.previousOrderRevision),
    project = await context.store.orders.projectVersion(reference.projectId, reference.projectRevision),
    parent = await context.store.orders.version("share", release.sourceShareId, release.sourceShareRevision),
    child = await context.store.orders.version("share", reference.shareId, reference.shareRevision);
  if (stored.action !== "release_trunk_failure" || stored.operationId !== reference.operationId || stored.fingerprint !== fingerprint
    || stored.actorId !== release.appliedBy || stored.tenantId !== context.access.tenantId || stored.tenantId !== order.tenantId
    || stored.enterpriseId !== order.enterpriseId || stored.requesterUserId !== order.customerUserId || stored.records.length !== 2
    || JSON.stringify(stored.records) !== JSON.stringify([{ kind: "order", id: order.id, revision: order.revision, state: "cancelled" },
      { kind: "share", id: reference.shareId, revision: 1, state: "open" }])
    || JSON.stringify(stored.projects) !== JSON.stringify([{ id: reference.projectId, revision: reference.projectRevision }])
    || JSON.stringify(release.releasedShare) !== JSON.stringify(reference) || order.updatedAt !== release.appliedAt || order.updatedBy !== release.appliedBy
    || !before || before.state !== "customer_confirmed" || before.trunkFailureRelease || before.tenantId !== order.tenantId || before.enterpriseId !== order.enterpriseId
    || before.customerUserId !== order.customerUserId || JSON.stringify(before.acceptedQuote) !== JSON.stringify(order.acceptedQuote)
    || JSON.stringify(before.acceptedQuote?.terms.trunkFormation) !== JSON.stringify(release.source.condition)
    || !project || !parent || !child || project.requesterUserId !== order.customerUserId || !project.contractIds.includes(order.id)
    || receipt && (receipt.action !== stored.action || receipt.operationId !== stored.operationId || receipt.tenantId !== stored.tenantId
      || receipt.enterpriseId !== stored.enterpriseId || receipt.requesterUserId !== stored.requesterUserId
      || JSON.stringify(receipt.records) !== JSON.stringify(stored.records) || JSON.stringify(receipt.projects) !== JSON.stringify(stored.projects)))
    conflict("原成团解除的指纹、份额、合同及项目结果不一致");
  assertTrunkReleasedShare(project!, parent!, child!, [order]);
  if (release.transport.physicalDisposition === "origin_returned_before_departure") {
    if (!participant?.assertPhysicalIn) return conflict("原实际退还参加者未接，不能据此恢复解除或重新成交");
    await participant.assertPhysicalIn(context, order, release.transport);
  }
  const stores = context.store as Partial<WaybillsStore>, seen = new Set<string>([release.operationId]);
  for (const action of release.transport.actions) {
    const expected = `cancel_${action.kind}`, permission = action.kind === "commission" ? "plans:confirm" : action.kind === "trip" ? "waybills:execute" : "waybills:manage",
      command = { operationId: action.operationId, expectedRevision: action.sourceRevision, evidence: release.evidence },
      fingerprint = createHash("sha256").update(JSON.stringify([order.tenantId, release.appliedBy, "operator", order.enterpriseId, permission, expected, action.id, command])).digest("hex");
    if (seen.has(action.operationId) || action.resultRevision !== action.sourceRevision + 1 || (action.kind === "commission") !== (action.domain === "plans"))
      return conflict("原成团释放包含重复子号或错误的责任域");
    seen.add(action.operationId);
    const original = action.domain === "plans" ? await stores.transportPlans?.operation(action.operationId) : await stores.waybills?.operation(action.operationId);
    if (original?.status !== "recorded" || original.receipt.operationId !== action.operationId || original.receipt.action !== expected
      || original.receipt.actorId !== release.appliedBy || original.receipt.fingerprint !== fingerprint || original.receipt.tenantId !== order.tenantId
      || original.receipt.enterpriseId !== order.enterpriseId || original.receipt.records[0]?.kind !== action.kind || original.receipt.records[0]?.id !== action.id
      || original.receipt.records[0]?.revision !== action.resultRevision || original.receipt.records[0]?.state !== "cancelled")
      return conflict("原成团释放缺少同事务原取消收据，不能视为已释放");
    const version = action.kind === "commission" ? await stores.transportPlans?.version("commission", action.id, action.resultRevision)
      : await stores.waybills?.version(action.kind, action.id, action.resultRevision);
    if (!version || version.tenantId !== order.tenantId || version.enterpriseId !== order.enterpriseId || version.state !== "cancelled"
      || version.updatedBy !== release.appliedBy || "orderId" in version && version.orderId !== order.id)
      return conflict("原取消收据缺少准确业务历史");
  }
}
