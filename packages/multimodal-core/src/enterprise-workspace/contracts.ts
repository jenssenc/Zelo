/** 登录企业范围只返回本人的在岗关系和必要的导航信息，不携带企业档案或其他人员资料。 */
import { z } from "zod";
import { EnterpriseSchema, Id, PlatformId, Revision } from "../enterprise-contracts";
import { ReportReference, SupervisionCaseSchema, SupervisionFilters, SupervisionMetricSummary, SupervisionSchedule } from "../reporting/contracts";

/** 运营资料明细不返回开户原始证据、审批备注、人员标识或账号信息。 */
export const OperationsEnterpriseProfile = EnterpriseSchema.pick({
  tenantId:true,id:true,legalName:true,creditCode:true,contactName:true,contactPhone:true,
  state:true,revision:true,createdAt:true,updatedAt:true
}).strict();

export const Workplace = z.object({
  enterpriseId: Id, legalName: z.string().min(2).max(160), state: z.enum(["active","suspended"]),
  role: z.enum(["administrator","business","dispatch","operations","finance"]),
  revision: Revision, membershipRevision: Revision
}).strict();
export type Workplace = z.infer<typeof Workplace>;
export const WorkplaceScope = z.object({
  tenantId: PlatformId, userId: PlatformId, platform: z.boolean(), rows: z.array(Workplace)
}).strict();
export type WorkplaceScope = z.infer<typeof WorkplaceScope>;

export const SupervisionInboxQuery = SupervisionFilters.extend({
  include: z.literal("progress").optional(),
  offset:z.number().int().min(0).max(1000000), limit:z.number().int().min(1).max(100)
});
const CaseProgress = z.object({
  sourceKind: ReportReference.shape.kind, issuedAt: SupervisionCaseSchema.shape.createdAt,
  round: Revision, lastReplyAt: z.string().datetime().nullable()
}).strict();
export const SupervisionInbox = z.object({
  tenantId:PlatformId,userId:PlatformId,total:z.number().int().nonnegative(),
  counts:z.object({awaiting_reply:z.number().int().nonnegative(),awaiting_review:z.number().int().nonnegative(),
    closed:z.number().int().nonnegative()}).strict(),
  rows:z.array(z.object({enterpriseId:Id,legalName:EnterpriseSchema.shape.legalName,id:Id,revision:Revision,
    state:SupervisionCaseSchema.shape.state,question:SupervisionCaseSchema.shape.question,updatedAt:z.string().datetime(),
    schedule:SupervisionSchedule.optional(),progress:CaseProgress.optional(),metric:SupervisionMetricSummary.optional()}).strict()).max(100)
}).strict();
export type SupervisionInbox=z.infer<typeof SupervisionInbox>;
