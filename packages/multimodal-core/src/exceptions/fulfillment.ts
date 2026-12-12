/** 本合同作业完成与项目最终交付分开计算；跨合同交接只结束本方保管，不增首接或净交付。 */
import { add, compare, decimal, exact, subtract } from "../billing/decimal";
import type { Order } from "../orders/contracts";
import { effectiveOrderAllocations } from "../orders/contract-obligations";
import type { ProjectMovement } from "../transport-plans/project-contracts";
import { CargoLine } from "../transport-plans/contracts";
import { planConflict, quantity, sumQuantity } from "../transport-plans/rules";
import type { ExceptionCargoScope } from "./cargo-scope";
import type { FulfillmentStatus } from "./contracts";

export function contractFulfillmentBalances(order: Order, facts: Awaited<ReturnType<ExceptionCargoScope["facts"]>>): FulfillmentStatus["balances"] {
  if (!facts.project) return facts.balances.map(({ lineId, unit, contracted, received, unreceived, delivered, returned, lost, atNodes, inCustody }) =>
    ({ lineId, unit, contracted, received, unreceived, delivered, returned, lost, atNodes, inCustody }));
  const movements = facts.movements.filter((value): value is ProjectMovement => "projectId" in value);
  return effectiveOrderAllocations(order).map(value => CargoLine.parse(value)).map(line => {
    const matching = (value: { lineId: string; unit: string }) => value.lineId === line.lineId && value.unit === line.unit;
    const first = sumQuantity(movements.filter(value => value.contractId === order.id && value.movementType === "receive").flatMap(value => value.to).filter(matching), value => value.quantity),
      undone = sumQuantity(movements.filter(value => value.contractId === order.id && value.movementType === "receive_reversal").flatMap(value => value.from).filter(matching), value => value.quantity);
    let received = subtract(first, undone), handedOver = exact(0n);
    for (const movement of movements.filter(value => value.movementType === "handover" && value.projectTransfer)) {
      const transfer = movement.projectTransfer!;
      if (transfer.source.orderId === transfer.receiver.orderId) continue;
      const amount = sumQuantity((movement.reversedMovementId ? movement.from : movement.to).filter(matching), value => value.quantity),
        signed = movement.reversedMovementId ? subtract(exact(0n), amount) : amount;
      if (transfer.receiver.orderId === order.id) received = add(received, signed);
      if (transfer.source.orderId === order.id) handedOver = add(handedOver, signed);
    }
    const positions = facts.positions.filter(matching), at = (kind: typeof positions[number]["location"]["kind"]) =>
      sumQuantity(positions.filter(value => value.location.kind === kind), value => value.quantity),
      held = sumQuantity(positions, value => value.quantity);
    // 解除后的有效义务可为零；只有准确原退还证明覆盖全部实收时才保留累计实收而单独核销义务。
    const returnProof = order.trunkFailureRelease?.transport, returnedBeforeDeparture = order.state === "cancelled"
      && returnProof?.physicalDisposition === "origin_returned_before_departure",
      releasedReceived = returnedBeforeDeparture ? sumQuantity((returnProof.originReturns ?? []).flatMap(value => value.cargo).filter(matching), value => value.quantity) : exact(0n),
      outstandingReceived = subtract(received, releasedReceived);
    if (returnedBeforeDeparture && (compare(releasedReceived, received) !== 0 || compare(releasedReceived, at("returned")) !== 0
      || compare(handedOver, exact(0n)) !== 0 || compare(decimal(line.quantity), exact(0n)) !== 0)) planConflict("原退还解除量与累计实收或实际退回不符");
    if (compare(received, exact(0n)) < 0 || compare(outstandingReceived, exact(0n)) < 0 || compare(handedOver, exact(0n)) < 0 || compare(outstandingReceived, decimal(line.quantity)) > 0
      || compare(add(held, handedOver), received) !== 0) planConflict("本合同实收、后继实收及当前保管不守恒，不能据此结单");
    return { lineId: line.lineId, unit: line.unit, contracted: line.quantity, received: quantity(received), unreceived: quantity(subtract(decimal(line.quantity), outstandingReceived)),
      handedOver: quantity(handedOver), delivered: quantity(at("delivered")), returned: quantity(at("returned")), lost: quantity(at("lost")),
      atNodes: quantity(at("node")), inCustody: quantity(at("waybill")) };
  });
}
