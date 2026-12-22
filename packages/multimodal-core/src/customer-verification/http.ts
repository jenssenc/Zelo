/** 仅认证客户可上传，运营审核只能对在审材料逐项核对和下载。 */
import { z } from "zod";
import { AttachmentUpload, AttachmentOriginalUpload, AttachmentOriginalUploadKey, AttachmentCompletion,
  AttachmentDownload, AttachmentProof } from "../attachments/contracts";
import { AttachmentUploadLookup, AttachmentUploadReceipt } from "../attachments/http";
import { Id } from "../enterprise-contracts";
import { Detail, Queue, Subject, Subjects, Lookup, Receipt, Review, Submit } from "./contracts";
import type { SubdomainHttpRoute } from "../subdomains/contracts";

const mine={audience:"client",purpose:"business",startsNewBusiness:false,permission:"profile:read"} as const;
const reviewer={...mine,audience:"operator",permission:"onboarding:review"} as const;
const base="my/profile/verification",queue="customer-verifications",entry=queue+"/subjects/:enterpriseId/:partyId";
const params=z.object({operationId:Id}).strict();
const upload={...mine,method:"POST",permission:"profile:manage"} as const;
const target=z.object({scene:z.literal("customer_verification"),enterpriseId:Id,id:Id}).strict();
const file=AttachmentDownload.omit({selection:true}).extend({target});
export const verificationHttp={
  verificationSubjects:{...mine,method:"GET",path:base,summary:"本人可办理的货主认证",query:z.object({}).strict(),response:Subjects},
  verificationSubmit:{...upload,path:base,summary:"提交个人实名或组织证照",startsNewBusiness:true,body:Submit,response:Receipt},
  verificationOwnReceipt:{...mine,method:"GET",path:base+"/operations/:operationId",params,summary:"本人认证提交结果",purpose:"original_receipt",response:Lookup},
  verificationQueue:{...reviewer,method:"GET",path:queue,query:Subject.partial(),summary:"获权待审货主认证",response:Queue},
  verificationDetail:{...reviewer,method:"GET",path:entry,params:Subject,query:z.object({}).strict(),summary:"核对待审货主材料",response:Detail},
  verificationReview:{...reviewer,method:"POST",path:entry,params:Subject,body:Review.omit({enterpriseId:true,partyId:true}),summary:"办理货主认证审核",response:Receipt},
  verificationReviewReceipt:{...reviewer,method:"GET",path:queue+"/review/operations/:operationId",params,summary:"核对原审核结果",purpose:"original_receipt",response:Lookup},
  verificationUpload:{...upload,path:base+"/files/uploads",summary:"发起本人证明材料上传",startsNewBusiness:true,
    body:AttachmentUpload.extend({target,mimeType:z.enum(["image/jpeg","image/png","application/pdf"])}),response:AttachmentUploadReceipt},
  verificationUploadStatus:{...upload,path:base+"/files/upload-observation",summary:"核对原上传",body:AttachmentOriginalUpload.extend({target}),response:AttachmentUploadReceipt},
  verificationUploadKey:{...upload,path:base+"/files/upload-key-observation",summary:"按原号核对上传",body:AttachmentOriginalUploadKey.extend({target}),response:AttachmentUploadLookup},
  verificationComplete:{...upload,path:base+"/files/upload-completion",summary:"冻结本人上传原件",body:AttachmentCompletion.extend({target}),
    response:z.object({status:z.literal("active"),proof:AttachmentProof}).strict()},
  verificationFile:{...upload,path:base+"/files/inspect",summary:"核对本人原上传凭据",body:file,response:AttachmentProof},
  verificationReviewFile:{...reviewer,method:"POST",path:queue+"/files/inspect",summary:"核对在审材料版本",body:file,response:AttachmentProof},
  verificationDownload:{...reviewer,method:"POST",path:queue+"/files/download",summary:"审核员读取本次在审材料",body:file,
    response:z.object({fileAssetId:z.string(),provider:z.string(),mode:z.literal("provider"),downloadUrl:z.string().url(),expiresAt:z.string().datetime()}).strict()}
} as const satisfies Record<string,SubdomainHttpRoute>;
