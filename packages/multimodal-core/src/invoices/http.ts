/** 票据HTTP显式入口；权限分别控制申请、人工审核、外部真实登记、匹配与税务事实。 */
import { z } from "zod";
import { ConfirmInvoiceBasis, InvoiceBasisPreparationSchema, InvoiceBasisHistorySchema, ConfirmRedInformation, PrepareInvoiceDecision, ReviewInvoiceDecision, InvoiceBasisSchema, InvoiceBookPage, InvoiceBookQuery, InvoiceDetailSchema, InvoiceId, InvoiceQuery,
  InvoiceRequestExportSchema, InvoiceRequestPage, InvoiceRequestSchema, MatchInvoice, MatchCorrectedInvoice, RecordInvoiceEvent, RedInvoiceQuotaSchema,
  RegisterExternalInvoice, ResolveInvoiceCorrection, SaveInvoiceCorrectionRequest, SaveInvoiceRequest, InvoiceObservationPage, InvoiceObservationSchema, ResolveInvoiceObservation, type InvoicePermission } from "./contracts";
import { InvoiceReceiptSchema } from "./receipts";
import { InvoiceQuotaReadSchema } from "./quota-read-contracts";
const scope = z.object({ enterpriseId: InvoiceId }).strict(), record = scope.extend({ recordId: InvoiceId });
const business = { purpose: "business", startsNewBusiness: false } as const;
type InvoiceRoute = { purpose: "business"; startsNewBusiness: false; method: "GET" | "POST"; path: string; permission: InvoicePermission;
  summary: string; params: z.AnyZodObject; response: z.ZodTypeAny; query?: z.AnyZodObject; body?: z.ZodTypeAny };
export type InvoiceHttpRouteId = "invoiceRequests" | "invoiceRequest" | "saveInvoiceRequest" | "prepareInvoiceDecision" | "decideInvoiceRequest" | "confirmRedInformation"
  | "invoiceRequestExport" | "invoiceBasis" | "invoiceQuota" | "redInvoiceQuota" | "invoiceBooks" | "invoiceBook" | "registerExternalInvoice" | "matchInvoice" | "recordInvoiceEvent"
  | "saveInvoiceCorrectionRequest" | "resolveInvoiceCorrection" | "matchCorrectedInvoice" | "invoiceObservations" | "invoiceObservation" | "resolveInvoiceObservation" | "correctInvoiceTranscription"
  | "prepareInvoiceBasis" | "invoiceBasisHistory" | "confirmInvoiceBasis";
