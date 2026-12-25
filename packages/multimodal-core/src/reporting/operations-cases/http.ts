import { z } from "zod";
import { OperationsCaseAssigneePage, OperationsCaseAssigneeQuery, OperationsCaseDetail, OperationsCaseDraft, OperationsCaseDraftReceipt, OperationsCasePage, OperationsCasePreview, OperationsCaseQuery,
  OperationsCaseSubmissionResult, PrepareOperationsCaseSubmission, SaveOperationsCaseDraft, SubmitOperationsCase } from "./contracts";
const base = { audience: "operator", purpose: "business", startsNewBusiness: false } as const;
export const OPERATIONS_CASE_HTTP = {
  operationsCaseDrafts: { ...base, method: "GET", path: "reporting/operations/case-drafts", permission: "platform-operations:read", query: OperationsCaseQuery, response: OperationsCasePage },
  operationsCaseDraft: { ...base, method: "GET", path: "enterprises/:enterpriseId/reporting/operations/case-drafts/:id", permission: "platform-operations:read", params: z.object({ enterpriseId: OperationsCaseDraft.shape.enterpriseId, id: OperationsCaseDraft.shape.id }).strict(), response: OperationsCaseDetail },
  operationsCaseAssignees: { ...base, method: "GET", path: "enterprises/:enterpriseId/reporting/operations/case-assignees", permission: "support:assign", params: z.object({ enterpriseId: OperationsCaseDraft.shape.enterpriseId }).strict(), query: OperationsCaseAssigneeQuery, response: OperationsCaseAssigneePage },
  saveOperationsCaseDraft: { ...base, method: "POST", path: "reporting/operations/case-drafts", permission: "support:manage", body: SaveOperationsCaseDraft, response: OperationsCaseDraftReceipt },
  previewOperationsCase: { ...base, method: "POST", path: "reporting/operations/case-submissions/preview", permission: "support:assign", body: PrepareOperationsCaseSubmission, response: OperationsCasePreview },
  submitOperationsCase: { ...base, startsNewBusiness: true, method: "POST", path: "reporting/operations/case-submissions", permission: "support:assign", body: SubmitOperationsCase, response: OperationsCaseSubmissionResult }
} as const;
