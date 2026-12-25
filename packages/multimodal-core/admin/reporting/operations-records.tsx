/** 运营办理沿本次会话核对企业、记录和原修订。明细、治理材料各自从原查询读取。 */
import { useQuery } from "@tanstack/react-query";
import { Form, Input, Select, useCoreRequest, useCoreSession } from "@rental-os/platform-admin/core";
import { OperationsQuery, OperationsRecordFilter, OperationsResult, type OperationsDataset, type OperationsRow } from "../../src/reporting/operations/contracts";
import { incidentKinds } from "../exceptions/shared";
import { demandUnit, stateLabels } from "../orders/shared";
import { waybillStates } from "../waybills/shared";
import { modeLabels } from "../transport-resources/shared";
import { dateField } from "../transport-resources/fields";
import { at, permit } from "./shared";

export const labels: Record<OperationsDataset, string> = { enterprises: "企业", customers: "客户", relationships: "合作承运关系", projects: "运输项目", contracts: "合同", waybills: "运单",
  cargo: "货物", exceptions: "异常", charges: "实际费用", movements: "款项", refunds: "退款", invoice_requests: "开票申请", invoice_books: "真实票据",
  payment_orders: "付款总单", payment_allocations: "受益分配", support: "客服事项", integrations: "业务接口", automation: "自动经营" };
const fieldLabels: Record<string, string> = { name: "名称", business_kind: "业务类型", business_id: "原业务", project_id: "项目", transaction_mode: "交易模式", direction: "方向",
  currency: "币种", amount: "原记录金额", net: "未税金额", tax: "税额", counterparty_id: "对方主体", document_id: "票据", colour: "票色", movement_id: "原款项",
  payment_order_id: "付款总单", item_count: "明细数", occurred_at: "发生时间", due_at: "到期时间", created_at: "创建时间", channel_status: "渠道", source_version: "依据版本",
  owner_enterprise_id: "归属企业编号", quantity: "数量", quantity_unit: "单位", mode: "运输方式", origin: "起点", destination: "终点",
  relationship: "关系", coverage: "覆盖范围", quality: "质量", status_reason: "状态说明" };
const transactionModes = { SINGLE_LEAD: "单主承运", MULTI_DIRECT: "分段直签" };
const businessTerms = new Map(Object.entries({
  ...modeLabels, ...transactionModes, ...incidentKinds,
  confirmed: "已确认", paid: "已付款", settled: "已结清", draft: "草稿", pending: "待处理", submitted: "已提交", active: "已启用",
  suspended: "已暂停", cancelled: "已取消", completed: "已完成", approved: "已通过", rejected: "已驳回", in_transit: "运输中",
  delivered: "已交付", signed: "已签收", closed: "已关闭", issued: "已开具", refunded: "已退款", verified: "已核实", voided: "已作废",
  transport: "运输", service: "独立服务", receivable: "应收", payable: "应付", receipt: "收款", payment: "付款", red: "红票", blue: "蓝票",
  transfer: "中转", coordination_recipient: "协调受邀企业", recipient_and_seller: "协调受邀企业及签约方", seller: "签约方",
  carrier: "合作承运商", customer: "客户", inquiring: "询报价中", partially_contracted: "部分合同成立", contracted: "合同已落实", reconfigured: "范围已调整",
  pending_review: "待审核", enabled: "已启用", paused: "已暂停", expired: "已过期", revoked: "已撤销", disabled: "已停用",
  node: "在站", waybill: "运单货位", loaded: "已装载", arrived: "已到达", returned: "已退回", lost: "已灭失", open: "待处理", resolved: "已解决",
  production: "生产环境", test: "测试环境", inbound: "接收", outbound: "发送", bidirectional: "双向"
}));
export function stateLabel(dataset: OperationsDataset, state: string) {
  if (dataset === "waybills") return waybillStates[state] ?? state;
  if (dataset === "contracts") return stateLabels[state] ?? state;
  return businessTerms.get(state) ?? state;
}
function displayValue({ code, value }: OperationsRow["fields"][number]) {
  if (value === null) return "未提供";
  if (code === "quantity_unit") return demandUnit(value);
  if (code.endsWith("_at") && Number.isFinite(Date.parse(value))) return at(value);
  return ["direction", "colour", "mode", "business_kind", "channel_status", "relationship", "transaction_mode"].includes(code) ? businessTerms.get(value) ?? value : value;
}
const fieldNames: Partial<Record<OperationsDataset, Record<string, string>>> = {
  projects: { item_count: "本企业合同数", occurred_at: "模式锁定时间" },
  contracts: { amount: "原成交含税金额", counterparty_id: "客户编号", occurred_at: "接受时间" },
  waybills: { business_id: "合同编号", occurred_at: "发运时间", item_count: "货物行数" },
  cargo: { business_id: "合同编号", business_kind: "货位类型", document_id: "节点、运单或凭证编号" },
  exceptions: { business_kind: "异常类型", business_id: "合同编号", document_id: "运单编号", item_count: "受影响明细数" },
  integrations: { item_count: "能力数", channel_status: "连接环境", source_version: "接口版本", occurred_at: "启用时间" },
  automation: { item_count: "授权动作数", source_version: "政策版本", occurred_at: "批准时间" }
};
export function recordFacts(row: OperationsRow) {
  return row.fields.map(field => ({ key: field.code,
    label: fieldNames[row.dataset]?.[field.code] ?? fieldLabels[field.code], value: displayValue(field) }));
}
export function fieldValue(row: OperationsRow, code: OperationsRow["fields"][number]["code"]) {
  const field = row.fields.find(item => item.code === code);
  return field?.value == null ? undefined : displayValue(field);
}
export function recordTitle(row: OperationsRow) {
  const title = row.fields.find(field => field.code === "name")?.value;
  if (title) return title;
  const parts = row.fields.filter(field => ["business_kind", "direction", "mode"].includes(field.code) && field.value).map(displayValue);
  return parts.length ? parts.join(" · ") : labels[row.dataset];
}

