/** 已首接未发运的散货全部实际交还后，为原成团解除提供同Native凭据；不移动货物、改合同或退款。 */
import { createHash } from "node:crypto";
import { compare, decimal, exact } from "../billing/decimal";
import type { Order } from "../orders/contracts";
import type { OrdersContext } from "../orders/ports";
import { TrunkOriginReturn } from "../orders/trunk-failure-contracts";
import type { ProjectMovement } from "../transport-plans/project-contracts";
import { projectCargoBalances } from "../transport-plans/project-rules";
import { planConflict, quantity, sumQuantity } from "../transport-plans/rules";
import type { TrunkOriginReturnParticipant } from "../waybills/trunk-failure-release";
import type { MultimodalExceptionsService } from "./service";
import type { ExceptionsContext } from "./ports";
import { assertOriginReturnReceiptIn } from "./origin-return-receipts";
import { assertUnloadedProjectCargoIn } from "../waybills/unloaded-cargo";

async function returnedIn(context: ExceptionsContext, order: Order, movement: ProjectMovement): Promise<TrunkOriginReturn> {
  if (movement.tenantId !== order.tenantId || movement.projectId !== order.projectScope?.projectId || movement.contractId !== order.id
    || movement.source.kind !== "exception" || !movement.source.revision || movement.movementType !== "return")
    return planConflict("退还移动缺少原异常版本及本合同范围");
  const observed = await context.store.exceptions.operation(movement.operationId);
  if (observed.status !== "recorded" || observed.receipt.action !== "confirm_origin_return") return planConflict("退还解除缺少原本人收回收据");
  const receipt = observed.receipt, disposition = await context.store.exceptions.version("disposition", movement.source.id, movement.source.revision),
    actual = disposition?.originReturnConfirmation?.actual;
  if (!disposition || !actual || disposition.projectId !== movement.projectId || disposition.orderId !== order.id || disposition.movementId !== movement.id
    || disposition.customerUserId !== order.customerUserId || disposition.updatedBy !== order.customerUserId || receipt.actorId !== order.customerUserId
    || order.trunkFailureRelease && Date.parse(disposition.updatedAt) > Date.parse(order.trunkFailureRelease.appliedAt)
    || receipt.fingerprint !== createHash("sha256").update(JSON.stringify([order.tenantId, order.customerUserId, "client", null, "orders:self",
      "confirm_origin_return", disposition.id, actual])).digest("hex")) return planConflict("退还解除的原办理人、输入指纹或货物关联不符");
  await assertOriginReturnReceiptIn(context, receipt);
  const cargo = order.allocations.flatMap(line => {
    const amount = sumQuantity(movement.to.filter(value => value.lineId === line.lineId && value.unit === line.unit), value => value.quantity);
    return compare(amount, exact(0n)) > 0 ? [{ lineId: line.lineId, unit: line.unit, quantity: quantity(amount) }] : [];
  });
  if (!cargo.length || movement.to.some(line => !cargo.some(value => value.lineId === line.lineId && value.unit === line.unit)))
    return planConflict("原退还货物不属于本合同准确货物行");
  return TrunkOriginReturn.parse({ dispositionId: disposition.id, dispositionRevision: disposition.revision,
    operationId: receipt.operationId, movementId: movement.id, cargo });
}
/** 核完整根批次及其原首接收据，恢复不受后来其他合同用箱/发运影响。 */
async function rootsIn(context: ExceptionsContext, order: Order, returns: readonly ProjectMovement[]) {
  const repository = context.store.transportPlans.projects, ids = [...new Set(returns.flatMap(value => value.to).map(line => line.batchId))];
  if (!ids.length) return planConflict("原退还没有实际根批次");
  for (const id of ids) {
    const batch = await repository.version("batch", id, 1), received = batch ? await repository.version("movement", batch.originMovementId, 1) : undefined;
    if (!batch || batch.tenantId !== order.tenantId || batch.projectId !== order.projectScope?.projectId || batch.sources.length
      || !received || received.contractId !== order.id || received.projectId !== batch.projectId || received.tenantId !== order.tenantId
      || received.movementType !== "receive" || received.from.length || !received.to.length
      || received.to.some(line => line.batchId !== id || line.lineId !== batch.lineId || line.unit !== batch.unit))
      return planConflict("原退还缺少唯一首接根批次，不能解除后继实收责任");
    const source = await repository.operation(received.operationId);
    if (source.status !== "recorded" || source.receipt.action !== "receive_project_cargo" || source.receipt.actorId !== received.createdBy
      || source.receipt.tenantId !== order.tenantId || source.receipt.enterpriseId !== order.enterpriseId || source.receipt.projectId !== batch.projectId
      || !source.receipt.records.some(value => value.kind === "movement" && value.id === received.id && value.revision === received.revision))
      return planConflict("原首接收据或不可变货物历史缺失");
    const initial = sumQuantity(received.to, value => value.quantity), returned = sumQuantity(returns.flatMap(value => value.to)
      .filter(line => line.batchId === id), value => value.quantity);
    if (compare(initial, exact(0n)) <= 0 || compare(initial, returned) !== 0)
      return planConflict("原退还证明未覆盖本批全部实际首接量，不能解除余下保管责任");
  }
  const cutoff = Math.max(...returns.map(value => Date.parse(value.createdAt))),
    history = (await repository.records(order.projectScope!.projectId, "movement")).filter(value => Date.parse(value.createdAt) <= cutoff
      && [...value.from, ...value.to].some(line => ids.includes(line.batchId)));
  await assertUnloadedProjectCargoIn(context, order, history, true);
  return ids;
}
export function createOriginReturnReleaseParticipant(getExceptions: () => Pick<MultimodalExceptionsService, "workflow">,
  scope: (context: OrdersContext) => ExceptionsContext): TrunkOriginReturnParticipant {
  const native = (original: OrdersContext) => {
    const context = scope(original);
    if (!Object.is(context.store, original.store) || context.access !== original.access || context.principal !== original.principal)
      return planConflict("原退还证明须读取同一Native、当前身份和权限");
    if (context.access.tenantId !== original.access.tenantId) return planConflict("原退还租户范围不符");
    return context;
  };
  return {
    async inspectIn(original, order) {
      const context = native(original);
      if (!order.projectScope || order.tenantId !== context.access.tenantId) return planConflict("退还解除缺少原项目合同范围");
      const repository = context.store.transportPlans.projects, project = await context.store.orders.project(order.projectScope.projectId);
      if (!project || project.tenantId !== order.tenantId || project.requesterUserId !== order.customerUserId || !project.contractIds.includes(order.id))
        return planConflict("退还解除的项目、合同和货主关系不符");
      const positions = await repository.records(project.id, "position"), movements = await repository.records(project.id, "movement"),
        holds = await repository.records(project.id, "hold"), reservations = await repository.records(project.id, "reservation");
      projectCargoBalances(project, positions, movements, reservations, holds);
      const own = positions.filter(value => value.contractId === order.id), ids = new Set(own.map(value => value.batchId)),
        related = movements.filter(value => value.contractId === order.id || [...value.from, ...value.to].some(line => ids.has(line.batchId))
          || value.projectTransfer && [value.projectTransfer.source.orderId, value.projectTransfer.receiver.orderId].includes(order.id));
      const unloaded = await assertUnloadedProjectCargoIn(context, order, related),
        closedCustody = new Set(related.filter(value => unloaded.some(pair => pair.loadId === value.id)).flatMap(value => value.to.map(line => line.positionId)));
      if (!own.length || !ids.size || related.some(value => value.contractId !== order.id || value.projectTransfer
        || value.reversedMovementId && value.movementType !== "unload" || !["receive", "load", "unload", "return"].includes(value.movementType))
        || own.some(value => value.custodianEnterpriseId !== order.enterpriseId || value.receivingFlowId
          || (value.sourceFlowId !== null || value.location.kind === "waybill") && (!closedCustody.has(value.id) || compare(decimal(value.quantity), exact(0n)) !== 0)
          || compare(decimal(value.quantity), exact(0n)) > 0 && value.location.kind !== "returned")
        || holds.some(value => value.state === "frozen" && (value.contractId === order.id || own.some(item => item.id === value.positionId)))
        || reservations.some(value => value.state !== "released" && (value.contractId === order.id || own.some(item => item.id === value.positionId))))
        return planConflict("本片只解除首接散货全部交还且原装卸闭合的责任；保管、发运、交接或未释放占用须沿原处置核清");
      const containerSource = getExceptions().workflow.dependencies.originReturnCargo;
      if (!containerSource) return planConflict("退还解除的原在箱核验尚未接通");
      await containerSource.assertUnpackedIn(context, order);
      const returns = related.filter(value => value.movementType === "return"), proven = await rootsIn(context, order, returns);
      if (proven.length !== ids.size || proven.some(id => !ids.has(id))) return planConflict("原退还证明未覆盖全部本合同实物");
      const references: TrunkOriginReturn[] = [];
      for (const movement of returns) {
        const reference = await returnedIn(context, order, movement);
        if (JSON.stringify(await repository.version("movement", movement.id, 1)) !== JSON.stringify(movement)) return planConflict("原退还移动与不可变历史不符");
        references.push(reference);
      }
      for (const id of proven) {
        const amount = sumQuantity(returns.flatMap(value => value.to).filter(line => line.batchId === id), value => value.quantity),
          current = sumQuantity(own.filter(value => value.batchId === id && value.location.kind === "returned"), value => value.quantity);
        if (compare(amount, current) !== 0) return planConflict("当前已退回位置未覆盖原实际收回量");
      }
      if (!references.length || new Set(references.map(value => value.dispositionId)).size !== references.length)
        return planConflict("原退还证明缺失或重复");
      return references.sort((a, b) => a.dispositionId.localeCompare(b.dispositionId));
    },
    async assertIn(original, order, inputs) {
      const context = native(original), returns: ProjectMovement[] = [], seen = new Set<string>();
      if (!inputs.length || order.tenantId !== context.access.tenantId) return planConflict("原解除缺少本租户退还证明");
      for (const input of inputs) {
        const reference = TrunkOriginReturn.parse(input), movement = await context.store.transportPlans.projects.version("movement", reference.movementId, 1);
        if (!movement || seen.has(movement.id) || JSON.stringify(await returnedIn(context, order, movement)) !== JSON.stringify(reference))
          return planConflict("原解除关联的退还收据与准确货物历史不一致");
        seen.add(movement.id); returns.push(movement);
      }
      await rootsIn(context, order, returns);
    },
  };
}