export const MULTIMODAL_INVOICE_HTTP: Readonly<Record<InvoiceHttpRouteId, InvoiceRoute>> = {
  prepareInvoiceBasis: { ...business, method: "GET", path: "enterprises/:enterpriseId/invoices/basis/:recordId/preparation", permission: "invoices:read", summary: "读取原实际费用及上一确认版本以人工核实开票依据", params: record, response: InvoiceBasisPreparationSchema },
  invoiceBasisHistory: { ...business, method: "GET", path: "enterprises/:enterpriseId/invoices/basis/:recordId/history", permission: "invoices:read", summary: "读取该费用不可变的人工开票依据历史", params: record, response: InvoiceBasisHistorySchema },
  confirmInvoiceBasis: { ...business, method: "POST", path: "enterprises/:enterpriseId/invoices/verified-bases", permission: "invoices:review", summary: "人工确认完整开票依据并追加不可变版本", params: scope, body: ConfirmInvoiceBasis, response: InvoiceReceiptSchema },
  correctInvoiceTranscription: { ...business, method: "POST", path: "enterprises/:enterpriseId/invoices/observations/:recordId/transcription", permission: "invoices:match", summary: "依据官方原票更正本企业录入内容并保留原文版本", params: record, body: ResolveInvoiceObservation, response: InvoiceReceiptSchema },
  matchCorrectedInvoice: { ...business, method: "POST", path: "enterprises/:enterpriseId/invoices/books/:recordId/corrected-matches", permission: "invoices:match", summary: "配对部分红冲后的原蓝红票并一次转换原费用及占用", params: record, body: MatchCorrectedInvoice, response: InvoiceReceiptSchema },
  invoiceObservations: { ...business, method: "GET", path: "enterprises/:enterpriseId/invoices/observations", permission: "invoices:read", summary: "查询已保留的同号异文待核事实", params: scope, query: InvoiceQuery, response: InvoiceObservationPage },
  invoiceObservation: { ...business, method: "GET", path: "enterprises/:enterpriseId/invoices/observations/:recordId", permission: "invoices:read", summary: "读取本企业原提交差异与核实依据", params: record, response: InvoiceObservationSchema },
  resolveInvoiceObservation: { ...business, method: "POST", path: "enterprises/:enterpriseId/invoices/observations/:recordId/resolution", permission: "invoices:match", summary: "核实同号录入差异，保留原文与原票不变", params: record, body: ResolveInvoiceObservation, response: InvoiceReceiptSchema },
  invoiceRequests: { ...business, method: "GET", path: "enterprises/:enterpriseId/invoices/requests", permission: "invoices:read", summary: "查询原开票与红冲申请", params: scope, query: InvoiceQuery, response: InvoiceRequestPage },
  invoiceRequest: { ...business, method: "GET", path: "enterprises/:enterpriseId/invoices/requests/:recordId", permission: "invoices:read", summary: "读取原申请及在途占用依据", params: record, response: InvoiceRequestSchema },
  saveInvoiceRequest: { ...business, method: "POST", path: "enterprises/:enterpriseId/invoices/requests", permission: "invoices:prepare", summary: "保存开票或红冲草稿", params: scope, body: SaveInvoiceRequest, response: InvoiceReceiptSchema },
  saveInvoiceCorrectionRequest: { ...business, method: "POST", path: "enterprises/:enterpriseId/invoices/correction-requests", permission: "invoices:prepare", summary: "按隔离原票行准备真实红冲纠错申请", params: scope, body: SaveInvoiceCorrectionRequest, response: InvoiceReceiptSchema },
  resolveInvoiceCorrection: { ...business, method: "POST", path: "enterprises/:enterpriseId/invoices/books/:recordId/corrections", permission: "invoices:match", summary: "核实隔离蓝票真实红冲，完整更正后解除冻结", params: record, body: ResolveInvoiceCorrection, response: InvoiceReceiptSchema },
  prepareInvoiceDecision: { ...business, method: "POST", path: "enterprises/:enterpriseId/invoices/requests/:recordId/prepare-decision", permission: "invoices:prepare", summary: "提交申请或撤回尚未外发申请", params: record, body: PrepareInvoiceDecision, response: InvoiceReceiptSchema },
  decideInvoiceRequest: { ...business, method: "POST", path: "enterprises/:enterpriseId/invoices/requests/:recordId/decision", permission: "invoices:review", summary: "人工审核占用或核实原外发结果", params: record, body: ReviewInvoiceDecision, response: InvoiceReceiptSchema },
  confirmRedInformation: { ...business, method: "POST", path: "enterprises/:enterpriseId/invoices/requests/:recordId/red-information", permission: "invoices:review", summary: "登记官方红字信息确认事实", params: record, body: ConfirmRedInformation, response: InvoiceReceiptSchema },
  invoiceRequestExport: { ...business, method: "GET", path: "enterprises/:enterpriseId/invoices/requests/:recordId/export", permission: "invoices:read", summary: "复核后导出人工开具准备资料，或导出原申请供结果核对", params: record, response: InvoiceRequestExportSchema },
  invoiceBasis: { ...business, method: "GET", path: "enterprises/:enterpriseId/invoices/basis/:recordId", permission: "invoices:read", summary: "读取原实际费用开票依据", params: record, response: InvoiceBasisSchema },
  invoiceQuota: { ...business, method: "GET", path: "enterprises/:enterpriseId/invoices/quotas/:recordId", permission: "invoices:read", summary: "读取费用蓝票额度、争议上限及负值差异", params: record, response: InvoiceQuotaReadSchema },
  redInvoiceQuota: { ...business, method: "GET", path: "enterprises/:enterpriseId/invoices/red-quotas/:recordId", permission: "invoices:read", summary: "读取原蓝票行可红冲额及在途占用", params: record, response: RedInvoiceQuotaSchema },
  invoiceBooks: { ...business, method: "GET", path: "enterprises/:enterpriseId/invoices/books", permission: "invoices:read", summary: "查询本企业销项及供应商来票账簿，可沿原申请查询关联票据", params: scope, query: InvoiceBookQuery, response: InvoiceBookPage },
  invoiceBook: { ...business, method: "GET", path: "enterprises/:enterpriseId/invoices/books/:recordId", permission: "invoices:read", summary: "读取真实原票匹配历史和税务事实", params: record, response: InvoiceDetailSchema },
  registerExternalInvoice: { ...business, method: "POST", path: "enterprises/:enterpriseId/invoices/books", permission: "invoices:register", summary: "登记真实外部票并保留不符申请的待核事实", params: scope, body: RegisterExternalInvoice, response: InvoiceReceiptSchema },
  matchInvoice: { ...business, method: "POST", path: "enterprises/:enterpriseId/invoices/books/:recordId/matches", permission: "invoices:match", summary: "匹配原费用并原子转换占用或保存纠错版本", params: record, body: MatchInvoice, response: InvoiceReceiptSchema },
  recordInvoiceEvent: { ...business, method: "POST", path: "enterprises/:enterpriseId/invoices/books/:recordId/events", permission: "invoices:tax-facts", summary: "据实登记查验交付入账用途及合法作废结果", params: record, body: RecordInvoiceEvent, response: InvoiceReceiptSchema }
};
