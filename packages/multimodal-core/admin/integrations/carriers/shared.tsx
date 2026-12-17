/** 后台复用原会话、HTTP和operations恢复；连接回执不代表厂商业务完成。 */
import { Alert, Button, useCoreSession } from "@rental-os/platform-admin/core";
import { Id } from "../../../src/enterprise-contracts";
import { CarrierReceipt, CarrierReceiptLookup } from "../../../src/integrations/carriers/contracts";
import { useMultimodalOriginalOperation, transportOperationFailure } from "../../transport-resources/operation";
import { useTransportNavigation } from "../../transport-resources/shared";
export { at, destination, permit, options, useTransportNavigation as useCarrierNavigation } from "../../transport-resources/shared";
export const states = { draft: "草稿", active: "已启用", disabled: "已停用", retired: "已退役" };
export const directions = { inbound: "对方调用本平台", outbound: "本平台调用对方", bidirectional: "双向交换" };
export const domains = { resources: "服务与资源", quotes: "需求与报价", contracts: "合同与承接", bookings: "配额与订舱", execution: "计划与运单", handovers: "交接与签收", safety: "检查与安全", billing: "费用与账单", payments: "收付与退款", invoices: "发票", support: "异常与客服", reconciliation: "原结果与对账" };
export const sides = { platform: "本平台", carrier: "承运商系统" };
export const connectionPath = (enterpriseId: string, id?: string) => `/enterprises/${Id.parse(enterpriseId)}/carrier-connections${id ? `/${Id.parse(id)}` : ""}`;
export function useCarrierOperation(enterpriseId: string, connectionId?: string, mappingId?: string) {
  return useMultimodalOriginalOperation({ module: `carrier-connections${mappingId ? `:mapping:${mappingId}` : ""}`, receipt: CarrierReceipt.parse, lookup: CarrierReceiptLookup.parse,
    identity: receipt => {
      if (mappingId && (receipt.record.kind !== "mapping" || mappingId !== "new" && receipt.record.id !== mappingId)) throw new Error("原收据没有本次映射对象");
      return { id: receipt.connectionId, tenantId: receipt.tenantId, enterpriseId: receipt.enterpriseId };
    } }, connectionId, enterpriseId);
}
export function CarrierFeedback({ operation, error }: { operation: ReturnType<typeof useCarrierOperation>; error?: unknown }) {
  const { can, navigate } = useTransportNavigation(), session = useCoreSession(), receipt = operation.receipt,
    mapping = receipt?.record.kind === "mapping" && ["save_mapping", "retire_mapping"].includes(receipt.action) ? receipt.record : undefined;
  return <>{operation.unknown && <Alert type="warning" title="原办理结果待核" description={`保留原操作 ${operation.operationId}，核清前不能重新提交。`} />}
    {!operation.unknown && Boolean(operation.failure || error) && <Alert type="error" title="办理未完成" description={transportOperationFailure(operation.failure || error)} />}
    {operation.receipt && <><Alert type="success" title="连接管理已记录" description={`操作 ${operation.receipt.operationId}；原版本 ${operation.receipt.record.revision}。`} />
      <Button onClick={() => navigate("carrier-detail", { enterpriseId: operation.receipt!.enterpriseId, connectionId: operation.receipt!.connectionId })}>读取当前连接</Button>
      {receipt && mapping && can("carrier-integrations:read") && can("carrier-integrations:manage") && <Button
        disabled={operation.busy || operation.unknown || !operation.ready || !session.isCurrent("multimodal")} onClick={() => {
          if (!session.isCurrent("multimodal") || operation.busy || operation.unknown || !operation.ready
            || !can("carrier-integrations:read") || !can("carrier-integrations:manage")) throw new Error("当前会话或原映射读取权限已变化，请核对原办理");
          navigate("carrier-mapping", { enterpriseId: receipt.enterpriseId, connectionId: receipt.connectionId, mappingId: mapping.id });
        }}>读取本次原映射</Button>}</>}
  </>;
}
