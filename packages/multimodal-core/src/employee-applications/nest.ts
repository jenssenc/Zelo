import { Body, Controller, Get, Header, HttpCode, Inject, Param, Post, Query } from "@nestjs/common";
import { MULTIMODAL_HTTP_PRINCIPAL, invokeMultimodalHttp, type MultimodalHttpPrincipalSource } from "../subdomains/http-runtime";
import { STAFF_HTTP as HTTP, staffHandlers } from "./http";
import type { StaffApplicationService } from "./service";
export const STAFF_SERVICE = Symbol("multimodal.staff");
@Controller("cores/multimodal")
export class StaffController {
  constructor(@Inject(STAFF_SERVICE) private readonly service: StaffApplicationService,
    @Inject(MULTIMODAL_HTTP_PRINCIPAL) private readonly principal: MultimodalHttpPrincipalSource) {}
  @Get(HTTP.operationsStaffRoster.path) @Header("Cache-Control","no-store")
  operationsStaffRoster(@Param() params:unknown,@Query() input:unknown) {
    return invokeMultimodalHttp(this.principal,p=>staffHandlers(this.service).operationsStaffRoster(p,params,input));
  }
  @Post(HTTP.firstAdministratorPrepare.path) @HttpCode(200) @Header("Cache-Control","no-store")
  firstAdministratorPrepare(@Param() params:unknown,@Body() body:unknown) {
    return invokeMultimodalHttp(this.principal,p=>staffHandlers(this.service).firstAdministratorPrepare(p,params,body));
  }
  @Post(HTTP.staffAccess.path) @HttpCode(200) @Header("Cache-Control","no-store")
  staffAccess(@Param() params:unknown,@Body() input:unknown) {
    return invokeMultimodalHttp(this.principal,p=>staffHandlers(this.service).staffAccess(p,params,input));
  }
  @Post(HTTP.staffMatch.path) @HttpCode(200) @Header("Cache-Control","no-store")
  staffMatch(@Param() params:unknown,@Body() input:unknown) {
    return invokeMultimodalHttp(this.principal,p=>staffHandlers(this.service).staffMatch(p,params,input));
  }
  @Get(HTTP.staffNames.path) @Header("Cache-Control","no-store")
  staffNames(@Param() params:unknown,@Query() query:unknown) {
    return invokeMultimodalHttp(this.principal,p=>staffHandlers(this.service).staffNames(p,params,query));
  }
  @Get(HTTP.staffList.path) @Header("Cache-Control","no-store")
  staffList(@Param() params: unknown, @Query() input: unknown) {
    return invokeMultimodalHttp(this.principal, p => staffHandlers(this.service).staffList(p, params, input));
  }
  @Post(HTTP.staffApply.path) @HttpCode(200) @Header("Cache-Control","no-store")
  staffApply(@Param() params: unknown, @Body() input: unknown) {
    return invokeMultimodalHttp(this.principal, p => staffHandlers(this.service).staffApply(p, params, input));
  }
  @Get(HTTP.staffReviewList.path) @Header("Cache-Control","no-store")
  staffReviewList(@Query() input: unknown) {
    return invokeMultimodalHttp(this.principal, p => staffHandlers(this.service).staffReviewList(p, input));
  }
  @Get(HTTP.staffHistory.path) @Header("Cache-Control","no-store")
  staffHistory(@Param() params:unknown,@Query() query:unknown) {
    return invokeMultimodalHttp(this.principal,p=>staffHandlers(this.service).staffHistory(p,params,query));
  }
  @Get(HTTP.staffReviewHistory.path) @Header("Cache-Control","no-store")
  staffReviewHistory(@Param() params:unknown,@Query() query:unknown) {
    return invokeMultimodalHttp(this.principal,p=>staffHandlers(this.service).staffReviewHistory(p,params,query));
  }
  @Get(HTTP.staffDetail.path) @Header("Cache-Control","no-store")
  staffDetail(@Param() params: unknown) {
    return invokeMultimodalHttp(this.principal, p => staffHandlers(this.service).staffDetail(p, params));
  }
  @Post(HTTP.staffDecision.path) @HttpCode(200) @Header("Cache-Control","no-store")
  staffDecision(@Param() params: unknown, @Body() input: unknown) {
    return invokeMultimodalHttp(this.principal, p => staffHandlers(this.service).staffDecision(p, params, input));
  }
  @Get(HTTP.staffReceipt.path) @Header("Cache-Control","no-store")
  staffReceipt(@Param() params: unknown) {
    return invokeMultimodalHttp(this.principal, p => staffHandlers(this.service).staffReceipt(p, params));
  }
  @Get(HTTP.staffReviewDetail.path) @Header("Cache-Control","no-store")
  staffReviewDetail(@Param() params: unknown) {
    return invokeMultimodalHttp(this.principal, p => staffHandlers(this.service).staffReviewDetail(p, params));
  }
  @Post(HTTP.staffReviewDecision.path) @HttpCode(200) @Header("Cache-Control","no-store")
  staffReviewDecision(@Param() params: unknown, @Body() input: unknown) {
    return invokeMultimodalHttp(this.principal, p => staffHandlers(this.service).staffReviewDecision(p, params, input));
  }
  @Get(HTTP.staffReviewReceipt.path) @Header("Cache-Control","no-store")
  staffReviewReceipt(@Param() params: unknown) {
    return invokeMultimodalHttp(this.principal, p => staffHandlers(this.service).staffReviewReceipt(p, params));
  }
  @Get(HTTP.staffInvitationProgress.path) @Header("Cache-Control","no-store")
  staffInvitationProgress(@Param() params:unknown,@Query() query:unknown) {
    return invokeMultimodalHttp(this.principal,p=>staffHandlers(this.service).staffInvitationProgress(p,params,query));
  }
}
