/** 两端共用的纯容差约束，不依赖服务端工作流；读取只取原接受快照，调用者仍须先核订单读取权。 */
import type { ContractTerms, DemandPayload, Order } from "./contracts";
import { MultimodalError } from "../contracts";
import { ContractMeasurementToleranceSource, type ContractMeasurementTolerance } from "./measurement-tolerance-contracts";

const orderConflict = (message: string): never => { throw new MultimodalError("state_conflict", message); };

export function validateContractMeasurementTolerances(terms: ContractTerms, payload: DemandPayload): void {
  const rows = terms.measurementTolerances ?? [];
  if (!rows.length) return;
  if (payload.kind !== "transport") orderConflict("独立服务合同不能填写货物复磅容差");
  if (new Set(rows.map(value => value.lineId)).size !== rows.length) orderConflict("同一合同货物行的复磅容差不能重复");
  for (const row of rows) {
    const cargo = payload.kind === "transport" ? payload.cargo.find(value => value.lineId === row.lineId) : undefined;
    if (!cargo || cargo.title !== row.cargoTitle) orderConflict("复磅容差须沿本次原货物份额及名称快照，不能借其他货物条款");
  }
}

export function orderMeasurementTolerance(order: Order, lineId: string): ContractMeasurementToleranceSource {
  const quote = order.acceptedQuote;
  if (!quote || quote.state !== "accepted" || !quote.acceptedAt || !quote.acceptedBy
    || quote.id !== order.quoteId || quote.version !== order.quoteVersion || quote.tenantId !== order.tenantId
    || quote.enterpriseId !== order.enterpriseId || quote.customerId !== order.customerId || quote.customerUserId !== order.customerUserId
    || quote.demandId !== order.demandId || quote.shareId !== order.shareId || quote.acceptedBy !== order.acceptedBy
    || quote.acceptedAt !== order.acceptedAt || quote.acceptedBy !== order.customerUserId)
    return ContractMeasurementToleranceSource.parse({ status: "unavailable", reason: "missing_accepted_quote" });
  const rows: ContractMeasurementTolerance[] = (quote.terms.measurementTolerances ?? []).filter(value => value.lineId === lineId);
  if (!rows.length) return ContractMeasurementToleranceSource.parse({ status: "unavailable", reason: "missing_contract_tolerance" });
  if (rows.length !== 1) return ContractMeasurementToleranceSource.parse({ status: "unavailable", reason: "ambiguous_contract_tolerance" });
  return ContractMeasurementToleranceSource.parse({ status: "known", quoteId: quote.id, quoteVersion: quote.version, tolerance: rows[0] });
}
