/** 访客只提交申请资料并读取有限进度。租户、角色、账号与审核身份均不来自表单。 */
import { z } from "zod";
import { EnterpriseFields, EnterpriseState, Id, PlatformId, Revision } from "../../enterprise-contracts";
export const AccountKind = z.enum(["enterprise","individual","carrier"]);
/** 仅核同一已登记法律主体。目标方的联系人、成员、账号和经营资料不在此投影。 */
export const PartyEnterpriseMatch=z.object({
  enterpriseId:Id,partyId:Id,partyRevision:Revision,kind:z.enum(["carrier","customer"]),
  legalName:EnterpriseFields.shape.legalName,creditCode:EnterpriseFields.shape.creditCode,
  targetId:Id.nullable()
}).strict();
export const AccountState = z.enum(["submitted","returned","rejected","approved","bound"]);
export const ReturnReason = z.enum(["identity","contact","business"]);
export const AccountInput = z.object({
  applicantType:AccountKind, entityName:z.string().trim().min(2).max(120),
  contactName:z.string().trim().min(2).max(60), phone:z.string().trim().regex(/^\+?[0-9][0-9 -]{5,30}$/),
  email:z.string().trim().email().max(191).optional(), registrationCode:EnterpriseFields.shape.creditCode.optional(),
  serviceCode:EnterpriseFields.shape.creditCode.optional(),
  authorizationBasis:z.string().trim().min(2).max(500).optional(),
  qualificationBasis:z.string().trim().min(2).max(500).optional(),
  businessSummary:z.string().trim().min(6).max(500),
}).strict();
export const SubmitAccountApplication = AccountInput.extend({operationId:Id, previous: z.object({applicationNo:Id,revision:Revision}).strict().optional()});
export const AccountProgress = z.object({applicationNo:Id,revision:Revision,state:AccountState,reason:ReturnReason.nullable(),
  applicantType:AccountKind}).strict();
export const CarrierOpening=z.object({
  administrator:z.literal("confirmed"),role:z.enum(["original","changed"]),
  qualification:z.enum(["valid_record","pending","no_valid_record","unavailable"]),
  publication:z.enum(["visible","not_visible","unavailable"])
}).strict();
export const CustomerOpening=z.discriminatedUnion("state",[
  z.object({state:z.literal("current"),role:z.enum(["administrator","business","finance","viewer"])}).strict(),
  z.object({state:z.literal("changed")}).strict()
]);
export const ApplicantProgress=AccountProgress.extend({opening:CarrierOpening.optional(),customerOpening:CustomerOpening.optional()});
// 分区摘要只用于本机恢复。提交、列表及每一版原件仍须服务端另核本人。
export const ApplicantAccess=z.object({read:z.literal(true),submit:z.boolean(),partition:z.string().regex(/^[a-f0-9]{64}$/)}).strict();
export const MyApplications=z.object({rows:z.array(AccountProgress.extend({operationId:Id,updatedAt:z.string().datetime()})).max(20),
  next:Id.nullable()}).strict();
/** 换号重复时返回本人在办申请的最后递件号。新号没有写入，不能拿作查询号。 */
export const ExistingApplication=z.object({status:z.literal("existing"),operationId:Id,value:AccountProgress}).strict();
export const ApplicantSubmission=z.discriminatedUnion("status",[
  ExistingApplication,
  z.object({status:z.literal("recorded"),operationId:Id,value:AccountProgress}).strict(),
  z.object({status:z.literal("invalid")}).strict()
]);
export const AccountBinding = z.object({operationId:Id,expectedRevision:Revision,sourceOperationId:Id,
  evidence:z.string().trim().min(1).max(1000)}).strict();
export const BindingChoices = z.object({
  applicationNo:Id,revision:Revision,next:Id.nullable(),
  rows:z.array(z.object({sourceOperationId:Id,enterpriseName:z.string().min(2).max(160),
    memberRevision:Revision,role:z.enum(["administrator","business","finance","viewer"]),
    confirmedAt:z.string().datetime(),accountSuffix:z.string().min(1).max(4)}).strict()).max(20)
}).strict();
export const AccountRecord = AccountProgress.extend({tenantId:PlatformId,operationId:Id,submitted:AccountInput,visitorRef:PlatformId,
  applicantId:PlatformId.optional(),
  serviceEnterpriseId:Id.optional(),
  binding:z.object({sourceOperationId:Id,enterpriseId:Id,partyId:Id.nullable(),userId:PlatformId,memberRevision:Revision}).strict().optional(),
  submittedAt:z.string().datetime(),updatedAt:z.string().datetime(),reviewer:PlatformId.nullable(),evidence:z.string().max(1000).nullable()});
export type AccountRecord = z.infer<typeof AccountRecord>;
/** 本人主动读取单一版本。待补事项来自审核结果，内部审批、操作键和成员身份不能随原件外发。 */
export const ApplicantVersion=AccountProgress.extend({submitted:AccountInput,submittedAt:z.string().datetime(),
  updatedAt:z.string().datetime(),currentRevision:Revision});
export const AccountReview = z.object({operationId:Id,expectedRevision:Revision,action:z.enum(["approve","return","reject"]),
  reason:ReturnReason.optional(),evidence:z.string().trim().min(1).max(1000)}).strict();
export const AccountQuery = z.object({kind:z.enum(["customer","carrier"]),state:AccountState.optional(),
  offset:z.number().int().min(0).max(10000000),limit:z.number().int().min(1).max(100)}).strict();
export const AccountSummary = AccountProgress.extend({entityName:z.string().max(120),updatedAt:z.string().datetime()});
export const AccountQueue = z.object({rows:AccountSummary.array(),total:z.number().int().nonnegative()}).strict();
export const AccountDetail = AccountRecord.omit({reviewer:true,operationId:true,tenantId:true,visitorRef:true,applicantId:true,binding:true});
export const ReviewVersion=AccountDetail.extend({currentRevision:Revision,source:z.enum(["client","site"]),
  changed:z.array(z.enum(["entityName","registrationCode","serviceCode","authorizationBasis","qualificationBasis",
    "contactName","phone","email","businessSummary"]))});
/** 只预填获准登记的原资料。已有登记优先核对，不能以同名、同证件自动开通。 */
export const CarrierRegistration = z.object({
  applicationNo:Id, revision:Revision, tenantId:PlatformId,
  fields:EnterpriseFields.omit({evidence:true}),
  existing:z.object({id:Id,state:EnterpriseState,revision:Revision,sameDetails:z.boolean()}).strict().nullable()
}).strict();
export const AccountReceipt = z.object({tenantId:PlatformId,operationId:Id,value:AccountProgress}).strict();
export const CustomerRegistration = z.object({
  applicationNo:Id,revision:Revision,enterpriseId:Id,approvedAt:z.string().datetime(),
  entityKind:z.enum(["individual","organization"]),legalName:AccountInput.shape.entityName,
  registrationCode:EnterpriseFields.shape.creditCode.nullable(),
  contactName:AccountInput.shape.contactName,contactPhone:AccountInput.shape.phone,
  existingPartyId:Id.nullable()
}).strict();
export type CustomerRegistration=z.infer<typeof CustomerRegistration>;
export const RegistrationQueue=z.object({rows:CustomerRegistration.array().max(20),next:Id.nullable()}).strict();
export const AccountLookup = z.discriminatedUnion("status",[
  z.object({status:z.literal("recorded"),receipt:AccountReceipt}).strict(),z.object({status:z.literal("unavailable")}).strict()
]);
