/** 导出HTTP、Nest及OpenAPI共用本表；读取旧请求不授予对象正文或文件下载权限。 */
import { z } from "zod";
import { CrmIdSchema } from "./contract-values";
import { PrepareCrmExportSchema, GenerateCrmExportSchema, CancelCrmExportSchema, CrmExportJobSchema, CrmExportPageSchema,
  CrmExportQuerySchema, CrmExportOptionsSchema, CrmExportReceiptSchema, CrmExportReceiptLookupSchema, CrmExportContentSchema } from "./export-contracts";
const common = { resource: "data", permission: "export", purpose: "business", startsNewBusiness: false } as const;
const params = z.object({ jobId: CrmIdSchema }).strict();
export const CRM_EXPORT_HTTP = {
  exportOptions: { ...common, method: "GET", path: "export-options", response: CrmExportOptionsSchema, summary: "读取当前对象/字段和真实文件导出能力" },
  exportPrepare: { ...common, method: "POST", path: "export-jobs", body: PrepareCrmExportSchema, response: CrmExportReceiptSchema, summary: "冻结当前完整受权查询与所选字段，不上传或下载文件" },
  exportQuery: { ...common, method: "POST", path: "export-jobs/query", body: CrmExportQuerySchema, response: CrmExportPageSchema, summary: "读取本人原导出任务，来源失权隐藏详情" },
  exportRead: { ...common, method: "GET", path: "export-jobs/:jobId", params, response: CrmExportJobSchema, summary: "读取本人导出原控制与当前下载资格" },
  exportGenerate: { ...common, method: "POST", path: "export-jobs/:jobId/generate", params, body: GenerateCrmExportSchema, response: CrmExportReceiptSchema, summary: "明确生成或继续原未派发文件，派发后只核原目标" },
  exportCancel: { ...common, method: "POST", path: "export-jobs/:jobId/cancel", params, purpose: "original_receipt", body: CancelCrmExportSchema, response: CrmExportReceiptSchema, summary: "停止尚未派发的原导出，不把取消当未上传证据" },
  exportReconcile: { ...common, method: "POST", path: "export-jobs/:jobId/reconcile", params, response: CrmExportJobSchema, summary: "只完成原已派发文件，结果未知不重传" },
  exportContent: { ...common, method: "POST", path: "export-jobs/:jobId/content", params, response: CrmExportContentSchema, summary: "重核文件实际覆盖对象与字段后读取原完整CSV字节" },
  exportDownload: { ...common, method: "POST", path: "export-jobs/:jobId/download", params, binaryResponse: true, summary: "当前认证保护的原CSV下载，不返回签名URL或支持Range" },
  exportReceipt: { ...common, method: "GET", path: "export-operations/:operationId", params: z.object({ operationId: CrmIdSchema }).strict(), purpose: "original_receipt", response: CrmExportReceiptLookupSchema, summary: "核对本人原导出请求收据，不能据此认定文件已生成" }
} as const;
