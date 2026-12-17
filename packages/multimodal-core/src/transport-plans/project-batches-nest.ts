/** 原Guard/ALS及原项目事务下的批次整理；不在根层新增平铺路由。 */
import { Body, Controller, Header, HttpCode, Inject, Param, Post } from "@nestjs/common";
import { MULTIMODAL_HTTP_PRINCIPAL, invokeMultimodalHttp, type MultimodalHttpPrincipalSource } from "../subdomains/http-runtime";
import { createProjectBatchesHttpHandlers, MULTIMODAL_PROJECT_BATCHES_HTTP as HTTP } from "./project-batches-http";
import type { ProjectBatchesPort } from "./project-batches-services";
export const PROJECT_BATCHES_SERVICE = Symbol("multimodal.project-batches");
@Controller("cores/multimodal")
export class ProjectBatchesController {
  private readonly handlers: ReturnType<typeof createProjectBatchesHttpHandlers>;
  constructor(@Inject(PROJECT_BATCHES_SERVICE) service: ProjectBatchesPort,
    @Inject(MULTIMODAL_HTTP_PRINCIPAL) private readonly principal: MultimodalHttpPrincipalSource) { this.handlers = createProjectBatchesHttpHandlers(service); }
  @Post(HTTP.projectCargoRestructure.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  restructure(@Param() params: unknown, @Body() body: unknown) { return invokeMultimodalHttp(this.principal, who => this.handlers.projectCargoRestructure(who, params, body)); }
}
