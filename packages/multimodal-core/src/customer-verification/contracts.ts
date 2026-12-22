/** 货主实名与证照审核独立于登录认证及开户。本人和审核方分开投影，不在进度中公开文件或内部意见。 */
import { z } from "zod";
import { Id, PlatformId, Revision } from "../enterprise-contracts";
import { ExpectedRevision, Evidence } from "../directory-contracts";
import { AttachmentId, AttachmentProof } from "../attachments/contracts";

export const Subject=z.object({enterpriseId:Id,partyId:Id}).strict();
export type Subject=z.infer<typeof Subject>;
export const Material=z.enum(["personal_identity","business_license","authorization"]);
export const ReviewState=z.enum(["pending","returned","approved","rejected"]);
export const Submit=Subject.extend({operationId:Id,partyRevision:Revision,expectedRevision:ExpectedRevision,
  documents:z.array(z.object({kind:Material,fileId:AttachmentId}).strict()).min(1).max(2)});
export const Review=Subject.extend({operationId:Id,expectedRevision:Revision,
  decision:z.enum(["returned","approved","rejected"]),message:z.string().trim().min(1).max(500),evidence:Evidence});
export const Summary=Subject.extend({partyRevision:Revision,customer:z.string().min(1),enterprise:z.string().min(1),
  kind:z.enum(["individual","organization"]),revision:Revision,state:ReviewState,message:z.string().nullable(),
  updatedAt:z.string().datetime()});
export const Verification=Summary.extend({tenantId:PlatformId,applicantId:PlatformId,applicantRevision:Revision,
  code:z.string().nullable(),actorId:PlatformId,operationId:Id,submittedAt:z.string().datetime(),
  purpose:z.literal("customer_identity"),reviewer:z.literal("platform_operations"),evidence:Evidence.nullable(),
  documents:z.array(z.object({kind:Material,proof:AttachmentProof}).strict()).min(1).max(2)});
export type Verification=z.infer<typeof Verification>;
export const Status=Subject.extend({customer:z.string(),enterprise:z.string(),kind:z.enum(["organization","individual"]),
  partyRevision:Revision,latest:Summary.pick({revision:true,state:true,message:true,updatedAt:true}).nullable(),
  current:z.boolean(),fileReady:z.boolean().optional(),canSubmit:z.boolean()});
export const Subjects=z.object({tenantId:PlatformId,userId:PlatformId,rows:Status.array()}).strict();
export const Queue=z.object({rows:Summary.array().max(20),next:Subject.nullable()}).strict();
export const Detail=Summary.extend({code:z.string().nullable(),submittedAt:z.string().datetime(),documents:Verification.shape.documents,
  current:z.boolean()});
export const Receipt=z.object({tenantId:PlatformId,userId:PlatformId,operationId:Id,value:Summary}).strict();
export const Lookup=z.discriminatedUnion("status",[z.object({status:z.literal("unavailable")}).strict(),
  z.object({status:z.literal("recorded"),receipt:Receipt}).strict()]);
export const requiredMaterials=(kind:"individual"|"organization")=>kind==="individual"?["personal_identity"] as const
  :["business_license","authorization"] as const;
export const materialNames={personal_identity:"个人实名证明",business_license:"企业营业执照",authorization:"授权委托书"};
export const stateNames={pending:"待审核",returned:"待补件",approved:"已通过",rejected:"已拒绝"};
