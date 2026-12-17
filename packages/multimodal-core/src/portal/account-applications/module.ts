/** 公开申请由受控站点适配器接入，后台只注册已认证的审核入口。 */
import { Body, Controller, Get, Header, HttpCode, Inject, Param, Post, Query } from "@nestjs/common";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { z } from "zod";
import { MultimodalError } from "../../contracts";
import type { MultimodalCustomerProfileService } from "../../customer-profile/service";
import { MULTIMODAL_HTTP_PRINCIPAL, MULTIMODAL_HTTP_SERVICE, invokeMultimodalHttp,
  type MultimodalHttpPrincipalSource } from "../../subdomains/http-runtime";
import type { SubdomainModuleContribution } from "../../subdomains/contracts";
import { APPLICATION_HTTP, item } from "./http";
import { AccountQuery } from "./contracts";
import type { AccountReviewService } from "./service";
import { createApplicationServices, type ApplicationContext } from "./services";
export { createApplicationServices, SITE_APPLICATIONS, type ApplicationContext } from "./services";
export { APPLICATION_HTTP } from "./http";

const positive=(v:unknown)=>typeof v==="string" && /^(0|[1-9][0-9]*)$/.test(v)?Number(v):v;
export function applicationHandlers(service:AccountReviewService) {
  return {
    accountCarrierRegistration(p:CorePrincipal,params:unknown,input:unknown) {
      APPLICATION_HTTP.accountCarrierRegistration.query.parse(input);
      return service.registration(p,item.parse(params).applicationNo);
    },
    accountApplicationSources(p:CorePrincipal,params:unknown,input:unknown){
      const route=APPLICATION_HTTP.accountApplicationSources;
      const raw=route.query.extend({revision:z.unknown()}).parse(input);
      const q=route.query.parse({...raw,revision:positive(raw.revision)});
      return service.choices(p,item.parse(params).applicationNo,q.revision,q.after);
    },
    accountApplicationBind:(p:CorePrincipal,params:unknown,body:unknown)=>service.confirmBinding(p,item.parse(params).applicationNo,body),
    accountApplicationPage(p:CorePrincipal,input:unknown){
      const q=AccountQuery.extend({offset:z.unknown(),limit:z.unknown()}).parse(input);
      return service.page(p,{...q,offset:positive(q.offset),limit:positive(q.limit)});
    },
    accountApplicationDetail:(p:CorePrincipal,params:unknown)=>service.detail(p,item.parse(params).applicationNo),
    accountApplicationReview:(p:CorePrincipal,params:unknown,body:unknown)=>service.review(p,item.parse(params).applicationNo,body),
    accountApplicationReceipt(p:CorePrincipal,params:unknown){
      const q=APPLICATION_HTTP.accountApplicationReceipt.params.parse(params);
      return service.lookup(p,q.applicationNo,q.operationId);
    }
  };
}
const SERVICE=Symbol("multimodal.account-applications");
@Controller("cores/multimodal")
export class AddressBookDirectoryController {
  constructor(@Inject(MULTIMODAL_HTTP_SERVICE) private readonly root:{customerProfile:MultimodalCustomerProfileService},
    @Inject(MULTIMODAL_HTTP_PRINCIPAL) private readonly principal:MultimodalHttpPrincipalSource){}
  private page(audience:"client"|"operator",input:unknown) {
    return invokeMultimodalHttp(this.principal,p=>{
      if(p.audience!==audience)throw new MultimodalError("denied","地址簿入口受众不符");
      const q=z.record(z.unknown()).parse(input);
      return this.root.customerProfile.directory(p,{...q,limit:positive(q.limit),offset:positive(q.offset)});
    });
  }
  @Get(APPLICATION_HTTP.addressBookDirectory.path) @Header("Cache-Control","no-store")
  business(@Query() input:unknown){return this.page("operator",input);}
  @Get(APPLICATION_HTTP.myAddressBookDirectory.path) @Header("Cache-Control","no-store")
  mine(@Query() input:unknown){return this.page("client",input);}
}
@Controller("cores/multimodal")
export class AccountApplicationsController {
  constructor(@Inject(SERVICE) private readonly service:Services["accountApplications"],
    @Inject(MULTIMODAL_HTTP_PRINCIPAL) private readonly principal:MultimodalHttpPrincipalSource){}
  @Get(APPLICATION_HTTP.myApplicationAccess.path) @Header("Cache-Control","no-store")
  myAccess(@Query() input:unknown) {
    return invokeMultimodalHttp(this.principal,p=>{
      APPLICATION_HTTP.myApplicationAccess.query.parse(input);
      return this.service.applicant.access(p);
    });
  }
  @Get(APPLICATION_HTTP.partyEnterpriseMatch.path) @Header("Cache-Control","no-store")
  match(@Param() params:unknown,@Query() query:unknown) {
    return invokeMultimodalHttp(this.principal,p=>{
      const route=APPLICATION_HTTP.partyEnterpriseMatch,{enterpriseId,partyId}=route.params.parse(params);
      route.query.parse(query);
      return this.service.matchEnterprise(p,enterpriseId,partyId);
    });
  }
  @Get(APPLICATION_HTTP.myApplications.path) @Header("Cache-Control","no-store")
  myApplications(@Query() input:unknown) {
    return invokeMultimodalHttp(this.principal,p=>this.service.applicant.page(p,APPLICATION_HTTP.myApplications.query.parse(input).after));
  }
  @Post(APPLICATION_HTTP.myApplicationSubmit.path) @HttpCode(200) @Header("Cache-Control","no-store")
  mySubmit(@Body() input:unknown) {
    return invokeMultimodalHttp(this.principal,p=>this.service.applicant.submit(p,input));
  }
  @Get(APPLICATION_HTTP.myApplicationProgress.path) @Header("Cache-Control","no-store")
  myProgress(@Param() params:unknown) {
    return invokeMultimodalHttp(this.principal,p=>this.service.applicant.progress(p,APPLICATION_HTTP.myApplicationProgress.params.parse(params).operationId));
  }
  @Get(APPLICATION_HTTP.myApplicationVersion.path) @Header("Cache-Control","no-store")
  myVersion(@Param() params:Record<string,unknown>) {
    return invokeMultimodalHttp(this.principal,p=>{
      const q=APPLICATION_HTTP.myApplicationVersion.params.parse({...params,revision:positive(params.revision)});
      return this.service.applicant.version(p,q.operationId,q.revision);
    });
  }
  @Get(APPLICATION_HTTP.customerRegistrations.path) @Header("Cache-Control","no-store")
  registrations(@Param() params:unknown,@Query() query:unknown) {
    const route=APPLICATION_HTTP.customerRegistrations;
    return invokeMultimodalHttp(this.principal,p=>this.service.registrations(p,route.params.parse(params).enterpriseId,route.query.parse(query).after));
  }
  @Get(APPLICATION_HTTP.myRelationships.path) @Header("Cache-Control","no-store")
  relationships(@Query() input:unknown) {
    return invokeMultimodalHttp(this.principal,p=>this.service.organizationMembers.relationships(p,input));
  }
  @Get(APPLICATION_HTTP.myRelationshipRecords.path) @Header("Cache-Control","no-store")
  relationshipRecords(@Query() input:unknown) {
    return invokeMultimodalHttp(this.principal,p=>this.service.organizationMembers.records(p,input));
  }
  @Get(APPLICATION_HTTP.myManagedOrganizations.path) @Header("Cache-Control","no-store")
  organizations(@Query() input:unknown) {
    return invokeMultimodalHttp(this.principal,p=>this.service.organizationMembers.organizations(p,input));
  }
  @Get(APPLICATION_HTTP.myTransferOptions.path) @Header("Cache-Control","no-store")
  transfers(@Query() input:unknown) {
    return invokeMultimodalHttp(this.principal,p=>this.service.organizationMembers.transfers(p,input));
  }
  @Get(APPLICATION_HTTP.myOrganizationRoster.path) @Header("Cache-Control","no-store")
  roster(@Query() input:unknown) {
    return invokeMultimodalHttp(this.principal,p=>this.service.organizationMembers.roster(p,input));
  }
  @Post(APPLICATION_HTTP.myOrganizationPreview.path) @HttpCode(200) @Header("Cache-Control","no-store")
  organizationPreview(@Body() input:unknown) {
    return invokeMultimodalHttp(this.principal,p=>this.service.organizationMembers.preview(p,input));
  }
  @Post(APPLICATION_HTTP.myOrganizationDecision.path) @HttpCode(200) @Header("Cache-Control","no-store")
  organizationDecision(@Body() input:unknown) {
    return invokeMultimodalHttp(this.principal,p=>this.service.organizationMembers.decide(p,input));
  }
  @Get(APPLICATION_HTTP.myOrganizationReceipt.path) @Header("Cache-Control","no-store")
  organizationReceipt(@Param() params:unknown) {
    return invokeMultimodalHttp(this.principal,p=>this.service.organizationMembers.lookup(p,
      APPLICATION_HTTP.myOrganizationReceipt.params.parse(params).operationId));
  }
  @Get(APPLICATION_HTTP.myCustomerLinks.path) @Header("Cache-Control","no-store")
  links(@Query() input:unknown){
    return invokeMultimodalHttp(this.principal,p=>this.service.links.page(p,APPLICATION_HTTP.myCustomerLinks.query.parse(input).after));
  }
  @Post(APPLICATION_HTTP.submitCustomerLink.path) @HttpCode(200) @Header("Cache-Control","no-store")
  submitLink(@Body() input:unknown){
    return invokeMultimodalHttp(this.principal,p=>this.service.links.change(p,"submit",input));
  }
  @Post(APPLICATION_HTTP.withdrawCustomerLink.path) @HttpCode(200) @Header("Cache-Control","no-store")
  withdrawLink(@Body() input:unknown){
    return invokeMultimodalHttp(this.principal,p=>this.service.links.change(p,"withdraw",input));
  }
  @Get(APPLICATION_HTTP.customerLinkReceipt.path) @Header("Cache-Control","no-store")
  linkReceipt(@Param() params:unknown){
    return invokeMultimodalHttp(this.principal,p=>this.service.links.lookup(p,APPLICATION_HTTP.customerLinkReceipt.params.parse(params).operationId));
  }
  @Post(APPLICATION_HTTP.customerLinkPreview.path) @HttpCode(200) @Header("Cache-Control","no-store")
  previewLink(@Param() params:unknown,@Body() input:unknown){
    return invokeMultimodalHttp(this.principal,p=>{
      const route=APPLICATION_HTTP.customerLinkPreview,{enterpriseId,partyId}=route.params.parse(params);
      return this.service.links.preview(p,enterpriseId,partyId,route.body.parse(input).number);
    });
  }
  @Post(APPLICATION_HTTP.customerAccountSearch.path) @HttpCode(200) @Header("Cache-Control","no-store")
  customers(@Param() params:unknown,@Body() input:unknown){
    return invokeMultimodalHttp(this.principal,p=>this.service.customers(p,APPLICATION_HTTP.customerAccountSearch.params.parse(params).enterpriseId,input));
  }
  @Post(APPLICATION_HTTP.operationsCustomerAccounts.path) @HttpCode(200) @Header("Cache-Control","no-store")
  operationsCustomers(@Body() input:unknown){
    return invokeMultimodalHttp(this.principal,p=>this.service.customers(p,null,input));
  }
  @Get(APPLICATION_HTTP.accountApplicationPage.path) @Header("Cache-Control","no-store")
  page(@Query() input:unknown) {return invokeMultimodalHttp(this.principal,p=>applicationHandlers(this.service).accountApplicationPage(p,input));}
  @Get(APPLICATION_HTTP.accountCarrierRegistration.path) @Header("Cache-Control","no-store")
  registration(@Param() params:unknown,@Query() input:unknown) {
    return invokeMultimodalHttp(this.principal,p=>applicationHandlers(this.service).accountCarrierRegistration(p,params,input));
  }
  @Get(APPLICATION_HTTP.accountApplicationDetail.path) @Header("Cache-Control","no-store")
  detail(@Param() params:unknown){return invokeMultimodalHttp(this.principal,p=>applicationHandlers(this.service).accountApplicationDetail(p,params));}
  @Get(APPLICATION_HTTP.accountReviewVersion.path) @Header("Cache-Control","no-store")
  reviewVersion(@Param() params:Record<string,unknown>,@Query() input:Record<string,unknown>) {
    return invokeMultimodalHttp(this.principal,p=>{
      const route=APPLICATION_HTTP.accountReviewVersion;
      const q=route.params.parse({...params,revision:positive(params.revision)});
      const {currentRevision}=route.query.parse({...input,currentRevision:positive(input.currentRevision)});
      return this.service.version(p,q.applicationNo,q.revision,currentRevision);
    });
  }
  @Get(APPLICATION_HTTP.accountApplicationSources.path) @Header("Cache-Control","no-store")
  sources(@Param() params:unknown,@Query() query:unknown){return invokeMultimodalHttp(this.principal,p=>applicationHandlers(this.service).accountApplicationSources(p,params,query));}
  @Post(APPLICATION_HTTP.accountApplicationReview.path) @HttpCode(200) @Header("Cache-Control","no-store")
  review(@Param() params:unknown,@Body() body:unknown){return invokeMultimodalHttp(this.principal,p=>applicationHandlers(this.service).accountApplicationReview(p,params,body));}
  @Post(APPLICATION_HTTP.accountApplicationBind.path) @HttpCode(200) @Header("Cache-Control","no-store")
  binding(@Param() params:unknown,@Body() body:unknown){return invokeMultimodalHttp(this.principal,p=>applicationHandlers(this.service).accountApplicationBind(p,params,body));}
  @Get(APPLICATION_HTTP.accountApplicationReceipt.path) @Header("Cache-Control","no-store")
  receipt(@Param() params:unknown){return invokeMultimodalHttp(this.principal,p=>applicationHandlers(this.service).accountApplicationReceipt(p,params));}
}
type Services=ReturnType<typeof createApplicationServices>;
export const accountApplicationModule = {
  id:"portal-account-applications",createServices:createApplicationServices,http:APPLICATION_HTTP,permissions:[],serviceHttp:{},
  openApiSchema:()=>undefined,controllers:[AccountApplicationsController,AddressBookDirectoryController],
  providers:[{provide:SERVICE,inject:[MULTIMODAL_HTTP_SERVICE],useFactory(s:Services){
    if(!s.accountApplications) throw new Error("尚未接入官网申请审核");
    return s.accountApplications;
  }}],
  adminEntry:"admin/account-applications.tsx",assets:["admin/account-applications.tsx","admin/account-registration.tsx","src/portal/account-applications/schema.sql",
    "admin/customer-accounts.tsx","admin/customer-applications.tsx","src/portal/account-applications/README.md","src/portal/account-applications/link-schema.sql",
    ...["service","mysql","contracts","http","module","services","site","applicant","customer-accounts","customer-contracts",
      "link-contracts","link-store","member-links","link-client","organization-contracts","organization-members","organization-client",
      "registration","site-http","site-access","opening"].flatMap(n=>[
      "src/portal/account-applications/"+n+".ts","dist/portal/account-applications/"+n+".js","dist/portal/account-applications/"+n+".d.ts"
    ])]
} as const satisfies SubdomainModuleContribution<ApplicationContext,Services,typeof APPLICATION_HTTP>;
