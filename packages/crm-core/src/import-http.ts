/** 本人导入通过同源Schema登记准备/执行/恢复。停止与原结果核对不要求重新开放新业务。 */
import { z } from "zod";
import { CrmIdSchema } from "./contract-values";
import { CompleteCrmAttachmentSchema } from "./attachment-contracts";
import { BeginCrmImportUploadSchema, CreateCrmImportBatchSchema, CrmImportBatchPageSchema, CrmImportBatchQuerySchema, CrmImportBatchSchema,
  CrmImportOptionsSchema, CrmImportReceiptLookupSchema, CrmImportReceiptSchema, CrmImportRowPageSchema, CrmImportRowQuerySchema,
  CrmImportSourceSchema, CrmImportUploadSessionSchema, PreviewCrmImportSchema, CrmImportColumnsSchema,
  StartCrmImportExecutionSchema, ControlCrmImportExecutionSchema, ReconcileCrmImportExecutionSchema } from "./import-contracts";
import { CorrectCrmImportRowSchema, PrepareCrmImportCorrectionSchema, CrmImportCorrectionPreparationSchema,
  CrmImportReportQuerySchema, CrmImportReportSchema, CrmImportRevisionHistoryQuerySchema, CrmImportRevisionHistorySchema } from "./import-revision-contracts";
const common = { resource: "data", permission: "import", purpose: "business", startsNewBusiness: false } as const;
const params = z.object({ batchId: CrmIdSchema }).strict(), path = "import-batches";
export const CRM_IMPORT_HTTP = {
  importOptions: { ...common, method: "GET", path: "import-options", response: CrmImportOptionsSchema, summary: "读取当前本人导入能力、模板与来源" },
  importBatchQuery: { ...common, method: "POST", path: `${path}/query`, body: CrmImportBatchQuerySchema, response: CrmImportBatchPageSchema, summary: "读取本人导入批次" },
  importBatchCreate: { ...common, method: "POST", path, body: CreateCrmImportBatchSchema, response: CrmImportReceiptSchema, summary: "保存本人 CSV 导入草稿批次" },
  importBatchRead: { ...common, method: "GET", path: `${path}/:batchId`, params, response: CrmImportBatchSchema, summary: "读取本人原批次和冻结预览汇总" },
  importBatchRows: { ...common, method: "POST", path: `${path}/:batchId/rows/query`, params, body: CrmImportRowQuerySchema, response: CrmImportRowPageSchema, summary: "按当前领域权限读取原预览行" },
  importBatchReport: { ...common, method: "POST", path: `${path}/:batchId/report/query`, params, body: CrmImportReportQuerySchema,
    response: CrmImportReportSchema, summary: "按当前对象权和同批次修订读取完整计数与筛选行报告" },
  importCorrectionPrepare: { ...common, method: "POST", path: `${path}/:batchId/row-corrections/prepare`, params, body: PrepareCrmImportCorrectionSchema,
    response: CrmImportCorrectionPreparationSchema, summary: "读取确定拒绝行当前可修正的原意图，不回显隐藏或无效正文" },
  importCorrectionCommit: { ...common, method: "POST", path: `${path}/:batchId/row-corrections/commit`, params, body: CorrectCrmImportRowSchema,
    response: CrmImportReceiptSchema, summary: "追加有来源的拒绝行修订，保持停止，不重做成功或未知行" },
  importCorrectionHistory: { ...common, method: "POST", path: `${path}/:batchId/row-corrections/history/query`, params, body: CrmImportRevisionHistoryQuerySchema,
    response: CrmImportRevisionHistorySchema, summary: "按当前引用资格读取原行修订链与领域操作编号" },
  importBatchPreview: { ...common, method: "POST", path: `${path}/:batchId/preview`, params, body: PreviewCrmImportSchema, response: CrmImportReceiptSchema, summary: "从原冻结字节保存逐行预览，不创建业务对象" },
  importBatchStart: { ...common, method: "POST", path: `${path}/:batchId/execution/start`, params, startsNewBusiness: true,
    body: StartCrmImportExecutionSchema, response: CrmImportReceiptSchema, summary: "核原CSV后明确提交原预览，逐行执行原领域创建" },
  importBatchCancel: { ...common, method: "POST", path: `${path}/:batchId/execution/cancel`, params, purpose: "original_receipt",
    body: ControlCrmImportExecutionSchema, response: CrmImportReceiptSchema, summary: "停止原委托，取消未派发行；处理中行只核原结果" },
  importBatchContinue: { ...common, method: "POST", path: `${path}/:batchId/execution/continue`, params, startsNewBusiness: true,
    body: ControlCrmImportExecutionSchema, response: CrmImportReceiptSchema, summary: "核原源、当前资格和控制修订后明确继续已确定未提交行" },
  importBatchReconcile: { ...common, method: "POST", path: `${path}/:batchId/execution/reconcile`, params, purpose: "original_receipt",
    body: ReconcileCrmImportExecutionSchema, response: CrmImportReceiptSchema, summary: "核原行操作并撤销旧占用，未知不换键重派" },
  importColumns: { ...common, method: "POST", path: `${path}/:batchId/source/columns`, params, response: CrmImportColumnsSchema, summary: "核原 CSV 字节后读取当前源表头" },
  importUploadBegin: { ...common, method: "POST", path: `${path}/:batchId/source/upload`, params, body: BeginCrmImportUploadSchema,
    response: CrmImportUploadSessionSchema, summary: "创建或核对本人批次的原 CSV 上传会话" },
  importUploadReceipt: { ...common, method: "GET", path: `${path}/:batchId/source/upload/:sessionId`, params: params.extend({ sessionId: CrmIdSchema }),
    response: CrmImportUploadSessionSchema, summary: "核对原 CSV 上传会话" },
  importUploadOperation: { ...common, method: "GET", path: `${path}/:batchId/source/operations/:operationId`, params: params.extend({ operationId: CrmIdSchema }),
    response: CrmImportUploadSessionSchema, summary: "按原键核对 CSV 上传，不换键重发字节" },
  importUploadComplete: { ...common, method: "POST", path: `${path}/:batchId/source/upload/:sessionId/complete`, params: params.extend({ sessionId: CrmIdSchema }),
    body: CompleteCrmAttachmentSchema, response: CrmImportSourceSchema, summary: "一次冻结 CSV 并同事务绑定本人批次" },
  importOperation: { ...common, method: "GET", path: "import-operations/:operationId", params: z.object({ operationId: CrmIdSchema }).strict(),
    purpose: "original_receipt", response: CrmImportReceiptLookupSchema, summary: "核对本人批次、预览或执行控制的最小原收据" }
} as const;
