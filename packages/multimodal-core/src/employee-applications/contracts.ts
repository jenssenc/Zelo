/** 企业提出用人申请，开通方核定。申请人不能指定公共账号、角色或授权结果。 */
import { z } from "zod";
import { EnterpriseFields, Id, PlatformId, Revision } from "../enterprise-contracts";

export const StaffRole = z.enum(["business", "dispatch", "operations", "finance", "administrator"]);
const StaffReadArea=z.enum(["members","parties","orders","plans","waybills","handovers","settlements","invoices",
  "billing","reporting","accounts","transport","resource-safety","exceptions","messages","support","qualifications"]);
/** 仅用于岗位核对与首页展示，不定义公共角色或替代各业务域授权。 */
export const staffReadAreas:Record<z.infer<typeof StaffRole>,readonly z.infer<typeof StaffReadArea>[]> = {
  administrator:StaffReadArea.options,
  business:["parties","orders","transport","billing","messages","support"],
  dispatch:["orders","plans","waybills","handovers","transport","resource-safety","exceptions","messages"],
  operations:["waybills","handovers","transport","resource-safety","exceptions","messages"],
  finance:["settlements","invoices","billing","reporting","accounts","messages"]
};
export const CheckStaffAccess=z.object({userId:PlatformId,memberRevision:Revision}).strict();
export const OperationsRosterQuery=z.object({enterpriseRevision:Revision,offset:z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  active:z.enum(["active","inactive"]),limit:z.number().int().min(1).max(100)}).strict();
export const OperationsRoster=OperationsRosterQuery.extend({
  enterpriseId:Id,tenantId:PlatformId,total:z.number().int().min(0),
  rows:z.object({key:z.string().regex(/^[0-9a-f]{64}$/),role:StaffRole,memberRevision:Revision,
    updatedAt:z.string().datetime().nullable(),name:z.string().min(1).nullable(),
    account:z.enum(["active","disabled","reset_required","unavailable"])}).strict().array().max(100)
});
/** 仅核对本企业在岗人员当前业务准入，不能作任何操作的授权凭据。 */
export const StaffAccess=CheckStaffAccess.extend({enterpriseId:Id,role:StaffRole,
  enterpriseState:z.enum(["active","suspended"]),scope:z.enum(["own","organization","all"]),
  reads:StaffReadArea.array(),
  checkedAt:z.string().datetime()});
export const StaffMatch=z.object({account:z.string().trim().min(1).max(191),name:z.string().trim().min(1).max(191),
  role:StaffRole}).strict();
export const StaffMatchResult=z.object({enterpriseId:Id,userId:PlatformId,name:z.string().min(1).max(191),
  role:StaffRole,reads:StaffReadArea.array(),basis:z.string().regex(/^[0-9a-f]{64}$/)}).strict();
export const StaffState = z.enum(["pending", "returned", "inviting", "assigning", "expired", "bound", "withdrawn","prepared"]);
const evidence = z.string().trim().min(1).max(500);
export const ApplyStaff = z.object({
  operationId: Id, name: z.string().trim().min(1).max(80).regex(/^[^\r\n\x00]+$/),
  phone: z.string().trim().regex(/^\+?[0-9]{5,20}$/), email: z.string().trim().email().max(191),
  role: StaffRole, scope: z.literal("organization"), evidence
}).strict();
/** 首位管理员只准备账号，开通时另核企业、担当人及本业务分配。 */
export const PrepareAdministrator=ApplyStaff.omit({role:true,scope:true}).extend({
  expectedRevision:Revision,creditCode:EnterpriseFields.shape.creditCode,organizationId:PlatformId,
  action:z.enum(["invite","assign_existing"])
});
export const StaffDecision = z.object({ operationId: Id, expectedRevision: Revision,
  action: z.enum(["approve", "bind_existing", "assign_existing", "return", "withdraw", "sync", "take_over"]), evidence }).strict();
export const StaffRequest = ApplyStaff.omit({ operationId: true }).extend({
  tenantId: PlatformId, enterpriseId: Id, enterpriseName: z.string(), organizationId: PlatformId.nullable(),
  id: Id, revision: Revision, state: StaffState, applicant: PlatformId, submittedAt: z.string().datetime(),
  actorId: PlatformId, updatedAt: z.string().datetime(), operationId: Id, reason: evidence,
  approvalId: Id.nullable(), approver: PlatformId.nullable(), platformRoleId: PlatformId.nullable(), boundUserId: PlatformId.nullable(),
  enterpriseRevision: Revision, invitationKey: Id.nullable(), assignmentActor: PlatformId.nullable(), targetUserId: PlatformId.nullable(),
  existingAssignmentKey: Id.optional(),firstAdministrator:z.literal(true).optional(),applicantMemberRevision:Revision.optional(),
  sponsor:z.object({userId:PlatformId,memberRevision:Revision,operationId:Id,evidence}).strict().optional()
}).strict();
export type StaffRequest = z.infer<typeof StaffRequest>;
export const StaffHistoryQuery=z.object({revision:Revision,offset:z.number().int().min(0).max(Number.MAX_SAFE_INTEGER)}).strict();
export const StaffHistory=z.object({enterpriseId:Id,requestId:Id,revision:Revision,
  rows:z.object({revision:Revision,state:StaffState,updatedAt:z.string().datetime(),
    actor:z.enum(["applicant","successor","reviewer","administrator"]),mine:z.boolean(),
    takeover:z.boolean(),reason:evidence}).strict().array().max(10)}).strict();
/** 只有当前本企业管理员可核对本企业在职人员，离职后不再查公共账号资料。 */
export const StaffNames=z.object({tenantId:PlatformId,enterpriseId:Id,rows:z.array(z.object({
  userId:PlatformId,revision:Revision,name:z.string().min(1).max(191),
  status:z.enum(["active","disabled","reset_required"])
}).strict())}).strict();
/** 核准人只观察自己发起的原邀请，不向浏览器返回公共邀请键或接受人的账号。 */
export const StaffInvitationProgress = z.object({
  enterpriseId: Id, requestId: Id, approvalId: Id, revision: Revision,
  state: z.enum(["waiting","delivery_failed","accepted","expired","advanced"])
}).strict();
export const StaffView = StaffRequest.omit({ tenantId: true, organizationId: true, platformRoleId: true, approvalId: true,
  applicant: true, actorId: true, approver: true, operationId: true, invitationKey: true, enterpriseRevision: true,
  assignmentActor: true, targetUserId: true, boundUserId:true, existingAssignmentKey:true, sponsor:true, applicantMemberRevision:true })
  .extend({ phone: z.string(), email: z.string(), canTakeOver:z.literal(true).optional() }).strict();
export const StaffPage = z.object({ rows: StaffView.array(), total: z.number().int().nonnegative() }).strict();
export const StaffQuery = z.object({ offset: z.number().int().min(0).max(10000000), limit: z.number().int().min(1).max(100),
  state: StaffState.optional() }).strict();
export const StaffReceipt = z.object({ operationId: Id, tenantId: PlatformId, value: StaffView }).strict();
export const StaffLookup = z.discriminatedUnion("status", [
  z.object({ status: z.literal("recorded"), receipt: StaffReceipt }).strict(), z.object({ status: z.literal("unavailable") }).strict()
]);
