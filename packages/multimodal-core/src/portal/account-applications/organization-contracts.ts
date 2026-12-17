/** 组织管理员仅接收本组织的成员投影。申请号、成员定位和核对摘要均不授予权限。 */
import { z } from "zod";
import { Id, PlatformId, Revision } from "../../enterprise-contracts";
import { CustomerMemberRole, Evidence, CustomerLinkNumber } from "../../directory-contracts";
import { TransferOption } from "../../customer-profile/contracts";

export const OrganizationKey=z.object({enterpriseId:Id,partyId:Id}).strict();
export type OrganizationKey=z.infer<typeof OrganizationKey>;
const actor=z.object({tenantId:PlatformId,userId:PlatformId}).strict();
const organization=OrganizationKey.extend({enterpriseName:z.string(),customer:z.string(),registrationCode:z.string().nullable()});
const cursor=z.string().length(73);
export const OrganizationPageQuery=z.object({after:cursor.optional()}).strict();
export const MyOrganizations=actor.extend({rows:organization.array(),next:cursor.optional()});
export const RelationshipRecordsQuery=OrganizationKey.extend({
  memberRevision:z.string().regex(/^[1-9][0-9]{0,15}$/),kind:z.enum(["order","quote"]),after:Id.optional()
});
const record={id:Id,revision:Revision,updatedAt:z.string().datetime()};
export const RelationshipRecords=actor.extend({
  settlements:z.boolean(),invoices:z.boolean(),
  scope:RelationshipRecordsQuery,enterpriseName:z.string(),customer:z.string(),next:Id.optional(),
  rows:z.discriminatedUnion("kind",[
    z.object({...record,kind:z.literal("order"),number:z.string().min(1).max(80),service:z.enum(["transport","service"]),
      state:z.enum(["received","customer_confirmed","cancelled"])}).strict(),
    z.object({...record,kind:z.literal("quote"),version:Revision,validUntil:z.string().datetime(),
      state:z.enum(["approved","accepted","expired","superseded"])}).strict()
  ]).array().max(20)
});
const level=z.enum(["none","read","handle"]);
export const MyRelationships=actor.extend({rows:OrganizationKey.extend({
  enterpriseName:z.string(),enterpriseState:z.enum(["active","suspended"]),
  customer:z.string(),entityKind:z.enum(["individual","organization"]),customerState:z.enum(["draft","active","inactive"]),
  role:CustomerMemberRole,memberRevision:Revision,updatedAt:z.string().datetime(),
  orders:level,settlements:level,invoices:level,roster:z.boolean()
}).array().max(20),next:cursor.optional()});
export const MyTransferOptions=actor.extend({rows:TransferOption.extend({enterpriseId:Id,partyId:Id,accountId:Id}).array(),
  next:cursor.optional()});
export const MemberKey=z.string().regex(/^[a-f0-9]{64}$/);
const person=z.object({displayName:z.string().min(1),phoneSuffix:z.string().regex(/^[0-9]{4}$/).nullable(),
  role:CustomerMemberRole}).strict();
export const OrganizationRoster=actor.extend({organization,rows:person.extend({key:MemberKey,self:z.boolean()}).array()});
export const MemberTarget=z.discriminatedUnion("action",[
  OrganizationKey.extend({action:z.literal("join"),number:CustomerLinkNumber}),
  OrganizationKey.extend({action:z.literal("remove"),key:MemberKey})
]);
export type MemberTarget=z.infer<typeof MemberTarget>;
export const OrganizationPreview=actor.extend({organization,target:MemberTarget,person,basis:MemberKey});
export const OrganizationDecision=z.object({operationId:Id,target:MemberTarget,basis:MemberKey,evidence:Evidence}).strict();
export const OrganizationResult=actor.extend({operationId:Id,enterpriseId:Id,partyId:Id,basis:MemberKey,role:CustomerMemberRole,
  action:z.enum(["join","remove"]),revision:Revision,updatedAt:z.string().datetime()});
export const OrganizationLookup=z.discriminatedUnion("status",[
  z.object({status:z.literal("unavailable")}).strict(),z.object({status:z.literal("recorded"),receipt:OrganizationResult}).strict()
]);
