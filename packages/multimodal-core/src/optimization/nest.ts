/** 九组优化普通路由的薄控制器；原Guard、principal与错误映射仍由宿主提供，不实现业务或重发。 */
import { Body, Controller, Get, Header, HttpCode, Inject, Param, Post, Query } from "@nestjs/common";
import { MULTIMODAL_HTTP_PRINCIPAL, invokeMultimodalHttp, type MultimodalHttpPrincipalSource } from "../subdomains/http-runtime";
import { MULTIMODAL_OPTIMIZATION_MODULE_HTTP as HTTP } from "./http-contracts";
import { createOptimizationModuleHandlers, type OptimizationModuleHandlers } from "./module-http";
import type { OptimizationModuleServices } from "./services";
export const OPTIMIZATION_MODULE_SERVICES = Symbol("multimodal.optimization-module");

@Controller("cores/multimodal")
export class OptimizationController {
  private readonly handlers: OptimizationModuleHandlers;
  constructor(@Inject(OPTIMIZATION_MODULE_SERVICES) services: OptimizationModuleServices,
    @Inject(MULTIMODAL_HTTP_PRINCIPAL) private readonly principal: MultimodalHttpPrincipalSource) {
    this.handlers = createOptimizationModuleHandlers(services);
  }
  @Get(HTTP.optimizationPage.path) @Header("Cache-Control", "no-store")
  optimizationPage(@Param() params: unknown, @Query() query: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.optimizationPage(who, params, query));
  }
  @Get(HTTP.optimizationGet.path) @Header("Cache-Control", "no-store")
  optimizationGet(@Param() params: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.optimizationGet(who, params));
  }
  @Post(HTTP.optimizationPreview.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  optimizationPreview(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.optimizationPreview(who, params, body));
  }
  @Post(HTTP.optimizationSave.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  optimizationSave(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.optimizationSave(who, params, body));
  }
  @Post(HTTP.optimizationSelect.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  optimizationSelect(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.optimizationSelect(who, params, body));
  }
  @Post(HTTP.optimizationDiscard.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  optimizationDiscard(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.optimizationDiscard(who, params, body));
  }
  @Get(HTTP.optimizationAssignment.path) @Header("Cache-Control", "no-store")
  optimizationAssignment(@Param() params: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.optimizationAssignment(who, params));
  }
  @Post(HTTP.optimizationResult.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  optimizationResult(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.optimizationResult(who, params, body));
  }
  @Get(HTTP.carrierPolicyPage.path) @Header("Cache-Control", "no-store")
  carrierPolicyPage(@Param() params: unknown, @Query() query: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.carrierPolicyPage(who, params, query));
  }
  @Get(HTTP.carrierPolicyGet.path) @Header("Cache-Control", "no-store")
  carrierPolicyGet(@Param() params: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.carrierPolicyGet(who, params));
  }
  @Post(HTTP.carrierPolicySave.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  carrierPolicySave(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.carrierPolicySave(who, params, body));
  }
  @Post(HTTP.carrierPolicyPreview.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  carrierPolicyPreview(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.carrierPolicyPreview(who, params, body));
  }
  @Post(HTTP.carrierPolicySimulate.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  carrierPolicySimulate(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.carrierPolicySimulate(who, params, body));
  }
  @Post(HTTP.carrierPolicySubmit.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  carrierPolicySubmit(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.carrierPolicySubmit(who, params, body));
  }
  @Post(HTTP.carrierPolicyEnable.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  carrierPolicyEnable(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.carrierPolicyEnable(who, params, body));
  }
  @Post(HTTP.carrierPolicyResume.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  carrierPolicyResume(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.carrierPolicyResume(who, params, body));
  }
  @Post(HTTP.carrierPolicyPause.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  carrierPolicyPause(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.carrierPolicyPause(who, params, body));
  }
  @Post(HTTP.carrierPolicyRevoke.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  carrierPolicyRevoke(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.carrierPolicyRevoke(who, params, body));
  }
  @Post(HTTP.carrierPolicyReconcileUsage.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  carrierPolicyReconcileUsage(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.carrierPolicyReconcileUsage(who, params, body));
  }
  @Post(HTTP.carrierPolicyAcknowledgeUsage.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  carrierPolicyAcknowledgeUsage(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.carrierPolicyAcknowledgeUsage(who, params, body));
  }
  @Get(HTTP.policyInterventionPage.path) @Header("Cache-Control", "no-store")
  policyInterventionPage(@Param() params: unknown, @Query() query: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.policyInterventionPage(who, params, query));
  }
  @Get(HTTP.policyInterventionGet.path) @Header("Cache-Control", "no-store")
  policyInterventionGet(@Param() params: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.policyInterventionGet(who, params));
  }
  @Post(HTTP.policyInterventionAcknowledge.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  policyInterventionAcknowledge(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.policyInterventionAcknowledge(who, params, body));
  }
  @Get(HTTP.routeSearchGet.path) @Header("Cache-Control", "no-store")
  routeSearchGet(@Param() params: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.routeSearchGet(who, params));
  }
  @Get(HTTP.routeSearchPage.path) @Header("Cache-Control", "no-store")
  routeSearchPage(@Param() params: unknown, @Query() query: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.routeSearchPage(who, params, query));
  }
  @Post(HTTP.routeSearchSave.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  routeSearchSave(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.routeSearchSave(who, params, body));
  }
  @Post(HTTP.routeSearchPreview.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  routeSearchPreview(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.routeSearchPreview(who, params, body));
  }
  @Post(HTTP.routePlanPrepare.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  routePlanPrepare(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.routePlanPrepare(who, params, body));
  }
  @Post(HTTP.routePlanLink.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  routePlanLink(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.routePlanLink(who, params, body));
  }
  @Get(HTTP.routePlanLinks.path) @Header("Cache-Control", "no-store")
  routePlanLinks(@Param() params: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.routePlanLinks(who, params));
  }
  @Get(HTTP.routePlanGet.path) @Header("Cache-Control", "no-store")
  routePlanGet(@Param() params: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.routePlanGet(who, params));
  }
  @Post(HTTP.routePlanAdopt.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  routePlanAdopt(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.routePlanAdopt(who, params, body));
  }
  @Get(HTTP.routePreferenceGet.path) @Header("Cache-Control", "no-store")
  routePreferenceGet(@Param() params: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.routePreferenceGet(who, params));
  }
  @Post(HTTP.routePreferenceSave.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  routePreferenceSave(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.routePreferenceSave(who, params, body));
  }
  @Post(HTTP.planEtaPrepare.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  planEtaPrepare(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.planEtaPrepare(who, params, body));
  }
  @Get(HTTP.planEtaPage.path) @Header("Cache-Control", "no-store")
  planEtaPage(@Param() params: unknown, @Query() query: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.planEtaPage(who, params, query));
  }
  @Get(HTTP.planEtaGet.path) @Header("Cache-Control", "no-store")
  planEtaGet(@Param() params: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.planEtaGet(who, params));
  }
  @Post(HTTP.planEtaPreview.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  planEtaPreview(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.planEtaPreview(who, params, body));
  }
  @Post(HTTP.planEtaSave.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  planEtaSave(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.planEtaSave(who, params, body));
  }
  @Get(HTTP.capacityForecastPage.path) @Header("Cache-Control", "no-store")
  capacityForecastPage(@Param() params: unknown, @Query() query: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.capacityForecastPage(who, params, query));
  }
  @Get(HTTP.capacityForecastGet.path) @Header("Cache-Control", "no-store")
  capacityForecastGet(@Param() params: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.capacityForecastGet(who, params));
  }
  @Post(HTTP.capacityForecastPreview.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  capacityForecastPreview(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.capacityForecastPreview(who, params, body));
  }
  @Post(HTTP.capacityForecastSave.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  capacityForecastSave(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.capacityForecastSave(who, params, body));
  }
  @Post(HTTP.capacityForecastHandle.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  capacityForecastHandle(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.capacityForecastHandle(who, params, body));
  }
  @Post(HTTP.capacityForecastResolve.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  capacityForecastResolve(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.capacityForecastResolve(who, params, body));
  }
  @Post(HTTP.capacityForecastClosurePreview.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  capacityForecastClosurePreview(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.capacityForecastClosurePreview(who, params, body));
  }
  @Post(HTTP.capacityForecastClose.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  capacityForecastClose(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.capacityForecastClose(who, params, body));
  }
  @Post(HTTP.capacityObserve.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  capacityObserve(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.capacityObserve(who, params, body));
  }
}
