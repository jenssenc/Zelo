/** 逆向委托保存保留准确批次和完整命令；恢复只读原号，不生成后继提交。 */
import { useRef } from "react";
import { PlansReceiptLookup, PlansReceiptSchema, SaveCommission } from "../../src/transport-plans/contracts";
import { useMultimodalOriginalOperation } from "../transport-resources/operation";
export function useCommissionSaveOperation(enterpriseId: string, orderId: string, recordId?: string, reversePlanId?: string, flowId?: string) {
  const original = useRef<ReturnType<typeof SaveCommission.parse> | undefined>(undefined);
  return useMultimodalOriginalOperation({ module: reversePlanId ? "reverse-commission-save" : "transport-plans", receipt: input => {
    const receipt = PlansReceiptSchema.parse(input), command = original.current;
    if (reversePlanId && (!command || receipt.action !== "save_commission" || receipt.orderId !== orderId
      || receipt.records.length !== 1 || receipt.records[0].kind !== "commission" || receipt.records[0].state !== "draft"
      || receipt.records[0].revision !== command.expectedRevision + 1)) throw new Error("返回结果与原逆向委托草稿不符");
    return receipt;
  }, lookup: PlansReceiptLookup.parse,
    identity: receipt => ({ id: receipt.records[0].id, tenantId: receipt.tenantId, enterpriseId: receipt.enterpriseId }),
    ...(reversePlanId ? { recovery: { command: (input: unknown) => {
      const command = SaveCommission.parse(input);
      if (command.id !== recordId || command.orderId !== orderId || command.planId !== reversePlanId
        || command.reverseExecution?.planId !== reversePlanId || command.reverseExecution.flowId !== flowId)
        throw new Error("原逆向委托命令不属于当前合同、计划或批次");
      original.current = command; return command;
    }, lookup: (request: Parameters<NonNullable<Parameters<typeof useMultimodalOriginalOperation>[0]["recovery"]>["lookup"]>[0], operationId: string, input: unknown) => {
      const command = SaveCommission.parse(input);
      if (command.operationId !== operationId) throw new Error("原逆向委托命令与操作号不符");
      return request(`/enterprises/${enterpriseId}/commissions/observe`, { method: "post", retryAuthentication: false, data: { action: "save_commission", command } });
    } } } : {})
  }, recordId, enterpriseId);
}
