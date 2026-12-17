/** 监管原事项确认和期限详情；政府复核不会执行企业更正。路径企业与正文仍须由中心一致校验。 */
import { z } from "zod";
import { ReportingId } from "../contracts";
import { PreparedSupervisionSubmission, PrepareSupervisionSubmission, SubmitSupervision, SupervisionSubmissionDetail } from "./contracts";
import { ReportingReceiptSchema } from "../receipts";
const scope = z.object({ enterpriseId: ReportingId }).strict(), base = { audience: "operator", purpose: "business", startsNewBusiness: false } as const;
export const SUPERVISION_SUBMISSION_HTTP = {
  prepareSupervisionSubmission: { ...base, method: "POST", path: "enterprises/:enterpriseId/reporting/supervision-submissions/preview", permission: "reporting:supervision-note", params: scope, body: PrepareSupervisionSubmission, response: PreparedSupervisionSubmission },
  submitSupervisionSubmission: { ...base, method: "POST", path: "enterprises/:enterpriseId/reporting/supervision-submissions", permission: "reporting:supervision-note", params: scope, body: SubmitSupervision, response: ReportingReceiptSchema },
  supervisionSubmissionDetail: { ...base, method: "GET", path: "enterprises/:enterpriseId/reporting/supervision-submissions/:caseId", permission: "reporting:read", params: scope.extend({ caseId: ReportingId }), response: SupervisionSubmissionDetail }
} as const;
