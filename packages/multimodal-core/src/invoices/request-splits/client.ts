/** 客户只读原分票关系；复用正式请求与Lifetime，导航取已读取申请，不生成批准、票据或金融动作。 */
import { z } from "zod";
import { ClientError, type ClientRoute } from "@rental-os/platform-client-contracts";
import { ClientRecordId, currentFinance, customerPath, financeScope, readFinance, sameFinanceScope,
  type FinanceClientRequest } from "../../settlements/client-shared";
import { CustomerInvoiceRequestSchema } from "../customer-contracts";
import { INVOICE_CLIENT_ROUTES } from "../client";
import { CustomerInvoiceRequestSplitLookup } from "./contracts";

export const INVOICE_REQUEST_SPLIT_CLIENT_ROUTE = "finance-invoice-split";
const states: Record<string, string> = { draft: "草稿", submitted: "待审核", returned: "已退回", approved: "已审核待开",
  issuing: "外部办理中", unknown: "原结果待核", completed: "已登记真实结果", failed: "已核明失败", withdrawn: "已撤回" };
const amounts = (value: { net: string; tax: string; gross: string }) => `含税 ${value.gross} 元；未税 ${value.net} 元；税额 ${value.tax} 元`;
const RequestBasis = z.object({ enterpriseId: ClientRecordId, customerId: ClientRecordId, request: CustomerInvoiceRequestSchema }).strip();
export function createInvoiceRequestSplitClientPort(http: FinanceClientRequest) {
  const family: ClientRoute["load"] = async (request, scope, lifetime) => {
    const target = financeScope(request), id = ClientRecordId.parse(request.params.id), value = CustomerInvoiceRequestSplitLookup.parse(
      await readFinance(http, `${customerPath(target)}/invoices/requests/${id}/split`, scope, lifetime));
    if (value.status === "absent") return { title: "分票关联", emptyText: "没有已记录的分票关系。", items: [] };
    sameFinanceScope(value.family, target);
    const { parent, children } = value.family;
    if (value.family.parentRequestId !== id || parent.id !== id || new Set(children.map(child => child.id)).size !== children.length
      || children.some(child => child.id === parent.id)) throw new ClientError("unavailable");
    return { title: "原申请与分票子申请", description: "原审核金额整体分到子申请。审核和拆分不等于开具成功，真实开票以已登记原票为准。", emptyText: "",
      items: [{ id: "parent", title: "原申请已拆分", detail: `${amounts(parent.approvedAmounts)}；原编号 ${parent.id}；分票记录 ${value.family.recordedAt}`,
        destination: { routeId: INVOICE_CLIENT_ROUTES.request, params: { ...target, id: parent.id } } },
      ...children.map((child, index) => ({ id: child.id, title: `第${index + 1}份子申请`, status: states[child.state] ?? child.state,
        detail: `拆分时审核：${amounts(child.approvedAmounts)}；当前申请：${amounts(child.currentAmounts)}；版本 ${child.revision}；来源更新 ${child.sourceUpdatedAt}`,
        destination: { routeId: INVOICE_CLIENT_ROUTES.request, params: { ...target, id: child.id } } }))] };
  };
  const withRequestSplitEntry = (load: ClientRoute["load"]): ClientRoute["load"] => async (request, scope, lifetime) => {
    currentFinance(scope, lifetime); const value = await load(request, scope, lifetime); currentFinance(scope, lifetime);
    if (!value.actionBasis) return value;
    const observed = RequestBasis.parse(JSON.parse(value.actionBasis)), target = financeScope(request), id = ClientRecordId.parse(request.params.id);
    sameFinanceScope(observed, target);
    if (observed.request.id !== id) throw new ClientError("unavailable");
    if (observed.request.colour !== "blue") return value;
    return { ...value, items: [...value.items, { id: "invoice-split-family", title: "查看原申请的分票关联",
      destination: { routeId: INVOICE_REQUEST_SPLIT_CLIENT_ROUTE, params: { ...target, id } } }] };
  };
  return { family, withRequestSplitEntry };
}
