/** 获客管理沿原运营会话；被动来源另由公共ServiceIdentity执行，不接受客户端自造服务或租户。 */
import { z } from "zod";
import { CrmIdSchema } from "./contract-values";
import { AdmitCrmAcquisitionCandidateSchema, CancelCrmAcquisitionAdmissionSchema, CrmAcquisitionAdmissionLookupSchema,
  CrmAcquisitionAdmissionOptionsSchema, CrmAcquisitionAssignmentCandidateQuerySchema, CrmAcquisitionAssignmentCandidatesSchema,
  CrmAcquisitionAssignmentQuerySchema, CrmAcquisitionAssignmentPageSchema } from "./acquisition-admission-contracts";
import { CreateCrmAcquisitionPlanSchema, SaveCrmAcquisitionPlanSchema, PublishCrmAcquisitionPlanSchema, ControlCrmAcquisitionPlanSchema,
  ReviewCrmAcquisitionCandidateSchema, CrmAcquisitionPlanQuerySchema, CrmAcquisitionPlanPageSchema, CrmAcquisitionPlanDetailSchema,
  CrmAcquisitionPublicationQuerySchema, CrmAcquisitionPublicationPageSchema, CrmAcquisitionCandidateQuerySchema,
  CrmAcquisitionCandidatePageSchema, CrmAcquisitionCandidateSchema, CrmAcquisitionReportQuerySchema, CrmAcquisitionReportPageSchema,
  CrmAcquisitionReceiptSchema, CrmAcquisitionReceiptLookupSchema, VerifyCrmAcquisitionCandidateSchema,
  CrmAcquisitionReportSchema, CrmAcquisitionDuplicateQuerySchema, CrmAcquisitionDuplicatePageSchema, ScoreCrmAcquisitionCandidateSchema } from "./acquisition-contracts";
