/** 旧合同逆向位置保留实际保管与原接收分配；缺旧字段只归原合同企业，不按委托接受推定实收。 */
import { z } from "zod";
import type { CargoHold, CargoMovement, CargoPosition, CargoReservation } from "./contracts";
import type { ProjectHold, ProjectMovement, ProjectPosition, ProjectReservation } from "./project-contracts";

const Id = z.string().uuid();
export const ContractReverseCustody = z.object({ enterpriseId: Id, sourceFlowId: Id.nullable(),
  receivingFlowId: Id.nullable(), receivingCommissionId: Id.nullable() }).strict();
export const ContractReverseAllocation = z.object({ enterpriseId: Id, flowId: Id,
  sourceFlowId: Id.nullable(), commissionId: Id.nullable() }).strict();

export function reversePositionCustody(value: CargoPosition | ProjectPosition) {
  return "projectId" in value ? { enterpriseId: value.custodianEnterpriseId, sourceFlowId: value.sourceFlowId,
    receivingFlowId: value.receivingFlowId ?? null, receivingCommissionId: value.receivingCommissionId ?? null }
    : { enterpriseId: value.reverseCustody?.enterpriseId ?? value.enterpriseId, sourceFlowId: value.reverseCustody?.sourceFlowId ?? null,
      receivingFlowId: value.reverseCustody?.receivingFlowId ?? null, receivingCommissionId: value.reverseCustody?.receivingCommissionId ?? null };
}
export function reverseReservationEnterprise(value: CargoReservation | ProjectReservation) {
  return "projectId" in value ? value.executorEnterpriseId : value.reverseAllocation?.enterpriseId ?? value.enterpriseId;
}
export function reverseMovementEnterprise(value: CargoMovement | ProjectMovement) {
  return "projectId" in value ? value.actorEnterpriseId : value.reverseActorEnterpriseId ?? value.enterpriseId;
}
export function reverseHoldEnterprise(value: CargoHold | ProjectHold) {
  return "projectId" in value ? value.responsibleEnterpriseId : value.reverseResponsibleEnterpriseId ?? value.enterpriseId;
}
