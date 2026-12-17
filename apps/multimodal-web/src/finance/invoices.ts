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
  prepareRevision: ClientAction["prepare"];
  prepareRequestSubmit: ClientAction["prepare"];
  prepareWithdrawal: ClientAction["prepare"];
  readRequestReceipt: ClientAction["readReceipt"];
}
export function invoiceClientRoutes(port: MultimodalInvoiceClientPort): ClientContribution["routes"] {
  return [
    route(INVOICE_CLIENT_ROUTES.business, text("我的发票", "My invoices"), port.business),
    route(INVOICE_CLIENT_ROUTES.book, text("真实发票与文件", "Invoice and original files"), port.book, [
      action(INVOICE_CLIENT_ROUTES.book, "download-original", text("下载所选真实原票", "Download selected original invoice"), [], port.prepareDownload, port.readReceipt)
    ]),
    route(INVOICE_CLIENT_ROUTES.request, text("开票申请进度", "Invoice request progress"), port.request, [
      action(INVOICE_CLIENT_ROUTES.request, "revise-invoice-request", text("修订所选费用行", "Revise selected request line"), [
        { ...field("net", "未税额（留空保留）", "Net amount (blank keeps current)"), required: false },
        { ...field("tax", "税额（留空保留）", "Tax amount (blank keeps current)"), required: false },
        { ...field("gross", "含税额（留空保留）", "Gross amount (blank keeps current)"), required: false },
        field("evidence", "修订依据", "Revision evidence", "textarea", 2000)
      ], port.prepareRevision, port.readRequestReceipt),
      action(INVOICE_CLIENT_ROUTES.request, "submit-invoice-request", text("提交原草稿审核", "Submit original draft"),
        [field("evidence", "提交说明", "Submission evidence", "textarea", 2000)], port.prepareRequestSubmit, port.readRequestReceipt),
      action(INVOICE_CLIENT_ROUTES.request, "withdraw-invoice-request", text("撤回未外发申请", "Withdraw unissued request"),
        [field("evidence", "撤回依据", "Withdrawal evidence", "textarea", 2000)], port.prepareWithdrawal, port.readRequestReceipt)
    ]),
    route(INVOICE_CLIENT_ROUTES.submit, text("申请开票", "Request an invoice"), port.submit, [
      action(INVOICE_CLIENT_ROUTES.submit, "submit-invoice", text("提交所选费用开票申请", "Submit invoice request for selected charges"),
        [{ ...field("net", "本次未税额（单笔）", "Net amount (single charge)"), required: false },
          { ...field("tax", "本次税额（单笔）", "Tax amount (single charge)"), required: false },
          { ...field("gross", "本次含税额（单笔）", "Gross amount (single charge)"), required: false },
          { ...field("lineAmounts", "合票逐行价税：已选序号 | 未税额 | 税额 | 含税额", "Combined lines: selected row | net | tax | gross", "textarea", 10000), required: false },
          field("evidence", "申请说明", "Request explanation", "textarea", 2000)], port.prepareSubmission, port.readReceipt)
    ])
  ];
}
