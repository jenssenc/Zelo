/** 原数量参加者共用的订舱预留拆分／恢复；调用方先核真实执行范围，仍用原位置锁、CAS与数量守恒。 */
import { add, compare, decimal, exact, subtract } from "../billing/decimal";
import { Id } from "../enterprise-contracts";
import type { CargoHold, CargoPosition, CargoReservation } from "./contracts";
import type { ProjectHold, ProjectPosition, ProjectReservation } from "./project-contracts";
import { expectPlanRevision } from "./context";
import { planConflict, positive, positionAvailability, quantity } from "./rules";

type Position = CargoPosition | ProjectPosition;
type Reservation = CargoReservation | ProjectReservation;
type Identity = Pick<Position, "id" | "revision" | "createdBy" | "createdAt">;
type Stamp = Pick<Position, "id" | "tenantId" | "revision" | "createdBy" | "createdAt" | "updatedBy" | "updatedAt">;
export type BookingCargoChange<R extends Reservation, P extends Position> = { kind: "reservation"; value: R } | { kind: "position"; value: P };
export interface BookingCargoPort<R extends Reservation, P extends Position> {
  facts(): Promise<{ positions: P[]; reservations: R[]; holds: Array<CargoHold | ProjectHold> }>;
  lock(ids: readonly string[]): Promise<void>;
  ownsReservation(value: R): void;
  ownsPosition(value: P): void;
  stamp(previous?: Identity): Stamp;
  save(changes: BookingCargoChange<R, P>[]): Promise<void>;
  now(): string;
}
type Line = { positionId: string; expectedRevision: number; lineId: string; quantity: string };
async function locked<R extends Reservation, P extends Position>(port: BookingCargoPort<R, P>, bookingId: string) {
  Id.parse(bookingId);
  const before = await port.facts(), ids = before.reservations.filter(value => value.bookingId === bookingId).map(value => value.positionId);
  if (!ids.length) planConflict("原订舱没有可核对的货物预留");
  await port.lock(ids);
  const facts = await port.facts();
  for (const value of facts.reservations.filter(value => value.bookingId === bookingId)) port.ownsReservation(value);
  return facts;
}

export async function allocateBookingCargoIn<R extends Reservation, P extends Position>(port: BookingCargoPort<R, P>, bookingId: string,
  waybillId: string, lines: readonly Line[], evidence: string) {
  Id.parse(waybillId);
  if (!lines.length || lines.length > 100 || new Set(lines.map(value => value.positionId)).size !== lines.length) planConflict("原订舱转配位置不能为空或重复");
  const facts = await locked(port, bookingId), changes: BookingCargoChange<R, P>[] = [], result: R[] = [];
  if (facts.reservations.some(value => value.bookingId === bookingId && value.waybillId === waybillId && value.state !== "released"))
    planConflict("本运单已承接原订舱预留，须按原操作核对");
  for (const line of lines) {
    const originals = facts.reservations.filter(value => value.bookingId === bookingId && value.waybillId === null
      && value.state === "reserved" && value.positionId === line.positionId), position = facts.positions.find(value => value.id === line.positionId);
    if (originals.length !== 1 || !position || position.lineId !== line.lineId) planConflict("转配须沿原订舱准确且唯一的剩余货物位置");
    expectPlanRevision(position, line.expectedRevision); port.ownsPosition(position);
    const original = originals[0], amount = positive(line.quantity, original.unit);
    if (position.batchId !== original.batchId || position.lineId !== original.lineId || position.unit !== original.unit
      || compare(amount, decimal(original.quantity)) > 0) planConflict("本批转配超出原订舱预留或改变原货物关系");
    positionAvailability(position, facts.reservations, facts.holds);
    const remaining = subtract(decimal(original.quantity), amount);
    if (compare(remaining, exact(0n)) === 0) {
      const value = { ...original, ...port.stamp(original), waybillId, evidence } as R;
      result.push(value); changes.push({ kind: "reservation", value });
    } else {
      // 原预留只减去本批；另一批和未批复余量仍引用同一订舱，不再占一次货物。
      changes.push({ kind: "reservation", value: { ...original, ...port.stamp(original), quantity: quantity(remaining), evidence } as R });
      const value = { ...original, ...port.stamp(), quantity: line.quantity, waybillId, evidence } as R;
      result.push(value); changes.push({ kind: "reservation", value });
    }
    changes.push({ kind: "position", value: { ...position, ...port.stamp(position) } as P });
  }
  await port.save(changes); return result;
}

export async function restoreBookingCargoIn<R extends Reservation, P extends Position>(port: BookingCargoPort<R, P>, bookingId: string,
  waybillId: string, reservationIds: readonly string[], evidence: string) {
  const facts = await locked(port, bookingId), originals = reservationIds.map(id => facts.reservations.find(value => value.id === id));
  if (!originals.length || new Set(reservationIds).size !== originals.length || new Set(originals.map(value => value?.positionId)).size !== originals.length
    || originals.some(value => !value || value.bookingId !== bookingId || value.waybillId !== waybillId || value.state !== "released"))
    planConflict("订舱恢复须在本运单原取消／实际卸回已释放准确预留后办理");
  const changes: BookingCargoChange<R, P>[] = [], result: R[] = [];
  for (const value of originals as R[]) {
    const position = facts.positions.find(position => position.id === value.positionId), remaining = facts.reservations.filter(original =>
      original.bookingId === bookingId && original.positionId === value.positionId && original.state === "reserved" && original.waybillId === null);
    if (!position || remaining.length > 1 || position.batchId !== value.batchId || position.lineId !== value.lineId || position.unit !== value.unit)
      planConflict("原实物卸回位置或订舱剩余关系不符");
    port.ownsPosition(position);
    if (compare(decimal(value.quantity), positionAvailability(position, facts.reservations, facts.holds).free) > 0)
      planConflict("卸回货物已冻结或发生其他占用，不能冒造恢复量");
    const original = remaining[0], restored = original
      ? { ...original, ...port.stamp(original), quantity: quantity(add(decimal(original.quantity), decimal(value.quantity))), evidence } as R
      : { ...value, ...port.stamp(), state: "reserved", waybillId: null, endedAt: null, evidence } as R;
    result.push(restored); changes.push({ kind: "reservation", value: restored }, { kind: "position", value: { ...position, ...port.stamp(position) } as P });
  }
  await port.save(changes); return result;
}

export async function releaseBookingCargoIn<R extends Reservation, P extends Position>(port: BookingCargoPort<R, P>, bookingId: string, evidence: string) {
  const facts = await locked(port, bookingId), originals = facts.reservations.filter(value => value.bookingId === bookingId && value.state !== "released");
  if (originals.some(value => value.state !== "reserved" || value.waybillId !== null)) planConflict("订舱仍有实际运单或装载责任，不能按外部取消释放");
  const changes: BookingCargoChange<R, P>[] = originals.map(value => ({ kind: "reservation", value: { ...value, ...port.stamp(value), state: "released", endedAt: port.now(), evidence } as R }));
  for (const id of new Set(originals.map(value => value.positionId))) {
    const position = facts.positions.find(value => value.id === id);
    if (!position) planConflict("原订舱预留位置缺失"); port.ownsPosition(position);
    changes.push({ kind: "position", value: { ...position, ...port.stamp(position) } as P });
  }
  await port.save(changes);
}
