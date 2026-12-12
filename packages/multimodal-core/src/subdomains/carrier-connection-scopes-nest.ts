/** 人工连接范围路由使用原主体/Guard与同源纯合同；控制器不保存授权或创建业务事务。 */
import { Body, Controller, Get, Header, HttpCode, Inject, Param, Post } from "@nestjs/common";
import { MULTIMODAL_HTTP_PRINCIPAL, MULTIMODAL_HTTP_SERVICE, invokeMultimodalHttp,
  type MultimodalHttpPrincipalSource } from "./http-runtime";
import { CARRIER_CONNECTION_SCOPE_HTTP as HTTP, createCarrierConnectionScopeHttpHandlers } from "../integrations/carrier-webhook-management/connection-scopes/http";
import type { CarrierConnectionScopeApi } from "./carrier-connection-scopes-services";

export interface CarrierConnectionScopeModuleServices { carrierConnectionScopes: CarrierConnectionScopeApi }
@Controller("cores/multimodal")
export class CarrierConnectionScopesController {
  constructor(@Inject(MULTIMODAL_HTTP_SERVICE) private readonly service: CarrierConnectionScopeModuleServices,
    @Inject(MULTIMODAL_HTTP_PRINCIPAL) private readonly principal: MultimodalHttpPrincipalSource) {}
  private handlers() { return createCarrierConnectionScopeHttpHandlers(this.service.carrierConnectionScopes); }
  @Post(HTTP.carrierConnectionScopeRead.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  read(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers().carrierConnectionScopeRead(who, params, body));
  }
  @Post(HTTP.carrierConnectionScopePrepare.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  prepare(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers().carrierConnectionScopePrepare(who, params, body));
  }
  @Post(HTTP.carrierConnectionScopeConfirm.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  confirm(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers().carrierConnectionScopeConfirm(who, params, body));
  }
  @Post(HTTP.carrierConnectionScopeRevoke.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  revoke(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers().carrierConnectionScopeRevoke(who, params, body));
  }
  @Get(HTTP.carrierConnectionScopeOriginal.path) @Header("Cache-Control", "no-store")
  original(@Param() params: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers().carrierConnectionScopeOriginal(who, params));
  }
}
