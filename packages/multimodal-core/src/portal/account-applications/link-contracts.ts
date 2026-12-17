/** 货主本人发起关联意向。申请号只定位原件，不能登录或自行取得组织权限。 */
import { z } from "zod";
import { EnterpriseFields, Id, PlatformId, Revision } from "../../enterprise-contracts";
import { CustomerLinkNumber, CustomerMemberRole, PartyFields } from "../../directory-contracts";

export const LinkNumber = CustomerLinkNumber;
export const LinkFields = z.object({
  carrierCode:EnterpriseFields.shape.creditCode, customer:PartyFields.shape.legalName,
  registrationCode:PartyFields.shape.registrationCode, role:CustomerMemberRole
}).strict();
export const SubmitLink = LinkFields.extend({operationId:Id});
export const WithdrawLink = z.object({operationId:Id, number:LinkNumber}).strict();
export const LinkProgress = LinkFields.extend({number:LinkNumber, state:z.enum(["pending","withdrawn","bound"]),
  updatedAt:z.string().datetime()});
export type LinkProgress=z.infer<typeof LinkProgress>;
export const LinkRecord = LinkProgress.extend({tenantId:PlatformId, userId:PlatformId, enterpriseId:Id,
  operationId:Id, actorId:PlatformId, fingerprint:z.string().regex(/^[0-9a-f]{64}$/), partyId:Id.nullable()});
export type LinkRecord=z.infer<typeof LinkRecord>;
export const LinkReceipt=z.object({tenantId:PlatformId,userId:PlatformId,operationId:Id,value:LinkProgress}).strict();
export const LinkLookup=z.discriminatedUnion("status",[
  z.object({status:z.literal("recorded"),receipt:LinkReceipt}).strict(),z.object({status:z.literal("unavailable")}).strict()
]);
export const MyLinks=z.object({tenantId:PlatformId,userId:PlatformId,rows:LinkProgress.array().max(20),next:LinkNumber.nullable()}).strict();
export const LinkPreview=z.object({enterpriseId:Id,partyId:Id,partyRevision:Revision,number:LinkNumber,role:CustomerMemberRole,
  previousRevision:Revision.optional(),
  userId:PlatformId,displayName:z.string().min(1),phoneSuffix:z.string().regex(/^[0-9]{4}$/).nullable(),
  updatedAt:z.string().datetime()}).strict();
export type LinkPreview=z.infer<typeof LinkPreview>;
