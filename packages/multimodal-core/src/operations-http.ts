/** 运营原查询与治理草稿显式HTTP表；所有处理仍经当前Guard和同一Core执行器。 */
import { OPERATIONS_REPORTING_HTTP } from "./reporting/operations/http";
import { OPERATIONS_CASE_HTTP } from "./reporting/operations-cases/http";
type OperationsHttp = typeof OPERATIONS_REPORTING_HTTP & {
  [K in keyof typeof OPERATIONS_CASE_HTTP]: typeof OPERATIONS_CASE_HTTP[K] & { summary: string };
};
export const MULTIMODAL_OPERATIONS_HTTP: OperationsHttp = {
  ...OPERATIONS_REPORTING_HTTP,
  operationsCaseDrafts: { ...OPERATIONS_CASE_HTTP.operationsCaseDrafts, summary: "读取当前获权运营治理草稿列表" },
  operationsCaseDraft: { ...OPERATIONS_CASE_HTTP.operationsCaseDraft, summary: "读取原治理草稿及已提交事项" },
  operationsCaseAssignees: { ...OPERATIONS_CASE_HTTP.operationsCaseAssignees, summary: "读取当前原客服规则允许的治理接手候选" },
  saveOperationsCaseDraft: { ...OPERATIONS_CASE_HTTP.saveOperationsCaseDraft, summary: "保存原材料与拟接收人的治理草稿" },
  previewOperationsCase: { ...OPERATIONS_CASE_HTTP.previewOperationsCase, summary: "复核治理材料与当前接手范围" },
  submitOperationsCase: { ...OPERATIONS_CASE_HTTP.submitOperationsCase, summary: "按原号提交治理事项并请求责任方接手" }
};
