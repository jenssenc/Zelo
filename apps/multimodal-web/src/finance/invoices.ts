/** 客户票据页面由正式Client宿主渲染；选中费用和文件来自原服务投影，提交仅形成待审申请。 */
import type { ClientAction, ClientContribution, ClientRoute } from "@rental-os/platform-client-contracts";
import { financeAction as action, financeField as field, financeRoute as route, financeText as text } from "./shared";
export const INVOICE_CLIENT_ROUTES = { business: "finance-invoices", book: "finance-invoice", request: "finance-invoice-request", submit: "finance-invoice-submit" } as const;
export interface MultimodalInvoiceClientPort {
  business: ClientRoute["load"];
  book: ClientRoute["load"];
  request: ClientRoute["load"];
  submit: ClientRoute["load"];
  prepareSubmission: ClientAction["prepare"];
  prepareDownload: ClientAction["prepare"];
  readReceipt: ClientAction["readReceipt"];
}
export function invoiceClientRoutes(port: MultimodalInvoiceClientPort): ClientContribution["routes"] {
  return [
    route(INVOICE_CLIENT_ROUTES.business, text("我的发票", "My invoices"), port.business),
    route(INVOICE_CLIENT_ROUTES.book, text("真实发票与文件", "Invoice and original files"), port.book, [
      action(INVOICE_CLIENT_ROUTES.book, "download-original", text("下载所选真实原票", "Download selected original invoice"), [], port.prepareDownload, port.readReceipt)
    ]),
    route(INVOICE_CLIENT_ROUTES.request, text("开票申请进度", "Invoice request progress"), port.request),
    route(INVOICE_CLIENT_ROUTES.submit, text("申请开票", "Request an invoice"), port.submit, [
      action(INVOICE_CLIENT_ROUTES.submit, "submit-invoice", text("提交所选费用开票申请", "Submit invoice request for selected charges"),
        [field("evidence", "申请说明", "Request explanation", "textarea", 2000)], port.prepareSubmission, port.readReceipt)
    ])
  ];
}
