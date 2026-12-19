/** 知识绑定薄控制器只访问根同一实例；主体、输入解析及错误映射沿原接点，不补C06或授权。 */
import { Body, Controller, Get, Header, HttpCode, Inject, Param, Post, Query } from "@nestjs/common";
import { MULTIMODAL_HTTP_PRINCIPAL, MULTIMODAL_HTTP_SERVICE, invokeMultimodalHttp,
  type MultimodalHttpPrincipalSource } from "../subdomains/http-runtime";
import type { KnowledgeBindingsModuleContext } from "./module";
import { MULTIMODAL_KNOWLEDGE_BINDING_HTTP as HTTP, callKnowledgeBindingEndpoint } from "./module-http";

@Controller("cores/multimodal")
export class KnowledgeBindingsController {
  constructor(@Inject(MULTIMODAL_HTTP_SERVICE) private readonly service: KnowledgeBindingsModuleContext,
    @Inject(MULTIMODAL_HTTP_PRINCIPAL) private readonly principal: MultimodalHttpPrincipalSource) {}

  private call(key: keyof typeof HTTP, input: Parameters<typeof callKnowledgeBindingEndpoint>[3]) {
    return invokeMultimodalHttp(this.principal, async who => callKnowledgeBindingEndpoint(this.service.knowledgeBindings, key, who, input));
  }
  @Get(HTTP.knowledgeBindingsPage.path) @Header("Cache-Control", "no-store")
  knowledgeBindingsPage(@Query() query: unknown) { return this.call("knowledgeBindingsPage", { query }); }
  @Get(HTTP.knowledgeBindingSource.path) @Header("Cache-Control", "no-store")
  knowledgeBindingSource(@Param() params: unknown) { return this.call("knowledgeBindingSource", { params }); }
  @Get(HTTP.knowledgeBindingGet.path) @Header("Cache-Control", "no-store")
  knowledgeBindingGet(@Param() params: unknown) { return this.call("knowledgeBindingGet", { params }); }
  @Get(HTTP.knowledgeBindingHistory.path) @Header("Cache-Control", "no-store")
  knowledgeBindingHistory(@Param() params: unknown, @Query() query: unknown) { return this.call("knowledgeBindingHistory", { params, query }); }
  @Get(HTTP.knowledgeBindingPreview.path) @Header("Cache-Control", "no-store")
  knowledgeBindingPreview(@Param() params: unknown) { return this.call("knowledgeBindingPreview", { params }); }
  @Post(HTTP.knowledgeBindingSave.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  knowledgeBindingSave(@Body() body: unknown) { return this.call("knowledgeBindingSave", { body }); }
  @Post(HTTP.knowledgeBindingDecision.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  knowledgeBindingDecision(@Param() params: unknown, @Body() body: unknown) { return this.call("knowledgeBindingDecision", { params, body }); }
}
