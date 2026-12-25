/** 消息与客服页面复用原公共组件、导航及操作恢复；页面不授予收件或企业访问权。 */
import { Alert, UnsavedChangesGuard } from "@rental-os/platform-admin/core";
import { CommunicationReceipt, CommunicationReceiptLookup } from "../../src/communications/contracts";
import { useMultimodalOriginalOperation, transportOperationFailure } from "../transport-resources/operation";
export { destination, permit, options, useDirectoryNavigation as useCommunicationNavigation } from "../directory-shared";
export const topicLabels = { quotation: "报价", orders: "需求与接单", departure: "发运", arrival: "到达", handover: "交接", delay: "延误", delivery: "签收与服务",
  payment_due: "合同应收到期", invoice: "票据", support: "客服投诉", news: "新闻公告", supervision: "监管说明" };
export const supportCategories = { consultation: "咨询", complaint: "投诉", suggestion: "建议" };
export const governanceCategories = { data_quality: "数据质量", organization: "机构资料", cooperation: "合作关系", complaint: "投诉问题" };
export const supportStates = { open: "待处理", processing: "处理中", awaiting_customer: "待客户答复", resolved: "已处理，待确认", closed: "已关闭" };
export const actionLabels = { reply: "追加答复", assign: "转交责任", resolve: "登记处理结果", follow_up: "登记电话回访", close: "确认关闭", reopen: "重新开启",
  accept_assignment: "确认接手", reject_assignment: "拒接并说明原因",
  approve_suggestion: "采纳建议", revoke_suggestion: "撤销采纳" };
export const at = (value: string | null) => value ? new Date(value).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai", hour12: false }) : "未记录";
export function useCommunicationOperation(id?: string) {
  return useMultimodalOriginalOperation<CommunicationReceipt>({ module: "communications", receipt: value => CommunicationReceipt.parse(value),
    lookup: value => CommunicationReceiptLookup.parse(value), identity: value => ({ id: value.communications.id, tenantId: value.tenantId, enterpriseId: value.enterpriseId }) }, id);
}
export function CommunicationFeedback({ operation }: { operation: ReturnType<typeof useCommunicationOperation> }) {
  return <>{operation.unknown && <><UnsavedChangesGuard dirty busy={operation.busy} /><Alert type="warning" title="提交结果待核对" description={`请按原操作 ${operation.operationId} 核对，勿重复提交。`} /></>}
    {operation.failure && <Alert type="error" title="办理未完成" description={transportOperationFailure(operation.failure)} />}
    {operation.receipt && <Alert type="success" title="原操作已记录" description="刷新查看当前业务状态。" />}</>;
}
