/** 沿原宿主Guard、ALS、浏览器可共用的业务声明挂载，读取和办理均不缓存。 */
import { Body, Controller, Get, Header, HttpCode, Inject, Param, Post, Query } from "@nestjs/common";
import { MULTIMODAL_HTTP_PRINCIPAL, invokeMultimodalHttp, type MultimodalHttpPrincipalSource } from "../subdomains/http-runtime";
import { createDirectTransferHttpHandlers } from "./direct-transfer-http";
import { MULTIMODAL_DIRECT_TRANSFER_HTTP as HTTP } from "./direct-transfer-http-contracts";
import type { ProjectDirectTransfers } from "./direct-transfer";

export const DIRECT_TRANSFER_SERVICE = Symbol("multimodal.direct-transfer");
@Controller("cores/multimodal")
export class DirectTransferController {
  private readonly handlers: ReturnType<typeof createDirectTransferHttpHandlers>;
  constructor(@Inject(DIRECT_TRANSFER_SERVICE) service: ProjectDirectTransfers,
    @Inject(MULTIMODAL_HTTP_PRINCIPAL) private readonly principal: MultimodalHttpPrincipalSource) { this.handlers = createDirectTransferHttpHandlers(service); }
  @Get(HTTP.directTransferTargets.path) @Header("Cache-Control", "no-store")
  targets(@Param() params: unknown, @Query() query: unknown) { return invokeMultimodalHttp(this.principal, who => this.handlers.directTransferTargets(who, params, query)); }
  @Get(HTTP.directTransferPending.path) @Header("Cache-Control", "no-store")
  pending(@Param() params: unknown) { return invokeMultimodalHttp(this.principal, who => this.handlers.directTransferPending(who, params)); }
  @Post(HTTP.directTransferPreview.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  prepare(@Param() params: unknown, @Body() body: unknown) { return invokeMultimodalHttp(this.principal, who => this.handlers.directTransferPreview(who, params, body)); }
  @Post(HTTP.directTransferSaveSource.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  saveSource(@Param() params: unknown, @Body() body: unknown) { return invokeMultimodalHttp(this.principal, who => this.handlers.directTransferSaveSource(who, params, body)); }
  @Post(HTTP.directTransferConfirm.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  confirm(@Param() params: unknown, @Body() body: unknown) { return invokeMultimodalHttp(this.principal, who => this.handlers.directTransferConfirm(who, params, body)); }
}