export type ResultRow = OperationsResult["rows"][number];
export function recordFilter(dataset: OperationsDataset, values?: Record<string, string | null>) {
  const fields = Object.entries(values ?? {}).filter(([, value]) => value?.trim());
  return fields.length ? OperationsRecordFilter.parse({ ...Object.fromEntries(fields), dataset }) : undefined;
}
export function OperationsRecordFields({ dataset }: { dataset: OperationsDataset }) {
  const schema = OperationsRecordFilter.options.find(option => option.shape.dataset.value === dataset);
  if (!schema) return null;
  const text = (key: string, label: string, length = 36) => <Form.Item name={["filter", key]} label={label}
    normalize={value => String(value ?? "").trim()} preserve={false}><Input allowClear maxLength={length} /></Form.Item>;
  const select = (key: string, label: string, items: Record<string, string>) => <Form.Item name={["filter", key]} label={label} preserve={false}>
    <Select allowClear options={Object.entries(items).map(([value, label]) => ({ value, label }))} /></Form.Item>;
  const states = schema.shape.state.unwrap().options.map(value => ({ value, label: stateLabel(dataset, value) }));
  return <>
    {dataset !== "exceptions" && text("search", dataset === "projects" ? "项目号" : dataset === "contracts" ? "合同单号" : "运单号", 160)}
    {dataset === "waybills" && select("mode", "运输方式", modeLabels)}
    {(dataset === "projects" || dataset === "contracts") && select("mode", "交易模式", transactionModes)}
    <Form.Item name={["filter", "state"]} label="业务阶段" preserve={false}><Select allowClear options={states} /></Form.Item>
    {dataset === "contracts" && text("customerId", "客户编号")}
    {(dataset === "contracts" || dataset === "waybills") && <>{text("region", "起点或终点区域", 160)}{text("projectId", "项目编号")}</>}
    {(dataset === "waybills" || dataset === "exceptions") && text("orderId", "合同编号")}
    {dataset === "exceptions" && <>{text("waybillId", "运单编号")}{select("category", "异常类型", incidentKinds)}</>}
    {dateField(["filter", "from"], "更新起始时间", false, false)}
    {dateField(["filter", "until"], "更新结束时间（不含）", false, false)}
  </>;
}
export function useRecords(target?: OperationsQuery, purpose = "list") {
  const { request, queryKey } = useCoreRequest(), session = useCoreSession();
  const key = [...queryKey, "operations-original-records", purpose, target];
  const allowed = () => session.isCurrent("multimodal") && session.canAccess("multimodal", permit("platform-operations:read"));
  const query = useQuery({ queryKey:key, meta:{liveRefresh:false}, gcTime:0, retry:false, refetchOnMount:"always",
    refetchOnReconnect:"always", refetchOnWindowFocus:"always", enabled:!!target && allowed(), queryFn:async ({signal})=>{
      const result=OperationsResult.parse(await request("/reporting/operations/query", { method:"post",data:target,signal,retryAuthentication:false }));
      if(!target || result.scope.tenantId!==session.data?.tenantId || !allowed()
        || JSON.stringify(result.query)!==JSON.stringify(target) || result.rows.some(row=>row.dataset!==target.dataset
          || target.enterpriseId && row.enterpriseId!==target.enterpriseId || target.recordId && row.id!==target.recordId
          || row.dataset==="enterprises" && row.enterpriseId!==row.id)) throw new Error("运营范围已变化，请重新查询");
      return result;
    }});
  const current = allowed() && query.isSuccess && query.isFetchedAfterMount && !query.isFetching && !query.isPlaceholderData;
  return {key, query: { ...query, data: current ? query.data : undefined }};
}
