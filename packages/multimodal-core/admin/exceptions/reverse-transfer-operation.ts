/** 逆向准备沿原交接收据恢复；缓存仅留原号、版本及来源定位，不保存现场材料或重发命令。 */
import { useRef } from "react";
import { HandoversReceiptLookup, HandoversReceiptSchema, SaveHandover } from "../../src/handovers/contracts";
import { SaveStationStay, SaveStationTask } from "../../src/handovers/station-contracts";
import { ReverseExecutionReference } from "../../src/transport-plans/reverse-execution-contracts";
import { useMultimodalOriginalOperation } from "../transport-resources/operation";

export type ReverseDraftScope = ({ kind: "stay" | "handover"; planId: string; flowId: string; waybillId: string; receiverCommissionId?: string }
  | { kind: "task"; stayId: string; process: "unload" | "load" }) & { enterpriseId: string; recordId?: string };
const locators = {
  stay: SaveStationStay.pick({ operationId: true, id: true, expectedRevision: true, waybillId: true, receiverExecution: true }),
  handover: SaveHandover.pick({ operationId: true, id: true, expectedRevision: true, waybillId: true, receiverExecution: true, stationStayId: true }),
  task: SaveStationTask.pick({ operationId: true, id: true, expectedRevision: true, stayId: true, process: true, outboundWaybillId: true })
};
const actions = { stay: "save_station_stay", handover: "save_handover", task: "save_station_task" } as const;
export function reverseDraftLocator(input: unknown, scope: ReverseDraftScope) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("缺少原逆向保存定位");
  const source = input as Record<string, unknown>, schema = locators[scope.kind];
  const command = schema.parse(Object.fromEntries(Object.keys(schema.shape).filter(key => key in source).map(key => [key, source[key]])));
  if (command.id !== scope.recordId || (scope.recordId ? command.expectedRevision === 0 : command.expectedRevision !== 0))
    throw new Error("原保存对象或版本与当前页面不符");
  if (scope.kind === "task") {
    if (!("stayId" in command) || command.stayId !== scope.stayId || command.process !== scope.process) throw new Error("原作业保存定位不属于本存储或工序");
  } else {
    if (!("receiverExecution" in command) || !("waybillId" in command)) throw new Error("原保存缺少逆向接收引用");
    const reference = ReverseExecutionReference.parse(command.receiverExecution);
    if (command.waybillId !== scope.waybillId || reference.planId !== scope.planId || reference.flowId !== scope.flowId || (reference.commission?.id ?? null) !== (scope.receiverCommissionId ?? null)) throw new Error("原保存来源不属于本逆向段或上段运单");
  }
  return command;
}
export function useReverseDraftOperation(scope: ReverseDraftScope) {
  const original = useRef<ReturnType<typeof reverseDraftLocator> | undefined>(undefined);
  const source = scope.kind === "task" ? `${scope.stayId}:${scope.process}` : `${scope.planId}:${scope.flowId}:${scope.waybillId}:${scope.receiverCommissionId ?? "direct"}`;
  return useMultimodalOriginalOperation({ module: `reverse-${scope.kind}:${source}`, receipt: input => {
    const receipt = HandoversReceiptSchema.parse(input), command = original.current, record = receipt.records[0];
    if (!command || receipt.action !== actions[scope.kind] || receipt.records.length !== 1 || record.kind !== scope.kind
      || record.state !== "draft" || record.revision !== command.expectedRevision + 1 || scope.recordId && record.id !== scope.recordId)
      throw new Error("原交接收据与本次保存对象、版本或动作不符");
    if ("receiverExecution" in command && receipt.orderId !== ReverseExecutionReference.parse(command.receiverExecution).orderId)
      throw new Error("原保存收据不属于本逆向合同");
    return receipt;
  }, lookup: HandoversReceiptLookup.parse, identity: receipt => ({ id: receipt.records[0].id, tenantId: receipt.tenantId, enterpriseId: receipt.enterpriseId }),
    recovery: { command: input => { const command = reverseDraftLocator(input, scope); original.current = command; return command; },
      lookup: (request, operationId, input) => {
        const command = reverseDraftLocator(input, scope);
        if (command.operationId !== operationId) throw new Error("原保存定位与操作号不符");
        original.current = command; return request(`/operations/${operationId}`);
      } } }, scope.recordId, scope.enterpriseId);
}
