/** 客服草稿薄控制器沿根supportReplyDrafts、当前主体及原错误映射；发送仍由原客服同事务办理。 */
import { Body, Controller, Get, Header, HttpCode, Inject, Param, Post, Query } from "@nestjs/common";
import { MULTIMODAL_HTTP_PRINCIPAL, MULTIMODAL_HTTP_SERVICE, invokeMultimodalHttp,
  type MultimodalHttpPrincipalSource } from "../../subdomains/http-runtime";
import type { SupportReplyDraftModuleContext } from "./module";
import { MULTIMODAL_SUPPORT_REPLY_DRAFT_HTTP as HTTP, createSupportReplyDraftModuleHttpHandlers } from "./module-http";

@Controller("cores/multimodal")
export class SupportReplyDraftController {
  constructor(@Inject(MULTIMODAL_HTTP_SERVICE) private readonly service: SupportReplyDraftModuleContext,
    @Inject(MULTIMODAL_HTTP_PRINCIPAL) private readonly principal: MultimodalHttpPrincipalSource) {}

  @Get(HTTP.supportReplyDraftContext.path) @Header("Cache-Control", "no-store")
  supportReplyDraftContext(@Param() params: unknown) { return invokeMultimodalHttp(this.principal, who => createSupportReplyDraftModuleHttpHandlers(this.service.supportReplyDrafts).supportReplyDraftContext(who, params)); }
  @Get(HTTP.supportReplyDraftPage.path) @Header("Cache-Control", "no-store")
  supportReplyDraftPage(@Param() params: unknown, @Query() query: unknown) { return invokeMultimodalHttp(this.principal, who => createSupportReplyDraftModuleHttpHandlers(this.service.supportReplyDrafts).supportReplyDraftPage(who, params, query)); }
  @Get(HTTP.supportReplyDraftDetail.path) @Header("Cache-Control", "no-store")
  supportReplyDraftDetail(@Param() params: unknown) { return invokeMultimodalHttp(this.principal, who => createSupportReplyDraftModuleHttpHandlers(this.service.supportReplyDrafts).supportReplyDraftDetail(who, params)); }
  @Post(HTTP.saveSupportReplyDraft.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  saveSupportReplyDraft(@Body() body: unknown) { return invokeMultimodalHttp(this.principal, who => createSupportReplyDraftModuleHttpHandlers(this.service.supportReplyDrafts).saveSupportReplyDraft(who, body)); }
  @Post(HTTP.sendSupportReplyDraft.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  sendSupportReplyDraft(@Body() body: unknown) { return invokeMultimodalHttp(this.principal, who => createSupportReplyDraftModuleHttpHandlers(this.service.supportReplyDrafts).sendSupportReplyDraft(who, body)); }
}
