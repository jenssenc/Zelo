/** 使用原请求主体、客户成员、运营范围与公共文件服务。文件办理和审核共用同一个认证参加者。 */
import { Body, Controller, Get, Header, HttpCode, Inject, Param, Post, Query } from "@nestjs/common";
import { createVerificationServices,type VerificationContext } from "./services";
export { createVerificationServices,type VerificationContext } from "./services";
import type { SubdomainModuleContribution } from "../subdomains/contracts";
import { MULTIMODAL_HTTP_PRINCIPAL, MULTIMODAL_HTTP_SERVICE, invokeMultimodalHttp, type MultimodalHttpPrincipalSource } from "../subdomains/http-runtime";
import { MultimodalError } from "../contracts";
import type { MultimodalService } from "../service";
import { verificationHttp as routes } from "./http";
import { Subject } from "./contracts";

type Services=ReturnType<typeof createVerificationServices>;
@Controller("cores/multimodal")
export class CustomerVerificationController {
  constructor(@Inject(MULTIMODAL_HTTP_SERVICE) private readonly root:Services & Pick<MultimodalService,"attachments">,
    @Inject(MULTIMODAL_HTTP_PRINCIPAL) private readonly principal:MultimodalHttpPrincipalSource) {}
  @Get(routes.verificationSubjects.path) @Header("Cache-Control","no-store")
  mine(@Query() q:unknown) {
    return invokeMultimodalHttp(this.principal,p=>{routes.verificationSubjects.query.parse(q);return this.root.customerVerification.mine(p);});
  }
  @Post(routes.verificationSubmit.path) @Header("Cache-Control","no-store") @HttpCode(200)
  submit(@Body() body:unknown) {return invokeMultimodalHttp(this.principal,p=>this.root.customerVerification.submit(p,body));}
  @Get(routes.verificationOwnReceipt.path) @Header("Cache-Control","no-store")
  original(@Param() input:unknown) {
    return invokeMultimodalHttp(this.principal,p=>this.root.customerVerification.lookup(p,routes.verificationOwnReceipt.params.parse(input).operationId,false));
  }
  @Get(routes.verificationQueue.path) @Header("Cache-Control","no-store")
  page(@Query() input:unknown) {
    return invokeMultimodalHttp(this.principal,p=>{
      const q=routes.verificationQueue.query.parse(input);
      return this.root.customerVerification.queue(p,Object.keys(q).length?Subject.parse(q):undefined);
    });
  }
  @Get(routes.verificationDetail.path) @Header("Cache-Control","no-store")
  get(@Param() params:unknown,@Query() input:unknown) {
    return invokeMultimodalHttp(this.principal,p=>{
      routes.verificationDetail.query.parse(input);
      return this.root.customerVerification.detail(p,Subject.parse(params));
    });
  }
  @Post(routes.verificationReview.path) @Header("Cache-Control","no-store") @HttpCode(200)
  review(@Param() params:unknown,@Body() input:unknown) {
    return invokeMultimodalHttp(this.principal,p=>this.root.customerVerification.review(p,
      {...Subject.parse(params),...routes.verificationReview.body.parse(input)}));
  }
  @Get(routes.verificationReviewReceipt.path) @Header("Cache-Control","no-store")
  reviewed(@Param() params:unknown) {
    return invokeMultimodalHttp(this.principal,p=>this.root.customerVerification.lookup(p,routes.verificationReviewReceipt.params.parse(params).operationId,true));
  }
  @Post(routes.verificationUpload.path) @Header("Cache-Control","no-store") @HttpCode(200)
  fileUpload(@Body() input:unknown) {
    return invokeMultimodalHttp(this.principal,p=>{
      if(p.audience!==routes.verificationUpload.audience)throw new MultimodalError("denied","材料入口与当前身份不符");
      return this.root.attachments.createUpload(routes.verificationUpload.body.parse(input));
    });
  }
  @Post(routes.verificationUploadStatus.path) @Header("Cache-Control","no-store") @HttpCode(200)
  fileUploadStatus(@Body() input:unknown) {
    return invokeMultimodalHttp(this.principal,p=>{
      if(p.audience!==routes.verificationUploadStatus.audience)throw new MultimodalError("denied","材料入口与当前身份不符");
      return this.root.attachments.readUpload(routes.verificationUploadStatus.body.parse(input));
    });
  }
  @Post(routes.verificationUploadKey.path) @Header("Cache-Control","no-store") @HttpCode(200)
  fileUploadKey(@Body() input:unknown) {
    return invokeMultimodalHttp(this.principal,p=>{
      if(p.audience!==routes.verificationUploadKey.audience)throw new MultimodalError("denied","材料入口与当前身份不符");
      return this.root.attachments.readUploadKey(routes.verificationUploadKey.body.parse(input)).then(v=>v??null);
    });
  }
  @Post(routes.verificationComplete.path) @Header("Cache-Control","no-store") @HttpCode(200)
  fileComplete(@Body() input:unknown) {
    return invokeMultimodalHttp(this.principal,p=>{
      if(p.audience!==routes.verificationComplete.audience)throw new MultimodalError("denied","材料入口与当前身份不符");
      return this.root.attachments.completeUpload(routes.verificationComplete.body.parse(input));
    });
  }
  @Post(routes.verificationFile.path) @Header("Cache-Control","no-store") @HttpCode(200)
  fileFile(@Body() input:unknown) {
    return invokeMultimodalHttp(this.principal,p=>{
      if(p.audience!==routes.verificationFile.audience)throw new MultimodalError("denied","材料入口与当前身份不符");
      return this.root.attachments.inspect(routes.verificationFile.body.parse(input));
    });
  }
  @Post(routes.verificationReviewFile.path) @Header("Cache-Control","no-store") @HttpCode(200)
  fileReviewFile(@Body() input:unknown) {
    return invokeMultimodalHttp(this.principal,p=>{
      if(p.audience!==routes.verificationReviewFile.audience)throw new MultimodalError("denied","材料入口与当前身份不符");
      return this.root.attachments.inspect(routes.verificationReviewFile.body.parse(input));
    });
  }
  @Post(routes.verificationDownload.path) @Header("Cache-Control","no-store") @HttpCode(200)
  fileDownload(@Body() input:unknown) {
    return invokeMultimodalHttp(this.principal,p=>{
      if(p.audience!==routes.verificationDownload.audience)throw new MultimodalError("denied","材料入口与当前身份不符");
      return this.root.attachments.download(routes.verificationDownload.body.parse(input));
    });
  }
}
export const customerVerificationModule={
  id:"customer-verification",createServices:createVerificationServices,http:routes,
  permissions:[{resource:"customer-verification",action:"review",name:"审核货主实名及组织证照"}],
  openApiSchema:()=>undefined,controllers:[CustomerVerificationController],providers:[],
  adminEntry:"admin/customer-verification.tsx",
  assets:["admin/customer-verification.tsx","src/customer-verification/schema.sql","src/customer-verification/README.md",
    ...["contracts","http","service","services","mysql","module","client"].flatMap(name=>[
      "src/customer-verification/"+name+".ts","dist/customer-verification/"+name+".js","dist/customer-verification/"+name+".d.ts"])]
} as const satisfies SubdomainModuleContribution<VerificationContext,Services,typeof routes>;
