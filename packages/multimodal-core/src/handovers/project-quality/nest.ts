/** 项目检验来源薄控制器沿原Guard／ALS，不创建检验写入或第二事务。 */
import { Controller, Get, Header, Inject, Param, Query } from "@nestjs/common";
import { MULTIMODAL_HTTP_PRINCIPAL, invokeMultimodalHttp, type MultimodalHttpPrincipalSource } from "../../subdomains/http-runtime";
import { createProjectQualityHttpHandlers } from "./http";
import { MULTIMODAL_PROJECT_QUALITY_HTTP as HTTP } from "./http-contracts";
import type { ProjectQualitySources } from "./service";
export const PROJECT_QUALITY_SOURCES_SERVICE = Symbol("multimodal.project-quality-sources");
@Controller("cores/multimodal")
export class ProjectQualityController {
  private readonly handlers: ReturnType<typeof createProjectQualityHttpHandlers>;
  constructor(@Inject(PROJECT_QUALITY_SOURCES_SERVICE) service: ProjectQualitySources,
    @Inject(MULTIMODAL_HTTP_PRINCIPAL) private readonly principal: MultimodalHttpPrincipalSource) { this.handlers = createProjectQualityHttpHandlers(service); }
  @Get(HTTP.projectQualitySources.path) @Header("Cache-Control", "no-store")
  page(@Param() params: unknown, @Query() query: unknown) { return invokeMultimodalHttp(this.principal, who => this.handlers.projectQualitySources(who, params, query)); }
}
