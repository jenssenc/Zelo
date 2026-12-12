/** 请车普通操作复用原持久恢复；只留原号、动作和订舱定位，未知后仅GET原收据，不缓存联系人或货物命令。 */
import { useRef } from "react";
import { WaybillReceiptLookup, WaybillReceiptSchema } from "../../src/waybills/contracts";
import { RailwayRecoveryLocator, type RailwayRequestAction } from "../../src/waybills/rail-requests/contracts";
import { useMultimodalOriginalOperation } from "../transport-resources/operation";

const paths: Record<Exclude<RailwayRequestAction, "create_rail_request">, string> = { record_rail_arrival: "arrival", record_rail_plan: "internal-plan",
  submit_rail_request: "submission", observe_rail_request: "external-observation", record_rail_allocation: "allocations", record_rail_loading: "loading-documents",
  request_rail_cancellation: "cancellation-request", release_rail_request: "release" };
export function useRailwayRequestOperation(enterpriseId: string, bookingId?: string, sourceKey = "original") {
  const action = useRef<RailwayRequestAction | undefined>(undefined);
  const original = useMultimodalOriginalOperation({ module: "railway-requests:" + sourceKey, receipt: input => {
    const receipt = WaybillReceiptSchema.parse(input);
    if (receipt.records[0]?.kind !== "booking") throw new Error("原请车办理没有准确订舱结果"); return receipt;
  }, lookup: WaybillReceiptLookup.parse, identity: receipt => ({ id: receipt.records[0].id, tenantId: receipt.tenantId, enterpriseId: receipt.enterpriseId }),
  recovery: { command: input => {
    if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("原请车恢复定位缺失");
    const value = input as Record<string, unknown>;
    return RailwayRecoveryLocator.parse("action" in value ? value : { operationId: value.operationId, action: action.current, ...(bookingId ? { bookingId } : {}) });
  }, lookup: async (request, operationId, input) => {
    const locator = RailwayRecoveryLocator.parse(input);
    if (locator.operationId !== operationId || locator.bookingId !== bookingId) throw new Error("原请车恢复定位与当前对象不符");
    const result = WaybillReceiptLookup.parse(await request(`/enterprises/${enterpriseId}/railway-request-operations/${operationId}`, { retryAuthentication: false }));
    if (result.status === "recorded" && (result.receipt.action !== locator.action || bookingId && result.receipt.records[0].id !== bookingId))
      throw new Error("原收据不属于本次请车动作"); return result;
  } } }, bookingId, enterpriseId);
  return { ...original, executeRailway: (next: RailwayRequestAction, command: Record<string, unknown>) => {
    if (next === "create_rail_request" ? Boolean(bookingId) : !bookingId) throw new Error("请车动作与原订舱定位不符");
    action.current = next;
    const path = next === "create_rail_request" ? `/enterprises/${enterpriseId}/railway-requests`
      : `/enterprises/${enterpriseId}/railway-requests/${bookingId}/${paths[next]}`;
    return original.execute(path, command);
  } };
}