const plan = z.object({ planId: CrmIdSchema }).strict();
const candidate = plan.extend({ candidateId: CrmIdSchema }).strict();
const read = { resource: "acquisition", permission: "read", purpose: "original_receipt", startsNewBusiness: false } as const;
const write = { resource: "acquisition", purpose: "business", startsNewBusiness: false, response: CrmAcquisitionReceiptSchema } as const;
export const CRM_ACQUISITION_HTTP = {
  acquisitionPlanQuery: { ...read, method: "POST", path: "acquisition/plans/query", body: CrmAcquisitionPlanQuerySchema, response: CrmAcquisitionPlanPageSchema,
    summary: "分页读取本人获客计划及真实来源可用状态" },
  acquisitionPlanRead: { ...read, method: "GET", path: "acquisition/plans/:planId", params: plan, response: CrmAcquisitionPlanDetailSchema,
    summary: "读取本人获客草稿、冻结版本与累计数量" },
  acquisitionPlanCreate: { ...write, permission: "manage", method: "POST", path: "acquisition/plans", body: CreateCrmAcquisitionPlanSchema,
    summary: "保存本人有限获客计划草稿" },
  acquisitionPlanSave: { ...write, permission: "manage", method: "POST", path: "acquisition/plans/:planId/save", params: plan, body: SaveCrmAcquisitionPlanSchema,
    summary: "按修订保存未运行的获客草稿" },
  acquisitionPlanPublish: { ...write, permission: "publish", method: "POST", path: "acquisition/plans/:planId/publish", params: plan, body: PublishCrmAcquisitionPlanSchema,
    summary: "明确发布未来被动接入的不可变客群与委托" },
  acquisitionPlanControl: { ...write, permission: "control", method: "POST", path: "acquisition/plans/:planId/control", params: plan, body: ControlCrmAcquisitionPlanSchema,
    summary: "暂停、完成或归档原计划，不重置额度或重做原事件" },
  acquisitionPublications: { ...read, method: "POST", path: "acquisition/plans/:planId/publications/query", params: plan,
    body: CrmAcquisitionPublicationQuerySchema, response: CrmAcquisitionPublicationPageSchema, summary: "读取原获客发布版本" },
  acquisitionCandidateQuery: { ...read, method: "POST", path: "acquisition/plans/:planId/candidates/query", params: plan,
    body: CrmAcquisitionCandidateQuerySchema, response: CrmAcquisitionCandidatePageSchema, summary: "分页读取本人来源候选，匹配不等于可触达" },
  acquisitionCandidateRead: { ...read, method: "GET", path: "acquisition/plans/:planId/candidates/:candidateId", params: candidate,
    response: CrmAcquisitionCandidateSchema, summary: "读取候选原字段、出处及人工核实状态" },
  acquisitionCandidateReview: { ...write, permission: "review", method: "POST", path: "acquisition/plans/:planId/candidates/:candidateId/review", params: candidate,
    body: ReviewCrmAcquisitionCandidateSchema, summary: "按修订将原候选排除或交人工核实" },
  acquisitionCandidateVerify: { ...write, permission: "verify", method: "POST", path: "acquisition/plans/:planId/candidates/:candidateId/verify", params: candidate,
    body: VerifyCrmAcquisitionCandidateSchema, summary: "按最新原报告核定本人候选资料，独立保留人工修正" },
  acquisitionCandidateScore: { ...write, permission: "score", method: "POST", path: "acquisition/plans/:planId/candidates/:candidateId/score", params: candidate,
    body: ScoreCrmAcquisitionCandidateSchema, summary: "按当前冻结规则计算已核定候选，分数不表示概率或联系许可" },
  acquisitionCandidateAdmission: { ...read, method: "GET", path: "acquisition/plans/:planId/candidates/:candidateId/admission", params: candidate,
    response: CrmAcquisitionAdmissionLookupSchema, summary: "读取本人候选的唯一原接纳与待分配结果" },
  acquisitionAdmissionOptions: { ...read, permission: "admit", purpose: "business", method: "GET", path: "acquisition/plans/:planId/admission-options", params: plan,
    response: CrmAcquisitionAdmissionOptionsSchema, summary: "复用原线索有效来源及当前分配资格" },
  acquisitionAssignmentCandidates: { ...read, permission: "admit", purpose: "business", method: "POST", path: "acquisition/plans/:planId/assignment-candidates/query", params: plan,
    body: CrmAcquisitionAssignmentCandidateQuerySchema, response: CrmAcquisitionAssignmentCandidatesSchema, summary: "复用原线索分配中的当前受权销售候选" },
  acquisitionAssignments: { ...read, method: "POST", path: "acquisition/assignments/query", body: CrmAcquisitionAssignmentQuerySchema,
    response: CrmAcquisitionAssignmentPageSchema, summary: "分页读取本人待分配和待核候选，隐藏对象不返回资料" },
  acquisitionCandidateAdmit: { ...write, permission: "admit", startsNewBusiness: true, method: "POST", path: "acquisition/plans/:planId/candidates/:candidateId/admit", params: candidate,
    body: AdmitCrmAcquisitionCandidateSchema, summary: "核定原评分/查重和销售资格，同事务调用原线索、联系点及待办用例" },
  acquisitionAdmissionCancel: { ...write, permission: "admit", method: "POST", path: "acquisition/plans/:planId/candidates/:candidateId/admission/cancel", params: candidate,
    body: CancelCrmAcquisitionAdmissionSchema, summary: "明确取消待分配/待核意图，不撤销已接纳的销售事实" },
  acquisitionCandidateDuplicates: { ...read, purpose: "business", method: "POST", path: "acquisition/plans/:planId/candidates/:candidateId/duplicates/query", params: candidate,
    body: CrmAcquisitionDuplicateQuerySchema, response: CrmAcquisitionDuplicatePageSchema, summary: "按人工核定值复用原业务查重，范围与字段仍由原权限裁定" },
  acquisitionCandidateReports: { ...read, method: "POST", path: "acquisition/plans/:planId/candidates/:candidateId/reports/query", params: candidate,
    body: CrmAcquisitionReportQuerySchema, response: CrmAcquisitionReportPageSchema, summary: "读取追加的来源报告，不覆盖原候选字段" },
  acquisitionCandidateReportRead: { ...read, method: "GET", path: "acquisition/plans/:planId/candidates/:candidateId/reports/:reportId",
    params: candidate.extend({ reportId: CrmIdSchema }).strict(), response: CrmAcquisitionReportSchema, summary: "按当前本人候选读取指定原来源报告" },
  acquisitionReceipt: { ...read, method: "GET", path: "acquisition/operations/:operationId", params: z.object({ operationId: CrmIdSchema }).strict(),
    response: CrmAcquisitionReceiptLookupSchema, summary: "按本人原键核对最小获客操作收据" }
} as const;
