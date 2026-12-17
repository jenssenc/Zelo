/** 原签收异常的薄控制器；路由、校验和处理函数来自同一合同，复用宿主当前主体及错误映射。 */
import { Body, Controller, Get, Header, HttpCode, Inject, Param, Post, Query } from "@nestjs/common";
import { MULTIMODAL_HTTP_PRINCIPAL, invokeMultimodalHttp, type MultimodalHttpPrincipalSource } from "../subdomains/http-runtime";
import { MULTIMODAL_EXCEPTIONS_HTTP as HTTP, createExceptionsHttpHandlers } from "./http";
import type { MultimodalExceptionsService } from "./service";
export const EXCEPTIONS_SERVICE = Symbol("multimodal.exceptions");
@Controller("cores/multimodal")
export class ExceptionsController {
  private readonly handlers: ReturnType<typeof createExceptionsHttpHandlers>;
  constructor(@Inject(EXCEPTIONS_SERVICE) service: MultimodalExceptionsService,
    @Inject(MULTIMODAL_HTTP_PRINCIPAL) private readonly principal: MultimodalHttpPrincipalSource) {
    this.handlers = createExceptionsHttpHandlers(service);
  }
  @Get(HTTP.incidentDraftSource.path) @Header("Cache-Control", "no-store")
  incidentDraftSource(@Param() params: unknown, @Query() query: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.incidentDraftSource(who, params, query));
  }
  @Post(HTTP.incidentDraftSave.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  incidentDraftSave(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.incidentDraftSave(who, params, body));
  }
  @Get(HTTP.incidentDraftPreview.path) @Header("Cache-Control", "no-store")
  incidentDraftPreview(@Param() params: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.incidentDraftPreview(who, params));
  }
  @Post(HTTP.incidentDraftSubmit.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  incidentDraftSubmit(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.incidentDraftSubmit(who, params, body));
  }
  @Post(HTTP.incidentDraftWithdraw.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  incidentDraftWithdraw(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.incidentDraftWithdraw(who, params, body));
  }
  @Get(HTTP.customerIncidentDraftSource.path) @Header("Cache-Control", "no-store")
  customerIncidentDraftSource(@Query() query: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.customerIncidentDraftSource(who, query));
  }
  @Post(HTTP.customerIncidentDraftSave.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  customerIncidentDraftSave(@Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.customerIncidentDraftSave(who, body));
  }
  @Get(HTTP.customerIncidentDraftPreview.path) @Header("Cache-Control", "no-store")
  customerIncidentDraftPreview(@Param() params: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.customerIncidentDraftPreview(who, params));
  }
  @Post(HTTP.customerIncidentDraftSubmit.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  customerIncidentDraftSubmit(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.customerIncidentDraftSubmit(who, params, body));
  }
  @Post(HTTP.customerIncidentDraftWithdraw.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  customerIncidentDraftWithdraw(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.customerIncidentDraftWithdraw(who, params, body));
  }
  @Get(HTTP.exceptionsEmergencyOptions.path) @Header("Cache-Control", "no-store")
  exceptionsEmergencyOptions(@Param() params: unknown, @Query() query: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.exceptionsEmergencyOptions(who, params, query));
  }
  @Post(HTTP.exceptionsEmergencyPlanSave.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  exceptionsEmergencyPlanSave(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.exceptionsEmergencyPlanSave(who, params, body));
  }
  @Post(HTTP.exceptionsEmergencyPlanActivate.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  exceptionsEmergencyPlanActivate(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.exceptionsEmergencyPlanActivate(who, params, body));
  }
  @Post(HTTP.exceptionsEmergencyPlanRetire.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  exceptionsEmergencyPlanRetire(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.exceptionsEmergencyPlanRetire(who, params, body));
  }
  @Get(HTTP.exceptionsEmergencyPreparation.path) @Header("Cache-Control", "no-store")
  exceptionsEmergencyPreparation(@Param() params: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.exceptionsEmergencyPreparation(who, params));
  }
  @Post(HTTP.exceptionsEmergencyRecord.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  exceptionsEmergencyRecord(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.exceptionsEmergencyRecord(who, params, body));
  }
  @Post(HTTP.exceptionsEmergencyDecision.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  exceptionsEmergencyDecision(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.exceptionsEmergencyDecision(who, params, body));
  }
  @Post(HTTP.exceptionsEmergencyClose.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  exceptionsEmergencyClose(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.exceptionsEmergencyClose(who, params, body));
  }
  @Post(HTTP.customerEmergencyDecide.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  customerEmergencyDecide(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.customerEmergencyDecide(who, params, body));
  }
  @Get(HTTP.exceptionsReversePlanChangePreparation.path) @Header("Cache-Control", "no-store")
  exceptionsReversePlanChangePreparation(@Param() params: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.exceptionsReversePlanChangePreparation(who, params));
  }
  @Get(HTTP.exceptionsSupplierChangeOptions.path) @Header("Cache-Control", "no-store")
  exceptionsSupplierChangeOptions(@Param() params: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.exceptionsSupplierChangeOptions(who, params));
  }
  @Post(HTTP.exceptionsChangePreview.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  exceptionsChangePreview(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.exceptionsChangePreview(who, params, body));
  }
  @Post(HTTP.exceptionsChangeSave.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  exceptionsChangeSave(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.exceptionsChangeSave(who, params, body));
  }
  @Post(HTTP.exceptionsChangeSubmit.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  exceptionsChangeSubmit(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.exceptionsChangeSubmit(who, params, body));
  }
  @Post(HTTP.exceptionsChangeRefresh.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  exceptionsChangeRefresh(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.exceptionsChangeRefresh(who, params, body));
  }
  @Post(HTTP.exceptionsChangeWithdraw.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  exceptionsChangeWithdraw(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.exceptionsChangeWithdraw(who, params, body));
  }
  @Post(HTTP.exceptionsChangeRespond.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  exceptionsChangeRespond(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.exceptionsChangeRespond(who, params, body));
  }
  @Get(HTTP.exceptionsChangeAgreementPreparation.path) @Header("Cache-Control", "no-store")
  exceptionsChangeAgreementPreparation(@Param() params: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.exceptionsChangeAgreementPreparation(who, params));
  }
  @Post(HTTP.exceptionsChangeAgreementPreview.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  exceptionsChangeAgreementPreview(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.exceptionsChangeAgreementPreview(who, params, body));
  }
  @Post(HTTP.exceptionsChangeAgreementOffer.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  exceptionsChangeAgreementOffer(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.exceptionsChangeAgreementOffer(who, params, body));
  }
  @Get(HTTP.exceptionsChangeContractPreparation.path) @Header("Cache-Control", "no-store")
  exceptionsChangeContractPreparation(@Param() params: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.exceptionsChangeContractPreparation(who, params));
  }
  @Post(HTTP.exceptionsChangeContractApply.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  exceptionsChangeContractApply(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.exceptionsChangeContractApply(who, params, body));
  }
  @Get(HTTP.exceptionsChangeCommissionsPreparation.path) @Header("Cache-Control", "no-store")
  exceptionsChangeCommissionsPreparation(@Param() params: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.exceptionsChangeCommissionsPreparation(who, params));
  }
  @Post(HTTP.exceptionsChangeCommissionsApply.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  exceptionsChangeCommissionsApply(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.exceptionsChangeCommissionsApply(who, params, body));
  }
  @Get(HTTP.exceptionsChangeCommissionsStatus.path) @Header("Cache-Control", "no-store")
  exceptionsChangeCommissionsStatus(@Param() params: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.exceptionsChangeCommissionsStatus(who, params));
  }
  @Post(HTTP.customerChangePreview.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  customerChangePreview(@Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.customerChangePreview(who, body));
  }
  @Post(HTTP.customerChangeSave.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  customerChangeSave(@Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.customerChangeSave(who, body));
  }
  @Post(HTTP.customerChangeSubmit.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  customerChangeSubmit(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.customerChangeSubmit(who, params, body));
  }
  @Post(HTTP.customerChangeRefresh.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  customerChangeRefresh(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.customerChangeRefresh(who, params, body));
  }
  @Post(HTTP.customerChangeWithdraw.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  customerChangeWithdraw(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.customerChangeWithdraw(who, params, body));
  }
  @Post(HTTP.customerChangeAgreementDecide.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  customerChangeAgreementDecide(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.customerChangeAgreementDecide(who, params, body));
  }
  @Get(HTTP.customerChangeCommissionsStatus.path) @Header("Cache-Control", "no-store")
  customerChangeCommissionsStatus(@Param() params: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.customerChangeCommissionsStatus(who, params));
  }
  @Get(HTTP.exceptionsInsuranceOptions.path) @Header("Cache-Control", "no-store")
  exceptionsInsuranceOptions(@Param() params: unknown, @Query() query: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.exceptionsInsuranceOptions(who, params, query));
  }
  @Get(HTTP.exceptionsInsuranceCoverage.path) @Header("Cache-Control", "no-store")
  exceptionsInsuranceCoverage(@Param() params: unknown, @Query() query: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.exceptionsInsuranceCoverage(who, params, query));
  }
  @Post(HTTP.exceptionsInsuranceSave.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  exceptionsInsuranceSave(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.exceptionsInsuranceSave(who, params, body));
  }
  @Post(HTTP.exceptionsInsuranceVerify.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  exceptionsInsuranceVerify(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.exceptionsInsuranceVerify(who, params, body));
  }
  @Post(HTTP.exceptionsInsuranceCancel.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  exceptionsInsuranceCancel(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.exceptionsInsuranceCancel(who, params, body));
  }
  @Post(HTTP.exceptionsInsuranceWithdraw.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  exceptionsInsuranceWithdraw(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.exceptionsInsuranceWithdraw(who, params, body));
  }
  @Get(HTTP.customerInsuranceOptions.path) @Header("Cache-Control", "no-store")
  customerInsuranceOptions(@Query() query: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.customerInsuranceOptions(who, query));
  }
  @Get(HTTP.customerInsuranceCoverage.path) @Header("Cache-Control", "no-store")
  customerInsuranceCoverage(@Query() query: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.customerInsuranceCoverage(who, query));
  }
  @Post(HTTP.customerInsuranceSave.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  customerInsuranceSave(@Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.customerInsuranceSave(who, body));
  }
  @Post(HTTP.customerInsuranceWithdraw.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  customerInsuranceWithdraw(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.customerInsuranceWithdraw(who, params, body));
  }
  @Get(HTTP.exceptionsClaimPreparation.path) @Header("Cache-Control", "no-store")
  exceptionsClaimPreparation(@Param() params: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.exceptionsClaimPreparation(who, params));
  }
  @Get(HTTP.exceptionsClaimFinance.path) @Header("Cache-Control", "no-store")
  exceptionsClaimFinance(@Param() params: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.exceptionsClaimFinance(who, params));
  }
  @Post(HTTP.exceptionsClaimSubmit.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  exceptionsClaimSubmit(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.exceptionsClaimSubmit(who, params, body));
  }
  @Post(HTTP.exceptionsClaimRecover.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  exceptionsClaimRecover(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.exceptionsClaimRecover(who, params, body));
  }
  @Post(HTTP.exceptionsClaimOffer.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  exceptionsClaimOffer(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.exceptionsClaimOffer(who, params, body));
  }
  @Post(HTTP.exceptionsClaimDecision.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  exceptionsClaimDecision(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.exceptionsClaimDecision(who, params, body));
  }
  @Post(HTTP.exceptionsClaimReject.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  exceptionsClaimReject(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.exceptionsClaimReject(who, params, body));
  }
  @Post(HTTP.exceptionsClaimWithdraw.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  exceptionsClaimWithdraw(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.exceptionsClaimWithdraw(who, params, body));
  }
  @Get(HTTP.customerClaimPreparation.path) @Header("Cache-Control", "no-store")
  customerClaimPreparation(@Param() params: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.customerClaimPreparation(who, params));
  }
  @Get(HTTP.customerClaimFinance.path) @Header("Cache-Control", "no-store")
  customerClaimFinance(@Param() params: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.customerClaimFinance(who, params));
  }
  @Get(HTTP.customerClaimReferencedPolicy.path) @Header("Cache-Control", "no-store")
  customerClaimReferencedPolicy(@Param() params: unknown, @Query() query: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.customerClaimReferencedPolicy(who, params, query));
  }
  @Post(HTTP.customerClaimSubmit.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  customerClaimSubmit(@Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.customerClaimSubmit(who, body));
  }
  @Post(HTTP.customerClaimDecision.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  customerClaimDecision(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.customerClaimDecision(who, params, body));
  }
  @Post(HTTP.customerClaimWithdraw.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  customerClaimWithdraw(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.customerClaimWithdraw(who, params, body));
  }
  @Get(HTTP.exceptionsPage.path) @Header("Cache-Control", "no-store")
  exceptionsPage(@Param() params: unknown, @Query() query: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.exceptionsPage(who, params, query));
  }
  @Get(HTTP.exceptionsGet.path) @Header("Cache-Control", "no-store")
  exceptionsGet(@Param() params: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.exceptionsGet(who, params));
  }
  @Get(HTTP.exceptionsDeliveryOptions.path) @Header("Cache-Control", "no-store")
  exceptionsDeliveryOptions(@Param() params: unknown, @Query() query: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.exceptionsDeliveryOptions(who, params, query));
  }
  @Get(HTTP.exceptionsDeliveryPreparation.path) @Header("Cache-Control", "no-store")
  exceptionsDeliveryPreparation(@Param() params: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.exceptionsDeliveryPreparation(who, params));
  }
  @Get(HTTP.exceptionsDispositionPreparation.path) @Header("Cache-Control", "no-store")
  exceptionsDispositionPreparation(@Param() params: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.exceptionsDispositionPreparation(who, params));
  }
  @Get(HTTP.exceptionsDispositionOptions.path) @Header("Cache-Control", "no-store")
  exceptionsDispositionOptions(@Param() params: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.exceptionsDispositionOptions(who, params));
  }
  @Get(HTTP.exceptionsReverseReturnPreparation.path) @Header("Cache-Control", "no-store")
  exceptionsReverseReturnPreparation(@Param() params: unknown, @Query() query: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.exceptionsReverseReturnPreparation(who, params, query));
  }
  @Get(HTTP.exceptionsFulfillment.path) @Header("Cache-Control", "no-store")
  exceptionsFulfillment(@Param() params: unknown, @Query() query: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.exceptionsFulfillment(who, params, query));
  }
  @Post(HTTP.exceptionsAuthorityGrant.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  exceptionsAuthorityGrant(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.exceptionsAuthorityGrant(who, params, body));
  }
  @Post(HTTP.exceptionsAuthorityRevoke.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  exceptionsAuthorityRevoke(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.exceptionsAuthorityRevoke(who, params, body));
  }
  @Post(HTTP.exceptionsOfferDelivery.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  exceptionsOfferDelivery(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.exceptionsOfferDelivery(who, params, body));
  }
  @Post(HTTP.exceptionsIssueDeliveryRelease.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  exceptionsIssueDeliveryRelease(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.exceptionsIssueDeliveryRelease(who, params, body));
  }
  @Post(HTTP.exceptionsVerifyDeliveryPickup.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  exceptionsVerifyDeliveryPickup(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.exceptionsVerifyDeliveryPickup(who, params, body));
  }
  @Post(HTTP.exceptionsConfirmDelivery.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  exceptionsConfirmDelivery(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.exceptionsConfirmDelivery(who, params, body));
  }
  @Post(HTTP.exceptionsRecordDeliveryProxy.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  exceptionsRecordDeliveryProxy(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.exceptionsRecordDeliveryProxy(who, params, body));
  }
  @Get(HTTP.exceptionsDeliveryProxyPreview.path) @Header("Cache-Control", "no-store")
  exceptionsDeliveryProxyPreview(@Param() params: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.exceptionsDeliveryProxyPreview(who, params));
  }
  @Post(HTTP.exceptionsVerifyDeliveryProxy.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  exceptionsVerifyDeliveryProxy(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.exceptionsVerifyDeliveryProxy(who, params, body));
  }
  @Post(HTTP.exceptionsDeliveryProxyObserve.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  exceptionsDeliveryProxyObserve(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.exceptionsDeliveryProxyObserve(who, params, body));
  }
  @Post(HTTP.exceptionsCancelDelivery.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  exceptionsCancelDelivery(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.exceptionsCancelDelivery(who, params, body));
  }
  @Post(HTTP.exceptionsReport.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  exceptionsReport(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.exceptionsReport(who, params, body));
  }
  @Get(HTTP.exceptionsNonCollectionSupervision.path) @Header("Cache-Control", "no-store")
  exceptionsNonCollectionSupervision(@Param() params: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.exceptionsNonCollectionSupervision(who, params));
  }
  @Post(HTTP.exceptionsRequestNonCollectionSupervision.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  exceptionsRequestNonCollectionSupervision(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.exceptionsRequestNonCollectionSupervision(who, params, body));
  }
  @Post(HTTP.exceptionsTakeNonCollectionSupervision.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  exceptionsTakeNonCollectionSupervision(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.exceptionsTakeNonCollectionSupervision(who, params, body));
  }

  @Post(HTTP.exceptionsPropose.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  exceptionsPropose(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.exceptionsPropose(who, params, body));
  }
  @Post(HTTP.exceptionsProposeObserve.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  exceptionsProposeObserve(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.exceptionsProposeObserve(who, params, body));
  }
  @Post(HTTP.exceptionsDispositionWithdraw.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  exceptionsDispositionWithdraw(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.exceptionsDispositionWithdraw(who, params, body));
  }
  @Post(HTTP.exceptionsExecute.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  exceptionsExecute(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.exceptionsExecute(who, params, body));
  }
  @Get(HTTP.exceptionsUncollectedWork.path) @Header("Cache-Control", "no-store")
  exceptionsUncollectedWork(@Param() params: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.exceptionsUncollectedWork(who, params));
  }
  @Post(HTTP.exceptionsUncollectedUnload.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  exceptionsUncollectedUnload(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.exceptionsUncollectedUnload(who, params, body));
  }

  @Post(HTTP.exceptionsResolve.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  exceptionsResolve(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.exceptionsResolve(who, params, body));
  }
  @Get(HTTP.exceptionsReceipt.path) @Header("Cache-Control", "no-store")
  exceptionsReceipt(@Param() params: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.exceptionsReceipt(who, params));
  }
  @Get(HTTP.customerExceptionsPage.path) @Header("Cache-Control", "no-store")
  customerExceptionsPage(@Query() query: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.customerExceptionsPage(who, query));
  }
  @Get(HTTP.customerExceptionsGet.path) @Header("Cache-Control", "no-store")
  customerExceptionsGet(@Param() params: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.customerExceptionsGet(who, params));
  }
  @Get(HTTP.customerExceptionsFulfillment.path) @Header("Cache-Control", "no-store")
  customerExceptionsFulfillment(@Query() query: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.customerExceptionsFulfillment(who, query));
  }
  @Post(HTTP.customerExceptionsAuthority.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  customerExceptionsAuthority(@Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.customerExceptionsAuthority(who, body));
  }
  @Post(HTTP.customerExceptionsRevoke.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  customerExceptionsRevoke(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.customerExceptionsRevoke(who, params, body));
  }
  @Post(HTTP.customerExceptionsConfirm.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  customerExceptionsConfirm(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.customerExceptionsConfirm(who, params, body));
  }
  @Get(HTTP.customerExceptionsDeliveryProxyPreview.path) @Header("Cache-Control", "no-store")
  customerExceptionsDeliveryProxyPreview(@Param() params: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.customerExceptionsDeliveryProxyPreview(who, params));
  }
  @Post(HTTP.customerExceptionsVerifyDeliveryProxy.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  customerExceptionsVerifyDeliveryProxy(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.customerExceptionsVerifyDeliveryProxy(who, params, body));
  }
  @Post(HTTP.customerExceptionsDeliveryProxyObserve.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  customerExceptionsDeliveryProxyObserve(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.customerExceptionsDeliveryProxyObserve(who, params, body));
  }
  @Get(HTTP.customerExceptionsDeliveryPreparation.path) @Header("Cache-Control", "no-store")
  customerExceptionsDeliveryPreparation(@Param() params: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.customerExceptionsDeliveryPreparation(who, params));
  }
  @Get(HTTP.customerExceptionsDispositionPreparation.path) @Header("Cache-Control", "no-store")
  customerExceptionsDispositionPreparation(@Param() params: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.customerExceptionsDispositionPreparation(who, params));
  }
  @Post(HTTP.customerExceptionsReport.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  customerExceptionsReport(@Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.customerExceptionsReport(who, body));
  }
  @Post(HTTP.customerExceptionsOriginReturn.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  customerExceptionsOriginReturn(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.customerExceptionsOriginReturn(who, params, body));
  }
  @Post(HTTP.customerExceptionsDecide.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  customerExceptionsDecide(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.customerExceptionsDecide(who, params, body));
  }
  @Get(HTTP.customerExceptionsReceipt.path) @Header("Cache-Control", "no-store")
  customerExceptionsReceipt(@Param() params: unknown) {
    return invokeMultimodalHttp(this.principal, who => this.handlers.customerExceptionsReceipt(who, params));
  }
}
