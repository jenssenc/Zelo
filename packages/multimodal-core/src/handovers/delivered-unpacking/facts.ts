/** 从原签收收据定位实际交付移动及整箱清单；保持已交付数量账为权威。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { compare, decimal, exact } from "../../billing/decimal";
import type { Delivery } from "../../exceptions/contracts";
import type { ExceptionsWorkflow } from "../../exceptions/context";
import type { ExceptionsContext } from "../../exceptions/ports";
import { expectPlanRevision } from "../../transport-plans/context";
import { planConflict } from "../../transport-plans/rules";
import type { ContainersContext } from "../containers/ports";
import { bindingCargo, currentSeal } from "../containers/facts";

export type Ref = { id: string; version: number };
export const sameRef = (left: Ref, right: Ref) => left.id === right.id && left.version === right.version;
export const asRef = (value: { id: string; revision: number }) => ({ id: value.id, version: value.revision });
type Context = ExceptionsContext & ContainersContext;
const exactValue = (a: unknown, b: unknown) => requestFingerprint(a) === requestFingerprint(b);
const unique = (rows: readonly string[]) => new Set(rows).size === rows.length;
const sameQuantity = (a: string, b: string) => compare(decimal(a), decimal(b)) === 0;

export async function originalSealedDeliveryIn(workflow: ExceptionsWorkflow, context: Context, delivery: Delivery) {
  const order = await workflow.order(context, delivery.orderId), signature = delivery.signature;
  if (order.projectScope || delivery.projectId || delivery.state !== "confirmed" || signature?.method !== "customer_platform" || !signature.signerUserId
    || delivery.tenantId !== order.tenantId || delivery.enterpriseId !== order.enterpriseId || delivery.customerUserId !== order.customerUserId
    || signature.signerUserId !== order.customerUserId || !delivery.wholeBoxTransfer || !delivery.movementId)
    return planConflict("须沿本合同客户本人已确认的原封箱签收办理");
  const historical = await context.store.exceptions.version("delivery", delivery.id, delivery.revision),
    authority = await context.store.exceptions.version("authority", signature.authorityId, signature.authorityRevision),
    movement = await context.store.transportPlans.get("movement", delivery.movementId);
  if (!historical || !exactValue(delivery, historical) || !authority || authority.id !== signature.authorityId || authority.revision !== signature.authorityRevision
    || authority.orderId !== order.id || authority.tenantId !== order.tenantId || authority.enterpriseId !== order.enterpriseId || authority.state !== "active"
    || authority.signerUserId !== signature.signerUserId || Date.parse(signature.signedAt) < Date.parse(authority.validFrom) || Date.parse(signature.signedAt) > Date.parse(authority.validUntil)
    || !movement || movement.id !== delivery.movementId || movement.tenantId !== order.tenantId || movement.enterpriseId !== order.enterpriseId || movement.orderId !== order.id
    || movement.movementType !== "deliver" || movement.source.kind !== "exception" || movement.source.id !== delivery.id || movement.source.revision !== delivery.revision
    || movement.occurredAt !== signature.signedAt || movement.from.length !== movement.to.length || movement.to.length !== delivery.deliveredPositionIds.length
    || !unique(movement.from.map(row => row.positionId)) || !unique(movement.to.map(row => row.positionId)) || !unique(delivery.deliveredPositionIds)
    || movement.to.some(row => !delivery.deliveredPositionIds.includes(row.positionId)))
    return planConflict("未找到与原签收版本、本人授权相符的交付移动");
  const receipt = await context.store.exceptions.operation(movement.operationId);
  if (receipt.status !== "recorded" || receipt.receipt.action !== "confirm_delivery" || receipt.receipt.operationId !== movement.operationId
    || receipt.receipt.actorEnterpriseId !== null || receipt.receipt.actorId !== signature.signerUserId || receipt.receipt.tenantId !== order.tenantId
    || receipt.receipt.orderId !== order.id || receipt.receipt.enterpriseId !== order.enterpriseId
    || !receipt.receipt.records.some(row => row.kind === "delivery" && row.id === delivery.id && row.revision === delivery.revision && row.state === "confirmed"))
    return planConflict("原交付移动缺少同一次本人签收收据");
  return { order, signature, movement, boxes: delivery.wholeBoxTransfer.boxes };
}
export type OriginalSealedDelivery = Awaited<ReturnType<typeof originalSealedDeliveryIn>>;

export async function deliveredBoxIn(context: Context, delivery: Delivery, source: OriginalSealedDelivery, reference: Ref, at: string, lock = false) {
  const found = source.boxes.filter(row => sameRef(row.container, reference)), box = found[0], { order, movement } = source;
  if (found.length !== 1 || !box.received || !unique(box.positionIds) || !unique(box.bindings.map(row => row.id)))
    return planConflict("须选择准确且已核验的原封箱");
  const container = await context.store.containers.get("container", box.container.id);
  expectPlanRevision(container, box.container.version);
  if (!container || container.id !== box.container.id || container.tenantId !== order.tenantId || container.state !== "active"
    || container.registry !== box.received.registry || container.identifier !== box.received.identifier || container.containerType !== box.containerType)
    return planConflict("原物理箱或其准确登记版本已变化");
  const bySource = new Map(movement.from.map((row, index) => [row.positionId, { previous: row, delivered: movement.to[index] }]));
  const delivered = box.positionIds.map(id => bySource.get(id));
  if (delivered.some(pair => !pair || pair.previous.lineId !== pair.delivered.lineId || pair.previous.batchId !== pair.delivered.batchId
    || pair.previous.unit !== pair.delivered.unit || !sameQuantity(pair.previous.quantity, pair.delivered.quantity) || compare(decimal(pair.delivered.quantity), exact(0n)) <= 0))
    return planConflict("原整箱签收未完整交付各货物行");
  const deliveredPositions = new Map(delivered.map(pair => [pair!.delivered.positionId, pair!.delivered]));
  if (lock) await context.store.transportPlans.lockPositions([...deliveredPositions.keys()].sort());
  const bindings = (await context.store.containers.bindings({ containerId: container.id })).filter(value => value.state === "packed");
  if (bindings.length !== box.bindings.length || !unique(bindings.map(value => value.id)) || bindings.some(value => value.tenantId !== order.tenantId
    || value.orderId !== order.id || value.enterpriseId !== order.enterpriseId || value.containerId !== container.id
    || value.containerRevision !== container.revision || !box.bindings.some(ref => sameRef(asRef(value), ref))))
    return planConflict("原箱仍在箱的货物须完全等于本次签收清单；不得处理其他合同或只拆一部分");
  const covered = new Set<string>();
  for (const binding of bindings) {
    const stored = await context.store.containers.version("binding", binding.id, binding.revision);
    if (!stored || !exactValue(stored, binding) || Date.parse(binding.packedAt) >= Date.parse(at)) return planConflict("缺少准确装箱版本或实际开箱时间不符");
    for (const { present } of await bindingCargo(context, binding)) for (const current of present) {
      const original = deliveredPositions.get(current.id);
      if (covered.has(current.id) || !original || current.location.kind !== "delivered" || current.location.evidenceId !== delivery.id
        || current.batchId !== original.batchId || current.lineId !== original.lineId || current.unit !== original.unit || !sameQuantity(current.quantity, original.quantity))
        return planConflict("原箱货已经部分退回、变更或无法证实实物归属，不能结束装箱区间");
      covered.add(current.id);
    }
  }
  if (!covered.size || covered.size !== deliveredPositions.size) return planConflict("原箱完整装箱关系无法核实");
  const reservations = await context.store.transportPlans.records(order.id, "reservation"), holds = await context.store.transportPlans.records(order.id, "hold");
  if (reservations.some(row => row.state === "reserved" && covered.has(row.positionId)) || holds.some(row => row.state === "frozen" && covered.has(row.positionId)))
    return planConflict("原货物有待处理的冻结或预留，须沿原处置核清");
  const seal = await currentSeal(context, container.id), atUnpack = await currentSeal(context, container.id, at);
  if ((seal?.seal ?? null) !== box.received.seal || !exactValue(seal && asRef(seal), box.sealReference) || !exactValue(seal, atUnpack)
    || seal && (seal.tenantId !== order.tenantId || seal.containerId !== container.id)) return planConflict("开箱前封志与原签收不一致，须据实处理差异");
  return { container, bindings: bindings.sort((left, right) => left.id.localeCompare(right.id)), seal: box.received.seal };
}
