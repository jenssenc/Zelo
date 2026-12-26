/** 原全局Guard建立身份，本适配仅解析业务合同并调用同一服务；导入不启动或连接数据库。 */
import { PublicWebsiteChannel } from "./portal/contracts";
import { clientAddress } from "@rental-os/platform-server/public-rate-limit";
import { Req, HttpException, type ExecutionContext, Body, Controller, Get, Header, HttpCode, Inject, Module, Param, Post, Query, SetMetadata, StreamableFile,
  type DynamicModule, type FactoryProvider, type ModuleMetadata } from "@nestjs/common";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { RAW_HTTP_RESPONSE } from "@rental-os/platform-server/request-id";
import { MULTIMODAL_HTTP as HTTP } from "./http";
import { MultimodalService } from "./service";
import { createCarrierHttpHandlers } from "./integrations/carriers/http";
import { createCarrierSourceHttpHandlers } from "./integrations/carrier-sources/http";
import { createPaymentIntegrationHttpHandlers } from "./integrations/payments/http";
import { createMerchantVerificationHttpHandlers } from "./integrations/merchant-verification/http";
import { createCustomerCommunicationHttpHandlers } from "./communications/customer/http";
import { createTransportHttpHandlers } from "./transport-resources/http";
import { createResourceSafetyHttpHandlers } from "./resource-safety/http";
import { createCommunicationHttpHandlers } from "./communications/http";
import { createOrdersHttpHandlers } from "./orders/http";
import { readCustomerTransportProgressHttp } from "./orders/customer-transport/http";
import { readCustomerProjectTransportProgressHttp } from "./orders/customer-transport/project-progress-http";
import { createTransportPlansHttpHandlers } from "./transport-plans/http";
import { createProjectPlansHttpHandlers } from "./transport-plans/project-http";
import { readProjectHandoverPreparation, readStationTaskPositions } from "./project-handover-sources";
import { createWaybillsHttpHandlers } from "./waybills/http";
import { createBookingsHttpHandlers } from "./waybills/booking-http";
import { createHandoversHttpHandlers } from "./handovers/http";
import { createStationsHttpHandlers } from "./handovers/station-http";
import { createContainersHttpHandlers } from "./handovers/containers/http";
import { invokeFinanceHttp } from "./finance-http";
import { invokeAttachmentHttp } from "./attachments/http";
import { createPortalHttpHandlers } from "./portal/http";
import { createProfileHttpHandlers } from "./customer-profile/http";
import { createPublishingHttpHandlers, createPublishingClientHttpHandlers } from "./communications/publishing/http";
import { MULTIMODAL_SUBDOMAIN_CONTROLLERS, MULTIMODAL_SUBDOMAIN_PROVIDERS } from "./subdomains/registry";
import { MULTIMODAL_HTTP_APPLICATION as applicationToken, MULTIMODAL_HTTP_PRINCIPAL as principalToken,
  MULTIMODAL_HTTP_SERVICE, invokeMultimodalHttp, type MultimodalHttpApplication } from "./subdomains/http-runtime";
export type { MultimodalHttpApplication } from "./subdomains/http-runtime";
// 仅识别固定控制器的精确 GET，不以路径前缀开放其他门户读写。
@Controller("cores/multimodal")
class WebsiteChannelController {
  private readonly site = process.env.MULTIMODAL_WEB_TENANT_CODE?.trim();
  constructor(@Inject(applicationToken) private readonly application: MultimodalHttpApplication & {
    websiteChannel?: (tenantCode: string, address: string) => Promise<unknown>;
  }) {}
  @Get("public/portal/website-channel") @Header("Cache-Control", "private, no-store")
  async read(@Req() request: { ip?: string; socket?: { remoteAddress?: string }; url: string }) {
    if (request.url.includes("?")) throw new HttpException("官网渠道不接受查询参数", 400);
    if (!this.site || !this.application.websiteChannel) throw new HttpException("官网渠道尚未绑定", 503);
    try {
      const value = await this.application.websiteChannel(this.site, clientAddress(request));
      if (value === null) throw new HttpException("请求过于频繁", 429);
      return PublicWebsiteChannel.parse(value);
    } catch (error) {
      if (error instanceof HttpException && error.getStatus() === 429) throw error;
      throw new HttpException("官网渠道当前不可用", 503);
    }
  }
}
export function isWebsiteChannelRead(context: ExecutionContext) {
  return context.getClass() === WebsiteChannelController && context.getHandler() === WebsiteChannelController.prototype.read
    && context.switchToHttp().getRequest<{ method: string }>().method === "GET";
}

@Controller("cores/multimodal")
export class MultimodalController {
  constructor(@Inject(MultimodalService) private readonly service: MultimodalService,
    @Inject(principalToken) private readonly principal: MultimodalHttpApplication["httpPrincipals"]) {}
  @Get(HTTP.carriersPage.path) @Header("Cache-Control", "no-store")
  carriersPage(@Param() params: unknown, @Query() query: unknown) { return this.invoke(who => createCarrierHttpHandlers(this.service.carriers).carriersPage(who, params, query)); }
  @Get(HTTP.carriersCatalog.path) @Header("Cache-Control", "no-store")
  carriersCatalog(@Param() params: unknown) { return this.invoke(who => createCarrierHttpHandlers(this.service.carriers).carriersCatalog(who, params)); }
  @Get(HTTP.carriersGet.path) @Header("Cache-Control", "no-store")
  carriersGet(@Param() params: unknown) { return this.invoke(who => createCarrierHttpHandlers(this.service.carriers).carriersGet(who, params)); }
  @Get(HTTP.carriersOriginal.path) @Header("Cache-Control", "no-store")
  carriersOriginal(@Param() params: unknown) { return this.invoke(who => createCarrierHttpHandlers(this.service.carriers).carriersOriginal(who, params)); }
  @Get(HTTP.carrierMappingsGet.path) @Header("Cache-Control", "no-store")
  carrierMappingsGet(@Param() params: unknown) { return this.invoke(who => createCarrierHttpHandlers(this.service.carriers).carrierMappingsGet(who, params)); }
  @Get(HTTP.carrierSourceChoices.path) @Header("Cache-Control", "no-store")
  carrierSourceChoices(@Param() params: unknown, @Query() query: unknown) { return this.invoke(who => createCarrierSourceHttpHandlers(this.service.carrierChoices).carrierSourceChoices(who, params, query)); }
  @Get(HTTP.carrierSourceReference.path) @Header("Cache-Control", "no-store")
  carrierSourceReference(@Param() params: unknown) { return this.invoke(who => createCarrierSourceHttpHandlers(this.service.carrierChoices).carrierSourceReference(who, params)); }
  @Post(HTTP.carriersSave.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  carriersSave(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => createCarrierHttpHandlers(this.service.carriers).carriersSave(who, params, body)); }
  @Post(HTTP.carriersEnable.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  carriersEnable(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => createCarrierHttpHandlers(this.service.carriers).carriersEnable(who, params, body)); }
  @Post(HTTP.carriersDisable.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  carriersDisable(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => createCarrierHttpHandlers(this.service.carriers).carriersDisable(who, params, body)); }
  @Post(HTTP.carriersAdoptManual.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  carriersAdoptManual(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => createCarrierHttpHandlers(this.service.carriers).carriersAdoptManual(who, params, body)); }
  @Post(HTTP.carrierMappingsSave.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  carrierMappingsSave(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => createCarrierHttpHandlers(this.service.carriers).carrierMappingsSave(who, params, body)); }
  @Post(HTTP.carrierMappingsRetire.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  carrierMappingsRetire(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => createCarrierHttpHandlers(this.service.carriers).carrierMappingsRetire(who, params, body)); }
  @Get(HTTP.paymentMerchantBindings.path) @Header("Cache-Control", "no-store")
  paymentMerchantBindings(@Param() params: unknown, @Query() query: unknown) { return this.invoke(who => createPaymentIntegrationHttpHandlers(this.service.paymentIntegrations).paymentMerchantBindings(who, params, query)); }
  @Get(HTTP.paymentMerchantCatalog.path) @Header("Cache-Control", "no-store")
  paymentMerchantCatalog(@Param() params: unknown) { return this.invoke(who => createPaymentIntegrationHttpHandlers(this.service.paymentIntegrations).paymentMerchantCatalog(who, params)); }
  @Get(HTTP.paymentMerchantBinding.path) @Header("Cache-Control", "no-store")
  paymentMerchantBinding(@Param() params: unknown) { return this.invoke(who => createPaymentIntegrationHttpHandlers(this.service.paymentIntegrations).paymentMerchantBinding(who, params)); }
  @Post(HTTP.savePaymentMerchantBinding.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  savePaymentMerchantBinding(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => createPaymentIntegrationHttpHandlers(this.service.paymentIntegrations).savePaymentMerchantBinding(who, params, body)); }
  @Post(HTTP.activatePaymentMerchantBinding.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  activatePaymentMerchantBinding(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => createPaymentIntegrationHttpHandlers(this.service.paymentIntegrations).activatePaymentMerchantBinding(who, params, body)); }
  @Post(HTTP.disablePaymentMerchantBinding.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  disablePaymentMerchantBinding(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => createPaymentIntegrationHttpHandlers(this.service.paymentIntegrations).disablePaymentMerchantBinding(who, params, body)); }
  @Get(HTTP.paymentMerchantOriginal.path) @Header("Cache-Control", "no-store")
  paymentMerchantOriginal(@Param() params: unknown) { return this.invoke(who => createPaymentIntegrationHttpHandlers(this.service.paymentIntegrations).paymentMerchantOriginal(who, params)); }
  @Post(HTTP.recoverPaymentMerchantOriginal.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  recoverPaymentMerchantOriginal(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => createPaymentIntegrationHttpHandlers(this.service.paymentIntegrations).recoverPaymentMerchantOriginal(who, params, body)); }
  @Get(HTTP.merchantVerifications.path) @Header("Cache-Control", "no-store")
  merchantVerifications(@Param() params: unknown, @Query() query: unknown) { return this.invoke(who => createMerchantVerificationHttpHandlers(this.service.merchantVerifications).merchantVerifications(who, params, query)); }
  @Get(HTTP.merchantVerification.path) @Header("Cache-Control", "no-store")
  merchantVerification(@Param() params: unknown) { return this.invoke(who => createMerchantVerificationHttpHandlers(this.service.merchantVerifications).merchantVerification(who, params)); }
  @Get(HTTP.merchantVerificationCatalog.path) @Header("Cache-Control", "no-store")
  merchantVerificationCatalog(@Param() params: unknown) { return this.invoke(who => createMerchantVerificationHttpHandlers(this.service.merchantVerifications).merchantVerificationCatalog(who, params)); }
  @Post(HTTP.saveMerchantVerification.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  saveMerchantVerification(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => createMerchantVerificationHttpHandlers(this.service.merchantVerifications).saveMerchantVerification(who, params, body)); }
  @Post(HTTP.prepareMerchantVerification.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  prepareMerchantVerification(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => createMerchantVerificationHttpHandlers(this.service.merchantVerifications).prepareMerchantVerification(who, params, body)); }
  @Post(HTTP.verifyMerchantIdentity.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  verifyMerchantIdentity(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => createMerchantVerificationHttpHandlers(this.service.merchantVerifications).verifyMerchantIdentity(who, params, body)); }
  @Post(HTTP.disableMerchantVerification.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  disableMerchantVerification(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => createMerchantVerificationHttpHandlers(this.service.merchantVerifications).disableMerchantVerification(who, params, body)); }
  @Get(HTTP.merchantVerificationHistory.path) @Header("Cache-Control", "no-store")
  merchantVerificationHistory(@Param() params: unknown) { return this.invoke(who => createMerchantVerificationHttpHandlers(this.service.merchantVerifications).merchantVerificationHistory(who, params)); }
  @Get(HTTP.merchantVerificationEvidence.path) @Header("Cache-Control", "no-store")
  merchantVerificationEvidence(@Param() params: unknown) { return this.invoke(who => createMerchantVerificationHttpHandlers(this.service.merchantVerifications).merchantVerificationEvidence(who, params)); }
  @Get(HTTP.merchantVerificationOperation.path) @Header("Cache-Control", "no-store")
  merchantVerificationOperation(@Param() params: unknown) { return this.invoke(who => createMerchantVerificationHttpHandlers(this.service.merchantVerifications).merchantVerificationOperation(who, params)); }
  operationsAnalyze(body: unknown): ReturnType<MultimodalService["operations"]["analyze"]>;
  @Post(HTTP.operationsAnalyze.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  operationsAnalyze(@Body() body: unknown) { return this.invoke(who => this.service.operations.analyze(who, body)); }
  operationsStatistics(body: unknown): ReturnType<MultimodalService["operations"]["statistics"]>;
  @Post(HTTP.operationsStatistics.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  operationsStatistics(@Body() body: unknown) { return this.invoke(who => this.service.operations.statistics(who, body)); }
  operationsCaseDrafts(query: Record<string, unknown>): ReturnType<MultimodalService["operationsCases"]["page"]>;
  @Get(HTTP.operationsCaseDrafts.path) @Header("Cache-Control", "no-store")
  operationsCaseDrafts(@Query() query: Record<string, unknown>) {
    const number = (value: unknown) => typeof value === "string" && /^\d+$/.test(value) ? Number(value) : value;
    return this.invoke(who => this.service.operationsCases.page(who, { ...query,
      ...(query.offset !== undefined ? { offset: number(query.offset) } : {}), ...(query.limit !== undefined ? { limit: number(query.limit) } : {}) }));
  }
  operationsCaseDraft(params: unknown): ReturnType<MultimodalService["operationsCases"]["detail"]>;
  @Get(HTTP.operationsCaseDraft.path) @Header("Cache-Control", "no-store")
  operationsCaseDraft(@Param() params: unknown) { return this.invoke(who => {
    const p = HTTP.operationsCaseDraft.params.parse(params); return this.service.operationsCases.detail(who, p.enterpriseId, p.id);
  }); }
  operationsCaseAssignees(params: unknown, query: Record<string, unknown>): ReturnType<MultimodalService["operationsCases"]["assignees"]>;
  @Get(HTTP.operationsCaseAssignees.path) @Header("Cache-Control", "no-store")
  operationsCaseAssignees(@Param() params: unknown, @Query() query: Record<string, unknown>) {
    const number = (value: unknown) => typeof value === "string" && /^\d+$/.test(value) ? Number(value) : value;
    return this.invoke(who => this.service.operationsCases.assignees(who, HTTP.operationsCaseAssignees.params.parse(params).enterpriseId, { ...query,
      ...(query.offset !== undefined ? { offset: number(query.offset) } : {}), ...(query.limit !== undefined ? { limit: number(query.limit) } : {}) }));
  }
  saveOperationsCaseDraft(body: unknown): ReturnType<MultimodalService["operationsCases"]["save"]>;
  @Post(HTTP.saveOperationsCaseDraft.path) @HttpCode(200)
  saveOperationsCaseDraft(@Body() body: unknown) { return this.invoke(who => this.service.operationsCases.save(who, body)); }
  previewOperationsCase(body: unknown): ReturnType<MultimodalService["operationsCases"]["prepare"]>;
  @Post(HTTP.previewOperationsCase.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  previewOperationsCase(@Body() body: unknown) { return this.invoke(who => this.service.operationsCases.prepare(who, body)); }
  submitOperationsCase(body: unknown): ReturnType<MultimodalService["operationsCases"]["submit"]>;
  @Post(HTTP.submitOperationsCase.path) @HttpCode(200)
  submitOperationsCase(@Body() body: unknown) { return this.invoke(who => this.service.operationsCases.submit(who, body)); }
  addressCatalog(): ReturnType<ReturnType<typeof createProfileHttpHandlers>["addressCatalog"]>;
  @Get(HTTP.addressCatalog.path) @Header("Cache-Control", "no-store")
  addressCatalog() { return this.invoke(who => createProfileHttpHandlers(this.service.customerProfile, "operator").addressCatalog(who)); }
  addresses(query: unknown): ReturnType<ReturnType<typeof createProfileHttpHandlers>["addresses"]>;
  @Get(HTTP.addresses.path) @Header("Cache-Control", "no-store")
  addresses(@Query() query: unknown) { return this.invoke(who => createProfileHttpHandlers(this.service.customerProfile, "operator").addresses(who, query)); }
  address(params: unknown, query: unknown): ReturnType<ReturnType<typeof createProfileHttpHandlers>["address"]>;
  @Get(HTTP.address.path) @Header("Cache-Control", "no-store")
  address(@Param() params: unknown, @Query() query: unknown) { return this.invoke(who => createProfileHttpHandlers(this.service.customerProfile, "operator").address(who, params, query)); }
  saveAddress(body: unknown): ReturnType<ReturnType<typeof createProfileHttpHandlers>["saveAddress"]>;
  @Post(HTTP.saveAddress.path) @HttpCode(200)
  saveAddress(@Body() body: unknown) { return this.invoke(who => createProfileHttpHandlers(this.service.customerProfile, "operator").saveAddress(who, body)); }
  changeAddress(body: unknown): ReturnType<ReturnType<typeof createProfileHttpHandlers>["changeAddress"]>;
  @Post(HTTP.changeAddress.path) @HttpCode(200)
  changeAddress(@Body() body: unknown) { return this.invoke(who => createProfileHttpHandlers(this.service.customerProfile, "operator").changeAddress(who, body)); }
  addressOperation(params: unknown): ReturnType<ReturnType<typeof createProfileHttpHandlers>["addressOperation"]>;
  @Get(HTTP.addressOperation.path) @Header("Cache-Control", "no-store")
  addressOperation(@Param() params: unknown) { return this.invoke(who => createProfileHttpHandlers(this.service.customerProfile, "operator").addressOperation(who, params)); }
  selfAddressCatalog(): ReturnType<ReturnType<typeof createProfileHttpHandlers>["addressCatalog"]>;
  @Get(HTTP.selfAddressCatalog.path) @Header("Cache-Control", "no-store")
  selfAddressCatalog() { return this.invoke(who => createProfileHttpHandlers(this.service.customerProfile, "client").addressCatalog(who)); }
  selfAddresses(query: unknown): ReturnType<ReturnType<typeof createProfileHttpHandlers>["addresses"]>;
  @Get(HTTP.selfAddresses.path) @Header("Cache-Control", "no-store")
  selfAddresses(@Query() query: unknown) { return this.invoke(who => createProfileHttpHandlers(this.service.customerProfile, "client").addresses(who, query)); }
  selfAddress(params: unknown, query: unknown): ReturnType<ReturnType<typeof createProfileHttpHandlers>["address"]>;
  @Get(HTTP.selfAddress.path) @Header("Cache-Control", "no-store")
  selfAddress(@Param() params: unknown, @Query() query: unknown) { return this.invoke(who => createProfileHttpHandlers(this.service.customerProfile, "client").address(who, params, query)); }
  selfSaveAddress(body: unknown): ReturnType<ReturnType<typeof createProfileHttpHandlers>["saveAddress"]>;
  @Post(HTTP.selfSaveAddress.path) @HttpCode(200)
  selfSaveAddress(@Body() body: unknown) { return this.invoke(who => createProfileHttpHandlers(this.service.customerProfile, "client").saveAddress(who, body)); }
  selfChangeAddress(body: unknown): ReturnType<ReturnType<typeof createProfileHttpHandlers>["changeAddress"]>;
  @Post(HTTP.selfChangeAddress.path) @HttpCode(200)
  selfChangeAddress(@Body() body: unknown) { return this.invoke(who => createProfileHttpHandlers(this.service.customerProfile, "client").changeAddress(who, body)); }
  selfAddressOperation(params: unknown): ReturnType<ReturnType<typeof createProfileHttpHandlers>["addressOperation"]>;
  @Get(HTTP.selfAddressOperation.path) @Header("Cache-Control", "no-store")
  selfAddressOperation(@Param() params: unknown) { return this.invoke(who => createProfileHttpHandlers(this.service.customerProfile, "client").addressOperation(who, params)); }
  selfAccount(): ReturnType<ReturnType<typeof createProfileHttpHandlers>["account"]>;
  @Get(HTTP.selfAccount.path) @Header("Cache-Control", "no-store")
  selfAccount() { return this.invoke(who => createProfileHttpHandlers(this.service.customerProfile, "client").account(who)); }
  selfSaveAccount(body: unknown): ReturnType<ReturnType<typeof createProfileHttpHandlers>["saveAccount"]>;
  @Post(HTTP.selfSaveAccount.path) @HttpCode(200)
  selfSaveAccount(@Body() body: unknown) { return this.invoke(who => createProfileHttpHandlers(this.service.customerProfile, "client").saveAccount(who, body)); }
  selfAccountOperation(params: unknown): ReturnType<ReturnType<typeof createProfileHttpHandlers>["accountOperation"]>;
  @Get(HTTP.selfAccountOperation.path) @Header("Cache-Control", "no-store")
  selfAccountOperation(@Param() params: unknown) { return this.invoke(who => createProfileHttpHandlers(this.service.customerProfile, "client").accountOperation(who, params)); }
  page(query: Record<string, unknown>): ReturnType<MultimodalService["page"]>;
  @Get(HTTP.page.path) @Header("Cache-Control", "no-store")
  page(@Query() query: Record<string, unknown>) {
    const number = (value: unknown) => typeof value === "string" && /^\d+$/.test(value) ? Number(value) : value;
    return this.invoke(who => this.service.page(who, { ...query,
      ...(query.offset !== undefined ? { offset: number(query.offset) } : {}), ...(query.limit !== undefined ? { limit: number(query.limit) } : {}) }));
  }
  get(params: unknown): ReturnType<MultimodalService["get"]>;
  @Get(HTTP.get.path) @Header("Cache-Control", "no-store")
  get(@Param() params: unknown) { return this.invoke(who => this.service.get(who, HTTP.get.params.parse(params).enterpriseId)); }
  receipt(params: unknown): ReturnType<MultimodalService["receipt"]>;
  @Get(HTTP.receipt.path) @Header("Cache-Control", "no-store")
  receipt(@Param() params: unknown) { return this.invoke(who => this.service.receipt(who, HTTP.receipt.params.parse(params).operationId)); }
  submit(body: unknown): ReturnType<MultimodalService["submit"]>;
  @Post(HTTP.submit.path) @HttpCode(200)
  submit(@Body() body: unknown) { return this.invoke(who => this.service.submit(who, body)); }
  review(params: unknown, body: unknown): ReturnType<MultimodalService["review"]>;
  @Post(HTTP.review.path) @HttpCode(200)
  review(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.service.review(who, HTTP.review.params.parse(params).enterpriseId, body)); }
  resubmit(params: unknown, body: unknown): ReturnType<MultimodalService["resubmit"]>;
  @Post(HTTP.resubmit.path) @HttpCode(200)
  resubmit(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.service.resubmit(who, HTTP.resubmit.params.parse(params).enterpriseId, body)); }
  activate(params: unknown, body: unknown): ReturnType<MultimodalService["activate"]>;
  @Post(HTTP.activate.path) @HttpCode(200)
  activate(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.service.activate(who, HTTP.activate.params.parse(params).enterpriseId, body)); }
  availability(params: unknown, body: unknown): ReturnType<MultimodalService["setAvailability"]>;
  @Post(HTTP.availability.path) @HttpCode(200)
  availability(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.service.setAvailability(who, HTTP.availability.params.parse(params).enterpriseId, body)); }
  members(params: unknown): ReturnType<MultimodalService["members"]>;
  @Get(HTTP.members.path) @Header("Cache-Control", "no-store")
  members(@Param() params: unknown) { return this.invoke(who => this.service.members(who, HTTP.members.params.parse(params).enterpriseId)); }
  setMember(params: unknown, body: unknown): ReturnType<MultimodalService["setMember"]>;
  @Post(HTTP.setMember.path) @HttpCode(200)
  setMember(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.service.setMember(who, HTTP.setMember.params.parse(params).enterpriseId, body)); }
  partyPage(params: unknown, query: Record<string, unknown>): ReturnType<MultimodalService["directory"]["page"]>;
  @Get(HTTP.partyPage.path) @Header("Cache-Control", "no-store")
  partyPage(@Param() params: unknown, @Query() query: Record<string, unknown>) {
    const number = (value: unknown) => typeof value === "string" && /^\d+$/.test(value) ? Number(value) : value;
    return this.invoke(who => this.service.directory.page(who, HTTP.partyPage.params.parse(params).enterpriseId, { ...query,
      ...(query.offset !== undefined ? { offset: number(query.offset) } : {}), ...(query.limit !== undefined ? { limit: number(query.limit) } : {}) }));
  }
  party(params: unknown): ReturnType<MultimodalService["directory"]["get"]>;
  @Get(HTTP.party.path) @Header("Cache-Control", "no-store")
  party(@Param() params: unknown) { return this.invoke(who => { const p = HTTP.party.params.parse(params); return this.service.directory.get(who, p.enterpriseId, p.partyId); }); }
  saveParty(params: unknown, body: unknown): ReturnType<MultimodalService["directory"]["saveParty"]>;
  @Post(HTTP.saveParty.path) @HttpCode(200)
  saveParty(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.service.directory.saveParty(who, HTTP.saveParty.params.parse(params).enterpriseId, body)); }
  decideParty(params: unknown, body: unknown): ReturnType<MultimodalService["directory"]["decideParty"]>;
  @Post(HTTP.decideParty.path) @HttpCode(200)
  decideParty(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => { const p = HTTP.decideParty.params.parse(params); return this.service.directory.decideParty(who, p.enterpriseId, p.partyId, body); }); }
  linkCarrier(params: unknown, body: unknown): ReturnType<MultimodalService["directory"]["linkCarrier"]>;
  @Post(HTTP.linkCarrier.path) @HttpCode(200)
  linkCarrier(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => { const p = HTTP.linkCarrier.params.parse(params); return this.service.directory.linkCarrier(who, p.enterpriseId, p.partyId, body); }); }
  linkCustomer(params: unknown, body: unknown): ReturnType<MultimodalService["directory"]["linkCustomer"]>;
  @Post(HTTP.linkCustomer.path) @HttpCode(200)
  linkCustomer(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => { const p = HTTP.linkCustomer.params.parse(params); return this.service.directory.linkCustomer(who, p.enterpriseId, p.partyId, body); }); }
  qualifications(params: unknown, query: unknown): ReturnType<MultimodalService["directory"]["qualifications"]>;
  @Get(HTTP.qualifications.path) @Header("Cache-Control", "no-store")
  qualifications(@Param() params: unknown, @Query() query: unknown) { return this.invoke(who => this.service.directory.qualifications(who,
    HTTP.qualifications.params.parse(params).enterpriseId, HTTP.qualifications.query.parse(query).partyId ?? null)); }
  saveQualification(params: unknown, body: unknown): ReturnType<MultimodalService["directory"]["saveQualification"]>;
  @Post(HTTP.saveQualification.path) @HttpCode(200)
  saveQualification(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.service.directory.saveQualification(who, HTTP.saveQualification.params.parse(params).enterpriseId, body)); }
  verifyQualification(params: unknown, body: unknown): ReturnType<MultimodalService["directory"]["verifyQualification"]>;
  @Post(HTTP.verifyQualification.path) @HttpCode(200)
  verifyQualification(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => { const p = HTTP.verifyQualification.params.parse(params); return this.service.directory.verifyQualification(who, p.enterpriseId, p.recordId, body); }); }
  accounts(params: unknown, query: unknown): ReturnType<MultimodalService["directory"]["accounts"]>;
  @Get(HTTP.accounts.path) @Header("Cache-Control", "no-store")
  accounts(@Param() params: unknown, @Query() query: unknown) { return this.invoke(who => this.service.directory.accounts(who,
    HTTP.accounts.params.parse(params).enterpriseId, HTTP.accounts.query.parse(query).partyId ?? null)); }
  saveAccount(params: unknown, body: unknown): ReturnType<MultimodalService["directory"]["saveAccount"]>;
  @Post(HTTP.saveAccount.path) @HttpCode(200)
  saveAccount(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.service.directory.saveAccount(who, HTTP.saveAccount.params.parse(params).enterpriseId, body)); }
  verifyAccount(params: unknown, body: unknown): ReturnType<MultimodalService["directory"]["verifyAccount"]>;
  @Post(HTTP.verifyAccount.path) @HttpCode(200)
  verifyAccount(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => { const p = HTTP.verifyAccount.params.parse(params); return this.service.directory.verifyAccount(who, p.enterpriseId, p.recordId, body); }); }
  customerMembers(params: unknown): ReturnType<MultimodalService["directory"]["customerMembers"]>;
  @Get(HTTP.customerMembers.path) @Header("Cache-Control", "no-store")
  customerMembers(@Param() params: unknown) { return this.invoke(who => { const p = HTTP.customerMembers.params.parse(params); return this.service.directory.customerMembers(who, p.enterpriseId, p.partyId); }); }
  setCustomerMember(params: unknown, body: unknown): ReturnType<MultimodalService["directory"]["setCustomerMember"]>;
  @Post(HTTP.setCustomerMember.path) @HttpCode(200)
  setCustomerMember(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => { const p = HTTP.setCustomerMember.params.parse(params); return this.service.directory.setCustomerMember(who, p.enterpriseId, p.partyId, body); }); }
  private get containers() { return createContainersHttpHandlers(this.service.containers); }
  containersPage(params: unknown, query: unknown): ReturnType<ReturnType<typeof createContainersHttpHandlers>["containersPage"]>;
  @Get(HTTP.containersPage.path) @Header("Cache-Control", "no-store")
  containersPage(@Param() params: unknown, @Query() query: unknown) { return this.invoke(who => this.containers.containersPage(who, params, query)); }
  containersAvailable(params: unknown, query: unknown): ReturnType<ReturnType<typeof createContainersHttpHandlers>["containersAvailable"]>;
  @Get(HTTP.containersAvailable.path) @Header("Cache-Control", "no-store")
  containersAvailable(@Param() params: unknown, @Query() query: unknown) { return this.invoke(who => this.containers.containersAvailable(who, params, query)); }
  containersPackingOptions(params: unknown, query: unknown): ReturnType<ReturnType<typeof createContainersHttpHandlers>["containersPackingOptions"]>;
  @Get(HTTP.containersPackingOptions.path) @Header("Cache-Control", "no-store")
  containersPackingOptions(@Param() params: unknown, @Query() query: unknown) { return this.invoke(who => this.containers.containersPackingOptions(who, params, query)); }
  containersGet(params: unknown): ReturnType<ReturnType<typeof createContainersHttpHandlers>["containersGet"]>;
  @Get(HTTP.containersGet.path) @Header("Cache-Control", "no-store")
  containersGet(@Param() params: unknown) { return this.invoke(who => this.containers.containersGet(who, params)); }
  containersSave(params: unknown, body: unknown): ReturnType<ReturnType<typeof createContainersHttpHandlers>["containersSave"]>;
  @Post(HTTP.containersSave.path) @HttpCode(200)
  containersSave(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.containers.containersSave(who, params, body)); }
  containersActivate(params: unknown, body: unknown): ReturnType<ReturnType<typeof createContainersHttpHandlers>["containersActivate"]>;
  @Post(HTTP.containersActivate.path) @HttpCode(200)
  containersActivate(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.containers.containersActivate(who, params, body)); }
  containersRetire(params: unknown, body: unknown): ReturnType<ReturnType<typeof createContainersHttpHandlers>["containersRetire"]>;
  @Post(HTTP.containersRetire.path) @HttpCode(200)
  containersRetire(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.containers.containersRetire(who, params, body)); }
  containersOfferGrant(params: unknown, body: unknown): ReturnType<ReturnType<typeof createContainersHttpHandlers>["containersOfferGrant"]>;
  @Post(HTTP.containersOfferGrant.path) @HttpCode(200)
  containersOfferGrant(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.containers.containersOfferGrant(who, params, body)); }
  containersAcceptGrant(params: unknown, body: unknown): ReturnType<ReturnType<typeof createContainersHttpHandlers>["containersAcceptGrant"]>;
  @Post(HTTP.containersAcceptGrant.path) @HttpCode(200)
  containersAcceptGrant(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.containers.containersAcceptGrant(who, params, body)); }
  containersRejectGrant(params: unknown, body: unknown): ReturnType<ReturnType<typeof createContainersHttpHandlers>["containersRejectGrant"]>;
  @Post(HTTP.containersRejectGrant.path) @HttpCode(200)
  containersRejectGrant(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.containers.containersRejectGrant(who, params, body)); }
  containersRevokeGrant(params: unknown, body: unknown): ReturnType<ReturnType<typeof createContainersHttpHandlers>["containersRevokeGrant"]>;
  @Post(HTTP.containersRevokeGrant.path) @HttpCode(200)
  containersRevokeGrant(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.containers.containersRevokeGrant(who, params, body)); }
  containersPack(params: unknown, body: unknown): ReturnType<ReturnType<typeof createContainersHttpHandlers>["containersPack"]>;
  @Post(HTTP.containersPack.path) @HttpCode(200)
  containersPack(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.containers.containersPack(who, params, body)); }
  containersUnpack(params: unknown, body: unknown): ReturnType<ReturnType<typeof createContainersHttpHandlers>["containersUnpack"]>;
  @Post(HTTP.containersUnpack.path) @HttpCode(200)
  containersUnpack(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.containers.containersUnpack(who, params, body)); }
  containersSeal(params: unknown, body: unknown): ReturnType<ReturnType<typeof createContainersHttpHandlers>["containersSeal"]>;
  @Post(HTTP.containersSeal.path) @HttpCode(200)
  containersSeal(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.containers.containersSeal(who, params, body)); }
  containersRecordTracking(params: unknown, body: unknown): ReturnType<ReturnType<typeof createContainersHttpHandlers>["containersRecordTracking"]>;
  @Post(HTTP.containersRecordTracking.path) @HttpCode(200)
  containersRecordTracking(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.containers.containersRecordTracking(who, params, body)); }
  containersTracking(params: unknown, query: unknown): ReturnType<ReturnType<typeof createContainersHttpHandlers>["containersTracking"]>;
  @Get(HTTP.containersTracking.path) @Header("Cache-Control", "no-store")
  containersTracking(@Param() params: unknown, @Query() query: unknown) { return this.invoke(who => this.containers.containersTracking(who, params, query)); }
  containersCustomerTracking(params: unknown, query: unknown): ReturnType<ReturnType<typeof createContainersHttpHandlers>["containersCustomerTracking"]>;
  @Get(HTTP.containersCustomerTracking.path) @Header("Cache-Control", "no-store")
  containersCustomerTracking(@Param() params: unknown, @Query() query: unknown) { return this.invoke(who => this.containers.containersCustomerTracking(who, params, query)); }
  containersReceipt(params: unknown): ReturnType<ReturnType<typeof createContainersHttpHandlers>["containersReceipt"]>;
  @Get(HTTP.containersReceipt.path) @Header("Cache-Control", "no-store")
  containersReceipt(@Param() params: unknown) { return this.invoke(who => this.containers.containersReceipt(who, params)); }
  private get transport() { return createTransportHttpHandlers(this.service.transportResources); }
  transportPage(query: unknown): ReturnType<ReturnType<typeof createTransportHttpHandlers>["transportPage"]>;
  @Get(HTTP.transportPage.path) @Header("Cache-Control", "no-store")
  transportPage(@Query() query: unknown) { return this.invoke(who => this.transport.transportPage(who, query)); }
  // 当前资源与安全资料自身含 data，保留完整业务对象供后台和编辑页读取。
  @Get(HTTP.transportGet.path) @Header("Cache-Control", "no-store")
  transportGet(@Param() params: unknown) { return this.invoke(who => this.transport.transportGet(who, params)).then(record => ({ data: record })); }
  transportHistory(params: unknown, query: unknown): ReturnType<ReturnType<typeof createTransportHttpHandlers>["transportHistory"]>;
  @Get(HTTP.transportHistory.path) @Header("Cache-Control", "no-store")
  transportHistory(@Param() params: unknown, @Query() query: unknown) { return this.invoke(who => this.transport.transportHistory(who, params, query)); }
  transportSavePublic(body: unknown): ReturnType<ReturnType<typeof createTransportHttpHandlers>["transportSavePublic"]>;
  @Post(HTTP.transportSavePublic.path) @HttpCode(200)
  transportSavePublic(@Body() body: unknown) { return this.invoke(who => this.transport.transportSavePublic(who, body)); }
  transportSaveEnterprise(params: unknown, body: unknown): ReturnType<ReturnType<typeof createTransportHttpHandlers>["transportSaveEnterprise"]>;
  @Post(HTTP.transportSaveEnterprise.path) @HttpCode(200)
  transportSaveEnterprise(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.transport.transportSaveEnterprise(who, params, body)); }
  transportDecidePublic(params: unknown, body: unknown): ReturnType<ReturnType<typeof createTransportHttpHandlers>["transportDecidePublic"]>;
  @Post(HTTP.transportDecidePublic.path) @HttpCode(200)
  transportDecidePublic(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.transport.transportDecidePublic(who, params, body)); }
  transportDecideEnterprise(params: unknown, body: unknown): ReturnType<ReturnType<typeof createTransportHttpHandlers>["transportDecideEnterprise"]>;
  @Post(HTTP.transportDecideEnterprise.path) @HttpCode(200)
  transportDecideEnterprise(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.transport.transportDecideEnterprise(who, params, body)); }
  transportReview(params: unknown, body: unknown): ReturnType<ReturnType<typeof createTransportHttpHandlers>["transportReview"]>;
  @Post(HTTP.transportReview.path) @HttpCode(200)
  transportReview(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.transport.transportReview(who, params, body)); }
  private get safety() { return createResourceSafetyHttpHandlers(this.service.resourceSafety); }
  safetyPage(query: unknown): ReturnType<ReturnType<typeof createResourceSafetyHttpHandlers>["safetyPage"]>;
  @Get(HTTP.safetyPage.path) @Header("Cache-Control", "no-store")
  safetyPage(@Query() query: unknown) { return this.invoke(who => this.safety.safetyPage(who, query)); }
  @Get(HTTP.safetyGet.path) @Header("Cache-Control", "no-store")
  safetyGet(@Param() params: unknown) { return this.invoke(who => this.safety.safetyGet(who, params)).then(record => ({ data: record })); }
  safetyHistory(params: unknown, query: unknown): ReturnType<ReturnType<typeof createResourceSafetyHttpHandlers>["safetyHistory"]>;
  @Get(HTTP.safetyHistory.path) @Header("Cache-Control", "no-store")
  safetyHistory(@Param() params: unknown, @Query() query: unknown) { return this.invoke(who => this.safety.safetyHistory(who, params, query)); }
  safetySave(body: unknown): ReturnType<ReturnType<typeof createResourceSafetyHttpHandlers>["safetySave"]>;
  @Post(HTTP.safetySave.path) @HttpCode(200)
  safetySave(@Body() body: unknown) { return this.invoke(who => this.safety.safetySave(who, body)); }
  safetyDecide(params: unknown, body: unknown): ReturnType<ReturnType<typeof createResourceSafetyHttpHandlers>["safetyDecide"]>;
  @Post(HTTP.safetyDecide.path) @HttpCode(200)
  safetyDecide(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.safety.safetyDecide(who, params, body)); }
  safetyReview(params: unknown, body: unknown): ReturnType<ReturnType<typeof createResourceSafetyHttpHandlers>["safetyReview"]>;
  @Post(HTTP.safetyReview.path) @HttpCode(200)
  safetyReview(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.safety.safetyReview(who, params, body)); }
  safetyReadiness(params: unknown, body: unknown): ReturnType<ReturnType<typeof createResourceSafetyHttpHandlers>["safetyReadiness"]>;
  @Post(HTTP.safetyReadiness.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  safetyReadiness(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.safety.safetyReadiness(who, params, body)); }
  safetyImpacts(params: unknown): ReturnType<ReturnType<typeof createResourceSafetyHttpHandlers>["safetyImpacts"]>;
  @Get(HTTP.safetyImpacts.path) @Header("Cache-Control", "no-store")
  safetyImpacts(@Param() params: unknown) { return this.invoke(who => this.safety.safetyImpacts(who, params)); }
  private get communications() { return createCommunicationHttpHandlers(this.service.communications); }
  messages(query: unknown): ReturnType<ReturnType<typeof createCommunicationHttpHandlers>["messages"]>;
  @Get(HTTP.messages.path) @Header("Cache-Control", "no-store")
  messages(@Query() query: unknown) { return this.invoke(who => this.communications.messages(who, query)); }
  messageSubscriptions(): ReturnType<ReturnType<typeof createCommunicationHttpHandlers>["messageSubscriptions"]>;
  @Get(HTTP.messageSubscriptions.path) @Header("Cache-Control", "no-store")
  messageSubscriptions() { return this.invoke(who => this.communications.messageSubscriptions(who)); }
  message(params: unknown): ReturnType<ReturnType<typeof createCommunicationHttpHandlers>["message"]>;
  @Get(HTTP.message.path) @Header("Cache-Control", "no-store")
  message(@Param() params: unknown) { return this.invoke(who => this.communications.message(who, params)); }
  messageChange(body: unknown): ReturnType<ReturnType<typeof createCommunicationHttpHandlers>["messageChange"]>;
  @Post(HTTP.messageChange.path) @HttpCode(200)
  messageChange(@Body() body: unknown) { return this.invoke(who => this.communications.messageChange(who, body)); }
  reportInbox(params: unknown): ReturnType<ReturnType<typeof createCommunicationHttpHandlers>["reportInbox"]>;
  @Get(HTTP.reportInbox.path) @Header("Cache-Control", "no-store")
  reportInbox(@Param() params: unknown) { return this.invoke(who => this.communications.reportInbox(who, params)); }
  reportRedeliveries(params: unknown, query: unknown): ReturnType<ReturnType<typeof createCommunicationHttpHandlers>["reportRedeliveries"]>;
  @Get(HTTP.reportRedeliveries.path) @Header("Cache-Control", "no-store")
  reportRedeliveries(@Param() params: unknown, @Query() query: unknown) { return this.invoke(who => this.communications.reportRedeliveries(who, params, query)); }
  reportRedeliver(params: unknown, body: unknown): ReturnType<ReturnType<typeof createCommunicationHttpHandlers>["reportRedeliver"]>;
  @Post(HTTP.reportRedeliver.path) @HttpCode(200)
  reportRedeliver(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.communications.reportRedeliver(who, params, body)); }
  messageSubscribe(body: unknown): ReturnType<ReturnType<typeof createCommunicationHttpHandlers>["messageSubscribe"]>;
  @Post(HTTP.messageSubscribe.path) @HttpCode(200)
  messageSubscribe(@Body() body: unknown) { return this.invoke(who => this.communications.messageSubscribe(who, body)); }
  supportPage(query: unknown): ReturnType<ReturnType<typeof createCommunicationHttpHandlers>["supportPage"]>;
  @Get(HTTP.supportPage.path) @Header("Cache-Control", "no-store")
  supportPage(@Query() query: unknown) { return this.invoke(who => this.communications.supportPage(who, query)); }
  supportDetail(params: unknown): ReturnType<ReturnType<typeof createCommunicationHttpHandlers>["supportDetail"]>;
  @Get(HTTP.supportDetail.path) @Header("Cache-Control", "no-store")
  supportDetail(@Param() params: unknown) { return this.invoke(who => this.communications.supportDetail(who, params)); }
  supportGovernanceReports(params: unknown, query: unknown): ReturnType<ReturnType<typeof createCommunicationHttpHandlers>["supportGovernanceReports"]>;
  @Get(HTTP.supportGovernanceReports.path) @Header("Cache-Control", "no-store")
  supportGovernanceReports(@Param() params: unknown, @Query() query: unknown) {
    return this.invoke(who => this.communications.supportGovernanceReports(who, params, query));
  }
  supportCreate(body: unknown): ReturnType<ReturnType<typeof createCommunicationHttpHandlers>["supportCreate"]>;
  @Post(HTTP.supportCreate.path) @HttpCode(200)
  supportCreate(@Body() body: unknown) { return this.invoke(who => this.communications.supportCreate(who, body)); }
  supportResponse(params: unknown, body: unknown): ReturnType<ReturnType<typeof createCommunicationHttpHandlers>["supportResponse"]>;
  @Post(HTTP.supportResponse.path) @HttpCode(200)
  supportResponse(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.communications.supportResponse(who, params, body)); }
  supportAction(params: unknown, body: unknown): ReturnType<ReturnType<typeof createCommunicationHttpHandlers>["supportAction"]>;
  @Post(HTTP.supportAction.path) @HttpCode(200)
  supportAction(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.communications.supportAction(who, params, body)); }
  supportGovernanceReview(params: unknown, body: unknown): ReturnType<ReturnType<typeof createCommunicationHttpHandlers>["supportGovernanceReview"]>;
  @Post(HTTP.supportGovernanceReview.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  supportGovernanceReview(@Param() params: unknown, @Body() body: unknown) {
    return this.invoke(who => this.communications.supportGovernanceReview(who, params, body));
  }
  supportAssign(params: unknown, body: unknown): ReturnType<ReturnType<typeof createCommunicationHttpHandlers>["supportAssign"]>;
  @Post(HTTP.supportAssign.path) @HttpCode(200)
  supportAssign(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.communications.supportAssign(who, params, body)); }
  supportAssignmentDecision(params: unknown, body: unknown): ReturnType<ReturnType<typeof createCommunicationHttpHandlers>["supportAssignmentDecision"]>;
  @Post(HTTP.supportAssignmentDecision.path) @HttpCode(200)
  supportAssignmentDecision(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.communications.supportAssignmentDecision(who, params, body)); }
  private paging(query: Record<string, unknown>) {
    const number = (value: unknown) => typeof value === "string" && /^\d+$/.test(value) ? Number(value) : value;
    return { ...query, ...(query.offset !== undefined ? { offset: number(query.offset) } : {}),
      ...(query.limit !== undefined ? { limit: number(query.limit) } : {}) };
  }
  billingCharges(params: unknown, query: Record<string, unknown>): ReturnType<MultimodalService["billing"]["charges"]>;
  @Get(HTTP.billingCharges.path) @Header("Cache-Control", "no-store")
  billingCharges(@Param() params: unknown, @Query() query: Record<string, unknown>) { return this.invoke(who => this.service.billing.charges(who,
    HTTP.billingCharges.params.parse(params).enterpriseId, this.paging(query))); }
  billingCharge(params: unknown): ReturnType<MultimodalService["billing"]["getCharge"]>;
  @Get(HTTP.billingCharge.path) @Header("Cache-Control", "no-store")
  billingCharge(@Param() params: unknown) { return this.invoke(who => { const p = HTTP.billingCharge.params.parse(params); return this.service.billing.getCharge(who, p.enterpriseId, p.recordId); }); }
  saveBillingCharge(params: unknown, body: unknown): ReturnType<MultimodalService["billing"]["saveCharge"]>;
  @Post(HTTP.saveBillingCharge.path) @HttpCode(200)
  saveBillingCharge(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.service.billing.saveCharge(who, HTTP.saveBillingCharge.params.parse(params).enterpriseId, body)); }
  changeBillingCharge(params: unknown, body: unknown): ReturnType<MultimodalService["billing"]["changeChargeState"]>;
  @Post(HTTP.changeBillingCharge.path) @HttpCode(200)
  changeBillingCharge(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => { const p = HTTP.changeBillingCharge.params.parse(params); return this.service.billing.changeChargeState(who, p.enterpriseId, p.recordId, body); }); }
  billingTaxes(params: unknown, query: Record<string, unknown>): ReturnType<MultimodalService["billing"]["taxes"]>;
  @Get(HTTP.billingTaxes.path) @Header("Cache-Control", "no-store")
  billingTaxes(@Param() params: unknown, @Query() query: Record<string, unknown>) { return this.invoke(who => this.service.billing.taxes(who,
    HTTP.billingTaxes.params.parse(params).enterpriseId, this.paging(query))); }
  billingTax(params: unknown): ReturnType<MultimodalService["billing"]["getTax"]>;
  @Get(HTTP.billingTax.path) @Header("Cache-Control", "no-store")
  billingTax(@Param() params: unknown) { return this.invoke(who => { const p = HTTP.billingTax.params.parse(params); return this.service.billing.getTax(who, p.enterpriseId, p.recordId); }); }
  saveBillingTax(params: unknown, body: unknown): ReturnType<MultimodalService["billing"]["saveTax"]>;
  @Post(HTTP.saveBillingTax.path) @HttpCode(200)
  saveBillingTax(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.service.billing.saveTax(who, HTTP.saveBillingTax.params.parse(params).enterpriseId, body)); }
  publishBillingTax(params: unknown, body: unknown): ReturnType<MultimodalService["billing"]["changeTaxState"]>;
  @Post(HTTP.publishBillingTax.path) @HttpCode(200)
  publishBillingTax(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => { const p = HTTP.publishBillingTax.params.parse(params); return this.service.billing.changeTaxState(who, p.enterpriseId, p.recordId, body); }); }
  billingRules(params: unknown, query: Record<string, unknown>): ReturnType<MultimodalService["billing"]["rules"]>;
  @Get(HTTP.billingRules.path) @Header("Cache-Control", "no-store")
  billingRules(@Param() params: unknown, @Query() query: Record<string, unknown>) { return this.invoke(who => this.service.billing.rules(who,
    HTTP.billingRules.params.parse(params).enterpriseId, this.paging(query))); }
  billingRule(params: unknown): ReturnType<MultimodalService["billing"]["getRule"]>;
  @Get(HTTP.billingRule.path) @Header("Cache-Control", "no-store")
  billingRule(@Param() params: unknown) { return this.invoke(who => { const p = HTTP.billingRule.params.parse(params); return this.service.billing.getRule(who, p.enterpriseId, p.recordId); }); }
  saveBillingRule(params: unknown, body: unknown): ReturnType<MultimodalService["billing"]["saveRule"]>;
  @Post(HTTP.saveBillingRule.path) @HttpCode(200)
  saveBillingRule(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.service.billing.saveRule(who, HTTP.saveBillingRule.params.parse(params).enterpriseId, body)); }
  publishBillingRule(params: unknown, body: unknown): ReturnType<MultimodalService["billing"]["changeRuleState"]>;
  @Post(HTTP.publishBillingRule.path) @HttpCode(200)
  publishBillingRule(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => { const p = HTTP.publishBillingRule.params.parse(params); return this.service.billing.changeRuleState(who, p.enterpriseId, p.recordId, body); }); }
  calculateBilling(params: unknown, body: unknown): ReturnType<MultimodalService["billing"]["calculate"]>;
  @Post(HTTP.calculateBilling.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  calculateBilling(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.service.billing.calculate(who, HTTP.calculateBilling.params.parse(params).enterpriseId, body)); }
  benefitRules(params: unknown, query: Record<string, unknown>): ReturnType<MultimodalService["benefits"]["rules"]>;
  @Get(HTTP.benefitRules.path) @Header("Cache-Control", "no-store")
  benefitRules(@Param() params: unknown, @Query() query: Record<string, unknown>) { return this.invoke(who => this.service.benefits.rules(who, HTTP.benefitRules.params.parse(params).enterpriseId, this.paging(query))); }
  benefitRule(params: unknown): ReturnType<MultimodalService["benefits"]["getRule"]>;
  @Get(HTTP.benefitRule.path) @Header("Cache-Control", "no-store")
  benefitRule(@Param() params: unknown) { return this.invoke(who => { const p = HTTP.benefitRule.params.parse(params); return this.service.benefits.getRule(who, p.enterpriseId, p.recordId); }); }
  saveBenefitRule(params: unknown, body: unknown): ReturnType<MultimodalService["benefits"]["saveRule"]>;
  @Post(HTTP.saveBenefitRule.path) @HttpCode(200)
  saveBenefitRule(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.service.benefits.saveRule(who, HTTP.saveBenefitRule.params.parse(params).enterpriseId, body)); }
  changeBenefitRule(params: unknown, body: unknown): ReturnType<MultimodalService["benefits"]["changeRule"]>;
  @Post(HTTP.changeBenefitRule.path) @HttpCode(200)
  changeBenefitRule(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => { const p = HTTP.changeBenefitRule.params.parse(params); return this.service.benefits.changeRule(who, p.enterpriseId, p.recordId, body); }); }
  benefitCoupons(params: unknown, query: Record<string, unknown>): ReturnType<MultimodalService["benefits"]["coupons"]>;
  @Get(HTTP.benefitCoupons.path) @Header("Cache-Control", "no-store")
  benefitCoupons(@Param() params: unknown, @Query() query: Record<string, unknown>) { return this.invoke(who => this.service.benefits.coupons(who, HTTP.benefitCoupons.params.parse(params).enterpriseId, this.paging(query))); }
  benefitReservation(params: unknown): ReturnType<MultimodalService["benefits"]["reservation"]>;
  @Get(HTTP.benefitReservation.path) @Header("Cache-Control", "no-store")
  benefitReservation(@Param() params: unknown) { return this.invoke(who => { const p = HTTP.benefitReservation.params.parse(params); return this.service.benefits.reservation(who, p.enterpriseId, p.recordId); }); }
  issueBenefitCoupon(params: unknown, body: unknown): ReturnType<MultimodalService["benefits"]["issueCoupon"]>;
  @Post(HTTP.issueBenefitCoupon.path) @HttpCode(200)
  issueBenefitCoupon(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.service.benefits.issueCoupon(who, HTTP.issueBenefitCoupon.params.parse(params).enterpriseId, body)); }
  revokeBenefitCoupon(params: unknown, body: unknown): ReturnType<MultimodalService["benefits"]["revokeCoupon"]>;
  @Post(HTTP.revokeBenefitCoupon.path) @HttpCode(200)
  revokeBenefitCoupon(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => { const p = HTTP.revokeBenefitCoupon.params.parse(params); return this.service.benefits.revokeCoupon(who, p.enterpriseId, p.recordId, body); }); }
  benefitPointsLedger(params: unknown, query: Record<string, unknown>): ReturnType<MultimodalService["benefits"]["ledger"]>;
  @Get(HTTP.benefitPointsLedger.path) @Header("Cache-Control", "no-store")
  benefitPointsLedger(@Param() params: unknown, @Query() query: Record<string, unknown>) { return this.invoke(who => this.service.benefits.ledger(who, HTTP.benefitPointsLedger.params.parse(params).enterpriseId, this.paging(query))); }
  benefitRewards(params: unknown, query: Record<string, unknown>): ReturnType<MultimodalService["benefits"]["rewards"]>;
  @Get(HTTP.benefitRewards.path) @Header("Cache-Control", "no-store")
  benefitRewards(@Param() params: unknown, @Query() query: Record<string, unknown>) { return this.invoke(who => this.service.benefits.rewards(who, HTTP.benefitRewards.params.parse(params).enterpriseId, this.paging(query))); }
  benefitRewardCandidates(params: unknown, query: Record<string, unknown>): ReturnType<MultimodalService["benefits"]["rewardCandidates"]>;
  @Get(HTTP.benefitRewardCandidates.path) @Header("Cache-Control", "no-store")
  benefitRewardCandidates(@Param() params: unknown, @Query() query: Record<string, unknown>) {
    return this.invoke(who => this.service.benefits.rewardCandidates(who, HTTP.benefitRewardCandidates.params.parse(params).enterpriseId, this.paging(query)));
  }
  awardBenefitSuggestion(params: unknown, body: unknown): ReturnType<MultimodalService["benefits"]["awardSuggestion"]>;
  @Post(HTTP.awardBenefitSuggestion.path) @HttpCode(200)
  awardBenefitSuggestion(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.service.benefits.awardSuggestion(who, HTTP.awardBenefitSuggestion.params.parse(params).enterpriseId, body)); }
  revokeBenefitReward(params: unknown, body: unknown): ReturnType<MultimodalService["benefits"]["revokeReward"]>;
  @Post(HTTP.revokeBenefitReward.path) @HttpCode(200)
  revokeBenefitReward(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => { const p = HTTP.revokeBenefitReward.params.parse(params); return this.service.benefits.revokeReward(who, p.enterpriseId, p.recordId, body); }); }
  expireBenefits(params: unknown, body: unknown): ReturnType<MultimodalService["benefits"]["expire"]>;
  @Post(HTTP.expireBenefits.path) @HttpCode(200)
  expireBenefits(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.service.benefits.expire(who, HTTP.expireBenefits.params.parse(params).enterpriseId, body)); }
  previewBenefits(params: unknown, body: unknown): ReturnType<MultimodalService["benefits"]["preview"]>;
  @Post(HTTP.previewBenefits.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  previewBenefits(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.service.benefits.preview(who, HTTP.previewBenefits.params.parse(params).enterpriseId, body)); }
  private get orders() { return createOrdersHttpHandlers(this.service.orders); }
  ordersPage(params: unknown, query: unknown): ReturnType<ReturnType<typeof createOrdersHttpHandlers>["ordersPage"]>;
  @Get(HTTP.ordersPage.path) @Header("Cache-Control", "no-store")
  ordersPage(@Param() params: unknown, @Query() query: unknown) { return this.invoke(who => this.orders.ordersPage(who, params, query)); }
  ordersGet(params: unknown): ReturnType<ReturnType<typeof createOrdersHttpHandlers>["ordersGet"]>;
  @Get(HTTP.ordersGet.path) @Header("Cache-Control", "no-store")
  ordersGet(@Param() params: unknown) { return this.invoke(who => this.orders.ordersGet(who, params)); }
  ordersQuoteCollectionChoices(params: unknown): ReturnType<ReturnType<typeof createOrdersHttpHandlers>["ordersQuoteCollectionChoices"]>;
  @Get(HTTP.ordersQuoteCollectionChoices.path) @Header("Cache-Control", "no-store")
  ordersQuoteCollectionChoices(@Param() params: unknown) { return this.invoke(who => this.orders.ordersQuoteCollectionChoices(who, params)); }
  ordersInquiry(params: unknown): ReturnType<ReturnType<typeof createOrdersHttpHandlers>["ordersInquiry"]>;
  @Get(HTTP.ordersInquiry.path) @Header("Cache-Control", "no-store")
  ordersInquiry(@Param() params: unknown) { return this.invoke(who => this.orders.ordersInquiry(who, params)); }
  ordersReceive(params: unknown, body: unknown): ReturnType<ReturnType<typeof createOrdersHttpHandlers>["ordersReceive"]>;
  @Post(HTTP.ordersReceive.path) @HttpCode(200)
  ordersReceive(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.orders.ordersReceive(who, params, body)); }
  ordersQuoteSave(params: unknown, body: unknown): ReturnType<ReturnType<typeof createOrdersHttpHandlers>["ordersQuoteSave"]>;
  @Post(HTTP.ordersQuoteSave.path) @HttpCode(200)
  ordersQuoteSave(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.orders.ordersQuoteSave(who, params, body)); }
  ordersQuoteSubmit(params: unknown, body: unknown): ReturnType<ReturnType<typeof createOrdersHttpHandlers>["ordersQuoteSubmit"]>;
  @Post(HTTP.ordersQuoteSubmit.path) @HttpCode(200)
  ordersQuoteSubmit(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.orders.ordersQuoteSubmit(who, params, body)); }
  ordersQuoteReview(params: unknown, body: unknown): ReturnType<ReturnType<typeof createOrdersHttpHandlers>["ordersQuoteReview"]>;
  @Post(HTTP.ordersQuoteReview.path) @HttpCode(200)
  ordersQuoteReview(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.orders.ordersQuoteReview(who, params, body)); }
  ordersSignature(params: unknown, body: unknown): ReturnType<ReturnType<typeof createOrdersHttpHandlers>["ordersSignature"]>;
  @Post(HTTP.ordersSignature.path) @HttpCode(200)
  ordersSignature(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.orders.ordersSignature(who, params, body)); }
  ordersDelivery(params: unknown, body: unknown): ReturnType<ReturnType<typeof createOrdersHttpHandlers>["ordersDelivery"]>;
  @Post(HTTP.ordersDelivery.path) @HttpCode(200)
  ordersDelivery(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.orders.ordersDelivery(who, params, body)); }
  ordersPool(query: unknown): ReturnType<ReturnType<typeof createOrdersHttpHandlers>["ordersPool"]>;
  @Get(HTTP.ordersPool.path) @Header("Cache-Control", "no-store")
  ordersPool(@Query() query: unknown) { return this.invoke(who => this.orders.ordersPool(who, query)); }
  ordersPoolGet(params: unknown): ReturnType<ReturnType<typeof createOrdersHttpHandlers>["ordersPoolGet"]>;
  @Get(HTTP.ordersPoolGet.path) @Header("Cache-Control", "no-store")
  ordersPoolGet(@Param() params: unknown) { return this.invoke(who => this.orders.ordersPoolGet(who, params)); }
  ordersPoolShares(params: unknown): ReturnType<ReturnType<typeof createOrdersHttpHandlers>["ordersPoolShares"]>;
  @Get(HTTP.ordersPoolShares.path) @Header("Cache-Control", "no-store")
  ordersPoolShares(@Param() params: unknown) { return this.invoke(who => this.orders.ordersPoolShares(who, params)); }
  ordersAssign(params: unknown, body: unknown): ReturnType<ReturnType<typeof createOrdersHttpHandlers>["ordersAssign"]>;
  @Post(HTTP.ordersAssign.path) @HttpCode(200)
  ordersAssign(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.orders.ordersAssign(who, params, body)); }
  customerOrdersPage(query: unknown): ReturnType<ReturnType<typeof createOrdersHttpHandlers>["customerOrdersPage"]>;
  @Get(HTTP.customerOrdersPage.path) @Header("Cache-Control", "no-store")
  customerOrdersPage(@Query() query: unknown) { return this.invoke(who => this.orders.customerOrdersPage(who, query)); }
  customerOrdersGet(params: unknown): ReturnType<ReturnType<typeof createOrdersHttpHandlers>["customerOrdersGet"]>;
  @Get(HTTP.customerOrdersGet.path) @Header("Cache-Control", "no-store")
  customerOrdersGet(@Param() params: unknown) { return this.invoke(who => this.orders.customerOrdersGet(who, params)); }
  customerOrderTransportProgress(params: unknown, query: unknown): ReturnType<typeof readCustomerTransportProgressHttp>;
  @Get(HTTP.customerOrderTransportProgress.path) @Header("Cache-Control", "no-store")
  customerOrderTransportProgress(@Param() params: unknown, @Query() query: unknown) {
    return this.invoke(who => readCustomerTransportProgressHttp(this.service.customerOrderTransport, who, params, query));
  }
  customerProjectTransportProgress(params: unknown, query: unknown): ReturnType<typeof readCustomerProjectTransportProgressHttp>;
  @Get(HTTP.customerProjectTransportProgress.path) @Header("Cache-Control", "no-store")
  customerProjectTransportProgress(@Param() params: unknown, @Query() query: unknown) {
    return this.invoke(who => readCustomerProjectTransportProgressHttp(this.service.customerProjectTransport, who, params, query));
  }
  customerDemandSave(body: unknown): ReturnType<ReturnType<typeof createOrdersHttpHandlers>["customerDemandSave"]>;
  @Post(HTTP.customerDemandSave.path) @HttpCode(200)
  customerDemandSave(@Body() body: unknown) { return this.invoke(who => this.orders.customerDemandSave(who, body)); }
  customerDemandSubmit(params: unknown, body: unknown): ReturnType<ReturnType<typeof createOrdersHttpHandlers>["customerDemandSubmit"]>;
  @Post(HTTP.customerDemandSubmit.path) @HttpCode(200)
  customerDemandSubmit(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.orders.customerDemandSubmit(who, params, body)); }
  customerDemandWithdraw(params: unknown, body: unknown): ReturnType<ReturnType<typeof createOrdersHttpHandlers>["customerDemandWithdraw"]>;
  @Post(HTTP.customerDemandWithdraw.path) @HttpCode(200)
  customerDemandWithdraw(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.orders.customerDemandWithdraw(who, params, body)); }
  customerDemandShares(params: unknown): ReturnType<ReturnType<typeof createOrdersHttpHandlers>["customerDemandShares"]>;
  @Get(HTTP.customerDemandShares.path) @Header("Cache-Control", "no-store")
  customerDemandShares(@Param() params: unknown) { return this.invoke(who => this.orders.customerDemandShares(who, params)); }
  customerDemandSplit(params: unknown, body: unknown): ReturnType<ReturnType<typeof createOrdersHttpHandlers>["customerDemandSplit"]>;
  @Post(HTTP.customerDemandSplit.path) @HttpCode(200)
  customerDemandSplit(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.orders.customerDemandSplit(who, params, body)); }
  customerDemandRepeat(params: unknown): ReturnType<ReturnType<typeof createOrdersHttpHandlers>["customerDemandRepeat"]>;
  @Get(HTTP.customerDemandRepeat.path) @Header("Cache-Control", "no-store")
  customerDemandRepeat(@Param() params: unknown) { return this.invoke(who => this.orders.customerDemandRepeat(who, params)); }
  customerQuoteAccept(params: unknown, body: unknown): ReturnType<ReturnType<typeof createOrdersHttpHandlers>["customerQuoteAccept"]>;
  @Post(HTTP.customerQuoteAccept.path) @HttpCode(200)
  customerQuoteAccept(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.orders.customerQuoteAccept(who, params, body)); }
  customerOrderSignature(params: unknown, body: unknown): ReturnType<ReturnType<typeof createOrdersHttpHandlers>["customerOrderSignature"]>;
  @Post(HTTP.customerOrderSignature.path) @HttpCode(200)
  customerOrderSignature(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.orders.customerOrderSignature(who, params, body)); }
  customerServiceConfirm(params: unknown, body: unknown): ReturnType<ReturnType<typeof createOrdersHttpHandlers>["customerServiceConfirm"]>;
  @Post(HTTP.customerServiceConfirm.path) @HttpCode(200)
  customerServiceConfirm(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.orders.customerServiceConfirm(who, params, body)); }
  customerTemplateSave(body: unknown): ReturnType<ReturnType<typeof createOrdersHttpHandlers>["customerTemplateSave"]>;
  @Post(HTTP.customerTemplateSave.path) @HttpCode(200)
  customerTemplateSave(@Body() body: unknown) { return this.invoke(who => this.orders.customerTemplateSave(who, body)); }
  customerTemplateDecide(params: unknown, body: unknown): ReturnType<ReturnType<typeof createOrdersHttpHandlers>["customerTemplateDecide"]>;
  @Post(HTTP.customerTemplateDecide.path) @HttpCode(200)
  customerTemplateDecide(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.orders.customerTemplateDecide(who, params, body)); }
  customerTemplateGenerate(params: unknown, body: unknown): ReturnType<ReturnType<typeof createOrdersHttpHandlers>["customerTemplateGenerate"]>;
  @Post(HTTP.customerTemplateGenerate.path) @HttpCode(200)
  customerTemplateGenerate(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.orders.customerTemplateGenerate(who, params, body)); }
  customerOrderReceipt(params: unknown): ReturnType<MultimodalService["customerOrderReceipt"]>;
  @Get(HTTP.customerOrderReceipt.path) @Header("Cache-Control", "no-store")
  customerOrderReceipt(@Param() params: unknown) { return this.invoke(who => this.service.customerOrderReceipt(who, HTTP.customerOrderReceipt.params.parse(params).operationId)); }
  customerProject(params: unknown): ReturnType<ReturnType<typeof createOrdersHttpHandlers>["customerProject"]>;
  @Get(HTTP.customerProject.path) @Header("Cache-Control", "no-store")
  customerProject(@Param() params: unknown) { return this.invoke(who => this.orders.customerProject(who, params)); }
  customerProjectRoutes(params: unknown, query: unknown): ReturnType<ReturnType<typeof createOrdersHttpHandlers>["customerProjectRoutes"]>;
  @Get(HTTP.customerProjectRoutes.path) @Header("Cache-Control", "no-store")
  customerProjectRoutes(@Param() params: unknown, @Query() query: unknown) { return this.invoke(who => this.orders.customerProjectRoutes(who, params, query)); }
  customerProjectPrepare(params: unknown, query: unknown): ReturnType<ReturnType<typeof createOrdersHttpHandlers>["customerProjectPrepare"]>;
  @Get(HTTP.customerProjectPrepare.path) @Header("Cache-Control", "no-store")
  customerProjectPrepare(@Param() params: unknown, @Query() query: unknown) { return this.invoke(who => this.orders.customerProjectPrepare(who, params, query)); }
  customerProjectConfigure(body: unknown): ReturnType<ReturnType<typeof createOrdersHttpHandlers>["customerProjectConfigure"]>;
  @Post(HTTP.customerProjectConfigure.path) @HttpCode(200)
  customerProjectConfigure(@Body() body: unknown) { return this.invoke(who => this.orders.customerProjectConfigure(who, body)); }
  customerProjectCoordinator(body: unknown): ReturnType<ReturnType<typeof createOrdersHttpHandlers>["customerProjectCoordinator"]>;
  @Post(HTTP.customerProjectCoordinator.path) @HttpCode(200)
  customerProjectCoordinator(@Body() body: unknown) { return this.invoke(who => this.orders.customerProjectCoordinator(who, body)); }
  ordersProjectCoordinationGet(params: unknown): ReturnType<ReturnType<typeof createOrdersHttpHandlers>["ordersProjectCoordinationGet"]>;
  @Get(HTTP.ordersProjectCoordinationGet.path) @Header("Cache-Control", "no-store")
  ordersProjectCoordinationGet(@Param() params: unknown) { return this.invoke(who => this.orders.ordersProjectCoordinationGet(who, params)); }
  ordersProjectCoordinationRespond(params: unknown, body: unknown): ReturnType<ReturnType<typeof createOrdersHttpHandlers>["ordersProjectCoordinationRespond"]>;
  @Post(HTTP.ordersProjectCoordinationRespond.path) @HttpCode(200)
  ordersProjectCoordinationRespond(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.orders.ordersProjectCoordinationRespond(who, params, body)); }
  ordersProjectCoordinationReceipt(params: unknown): ReturnType<ReturnType<typeof createOrdersHttpHandlers>["ordersProjectCoordinationReceipt"]>;
  @Get(HTTP.ordersProjectCoordinationReceipt.path) @Header("Cache-Control", "no-store")
  ordersProjectCoordinationReceipt(@Param() params: unknown) { return this.invoke(who => this.orders.ordersProjectCoordinationReceipt(who, params)); }
  ordersTrunkFormationChoices(params: unknown): ReturnType<ReturnType<typeof createOrdersHttpHandlers>["ordersTrunkFormationChoices"]>;
  @Get(HTTP.ordersTrunkFormationChoices.path) @Header("Cache-Control", "no-store")
  ordersTrunkFormationChoices(@Param() params: unknown) { return this.invoke(who => this.orders.ordersTrunkFormationChoices(who, params)); }
  ordersTrunkFormationPreview(params: unknown): ReturnType<ReturnType<typeof createOrdersHttpHandlers>["ordersTrunkFormationPreview"]>;
  @Get(HTTP.ordersTrunkFormationPreview.path) @Header("Cache-Control", "no-store")
  ordersTrunkFormationPreview(@Param() params: unknown) { return this.invoke(who => this.orders.ordersTrunkFormationPreview(who, params)); }
  ordersTrunkFormation(params: unknown, body: unknown): ReturnType<ReturnType<typeof createOrdersHttpHandlers>["ordersTrunkFormation"]>;
  @Post(HTTP.ordersTrunkFormation.path) @HttpCode(200)
  ordersTrunkFormation(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.orders.ordersTrunkFormation(who, params, body)); }
  waybillsDirectTask(params: unknown, query: unknown): ReturnType<ReturnType<typeof createWaybillsHttpHandlers>["waybillsDirectTask"]>;
  @Get(HTTP.waybillsDirectTask.path) @Header("Cache-Control", "no-store")
  waybillsDirectTask(@Param() params: unknown, @Query() query: unknown) { return this.invoke(who => createWaybillsHttpHandlers(this.service.waybills).waybillsDirectTask(who, params, query)); }
  projectHandoverPreparation(params: unknown, query: unknown): ReturnType<typeof readProjectHandoverPreparation>;
  @Get(HTTP.projectHandoverPreparation.path) @Header("Cache-Control", "no-store")
  projectHandoverPreparation(@Param() params: unknown, @Query() query: unknown) { return this.invoke(who => readProjectHandoverPreparation(this.service.handovers, who, params, query)); }
  stationTaskPositions(params: unknown, query: unknown): ReturnType<typeof readStationTaskPositions>;
  @Get(HTTP.stationTaskPositions.path) @Header("Cache-Control", "no-store")
  stationTaskPositions(@Param() params: unknown, @Query() query: unknown) { return this.invoke(who => readStationTaskPositions(this.service.handovers, who, params, query)); }
  handoversProjectReceiving(params: unknown, query: unknown): ReturnType<ReturnType<typeof createHandoversHttpHandlers>["handoversProjectReceiving"]>;
  @Get(HTTP.handoversProjectReceiving.path) @Header("Cache-Control", "no-store")
  handoversProjectReceiving(@Param() params: unknown, @Query() query: unknown) { return this.invoke(who => this.handovers.handoversProjectReceiving(who, params, query)); }
  projectPlansPage(params: unknown, query: unknown): ReturnType<ReturnType<typeof createProjectPlansHttpHandlers>["projectPlansPage"]>;
  @Get(HTTP.projectPlansPage.path) @Header("Cache-Control", "no-store")
  projectPlansPage(@Param() params: unknown, @Query() query: unknown) { return this.invoke(who => createProjectPlansHttpHandlers(this.service.transportPlans.projects).projectPlansPage(who, params, query)); }
  projectPlansOverview(params: unknown): ReturnType<ReturnType<typeof createProjectPlansHttpHandlers>["projectPlansOverview"]>;
  @Get(HTTP.projectPlansOverview.path) @Header("Cache-Control", "no-store")
  projectPlansOverview(@Param() params: unknown) { return this.invoke(who => createProjectPlansHttpHandlers(this.service.transportPlans.projects).projectPlansOverview(who, params)); }
  projectPlansGet(params: unknown): ReturnType<ReturnType<typeof createProjectPlansHttpHandlers>["projectPlansGet"]>;
  @Get(HTTP.projectPlansGet.path) @Header("Cache-Control", "no-store")
  projectPlansGet(@Param() params: unknown) { return this.invoke(who => createProjectPlansHttpHandlers(this.service.transportPlans.projects).projectPlansGet(who, params)); }
  projectPlansLedger(params: unknown): ReturnType<ReturnType<typeof createProjectPlansHttpHandlers>["projectPlansLedger"]>;
  @Get(HTTP.projectPlansLedger.path) @Header("Cache-Control", "no-store")
  projectPlansLedger(@Param() params: unknown) { return this.invoke(who => createProjectPlansHttpHandlers(this.service.transportPlans.projects).projectPlansLedger(who, params)); }
  projectPlansPrepare(params: unknown): ReturnType<ReturnType<typeof createProjectPlansHttpHandlers>["projectPlansPrepare"]>;
  @Get(HTTP.projectPlansPrepare.path) @Header("Cache-Control", "no-store")
  projectPlansPrepare(@Param() params: unknown) { return this.invoke(who => createProjectPlansHttpHandlers(this.service.transportPlans.projects).projectPlansPrepare(who, params)); }
  projectPlansSave(params: unknown, body: unknown): ReturnType<ReturnType<typeof createProjectPlansHttpHandlers>["projectPlansSave"]>;
  @Post(HTTP.projectPlansSave.path) @HttpCode(200)
  projectPlansSave(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => createProjectPlansHttpHandlers(this.service.transportPlans.projects).projectPlansSave(who, params, body)); }
  projectPlansConfirm(params: unknown, body: unknown): ReturnType<ReturnType<typeof createProjectPlansHttpHandlers>["projectPlansConfirm"]>;
  @Post(HTTP.projectPlansConfirm.path) @HttpCode(200)
  projectPlansConfirm(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => createProjectPlansHttpHandlers(this.service.transportPlans.projects).projectPlansConfirm(who, params, body)); }
  projectPlansReceive(params: unknown, body: unknown): ReturnType<ReturnType<typeof createProjectPlansHttpHandlers>["projectPlansReceive"]>;
  @Post(HTTP.projectPlansReceive.path) @HttpCode(200)
  projectPlansReceive(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => createProjectPlansHttpHandlers(this.service.transportPlans.projects).projectPlansReceive(who, params, body)); }
  projectPlansReserve(params: unknown, body: unknown): ReturnType<ReturnType<typeof createProjectPlansHttpHandlers>["projectPlansReserve"]>;
  @Post(HTTP.projectPlansReserve.path) @HttpCode(200)
  projectPlansReserve(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => createProjectPlansHttpHandlers(this.service.transportPlans.projects).projectPlansReserve(who, params, body)); }
  projectPlansRelease(params: unknown, body: unknown): ReturnType<ReturnType<typeof createProjectPlansHttpHandlers>["projectPlansRelease"]>;
  @Post(HTTP.projectPlansRelease.path) @HttpCode(200)
  projectPlansRelease(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => createProjectPlansHttpHandlers(this.service.transportPlans.projects).projectPlansRelease(who, params, body)); }
  private get plans() { return createTransportPlansHttpHandlers(this.service.transportPlans); }
  plansPage(params: unknown, query: unknown): ReturnType<ReturnType<typeof createTransportPlansHttpHandlers>["plansPage"]>;
  @Get(HTTP.plansPage.path) @Header("Cache-Control", "no-store")
  plansPage(@Param() params: unknown, @Query() query: unknown) { return this.invoke(who => this.plans.plansPage(who, params, query)); }
  plansGet(params: unknown): ReturnType<ReturnType<typeof createTransportPlansHttpHandlers>["plansGet"]>;
  @Get(HTTP.plansGet.path) @Header("Cache-Control", "no-store")
  plansGet(@Param() params: unknown) { return this.invoke(who => this.plans.plansGet(who, params)); }
  plansLedger(params: unknown): ReturnType<ReturnType<typeof createTransportPlansHttpHandlers>["plansLedger"]>;
  @Get(HTTP.plansLedger.path) @Header("Cache-Control", "no-store")
  plansLedger(@Param() params: unknown) { return this.invoke(who => this.plans.plansLedger(who, params)); }
  plansSave(params: unknown, body: unknown): ReturnType<ReturnType<typeof createTransportPlansHttpHandlers>["plansSave"]>;
  @Post(HTTP.plansSave.path) @HttpCode(200)
  plansSave(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.plans.plansSave(who, params, body)); }
  plansConfirm(params: unknown, body: unknown): ReturnType<ReturnType<typeof createTransportPlansHttpHandlers>["plansConfirm"]>;
  @Post(HTTP.plansConfirm.path) @HttpCode(200)
  plansConfirm(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.plans.plansConfirm(who, params, body)); }
  plansReceive(params: unknown, body: unknown): ReturnType<ReturnType<typeof createTransportPlansHttpHandlers>["plansReceive"]>;
  @Post(HTTP.plansReceive.path) @HttpCode(200)
  plansReceive(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.plans.plansReceive(who, params, body)); }
  plansRestructure(params: unknown, body: unknown): ReturnType<ReturnType<typeof createTransportPlansHttpHandlers>["plansRestructure"]>;
  @Post(HTTP.plansRestructure.path) @HttpCode(200)
  plansRestructure(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.plans.plansRestructure(who, params, body)); }
  plansReserve(params: unknown, body: unknown): ReturnType<ReturnType<typeof createTransportPlansHttpHandlers>["plansReserve"]>;
  @Post(HTTP.plansReserve.path) @HttpCode(200)
  plansReserve(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.plans.plansReserve(who, params, body)); }
  plansRelease(params: unknown, body: unknown): ReturnType<ReturnType<typeof createTransportPlansHttpHandlers>["plansRelease"]>;
  @Post(HTTP.plansRelease.path) @HttpCode(200)
  plansRelease(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.plans.plansRelease(who, params, body)); }
  plansFreeze(params: unknown, body: unknown): ReturnType<ReturnType<typeof createTransportPlansHttpHandlers>["plansFreeze"]>;
  @Post(HTTP.plansFreeze.path) @HttpCode(200)
  plansFreeze(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.plans.plansFreeze(who, params, body)); }
  plansThaw(params: unknown, body: unknown): ReturnType<ReturnType<typeof createTransportPlansHttpHandlers>["plansThaw"]>;
  @Post(HTTP.plansThaw.path) @HttpCode(200)
  plansThaw(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.plans.plansThaw(who, params, body)); }
  commissionsSave(params: unknown, body: unknown): ReturnType<ReturnType<typeof createTransportPlansHttpHandlers>["commissionsSave"]>;
  @Post(HTTP.commissionsSave.path) @HttpCode(200)
  commissionsSave(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.plans.commissionsSave(who, params, body)); }
  commissionsIssue(params: unknown, body: unknown): ReturnType<ReturnType<typeof createTransportPlansHttpHandlers>["commissionsIssue"]>;
  @Post(HTTP.commissionsIssue.path) @HttpCode(200)
  commissionsIssue(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.plans.commissionsIssue(who, params, body)); }
  commissionsCancel(params: unknown, body: unknown): ReturnType<ReturnType<typeof createTransportPlansHttpHandlers>["commissionsCancel"]>;
  @Post(HTTP.commissionsCancel.path) @HttpCode(200)
  commissionsCancel(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.plans.commissionsCancel(who, params, body)); }
  commissionsExternal(params: unknown, body: unknown): ReturnType<ReturnType<typeof createTransportPlansHttpHandlers>["commissionsExternal"]>;
  @Post(HTTP.commissionsExternal.path) @HttpCode(200)
  commissionsExternal(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.plans.commissionsExternal(who, params, body)); }
  commissionsReceived(params: unknown, query: unknown): ReturnType<ReturnType<typeof createTransportPlansHttpHandlers>["commissionsReceived"]>;
  @Get(HTTP.commissionsReceived.path) @Header("Cache-Control", "no-store")
  commissionsReceived(@Param() params: unknown, @Query() query: unknown) { return this.invoke(who => this.plans.commissionsReceived(who, params, query)); }
  commissionsReceivedGet(params: unknown): ReturnType<ReturnType<typeof createTransportPlansHttpHandlers>["commissionsReceivedGet"]>;
  @Get(HTTP.commissionsReceivedGet.path) @Header("Cache-Control", "no-store")
  commissionsReceivedGet(@Param() params: unknown) { return this.invoke(who => this.plans.commissionsReceivedGet(who, params)); }
  commissionsRespond(params: unknown, body: unknown): ReturnType<ReturnType<typeof createTransportPlansHttpHandlers>["commissionsRespond"]>;
  @Post(HTTP.commissionsRespond.path) @HttpCode(200)
  commissionsRespond(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.plans.commissionsRespond(who, params, body)); }
  plansDocument(params: unknown, body: unknown): ReturnType<ReturnType<typeof createTransportPlansHttpHandlers>["plansDocument"]>;
  @Post(HTTP.plansDocument.path) @HttpCode(200)
  plansDocument(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.plans.plansDocument(who, params, body)); }
  waybillsPage(params: unknown, query: Record<string, unknown>): ReturnType<ReturnType<typeof createWaybillsHttpHandlers>["waybillsPage"]>;
  @Get(HTTP.waybillsPage.path) @Header("Cache-Control", "no-store")
  waybillsPage(@Param() params: unknown, @Query() query: Record<string, unknown>) { return this.invoke(who => createWaybillsHttpHandlers(this.service.waybills).waybillsPage(who, params, query)); }
  waybillsGet(params: unknown, query: unknown): ReturnType<ReturnType<typeof createWaybillsHttpHandlers>["waybillsGet"]>;
  @Get(HTTP.waybillsGet.path) @Header("Cache-Control", "no-store")
  waybillsGet(@Param() params: unknown, @Query() query: unknown) { return this.invoke(who => createWaybillsHttpHandlers(this.service.waybills).waybillsGet(who, params, query)); }
  waybillsTasks(params: unknown, query: Record<string, unknown>): ReturnType<ReturnType<typeof createWaybillsHttpHandlers>["waybillsTasks"]>;
  @Get(HTTP.waybillsTasks.path) @Header("Cache-Control", "no-store")
  waybillsTasks(@Param() params: unknown, @Query() query: Record<string, unknown>) { return this.invoke(who => createWaybillsHttpHandlers(this.service.waybills).waybillsTasks(who, params, query)); }
  waybillsTask(params: unknown): ReturnType<ReturnType<typeof createWaybillsHttpHandlers>["waybillsTask"]>;
  @Get(HTTP.waybillsTask.path) @Header("Cache-Control", "no-store")
  waybillsTask(@Param() params: unknown) { return this.invoke(who => createWaybillsHttpHandlers(this.service.waybills).waybillsTask(who, params)); }
  waybillsCargo(params: unknown): ReturnType<ReturnType<typeof createWaybillsHttpHandlers>["waybillsCargo"]>;
  @Get(HTTP.waybillsCargo.path) @Header("Cache-Control", "no-store")
  waybillsCargo(@Param() params: unknown) { return this.invoke(who => createWaybillsHttpHandlers(this.service.waybills).waybillsCargo(who, params)); }
  waybillsDocuments(params: unknown): ReturnType<ReturnType<typeof createWaybillsHttpHandlers>["waybillsDocuments"]>;
  @Get(HTTP.waybillsDocuments.path) @Header("Cache-Control", "no-store")
  waybillsDocuments(@Param() params: unknown) { return this.invoke(who => createWaybillsHttpHandlers(this.service.waybills).waybillsDocuments(who, params)); }
  tripsCapacities(params: unknown): ReturnType<ReturnType<typeof createWaybillsHttpHandlers>["tripsCapacities"]>;
  @Get(HTTP.tripsCapacities.path) @Header("Cache-Control", "no-store")
  tripsCapacities(@Param() params: unknown) { return this.invoke(who => createWaybillsHttpHandlers(this.service.waybills).tripsCapacities(who, params)); }
  waybillsSave(params: unknown, body: unknown): ReturnType<ReturnType<typeof createWaybillsHttpHandlers>["waybillsSave"]>;
  @Post(HTTP.waybillsSave.path) @HttpCode(200)
  waybillsSave(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => createWaybillsHttpHandlers(this.service.waybills).waybillsSave(who, params, body)); }
  waybillsAssign(params: unknown, body: unknown): ReturnType<ReturnType<typeof createWaybillsHttpHandlers>["waybillsAssign"]>;
  @Post(HTTP.waybillsAssign.path) @HttpCode(200)
  waybillsAssign(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => createWaybillsHttpHandlers(this.service.waybills).waybillsAssign(who, params, body)); }
  waybillsLoad(params: unknown, body: unknown): ReturnType<ReturnType<typeof createWaybillsHttpHandlers>["waybillsLoad"]>;
  @Post(HTTP.waybillsLoad.path) @HttpCode(200)
  waybillsLoad(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => createWaybillsHttpHandlers(this.service.waybills).waybillsLoad(who, params, body)); }
  waybillsUnload(params: unknown, body: unknown): ReturnType<ReturnType<typeof createWaybillsHttpHandlers>["waybillsUnload"]>;
  @Post(HTTP.waybillsUnload.path) @HttpCode(200)
  waybillsUnload(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => createWaybillsHttpHandlers(this.service.waybills).waybillsUnload(who, params, body)); }
  waybillsCancel(params: unknown, body: unknown): ReturnType<ReturnType<typeof createWaybillsHttpHandlers>["waybillsCancel"]>;
  @Post(HTTP.waybillsCancel.path) @HttpCode(200)
  waybillsCancel(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => createWaybillsHttpHandlers(this.service.waybills).waybillsCancel(who, params, body)); }
  waybillsDelete(params: unknown, body: unknown): ReturnType<ReturnType<typeof createWaybillsHttpHandlers>["waybillsDelete"]>;
  @Post(HTTP.waybillsDelete.path) @HttpCode(200)
  waybillsDelete(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => createWaybillsHttpHandlers(this.service.waybills).waybillsDelete(who, params, body)); }
  tripsSave(params: unknown, body: unknown): ReturnType<ReturnType<typeof createWaybillsHttpHandlers>["tripsSave"]>;
  @Post(HTTP.tripsSave.path) @HttpCode(200)
  tripsSave(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => createWaybillsHttpHandlers(this.service.waybills).tripsSave(who, params, body)); }
  tripsSchedule(params: unknown, body: unknown): ReturnType<ReturnType<typeof createWaybillsHttpHandlers>["tripsSchedule"]>;
  @Post(HTTP.tripsSchedule.path) @HttpCode(200)
  tripsSchedule(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => createWaybillsHttpHandlers(this.service.waybills).tripsSchedule(who, params, body)); }
  tripsDepart(params: unknown, body: unknown): ReturnType<ReturnType<typeof createWaybillsHttpHandlers>["tripsDepart"]>;
  @Post(HTTP.tripsDepart.path) @HttpCode(200)
  tripsDepart(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => createWaybillsHttpHandlers(this.service.waybills).tripsDepart(who, params, body)); }
  tripsArrive(params: unknown, body: unknown): ReturnType<ReturnType<typeof createWaybillsHttpHandlers>["tripsArrive"]>;
  @Post(HTTP.tripsArrive.path) @HttpCode(200)
  tripsArrive(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => createWaybillsHttpHandlers(this.service.waybills).tripsArrive(who, params, body)); }
  tripsFinish(params: unknown, body: unknown): ReturnType<ReturnType<typeof createWaybillsHttpHandlers>["tripsFinish"]>;
  @Post(HTTP.tripsFinish.path) @HttpCode(200)
  tripsFinish(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => createWaybillsHttpHandlers(this.service.waybills).tripsFinish(who, params, body)); }
  tripsCancel(params: unknown, body: unknown): ReturnType<ReturnType<typeof createWaybillsHttpHandlers>["tripsCancel"]>;
  @Post(HTTP.tripsCancel.path) @HttpCode(200)
  tripsCancel(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => createWaybillsHttpHandlers(this.service.waybills).tripsCancel(who, params, body)); }
  carrierDocumentsRegister(params: unknown, body: unknown): ReturnType<ReturnType<typeof createWaybillsHttpHandlers>["carrierDocumentsRegister"]>;
  @Post(HTTP.carrierDocumentsRegister.path) @HttpCode(200)
  carrierDocumentsRegister(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => createWaybillsHttpHandlers(this.service.waybills).carrierDocumentsRegister(who, params, body)); }
  customerBookingPreview(params: unknown, query: Record<string, unknown>): ReturnType<ReturnType<typeof createBookingsHttpHandlers>["customerBookingPreview"]>;
  @Get(HTTP.customerBookingPreview.path) @Header("Cache-Control", "no-store")
  customerBookingPreview(@Param() params: unknown, @Query() query: Record<string, unknown>) { return this.invoke(who => createBookingsHttpHandlers(this.service.waybills).customerBookingPreview(who, params, query)); }
  customerBookingsPage(query: Record<string, unknown>): ReturnType<ReturnType<typeof createBookingsHttpHandlers>["customerBookingsPage"]>;
  @Get(HTTP.customerBookingsPage.path) @Header("Cache-Control", "no-store")
  customerBookingsPage(@Query() query: Record<string, unknown>) { return this.invoke(who => createBookingsHttpHandlers(this.service.waybills).customerBookingsPage(who, query)); }
  customerBookingGet(params: unknown): ReturnType<ReturnType<typeof createBookingsHttpHandlers>["customerBookingGet"]>;
  @Get(HTTP.customerBookingGet.path) @Header("Cache-Control", "no-store")
  customerBookingGet(@Param() params: unknown) { return this.invoke(who => createBookingsHttpHandlers(this.service.waybills).customerBookingGet(who, params)); }
  customerBookingRequest(body: unknown): ReturnType<ReturnType<typeof createBookingsHttpHandlers>["customerBookingRequest"]>;
  @Post(HTTP.customerBookingRequest.path) @HttpCode(200)
  customerBookingRequest(@Body() body: unknown) { return this.invoke(who => createBookingsHttpHandlers(this.service.waybills).customerBookingRequest(who, body)); }
  customerBookingRespond(params: unknown, body: unknown): ReturnType<ReturnType<typeof createBookingsHttpHandlers>["customerBookingRespond"]>;
  @Post(HTTP.customerBookingRespond.path) @HttpCode(200)
  customerBookingRespond(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => createBookingsHttpHandlers(this.service.waybills).customerBookingRespond(who, params, body)); }
  customerBookingCancel(params: unknown, body: unknown): ReturnType<ReturnType<typeof createBookingsHttpHandlers>["customerBookingCancel"]>;
  @Post(HTTP.customerBookingCancel.path) @HttpCode(200)
  customerBookingCancel(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => createBookingsHttpHandlers(this.service.waybills).customerBookingCancel(who, params, body)); }
  customerBookingReceipt(params: unknown): ReturnType<ReturnType<typeof createBookingsHttpHandlers>["customerBookingReceipt"]>;
  @Get(HTTP.customerBookingReceipt.path) @Header("Cache-Control", "no-store")
  customerBookingReceipt(@Param() params: unknown) { return this.invoke(who => createBookingsHttpHandlers(this.service.waybills).customerBookingReceipt(who, params)); }
  bookingOffer(params: unknown, body: unknown): ReturnType<ReturnType<typeof createBookingsHttpHandlers>["bookingOffer"]>;
  @Post(HTTP.bookingOffer.path) @HttpCode(200)
  bookingOffer(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => createBookingsHttpHandlers(this.service.waybills).bookingOffer(who, params, body)); }
  bookingExternal(params: unknown, body: unknown): ReturnType<ReturnType<typeof createBookingsHttpHandlers>["bookingExternal"]>;
  @Post(HTTP.bookingExternal.path) @HttpCode(200)
  bookingExternal(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => createBookingsHttpHandlers(this.service.waybills).bookingExternal(who, params, body)); }
  bookingCancel(params: unknown, body: unknown): ReturnType<ReturnType<typeof createBookingsHttpHandlers>["bookingCancel"]>;
  @Post(HTTP.bookingCancel.path) @HttpCode(200)
  bookingCancel(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => createBookingsHttpHandlers(this.service.waybills).bookingCancel(who, params, body)); }
  bookingReject(params: unknown, body: unknown): ReturnType<ReturnType<typeof createBookingsHttpHandlers>["bookingReject"]>;
  @Post(HTTP.bookingReject.path) @HttpCode(200)
  bookingReject(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => createBookingsHttpHandlers(this.service.waybills).bookingReject(who, params, body)); }
  settlementReconciliationDrafts(params: unknown, query: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Get(HTTP.settlementReconciliationDrafts.path) @Header("Cache-Control", "no-store")
  settlementReconciliationDrafts(@Param() params: unknown, @Query() query: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "settlementReconciliationDrafts", who, params, undefined, query)); }
  settlementReconciliationDraft(params: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Get(HTTP.settlementReconciliationDraft.path) @Header("Cache-Control", "no-store")
  settlementReconciliationDraft(@Param() params: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "settlementReconciliationDraft", who, params, undefined, undefined)); }
  saveSettlementReconciliationDraft(params: unknown, body: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Post(HTTP.saveSettlementReconciliationDraft.path) @HttpCode(200)
  saveSettlementReconciliationDraft(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "saveSettlementReconciliationDraft", who, params, body, undefined)); }
  settlementCharges(params: unknown, query: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Get(HTTP.settlementCharges.path) @Header("Cache-Control", "no-store")
  settlementCharges(@Param() params: unknown, @Query() query: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "settlementCharges", who, params, undefined, query)); }
  settlementCharge(params: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Get(HTTP.settlementCharge.path) @Header("Cache-Control", "no-store")
  settlementCharge(@Param() params: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "settlementCharge", who, params, undefined, undefined)); }
  prepareSettlementCharge(params: unknown, body: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Post(HTTP.prepareSettlementCharge.path) @HttpCode(200)
  prepareSettlementCharge(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "prepareSettlementCharge", who, params, body, undefined)); }
  refreshSettlementCharge(params: unknown, body: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Post(HTTP.refreshSettlementCharge.path) @HttpCode(200)
  refreshSettlementCharge(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "refreshSettlementCharge", who, params, body, undefined)); }
  decideSettlementCharge(params: unknown, body: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Post(HTTP.decideSettlementCharge.path) @HttpCode(200)
  decideSettlementCharge(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "decideSettlementCharge", who, params, body, undefined)); }
  adjustSettlementCharge(params: unknown, body: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Post(HTTP.adjustSettlementCharge.path) @HttpCode(200)
  adjustSettlementCharge(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "adjustSettlementCharge", who, params, body, undefined)); }
  settlementDeductibleTax(params: unknown, body: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Post(HTTP.settlementDeductibleTax.path) @HttpCode(200)
  settlementDeductibleTax(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "settlementDeductibleTax", who, params, body, undefined)); }
  recognizeSettlementRevenue(params: unknown, body: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Post(HTTP.recognizeSettlementRevenue.path) @HttpCode(200)
  recognizeSettlementRevenue(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "recognizeSettlementRevenue", who, params, body, undefined)); }
  reverseSettlementRevenue(params: unknown, body: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Post(HTTP.reverseSettlementRevenue.path) @HttpCode(200)
  reverseSettlementRevenue(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "reverseSettlementRevenue", who, params, body, undefined)); }
  settlementMovements(params: unknown, query: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Get(HTTP.settlementMovements.path) @Header("Cache-Control", "no-store")
  settlementMovements(@Param() params: unknown, @Query() query: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "settlementMovements", who, params, undefined, query)); }
  settlementMovement(params: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Get(HTTP.settlementMovement.path) @Header("Cache-Control", "no-store")
  settlementMovement(@Param() params: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "settlementMovement", who, params, undefined, undefined)); }
  saveSettlementMovement(params: unknown, body: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Post(HTTP.saveSettlementMovement.path) @HttpCode(200)
  saveSettlementMovement(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "saveSettlementMovement", who, params, body, undefined)); }
  verifySettlementMovement(params: unknown, body: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Post(HTTP.verifySettlementMovement.path) @HttpCode(200)
  verifySettlementMovement(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "verifySettlementMovement", who, params, body, undefined)); }
  allocateSettlementMoney(params: unknown, body: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Post(HTTP.allocateSettlementMoney.path) @HttpCode(200)
  allocateSettlementMoney(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "allocateSettlementMoney", who, params, body, undefined)); }
  reverseSettlementAllocation(params: unknown, body: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Post(HTTP.reverseSettlementAllocation.path) @HttpCode(200)
  reverseSettlementAllocation(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "reverseSettlementAllocation", who, params, body, undefined)); }
  settlementRefunds(params: unknown, query: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Get(HTTP.settlementRefunds.path) @Header("Cache-Control", "no-store")
  settlementRefunds(@Param() params: unknown, @Query() query: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "settlementRefunds", who, params, undefined, query)); }
  settlementRefund(params: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Get(HTTP.settlementRefund.path) @Header("Cache-Control", "no-store")
  settlementRefund(@Param() params: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "settlementRefund", who, params, undefined, undefined)); }
  saveSettlementRefund(params: unknown, body: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Post(HTTP.saveSettlementRefund.path) @HttpCode(200)
  saveSettlementRefund(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "saveSettlementRefund", who, params, body, undefined)); }
  submitSettlementRefund(params: unknown, body: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Post(HTTP.submitSettlementRefund.path) @HttpCode(200)
  submitSettlementRefund(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "submitSettlementRefund", who, params, body, undefined)); }
  cancelSettlementRefund(params: unknown, body: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Post(HTTP.cancelSettlementRefund.path) @HttpCode(200)
  cancelSettlementRefund(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "cancelSettlementRefund", who, params, body, undefined)); }
  resultSettlementRefund(params: unknown, body: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Post(HTTP.resultSettlementRefund.path) @HttpCode(200)
  resultSettlementRefund(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "resultSettlementRefund", who, params, body, undefined)); }
  settlementStatements(params: unknown, query: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Get(HTTP.settlementStatements.path) @Header("Cache-Control", "no-store")
  settlementStatements(@Param() params: unknown, @Query() query: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "settlementStatements", who, params, undefined, query)); }
  settlementStatement(params: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Get(HTTP.settlementStatement.path) @Header("Cache-Control", "no-store")
  settlementStatement(@Param() params: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "settlementStatement", who, params, undefined, undefined)); }
  saveSettlementStatement(params: unknown, body: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Post(HTTP.saveSettlementStatement.path) @HttpCode(200)
  saveSettlementStatement(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "saveSettlementStatement", who, params, body, undefined)); }
  submitSettlementStatement(params: unknown, body: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Post(HTTP.submitSettlementStatement.path) @HttpCode(200)
  submitSettlementStatement(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "submitSettlementStatement", who, params, body, undefined)); }
  confirmSettlementStatement(params: unknown, body: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Post(HTTP.confirmSettlementStatement.path) @HttpCode(200)
  confirmSettlementStatement(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "confirmSettlementStatement", who, params, body, undefined)); }
  disputeSettlementStatement(params: unknown, body: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Post(HTTP.disputeSettlementStatement.path) @HttpCode(200)
  disputeSettlementStatement(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "disputeSettlementStatement", who, params, body, undefined)); }
  settlementCosts(params: unknown, query: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Get(HTTP.settlementCosts.path) @Header("Cache-Control", "no-store")
  settlementCosts(@Param() params: unknown, @Query() query: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "settlementCosts", who, params, undefined, query)); }
  allocateSettlementCost(params: unknown, body: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Post(HTTP.allocateSettlementCost.path) @HttpCode(200)
  allocateSettlementCost(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "allocateSettlementCost", who, params, body, undefined)); }
  settlementCloseout(params: unknown, query: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Get(HTTP.settlementCloseout.path) @Header("Cache-Control", "no-store")
  settlementCloseout(@Param() params: unknown, @Query() query: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "settlementCloseout", who, params, undefined, query)); }
  settlementProjectCloseout(params: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Get(HTTP.settlementProjectCloseout.path) @Header("Cache-Control", "no-store")
  settlementProjectCloseout(@Param() params: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "settlementProjectCloseout", who, params, undefined, undefined)); }
  exportSettlementCloseout(params: unknown, body: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Post(HTTP.exportSettlementCloseout.path) @HttpCode(200)
  exportSettlementCloseout(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "exportSettlementCloseout", who, params, body, undefined)); }
  saveSettlementCloseout(params: unknown, body: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Post(HTTP.saveSettlementCloseout.path) @HttpCode(200)
  saveSettlementCloseout(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "saveSettlementCloseout", who, params, body, undefined)); }
  customerBusinessFinance(params: unknown, query: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Get(HTTP.customerBusinessFinance.path) @Header("Cache-Control", "no-store")
  customerBusinessFinance(@Param() params: unknown, @Query() query: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "customerBusinessFinance", who, params, undefined, query)); }
  customerStatement(params: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Get(HTTP.customerStatement.path) @Header("Cache-Control", "no-store")
  customerStatement(@Param() params: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "customerStatement", who, params, undefined, undefined)); }
  customerStatementExport(params: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Get(HTTP.customerStatementExport.path) @Header("Cache-Control", "no-store")
  customerStatementExport(@Param() params: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "customerStatementExport", who, params, undefined, undefined)); }
  customerMovement(params: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Get(HTTP.customerMovement.path) @Header("Cache-Control", "no-store")
  customerMovement(@Param() params: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "customerMovement", who, params, undefined, undefined)); }
  submitCustomerTransfer(params: unknown, body: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Post(HTTP.submitCustomerTransfer.path) @HttpCode(200)
  submitCustomerTransfer(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "submitCustomerTransfer", who, params, body, undefined)); }
  createCustomerRefundDraft(params: unknown, body: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Post(HTTP.createCustomerRefundDraft.path) @HttpCode(200)
  createCustomerRefundDraft(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "createCustomerRefundDraft", who, params, body, undefined)); }
  confirmCustomerStatement(params: unknown, body: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Post(HTTP.confirmCustomerStatement.path) @HttpCode(200)
  confirmCustomerStatement(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "confirmCustomerStatement", who, params, body, undefined)); }
  disputeCustomerStatement(params: unknown, body: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Post(HTTP.disputeCustomerStatement.path) @HttpCode(200)
  disputeCustomerStatement(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "disputeCustomerStatement", who, params, body, undefined)); }
  customerSettlementReceipt(params: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Get(HTTP.customerSettlementReceipt.path) @Header("Cache-Control", "no-store")
  customerSettlementReceipt(@Param() params: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "customerSettlementReceipt", who, params, undefined, undefined)); }
  correctInvoiceTranscription(params: unknown, body: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Post(HTTP.correctInvoiceTranscription.path) @HttpCode(200)
  correctInvoiceTranscription(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "correctInvoiceTranscription", who, params, body, undefined)); }
  matchCorrectedInvoice(params: unknown, body: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Post(HTTP.matchCorrectedInvoice.path) @HttpCode(200)
  matchCorrectedInvoice(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "matchCorrectedInvoice", who, params, body, undefined)); }
  invoiceObservations(params: unknown, query: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Get(HTTP.invoiceObservations.path) @Header("Cache-Control", "no-store")
  invoiceObservations(@Param() params: unknown, @Query() query: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "invoiceObservations", who, params, undefined, query)); }
  invoiceObservation(params: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Get(HTTP.invoiceObservation.path) @Header("Cache-Control", "no-store")
  invoiceObservation(@Param() params: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "invoiceObservation", who, params, undefined, undefined)); }
  resolveInvoiceObservation(params: unknown, body: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Post(HTTP.resolveInvoiceObservation.path) @HttpCode(200)
  resolveInvoiceObservation(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "resolveInvoiceObservation", who, params, body, undefined)); }
  invoiceRequests(params: unknown, query: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Get(HTTP.invoiceRequests.path) @Header("Cache-Control", "no-store")
  invoiceRequests(@Param() params: unknown, @Query() query: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "invoiceRequests", who, params, undefined, query)); }
  previewExternalInvoiceImport(params: unknown, body: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Post(HTTP.previewExternalInvoiceImport.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  previewExternalInvoiceImport(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "previewExternalInvoiceImport", who, params, body, undefined)); }
  saveImportedExternalInvoice(params: unknown, body: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Post(HTTP.saveImportedExternalInvoice.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  saveImportedExternalInvoice(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "saveImportedExternalInvoice", who, params, body, undefined)); }
  invoiceRequest(params: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Get(HTTP.invoiceRequest.path) @Header("Cache-Control", "no-store")
  invoiceRequest(@Param() params: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "invoiceRequest", who, params, undefined, undefined)); }
  saveInvoiceRequest(params: unknown, body: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Post(HTTP.saveInvoiceRequest.path) @HttpCode(200)
  saveInvoiceRequest(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "saveInvoiceRequest", who, params, body, undefined)); }
  saveInvoiceCorrectionRequest(params: unknown, body: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Post(HTTP.saveInvoiceCorrectionRequest.path) @HttpCode(200)
  saveInvoiceCorrectionRequest(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "saveInvoiceCorrectionRequest", who, params, body, undefined)); }
  resolveInvoiceCorrection(params: unknown, body: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Post(HTTP.resolveInvoiceCorrection.path) @HttpCode(200)
  resolveInvoiceCorrection(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "resolveInvoiceCorrection", who, params, body, undefined)); }
  prepareInvoiceDecision(params: unknown, body: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Post(HTTP.prepareInvoiceDecision.path) @HttpCode(200)
  prepareInvoiceDecision(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "prepareInvoiceDecision", who, params, body, undefined)); }
  decideInvoiceRequest(params: unknown, body: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Post(HTTP.decideInvoiceRequest.path) @HttpCode(200)
  decideInvoiceRequest(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "decideInvoiceRequest", who, params, body, undefined)); }
  confirmRedInformation(params: unknown, body: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Post(HTTP.confirmRedInformation.path) @HttpCode(200)
  confirmRedInformation(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "confirmRedInformation", who, params, body, undefined)); }
  invoiceRequestExport(params: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Get(HTTP.invoiceRequestExport.path) @Header("Cache-Control", "no-store")
  invoiceRequestExport(@Param() params: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "invoiceRequestExport", who, params, undefined, undefined)); }
  invoiceBasis(params: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Get(HTTP.invoiceBasis.path) @Header("Cache-Control", "no-store")
  invoiceBasis(@Param() params: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "invoiceBasis", who, params, undefined, undefined)); }
  invoiceQuota(params: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Get(HTTP.invoiceQuota.path) @Header("Cache-Control", "no-store")
  invoiceQuota(@Param() params: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "invoiceQuota", who, params, undefined, undefined)); }
  redInvoiceQuota(params: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Get(HTTP.redInvoiceQuota.path) @Header("Cache-Control", "no-store")
  redInvoiceQuota(@Param() params: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "redInvoiceQuota", who, params, undefined, undefined)); }
  invoiceBooks(params: unknown, query: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Get(HTTP.invoiceBooks.path) @Header("Cache-Control", "no-store")
  invoiceBooks(@Param() params: unknown, @Query() query: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "invoiceBooks", who, params, undefined, query)); }
  invoiceBook(params: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Get(HTTP.invoiceBook.path) @Header("Cache-Control", "no-store")
  invoiceBook(@Param() params: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "invoiceBook", who, params, undefined, undefined)); }
  registerExternalInvoice(params: unknown, body: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Post(HTTP.registerExternalInvoice.path) @HttpCode(200)
  registerExternalInvoice(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "registerExternalInvoice", who, params, body, undefined)); }
  matchInvoice(params: unknown, body: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Post(HTTP.matchInvoice.path) @HttpCode(200)
  matchInvoice(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "matchInvoice", who, params, body, undefined)); }
  recordInvoiceEvent(params: unknown, body: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Post(HTTP.recordInvoiceEvent.path) @HttpCode(200)
  recordInvoiceEvent(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "recordInvoiceEvent", who, params, body, undefined)); }
  customerBusinessInvoices(params: unknown, query: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Get(HTTP.customerBusinessInvoices.path) @Header("Cache-Control", "no-store")
  customerBusinessInvoices(@Param() params: unknown, @Query() query: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "customerBusinessInvoices", who, params, undefined, query)); }
  customerInvoiceOptions(params: unknown, query: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Get(HTTP.customerInvoiceOptions.path) @Header("Cache-Control", "no-store")
  customerInvoiceOptions(@Param() params: unknown, @Query() query: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "customerInvoiceOptions", who, params, undefined, query)); }
  customerInvoiceRequest(params: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Get(HTTP.customerInvoiceRequest.path) @Header("Cache-Control", "no-store")
  customerInvoiceRequest(@Param() params: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "customerInvoiceRequest", who, params, undefined, undefined)); }
  customerInvoiceBook(params: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Get(HTTP.customerInvoiceBook.path) @Header("Cache-Control", "no-store")
  customerInvoiceBook(@Param() params: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "customerInvoiceBook", who, params, undefined, undefined)); }
  submitCustomerInvoice(params: unknown, body: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Post(HTTP.submitCustomerInvoice.path) @HttpCode(200)
  submitCustomerInvoice(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "submitCustomerInvoice", who, params, body, undefined)); }
  customerInvoiceDownloadAccess(params: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Get(HTTP.customerInvoiceDownloadAccess.path) @Header("Cache-Control", "no-store")
  customerInvoiceDownloadAccess(@Param() params: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "customerInvoiceDownloadAccess", who, params, undefined, undefined)); }
  recordCustomerInvoiceDownload(params: unknown, body: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Post(HTTP.recordCustomerInvoiceDownload.path) @HttpCode(200)
  recordCustomerInvoiceDownload(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "recordCustomerInvoiceDownload", who, params, body, undefined)); }
  customerInvoiceReceipt(params: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Get(HTTP.customerInvoiceReceipt.path) @Header("Cache-Control", "no-store")
  customerInvoiceReceipt(@Param() params: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "customerInvoiceReceipt", who, params, undefined, undefined)); }
  supervisionCases(params: unknown, query: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Get(HTTP.supervisionCases.path) @Header("Cache-Control", "no-store")
  supervisionCases(@Param() params: unknown, @Query() query: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "supervisionCases", who, params, undefined, query)); }
  supervisionCase(params: unknown, query?: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Get(HTTP.supervisionCase.path) @Header("Cache-Control", "no-store")
  supervisionCase(@Param() params: unknown, @Query() query: unknown = {}) { return this.invoke(who => invokeFinanceHttp(this.service, "supervisionCase", who, params, undefined, query)); }
  @Post(HTTP.remindSupervisionCase.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  remindSupervisionCase(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "remindSupervisionCase", who, params, body, undefined)); }
  @Get(HTTP.supervisionReplyDesk.path) @Header("Cache-Control", "no-store")
  supervisionReplyDesk(@Param() params: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "supervisionReplyDesk", who, params, undefined, undefined)); }
  @Post(HTTP.changeSupervisionReply.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  changeSupervisionReply(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "changeSupervisionReply", who, params, body, undefined)); }
  openSupervisionCase(params: unknown, body: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Post(HTTP.openSupervisionCase.path) @HttpCode(200)
  openSupervisionCase(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "openSupervisionCase", who, params, body, undefined)); }
  replySupervisionCase(params: unknown, body: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Post(HTTP.replySupervisionCase.path) @HttpCode(200)
  replySupervisionCase(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "replySupervisionCase", who, params, body, undefined)); }
  reviewSupervisionCase(params: unknown, body: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Post(HTTP.reviewSupervisionCase.path) @HttpCode(200)
  reviewSupervisionCase(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "reviewSupervisionCase", who, params, body, undefined)); }
  performancePolicies(params: unknown, query: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Get(HTTP.performancePolicies.path) @Header("Cache-Control", "no-store")
  performancePolicies(@Param() params: unknown, @Query() query: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "performancePolicies", who, params, undefined, query)); }
  performancePolicy(params: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Get(HTTP.performancePolicy.path) @Header("Cache-Control", "no-store")
  performancePolicy(@Param() params: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "performancePolicy", who, params, undefined, undefined)); }
  savePerformancePolicy(params: unknown, body: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Post(HTTP.savePerformancePolicy.path) @HttpCode(200)
  savePerformancePolicy(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "savePerformancePolicy", who, params, body, undefined)); }
  performanceReviews(params: unknown, query: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Get(HTTP.performanceReviews.path) @Header("Cache-Control", "no-store")
  performanceReviews(@Param() params: unknown, @Query() query: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "performanceReviews", who, params, undefined, query)); }
  performanceReview(params: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Get(HTTP.performanceReview.path) @Header("Cache-Control", "no-store")
  performanceReview(@Param() params: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "performanceReview", who, params, undefined, undefined)); }
  confirmPerformanceReview(params: unknown, body: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Post(HTTP.confirmPerformanceReview.path) @HttpCode(200)
  confirmPerformanceReview(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "confirmPerformanceReview", who, params, body, undefined)); }
  previewReport(params: unknown, body: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Post(HTTP.previewReport.path) @HttpCode(200)
  previewReport(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "previewReport", who, params, body, undefined)); }
  supervisionReport(params: unknown, body: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Post(HTTP.supervisionReport.path) @HttpCode(200)
  supervisionReport(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "supervisionReport", who, params, body, undefined)); }
  periodData(params: unknown, query: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Get(HTTP.periodData.path) @Header("Cache-Control", "no-store")
  periodData(@Param() params: unknown, @Query() query: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "periodData", who, params, undefined, query)); }
  periodDatum(params: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Get(HTTP.periodDatum.path) @Header("Cache-Control", "no-store")
  periodDatum(@Param() params: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "periodDatum", who, params, undefined, undefined)); }
  savePeriodData(params: unknown, body: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Post(HTTP.savePeriodData.path) @HttpCode(200)
  savePeriodData(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "savePeriodData", who, params, body, undefined)); }
  returnPeriodData(params: unknown, body: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Post(HTTP.returnPeriodData.path) @HttpCode(200)
  returnPeriodData(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "returnPeriodData", who, params, body, undefined)); }
  reviewPeriodData(params: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Get(HTTP.reviewPeriodData.path) @Header("Cache-Control", "no-store")
  reviewPeriodData(@Param() params: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "reviewPeriodData", who, params, undefined, undefined)); }
  confirmPeriodData(params: unknown, body: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Post(HTTP.confirmPeriodData.path) @HttpCode(200)
  confirmPeriodData(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "confirmPeriodData", who, params, body, undefined)); }
  reportSnapshots(params: unknown, query: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Get(HTTP.reportSnapshots.path) @Header("Cache-Control", "no-store")
  reportSnapshots(@Param() params: unknown, @Query() query: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "reportSnapshots", who, params, undefined, query)); }
  reportSnapshot(params: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Get(HTTP.reportSnapshot.path) @Header("Cache-Control", "no-store")
  reportSnapshot(@Param() params: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "reportSnapshot", who, params, undefined, undefined)); }
  saveReportSnapshot(params: unknown, body: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Post(HTTP.saveReportSnapshot.path) @HttpCode(200)
  saveReportSnapshot(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "saveReportSnapshot", who, params, body, undefined)); }
  reportExport(params: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Get(HTTP.reportExport.path) @Header("Cache-Control", "no-store")
  reportExport(@Param() params: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "reportExport", who, params, undefined, undefined)); }
  reportReference(params: unknown, body: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Post(HTTP.reportReference.path) @HttpCode(200)
  reportReference(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "reportReference", who, params, body, undefined)); }
  saveSupervisionNote(params: unknown, body: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Post(HTTP.saveSupervisionNote.path) @HttpCode(200)
  saveSupervisionNote(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "saveSupervisionNote", who, params, body, undefined)); }
  private get handovers() { return { ...createHandoversHttpHandlers(this.service.handovers), ...createStationsHttpHandlers(this.service.handovers) }; }
  handoversPage(params: unknown, query: unknown): ReturnType<ReturnType<typeof createHandoversHttpHandlers>["handoversPage"]>;
  @Get(HTTP.handoversPage.path) @Header("Cache-Control", "no-store")
  handoversPage(@Param() params: unknown, @Query() query: unknown) { return this.invoke(who => this.handovers.handoversPage(who, params, query)); }
  handoversGet(params: unknown): ReturnType<ReturnType<typeof createHandoversHttpHandlers>["handoversGet"]>;
  @Get(HTTP.handoversGet.path) @Header("Cache-Control", "no-store")
  handoversGet(@Param() params: unknown) { return this.invoke(who => this.handovers.handoversGet(who, params)); }
  handoversSave(params: unknown, body: unknown): ReturnType<ReturnType<typeof createHandoversHttpHandlers>["handoversSave"]>;
  @Post(HTTP.handoversSave.path) @HttpCode(200)
  handoversSave(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.handovers.handoversSave(who, params, body)); }
  handoversSubmit(params: unknown, body: unknown): ReturnType<ReturnType<typeof createHandoversHttpHandlers>["handoversSubmit"]>;
  @Post(HTTP.handoversSubmit.path) @HttpCode(200)
  handoversSubmit(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.handovers.handoversSubmit(who, params, body)); }
  handoversConfirm(params: unknown, body: unknown): ReturnType<ReturnType<typeof createHandoversHttpHandlers>["handoversConfirm"]>;
  @Post(HTTP.handoversConfirm.path) @HttpCode(200)
  handoversConfirm(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.handovers.handoversConfirm(who, params, body)); }
  handoversReject(params: unknown, body: unknown): ReturnType<ReturnType<typeof createHandoversHttpHandlers>["handoversReject"]>;
  @Post(HTTP.handoversReject.path) @HttpCode(200)
  handoversReject(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.handovers.handoversReject(who, params, body)); }
  handoversWithdraw(params: unknown, body: unknown): ReturnType<ReturnType<typeof createHandoversHttpHandlers>["handoversWithdraw"]>;
  @Post(HTTP.handoversWithdraw.path) @HttpCode(200)
  handoversWithdraw(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.handovers.handoversWithdraw(who, params, body)); }
  handoversRequestReversal(params: unknown, body: unknown): ReturnType<ReturnType<typeof createHandoversHttpHandlers>["handoversRequestReversal"]>;
  @Post(HTTP.handoversRequestReversal.path) @HttpCode(200)
  handoversRequestReversal(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.handovers.handoversRequestReversal(who, params, body)); }
  handoversRejectReversal(params: unknown, body: unknown): ReturnType<ReturnType<typeof createHandoversHttpHandlers>["handoversRejectReversal"]>;
  @Post(HTTP.handoversRejectReversal.path) @HttpCode(200)
  handoversRejectReversal(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.handovers.handoversRejectReversal(who, params, body)); }
  handoversWithdrawReversal(params: unknown, body: unknown): ReturnType<ReturnType<typeof createHandoversHttpHandlers>["handoversWithdrawReversal"]>;
  @Post(HTTP.handoversWithdrawReversal.path) @HttpCode(200)
  handoversWithdrawReversal(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.handovers.handoversWithdrawReversal(who, params, body)); }
  handoversReverse(params: unknown, body: unknown): ReturnType<ReturnType<typeof createHandoversHttpHandlers>["handoversReverse"]>;
  @Post(HTTP.handoversReverse.path) @HttpCode(200)
  handoversReverse(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.handovers.handoversReverse(who, params, body)); }
  cargoQualitySave(params: unknown, body: unknown): ReturnType<ReturnType<typeof createHandoversHttpHandlers>["cargoQualitySave"]>;
  @Post(HTTP.cargoQualitySave.path) @HttpCode(200)
  cargoQualitySave(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.handovers.cargoQualitySave(who, params, body)); }
  cargoQualityRecord(params: unknown, body: unknown): ReturnType<ReturnType<typeof createHandoversHttpHandlers>["cargoQualityRecord"]>;
  @Post(HTTP.cargoQualityRecord.path) @HttpCode(200)
  cargoQualityRecord(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.handovers.cargoQualityRecord(who, params, body)); }
  stationsSave(params: unknown, body: unknown): ReturnType<ReturnType<typeof createStationsHttpHandlers>["stationsSave"]>;
  @Post(HTTP.stationsSave.path) @HttpCode(200)
  stationsSave(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.handovers.stationsSave(who, params, body)); }
  stationsActivate(params: unknown, body: unknown): ReturnType<ReturnType<typeof createStationsHttpHandlers>["stationsActivate"]>;
  @Post(HTTP.stationsActivate.path) @HttpCode(200)
  stationsActivate(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.handovers.stationsActivate(who, params, body)); }
  stationsSuspend(params: unknown, body: unknown): ReturnType<ReturnType<typeof createStationsHttpHandlers>["stationsSuspend"]>;
  @Post(HTTP.stationsSuspend.path) @HttpCode(200)
  stationsSuspend(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.handovers.stationsSuspend(who, params, body)); }
  stationStaysSave(params: unknown, body: unknown): ReturnType<ReturnType<typeof createStationsHttpHandlers>["stationStaysSave"]>;
  @Post(HTTP.stationStaysSave.path) @HttpCode(200)
  stationStaysSave(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.handovers.stationStaysSave(who, params, body)); }
  stationStaysReserve(params: unknown, body: unknown): ReturnType<ReturnType<typeof createStationsHttpHandlers>["stationStaysReserve"]>;
  @Post(HTTP.stationStaysReserve.path) @HttpCode(200)
  stationStaysReserve(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.handovers.stationStaysReserve(who, params, body)); }
  stationStaysRelease(params: unknown, body: unknown): ReturnType<ReturnType<typeof createStationsHttpHandlers>["stationStaysRelease"]>;
  @Post(HTTP.stationStaysRelease.path) @HttpCode(200)
  stationStaysRelease(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.handovers.stationStaysRelease(who, params, body)); }
  stationTasksSave(params: unknown, body: unknown): ReturnType<ReturnType<typeof createStationsHttpHandlers>["stationTasksSave"]>;
  @Post(HTTP.stationTasksSave.path) @HttpCode(200)
  stationTasksSave(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.handovers.stationTasksSave(who, params, body)); }
  stationTasksSchedule(params: unknown, body: unknown): ReturnType<ReturnType<typeof createStationsHttpHandlers>["stationTasksSchedule"]>;
  @Post(HTTP.stationTasksSchedule.path) @HttpCode(200)
  stationTasksSchedule(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.handovers.stationTasksSchedule(who, params, body)); }
  stationTasksAccept(params: unknown, body: unknown): ReturnType<ReturnType<typeof createStationsHttpHandlers>["stationTasksAccept"]>;
  @Post(HTTP.stationTasksAccept.path) @HttpCode(200)
  stationTasksAccept(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.handovers.stationTasksAccept(who, params, body)); }
  stationTasksStart(params: unknown, body: unknown): ReturnType<ReturnType<typeof createStationsHttpHandlers>["stationTasksStart"]>;
  @Post(HTTP.stationTasksStart.path) @HttpCode(200)
  stationTasksStart(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.handovers.stationTasksStart(who, params, body)); }
  stationTasksPause(params: unknown, body: unknown): ReturnType<ReturnType<typeof createStationsHttpHandlers>["stationTasksPause"]>;
  @Post(HTTP.stationTasksPause.path) @HttpCode(200)
  stationTasksPause(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.handovers.stationTasksPause(who, params, body)); }
  stationTasksResume(params: unknown, body: unknown): ReturnType<ReturnType<typeof createStationsHttpHandlers>["stationTasksResume"]>;
  @Post(HTTP.stationTasksResume.path) @HttpCode(200)
  stationTasksResume(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.handovers.stationTasksResume(who, params, body)); }
  stationTasksProgress(params: unknown, body: unknown): ReturnType<ReturnType<typeof createStationsHttpHandlers>["stationTasksProgress"]>;
  @Post(HTTP.stationTasksProgress.path) @HttpCode(200)
  stationTasksProgress(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.handovers.stationTasksProgress(who, params, body)); }
  stationTasksComplete(params: unknown, body: unknown): ReturnType<ReturnType<typeof createStationsHttpHandlers>["stationTasksComplete"]>;
  @Post(HTTP.stationTasksComplete.path) @HttpCode(200)
  stationTasksComplete(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.handovers.stationTasksComplete(who, params, body)); }
  stationTasksCancel(params: unknown, body: unknown): ReturnType<ReturnType<typeof createStationsHttpHandlers>["stationTasksCancel"]>;
  @Post(HTTP.stationTasksCancel.path) @HttpCode(200)
  stationTasksCancel(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.handovers.stationTasksCancel(who, params, body)); }
  prepareInvoiceBasis(params: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Get(HTTP.prepareInvoiceBasis.path) @Header("Cache-Control", "no-store")
  prepareInvoiceBasis(@Param() params: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "prepareInvoiceBasis", who, params, undefined, undefined)); }
  invoiceBasisHistory(params: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Get(HTTP.invoiceBasisHistory.path) @Header("Cache-Control", "no-store")
  invoiceBasisHistory(@Param() params: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "invoiceBasisHistory", who, params, undefined, undefined)); }
  confirmInvoiceBasis(params: unknown, body: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Post(HTTP.confirmInvoiceBasis.path) @HttpCode(200)
  confirmInvoiceBasis(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "confirmInvoiceBasis", who, params, body, undefined)); }
  selfBenefitOffers(params: unknown, query: Record<string, unknown>): ReturnType<MultimodalService["benefits"]["selfOffers"]>;
  @Get(HTTP.selfBenefitOffers.path) @Header("Cache-Control", "no-store")
  selfBenefitOffers(@Param() params: unknown, @Query() query: Record<string, unknown>) { return this.invoke(who => { const p = HTTP.selfBenefitOffers.params.parse(params); return this.service.benefits.selfOffers(who, p.enterpriseId, p.customerId, this.paging(query)); }); }
  selfBenefitReceipt(params: unknown): ReturnType<MultimodalService["benefits"]["selfReceipt"]>;
  @Get(HTTP.selfBenefitReceipt.path) @Header("Cache-Control", "no-store")
  selfBenefitReceipt(@Param() params: unknown) { return this.invoke(who => { const p = HTTP.selfBenefitReceipt.params.parse(params); return this.service.benefits.selfReceipt(who, p.enterpriseId, p.customerId, p.operationId); }); }
  selfBenefitCoupons(params: unknown, query: Record<string, unknown>): ReturnType<MultimodalService["benefits"]["selfCoupons"]>;
  @Get(HTTP.selfBenefitCoupons.path) @Header("Cache-Control", "no-store")
  selfBenefitCoupons(@Param() params: unknown, @Query() query: Record<string, unknown>) { return this.invoke(who => { const p = HTTP.selfBenefitCoupons.params.parse(params); return this.service.benefits.selfCoupons(who, p.enterpriseId, p.customerId, this.paging(query)); }); }
  selfBenefitPoints(params: unknown): ReturnType<MultimodalService["benefits"]["selfBalance"]>;
  @Get(HTTP.selfBenefitPoints.path) @Header("Cache-Control", "no-store")
  selfBenefitPoints(@Param() params: unknown) { return this.invoke(who => { const p = HTTP.selfBenefitPoints.params.parse(params); return this.service.benefits.selfBalance(who, p.enterpriseId, p.customerId); }); }
  claimBenefitCoupon(params: unknown, body: unknown): ReturnType<MultimodalService["benefits"]["claimCoupon"]>;
  @Post(HTTP.claimBenefitCoupon.path) @HttpCode(200)
  claimBenefitCoupon(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.service.benefits.claimCoupon(who, HTTP.claimBenefitCoupon.params.parse(params).enterpriseId, body)); }
  exchangeBenefitPoints(params: unknown, body: unknown): ReturnType<MultimodalService["benefits"]["exchangePoints"]>;
  @Post(HTTP.exchangeBenefitPoints.path) @HttpCode(200)
  exchangeBenefitPoints(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.service.benefits.exchangePoints(who, HTTP.exchangeBenefitPoints.params.parse(params).enterpriseId, body)); }
  websiteChannel(params: unknown, query: unknown, body: unknown): ReturnType<ReturnType<typeof createPortalHttpHandlers>["websiteChannel"]>;
  @Get(HTTP.websiteChannel.path) @Header("Cache-Control", "no-store")
  websiteChannel(@Param() params: unknown, @Query() query: unknown, @Body() body: unknown) { return this.invoke(principal => createPortalHttpHandlers(this.service.portal).websiteChannel({ principal, params, query, body })); }
  websiteSave(params: unknown, query: unknown, body: unknown): ReturnType<ReturnType<typeof createPortalHttpHandlers>["websiteSave"]>;
  @Post(HTTP.websiteSave.path) @HttpCode(200)
  websiteSave(@Param() params: unknown, @Query() query: unknown, @Body() body: unknown) { return this.invoke(principal => createPortalHttpHandlers(this.service.portal).websiteSave({ principal, params, query, body })); }
  websitePublish(params: unknown, query: unknown, body: unknown): ReturnType<ReturnType<typeof createPortalHttpHandlers>["websitePublish"]>;
  @Post(HTTP.websitePublish.path) @HttpCode(200)
  websitePublish(@Param() params: unknown, @Query() query: unknown, @Body() body: unknown) { return this.invoke(principal => createPortalHttpHandlers(this.service.portal).websitePublish({ principal, params, query, body })); }
  websiteWithdraw(params: unknown, query: unknown, body: unknown): ReturnType<ReturnType<typeof createPortalHttpHandlers>["websiteWithdraw"]>;
  @Post(HTTP.websiteWithdraw.path) @HttpCode(200)
  websiteWithdraw(@Param() params: unknown, @Query() query: unknown, @Body() body: unknown) { return this.invoke(principal => createPortalHttpHandlers(this.service.portal).websiteWithdraw({ principal, params, query, body })); }
  portalPage(params: unknown, query: unknown, body: unknown): ReturnType<ReturnType<typeof createPortalHttpHandlers>["portalPage"]>;
  @Get(HTTP.portalPage.path) @Header("Cache-Control", "no-store")
  portalPage(@Param() params: unknown, @Query() query: unknown, @Body() body: unknown) { return this.invoke(principal => createPortalHttpHandlers(this.service.portal).portalPage({ principal, params, query, body })); }
  @Get(HTTP.portalGet.path) @Header("Cache-Control", "no-store")
  portalGet(@Param() params: unknown, @Query() query: unknown, @Body() body: unknown) { return this.invoke(principal => createPortalHttpHandlers(this.service.portal).portalGet({ principal, params, query, body })).then(record => {
    // 内容自身含 data 字段，显式包装以免宿主将业务字段识别为响应信封。
    return { data: record };
  }); }
  portalHistory(params: unknown, query: unknown, body: unknown): ReturnType<ReturnType<typeof createPortalHttpHandlers>["portalHistory"]>;
  @Get(HTTP.portalHistory.path) @Header("Cache-Control", "no-store")
  portalHistory(@Param() params: unknown, @Query() query: unknown, @Body() body: unknown) { return this.invoke(principal => createPortalHttpHandlers(this.service.portal).portalHistory({ principal, params, query, body })); }
  portalDraftSave(params: unknown, query: unknown, body: unknown): ReturnType<ReturnType<typeof createPortalHttpHandlers>["portalDraftSave"]>;
  @Post(HTTP.portalDraftSave.path) @HttpCode(200)
  portalDraftSave(@Param() params: unknown, @Query() query: unknown, @Body() body: unknown) { return this.invoke(principal => createPortalHttpHandlers(this.service.portal).portalDraftSave({ principal, params, query, body })); }
  portalEnterpriseDraftSave(params: unknown, query: unknown, body: unknown): ReturnType<ReturnType<typeof createPortalHttpHandlers>["portalEnterpriseDraftSave"]>;
  @Post(HTTP.portalEnterpriseDraftSave.path) @HttpCode(200)
  portalEnterpriseDraftSave(@Param() params: unknown, @Query() query: unknown, @Body() body: unknown) { return this.invoke(principal => createPortalHttpHandlers(this.service.portal).portalEnterpriseDraftSave({ principal, params, query, body })); }
  portalDecide(params: unknown, query: unknown, body: unknown): ReturnType<ReturnType<typeof createPortalHttpHandlers>["portalDecide"]>;
  @Post(HTTP.portalDecide.path) @HttpCode(200)
  portalDecide(@Param() params: unknown, @Query() query: unknown, @Body() body: unknown) { return this.invoke(principal => createPortalHttpHandlers(this.service.portal).portalDecide({ principal, params, query, body })); }
  portalCategorySave(params: unknown, query: unknown, body: unknown): ReturnType<ReturnType<typeof createPortalHttpHandlers>["portalCategorySave"]>;
  @Post(HTTP.portalCategorySave.path) @HttpCode(200)
  portalCategorySave(@Param() params: unknown, @Query() query: unknown, @Body() body: unknown) { return this.invoke(principal => createPortalHttpHandlers(this.service.portal).portalCategorySave({ principal, params, query, body })); }
  portalCommentModerate(params: unknown, query: unknown, body: unknown): ReturnType<ReturnType<typeof createPortalHttpHandlers>["portalCommentModerate"]>;
  @Post(HTTP.portalCommentModerate.path) @HttpCode(200)
  portalCommentModerate(@Param() params: unknown, @Query() query: unknown, @Body() body: unknown) { return this.invoke(principal => createPortalHttpHandlers(this.service.portal).portalCommentModerate({ principal, params, query, body })); }
  portalReportResolve(params: unknown, query: unknown, body: unknown): ReturnType<ReturnType<typeof createPortalHttpHandlers>["portalReportResolve"]>;
  @Post(HTTP.portalReportResolve.path) @HttpCode(200)
  portalReportResolve(@Param() params: unknown, @Query() query: unknown, @Body() body: unknown) { return this.invoke(principal => createPortalHttpHandlers(this.service.portal).portalReportResolve({ principal, params, query, body })); }
  portalCooperationChange(params: unknown, query: unknown, body: unknown): ReturnType<ReturnType<typeof createPortalHttpHandlers>["portalCooperationChange"]>;
  @Post(HTTP.portalCooperationChange.path) @HttpCode(200)
  portalCooperationChange(@Param() params: unknown, @Query() query: unknown, @Body() body: unknown) { return this.invoke(principal => createPortalHttpHandlers(this.service.portal).portalCooperationChange({ principal, params, query, body })); }
  portalCooperationProgress(params: unknown, query: unknown, body: unknown): ReturnType<ReturnType<typeof createPortalHttpHandlers>["portalCooperationProgress"]>;
  @Get(HTTP.portalCooperationProgress.path) @Header("Cache-Control", "no-store")
  portalCooperationProgress(@Param() params: unknown, @Query() query: unknown, @Body() body: unknown) { return this.invoke(principal => createPortalHttpHandlers(this.service.portal).portalCooperationProgress({ principal, params, query, body })); }
  portalClientContent(params: unknown, query: unknown, body: unknown): ReturnType<ReturnType<typeof createPortalHttpHandlers>["portalClientContent"]>;
  @Get(HTTP.portalClientContent.path) @Header("Cache-Control", "no-store")
  portalClientContent(@Param() params: unknown, @Query() query: unknown, @Body() body: unknown) { return this.invoke(principal => createPortalHttpHandlers(this.service.portal).portalClientContent({ principal, params, query, body })); }
  portalClientContentDetail(params: unknown, query: unknown, body: unknown): ReturnType<ReturnType<typeof createPortalHttpHandlers>["portalClientContentDetail"]>;
  @Get(HTTP.portalClientContentDetail.path) @Header("Cache-Control", "no-store")
  portalClientContentDetail(@Param() params: unknown, @Query() query: unknown, @Body() body: unknown) { return this.invoke(principal => createPortalHttpHandlers(this.service.portal).portalClientContentDetail({ principal, params, query, body })); }
  portalClientTarget(params: unknown, query: unknown, body: unknown): ReturnType<ReturnType<typeof createPortalHttpHandlers>["portalClientTarget"]>;
  @Get(HTTP.portalClientTarget.path) @Header("Cache-Control", "no-store")
  portalClientTarget(@Param() params: unknown, @Query() query: unknown, @Body() body: unknown) { return this.invoke(principal => createPortalHttpHandlers(this.service.portal).portalClientTarget({ principal, params, query, body })); }
  portalClientCategories(params: unknown, query: unknown, body: unknown): ReturnType<ReturnType<typeof createPortalHttpHandlers>["portalClientCategories"]>;
  @Get(HTTP.portalClientCategories.path) @Header("Cache-Control", "no-store")
  portalClientCategories(@Param() params: unknown, @Query() query: unknown, @Body() body: unknown) { return this.invoke(principal => createPortalHttpHandlers(this.service.portal).portalClientCategories({ principal, params, query, body })); }
  portalClientComments(params: unknown, query: unknown, body: unknown): ReturnType<ReturnType<typeof createPortalHttpHandlers>["portalClientComments"]>;
  @Get(HTTP.portalClientComments.path) @Header("Cache-Control", "no-store")
  portalClientComments(@Param() params: unknown, @Query() query: unknown, @Body() body: unknown) { return this.invoke(principal => createPortalHttpHandlers(this.service.portal).portalClientComments({ principal, params, query, body })); }
  portalClientPage(params: unknown, query: unknown, body: unknown): ReturnType<ReturnType<typeof createPortalHttpHandlers>["portalClientPage"]>;
  @Get(HTTP.portalClientPage.path) @Header("Cache-Control", "no-store")
  portalClientPage(@Param() params: unknown, @Query() query: unknown, @Body() body: unknown) { return this.invoke(principal => createPortalHttpHandlers(this.service.portal).portalClientPage({ principal, params, query, body })); }
  portalClientGet(params: unknown, query: unknown, body: unknown): ReturnType<ReturnType<typeof createPortalHttpHandlers>["portalClientGet"]>;
  @Get(HTTP.portalClientGet.path) @Header("Cache-Control", "no-store")
  portalClientGet(@Param() params: unknown, @Query() query: unknown, @Body() body: unknown) { return this.invoke(principal => createPortalHttpHandlers(this.service.portal).portalClientGet({ principal, params, query, body })); }
  portalClientPreference(params: unknown, query: unknown, body: unknown): ReturnType<ReturnType<typeof createPortalHttpHandlers>["portalClientPreference"]>;
  @Get(HTTP.portalClientPreference.path) @Header("Cache-Control", "no-store")
  portalClientPreference(@Param() params: unknown, @Query() query: unknown, @Body() body: unknown) { return this.invoke(principal => createPortalHttpHandlers(this.service.portal).portalClientPreference({ principal, params, query, body })); }
  portalClientPreferenceSave(params: unknown, query: unknown, body: unknown): ReturnType<ReturnType<typeof createPortalHttpHandlers>["portalClientPreferenceSave"]>;
  @Post(HTTP.portalClientPreferenceSave.path) @HttpCode(200)
  portalClientPreferenceSave(@Param() params: unknown, @Query() query: unknown, @Body() body: unknown) { return this.invoke(principal => createPortalHttpHandlers(this.service.portal).portalClientPreferenceSave({ principal, params, query, body })); }
  portalClientRead(params: unknown, query: unknown, body: unknown): ReturnType<ReturnType<typeof createPortalHttpHandlers>["portalClientRead"]>;
  @Post(HTTP.portalClientRead.path) @HttpCode(200)
  portalClientRead(@Param() params: unknown, @Query() query: unknown, @Body() body: unknown) { return this.invoke(principal => createPortalHttpHandlers(this.service.portal).portalClientRead({ principal, params, query, body })); }
  portalClientComment(params: unknown, query: unknown, body: unknown): ReturnType<ReturnType<typeof createPortalHttpHandlers>["portalClientComment"]>;
  @Post(HTTP.portalClientComment.path) @HttpCode(200)
  portalClientComment(@Param() params: unknown, @Query() query: unknown, @Body() body: unknown) { return this.invoke(principal => createPortalHttpHandlers(this.service.portal).portalClientComment({ principal, params, query, body })); }
  portalClientCommentWithdraw(params: unknown, query: unknown, body: unknown): ReturnType<ReturnType<typeof createPortalHttpHandlers>["portalClientCommentWithdraw"]>;
  @Post(HTTP.portalClientCommentWithdraw.path) @HttpCode(200)
  portalClientCommentWithdraw(@Param() params: unknown, @Query() query: unknown, @Body() body: unknown) { return this.invoke(principal => createPortalHttpHandlers(this.service.portal).portalClientCommentWithdraw({ principal, params, query, body })); }
  portalClientReport(params: unknown, query: unknown, body: unknown): ReturnType<ReturnType<typeof createPortalHttpHandlers>["portalClientReport"]>;
  @Post(HTTP.portalClientReport.path) @HttpCode(200)
  portalClientReport(@Param() params: unknown, @Query() query: unknown, @Body() body: unknown) { return this.invoke(principal => createPortalHttpHandlers(this.service.portal).portalClientReport({ principal, params, query, body })); }
  portalClientCooperationSubmit(params: unknown, query: unknown, body: unknown): ReturnType<ReturnType<typeof createPortalHttpHandlers>["portalClientCooperationSubmit"]>;
  @Post(HTTP.portalClientCooperationSubmit.path) @HttpCode(200)
  portalClientCooperationSubmit(@Param() params: unknown, @Query() query: unknown, @Body() body: unknown) { return this.invoke(principal => createPortalHttpHandlers(this.service.portal).portalClientCooperationSubmit({ principal, params, query, body })); }
  portalClientCooperationChange(params: unknown, query: unknown, body: unknown): ReturnType<ReturnType<typeof createPortalHttpHandlers>["portalClientCooperationChange"]>;
  @Post(HTTP.portalClientCooperationChange.path) @HttpCode(200)
  portalClientCooperationChange(@Param() params: unknown, @Query() query: unknown, @Body() body: unknown) { return this.invoke(principal => createPortalHttpHandlers(this.service.portal).portalClientCooperationChange({ principal, params, query, body })); }
  portalClientCooperationProgress(params: unknown, query: unknown, body: unknown): ReturnType<ReturnType<typeof createPortalHttpHandlers>["portalClientCooperationProgress"]>;
  @Get(HTTP.portalClientCooperationProgress.path) @Header("Cache-Control", "no-store")
  portalClientCooperationProgress(@Param() params: unknown, @Query() query: unknown, @Body() body: unknown) { return this.invoke(principal => createPortalHttpHandlers(this.service.portal).portalClientCooperationProgress({ principal, params, query, body })); }
  portalClientReceipt(params: unknown, query: unknown, body: unknown): ReturnType<ReturnType<typeof createPortalHttpHandlers>["portalClientReceipt"]>;
  @Get(HTTP.portalClientReceipt.path) @Header("Cache-Control", "no-store")
  portalClientReceipt(@Param() params: unknown, @Query() query: unknown, @Body() body: unknown) { return this.invoke(principal => createPortalHttpHandlers(this.service.portal).portalClientReceipt({ principal, params, query, body })); }
  notificationCatalog(query: unknown): ReturnType<ReturnType<typeof createPublishingHttpHandlers>["notificationCatalog"]>;
  @Get(HTTP.notificationCatalog.path) @Header("Cache-Control", "no-store")
  notificationCatalog(@Query() query: unknown) { return this.invoke(who => createPublishingHttpHandlers(this.service.publishing).notificationCatalog(who, query)); }
  notifications(query: unknown): ReturnType<ReturnType<typeof createPublishingHttpHandlers>["notifications"]>;
  @Get(HTTP.notifications.path) @Header("Cache-Control", "no-store")
  notifications(@Query() query: unknown) { return this.invoke(who => createPublishingHttpHandlers(this.service.publishing).notifications(who, query)); }
  notification(params: unknown): ReturnType<ReturnType<typeof createPublishingHttpHandlers>["notification"]>;
  @Get(HTTP.notification.path) @Header("Cache-Control", "no-store")
  notification(@Param() params: unknown) { return this.invoke(who => createPublishingHttpHandlers(this.service.publishing).notification(who, params)); }
  notificationSave(body: unknown): ReturnType<ReturnType<typeof createPublishingHttpHandlers>["notificationSave"]>;
  @Post(HTTP.notificationSave.path) @HttpCode(200)
  notificationSave(@Body() body: unknown) { return this.invoke(who => createPublishingHttpHandlers(this.service.publishing).notificationSave(who, body)); }
  notificationPreview(params: unknown): ReturnType<ReturnType<typeof createPublishingHttpHandlers>["notificationPreview"]>;
  @Get(HTTP.notificationPreview.path) @Header("Cache-Control", "no-store")
  notificationPreview(@Param() params: unknown) { return this.invoke(who => createPublishingHttpHandlers(this.service.publishing).notificationPreview(who, params)); }
  notificationReview(params: unknown, body: unknown): ReturnType<ReturnType<typeof createPublishingHttpHandlers>["notificationReview"]>;
  @Post(HTTP.notificationReview.path) @HttpCode(200)
  notificationReview(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => createPublishingHttpHandlers(this.service.publishing).notificationReview(who, params, body)); }
  notificationSend(body: unknown): ReturnType<ReturnType<typeof createPublishingHttpHandlers>["notificationSend"]>;
  @Post(HTTP.notificationSend.path) @HttpCode(200)
  notificationSend(@Body() body: unknown) { return this.invoke(who => createPublishingHttpHandlers(this.service.publishing).notificationSend(who, body)); }
  notificationWithdraw(params: unknown, body: unknown): ReturnType<ReturnType<typeof createPublishingHttpHandlers>["notificationWithdraw"]>;
  @Post(HTTP.notificationWithdraw.path) @HttpCode(200)
  notificationWithdraw(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => createPublishingHttpHandlers(this.service.publishing).notificationWithdraw(who, params, body)); }
  reportSubscriptions(): ReturnType<ReturnType<typeof createPublishingHttpHandlers>["reportSubscriptions"]>;
  @Get(HTTP.reportSubscriptions.path) @Header("Cache-Control", "no-store")
  reportSubscriptions() { return this.invoke(who => createPublishingHttpHandlers(this.service.publishing).reportSubscriptions(who)); }
  reportSubscriptionCatalog(): ReturnType<ReturnType<typeof createPublishingHttpHandlers>["reportSubscriptionCatalog"]>;
  @Get(HTTP.reportSubscriptionCatalog.path) @Header("Cache-Control", "no-store")
  reportSubscriptionCatalog() { return this.invoke(who => createPublishingHttpHandlers(this.service.publishing).reportSubscriptionCatalog(who)); }
  newsSubscription(): ReturnType<ReturnType<typeof createPublishingHttpHandlers>["newsSubscription"]>;
  @Get(HTTP.newsSubscription.path) @Header("Cache-Control", "no-store")
  newsSubscription() { return this.invoke(who => createPublishingHttpHandlers(this.service.publishing).newsSubscription(who)); }
  newsSubscriptionSave(body: unknown): ReturnType<ReturnType<typeof createPublishingHttpHandlers>["newsSubscriptionSave"]>;
  @Post(HTTP.newsSubscriptionSave.path) @HttpCode(200)
  newsSubscriptionSave(@Body() body: unknown) { return this.invoke(who => createPublishingHttpHandlers(this.service.publishing).newsSubscriptionSave(who, body)); }
  reportSubscription(params: unknown): ReturnType<ReturnType<typeof createPublishingHttpHandlers>["reportSubscription"]>;
  @Get(HTTP.reportSubscription.path) @Header("Cache-Control", "no-store")
  reportSubscription(@Param() params: unknown) { return this.invoke(who => createPublishingHttpHandlers(this.service.publishing).reportSubscription(who, params)); }
  reportSubscriptionSave(body: unknown): ReturnType<ReturnType<typeof createPublishingHttpHandlers>["reportSubscriptionSave"]>;
  @Post(HTTP.reportSubscriptionSave.path) @HttpCode(200)
  reportSubscriptionSave(@Body() body: unknown) { return this.invoke(who => createPublishingHttpHandlers(this.service.publishing).reportSubscriptionSave(who, body)); }
  reportSubscriptionChange(params: unknown, body: unknown): ReturnType<ReturnType<typeof createPublishingHttpHandlers>["reportSubscriptionChange"]>;
  @Post(HTTP.reportSubscriptionChange.path) @HttpCode(200)
  reportSubscriptionChange(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => createPublishingHttpHandlers(this.service.publishing).reportSubscriptionChange(who, params, body)); }
  publishingOperation(params: unknown): ReturnType<ReturnType<typeof createPublishingHttpHandlers>["publishingOperation"]>;
  @Get(HTTP.publishingOperation.path) @Header("Cache-Control", "no-store")
  publishingOperation(@Param() params: unknown) { return this.invoke(who => createPublishingHttpHandlers(this.service.publishing).publishingOperation(who, params)); }
  selfReportSubscriptions(): ReturnType<ReturnType<typeof createPublishingClientHttpHandlers>["reportSubscriptions"]>;
  @Get(HTTP.selfReportSubscriptions.path) @Header("Cache-Control", "no-store")
  selfReportSubscriptions() { return this.invoke(who => createPublishingClientHttpHandlers(this.service.publishing).reportSubscriptions(who)); }
  selfReportSubscriptionCatalog(): ReturnType<ReturnType<typeof createPublishingClientHttpHandlers>["reportSubscriptionCatalog"]>;
  @Get(HTTP.selfReportSubscriptionCatalog.path) @Header("Cache-Control", "no-store")
  selfReportSubscriptionCatalog() { return this.invoke(who => createPublishingClientHttpHandlers(this.service.publishing).reportSubscriptionCatalog(who)); }
  selfNewsSubscription(): ReturnType<ReturnType<typeof createPublishingClientHttpHandlers>["newsSubscription"]>;
  @Get(HTTP.selfNewsSubscription.path) @Header("Cache-Control", "no-store")
  selfNewsSubscription() { return this.invoke(who => createPublishingClientHttpHandlers(this.service.publishing).newsSubscription(who)); }
  selfNewsSubscriptionSave(body: unknown): ReturnType<ReturnType<typeof createPublishingClientHttpHandlers>["newsSubscriptionSave"]>;
  @Post(HTTP.selfNewsSubscriptionSave.path) @HttpCode(200)
  selfNewsSubscriptionSave(@Body() body: unknown) { return this.invoke(who => createPublishingClientHttpHandlers(this.service.publishing).newsSubscriptionSave(who, body)); }
  selfReportSubscription(params: unknown): ReturnType<ReturnType<typeof createPublishingClientHttpHandlers>["reportSubscription"]>;
  @Get(HTTP.selfReportSubscription.path) @Header("Cache-Control", "no-store")
  selfReportSubscription(@Param() params: unknown) { return this.invoke(who => createPublishingClientHttpHandlers(this.service.publishing).reportSubscription(who, params)); }
  selfReportSubscriptionSave(body: unknown): ReturnType<ReturnType<typeof createPublishingClientHttpHandlers>["reportSubscriptionSave"]>;
  @Post(HTTP.selfReportSubscriptionSave.path) @HttpCode(200)
  selfReportSubscriptionSave(@Body() body: unknown) { return this.invoke(who => createPublishingClientHttpHandlers(this.service.publishing).reportSubscriptionSave(who, body)); }
  selfReportSubscriptionChange(params: unknown, body: unknown): ReturnType<ReturnType<typeof createPublishingClientHttpHandlers>["reportSubscriptionChange"]>;
  @Post(HTTP.selfReportSubscriptionChange.path) @HttpCode(200)
  selfReportSubscriptionChange(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => createPublishingClientHttpHandlers(this.service.publishing).reportSubscriptionChange(who, params, body)); }
  selfPublishingOperation(params: unknown): ReturnType<ReturnType<typeof createPublishingClientHttpHandlers>["publishingOperation"]>;
  @Get(HTTP.selfPublishingOperation.path) @Header("Cache-Control", "no-store")
  selfPublishingOperation(@Param() params: unknown) { return this.invoke(who => createPublishingClientHttpHandlers(this.service.publishing).publishingOperation(who, params)); }
  settlementPaymentOrders(params: unknown, body: unknown, query: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Get(HTTP.settlementPaymentOrders.path) @Header("Cache-Control", "no-store")
  settlementPaymentOrders(@Param() params: unknown, @Body() body: unknown, @Query() query: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "settlementPaymentOrders", who, params, body, query)); }
  settlementPaymentOrder(params: unknown, body: unknown, query: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Get(HTTP.settlementPaymentOrder.path) @Header("Cache-Control", "no-store")
  settlementPaymentOrder(@Param() params: unknown, @Body() body: unknown, @Query() query: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "settlementPaymentOrder", who, params, body, query)); }
  prepareSettlementPaymentOrder(params: unknown, body: unknown, query: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Post(HTTP.prepareSettlementPaymentOrder.path) @HttpCode(200)
  prepareSettlementPaymentOrder(@Param() params: unknown, @Body() body: unknown, @Query() query: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "prepareSettlementPaymentOrder", who, params, body, query)); }
  confirmSettlementPaymentOrder(params: unknown, body: unknown, query: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Post(HTTP.confirmSettlementPaymentOrder.path) @HttpCode(200)
  confirmSettlementPaymentOrder(@Param() params: unknown, @Body() body: unknown, @Query() query: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "confirmSettlementPaymentOrder", who, params, body, query)); }
  decideSettlementPaymentOrder(params: unknown, body: unknown, query: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Post(HTTP.decideSettlementPaymentOrder.path) @HttpCode(200)
  decideSettlementPaymentOrder(@Param() params: unknown, @Body() body: unknown, @Query() query: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "decideSettlementPaymentOrder", who, params, body, query)); }
  observeSettlementPaymentOrder(params: unknown, body: unknown, query: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Post(HTTP.observeSettlementPaymentOrder.path) @HttpCode(200)
  observeSettlementPaymentOrder(@Param() params: unknown, @Body() body: unknown, @Query() query: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "observeSettlementPaymentOrder", who, params, body, query)); }
  linkSettlementPaymentReceipt(params: unknown, body: unknown, query: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Post(HTTP.linkSettlementPaymentReceipt.path) @HttpCode(200)
  linkSettlementPaymentReceipt(@Param() params: unknown, @Body() body: unknown, @Query() query: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "linkSettlementPaymentReceipt", who, params, body, query)); }
  settlementSellerPaymentItems(params: unknown, body: unknown, query: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Get(HTTP.settlementSellerPaymentItems.path) @Header("Cache-Control", "no-store")
  settlementSellerPaymentItems(@Param() params: unknown, @Body() body: unknown, @Query() query: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "settlementSellerPaymentItems", who, params, body, query)); }
  settlementSellerPaymentItem(params: unknown, body: unknown, query: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Get(HTTP.settlementSellerPaymentItem.path) @Header("Cache-Control", "no-store")
  settlementSellerPaymentItem(@Param() params: unknown, @Body() body: unknown, @Query() query: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "settlementSellerPaymentItem", who, params, body, query)); }
  linkSettlementSellerPaymentReceipt(params: unknown, body: unknown, query: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Post(HTTP.linkSettlementSellerPaymentReceipt.path) @HttpCode(200)
  linkSettlementSellerPaymentReceipt(@Param() params: unknown, @Body() body: unknown, @Query() query: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "linkSettlementSellerPaymentReceipt", who, params, body, query)); }
  recordSettlementManualPaymentOutcome(params: unknown, body: unknown, query: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Post(HTTP.recordSettlementManualPaymentOutcome.path) @HttpCode(200)
  recordSettlementManualPaymentOutcome(@Param() params: unknown, @Body() body: unknown, @Query() query: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "recordSettlementManualPaymentOutcome", who, params, body, query)); }
  settlementPaymentAllocations(params: unknown, body: unknown, query: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Get(HTTP.settlementPaymentAllocations.path) @Header("Cache-Control", "no-store")
  settlementPaymentAllocations(@Param() params: unknown, @Body() body: unknown, @Query() query: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "settlementPaymentAllocations", who, params, body, query)); }
  settlementPaymentAllocation(params: unknown, body: unknown, query: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Get(HTTP.settlementPaymentAllocation.path) @Header("Cache-Control", "no-store")
  settlementPaymentAllocation(@Param() params: unknown, @Body() body: unknown, @Query() query: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "settlementPaymentAllocation", who, params, body, query)); }
  prepareSettlementPaymentAllocation(params: unknown, body: unknown, query: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Post(HTTP.prepareSettlementPaymentAllocation.path) @HttpCode(200)
  prepareSettlementPaymentAllocation(@Param() params: unknown, @Body() body: unknown, @Query() query: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "prepareSettlementPaymentAllocation", who, params, body, query)); }
  decideSettlementPaymentAllocation(params: unknown, body: unknown, query: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Post(HTTP.decideSettlementPaymentAllocation.path) @HttpCode(200)
  decideSettlementPaymentAllocation(@Param() params: unknown, @Body() body: unknown, @Query() query: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "decideSettlementPaymentAllocation", who, params, body, query)); }
  prepareSettlementAllocationReversal(params: unknown, body: unknown, query: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Post(HTTP.prepareSettlementAllocationReversal.path) @HttpCode(200)
  prepareSettlementAllocationReversal(@Param() params: unknown, @Body() body: unknown, @Query() query: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "prepareSettlementAllocationReversal", who, params, body, query)); }
  settlementAllocationReversal(params: unknown, body: unknown, query: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Get(HTTP.settlementAllocationReversal.path) @Header("Cache-Control", "no-store")
  settlementAllocationReversal(@Param() params: unknown, @Body() body: unknown, @Query() query: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "settlementAllocationReversal", who, params, body, query)); }
  decideSettlementAllocationReversal(params: unknown, body: unknown, query: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Post(HTTP.decideSettlementAllocationReversal.path) @HttpCode(200)
  decideSettlementAllocationReversal(@Param() params: unknown, @Body() body: unknown, @Query() query: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "decideSettlementAllocationReversal", who, params, body, query)); }
  customerPaymentOrder(params: unknown, body: unknown, query: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Get(HTTP.customerPaymentOrder.path) @Header("Cache-Control", "no-store")
  customerPaymentOrder(@Param() params: unknown, @Body() body: unknown, @Query() query: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "customerPaymentOrder", who, params, body, query)); }
  prepareCustomerPaymentOrder(params: unknown, body: unknown, query: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Post(HTTP.prepareCustomerPaymentOrder.path) @HttpCode(200)
  prepareCustomerPaymentOrder(@Param() params: unknown, @Body() body: unknown, @Query() query: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "prepareCustomerPaymentOrder", who, params, body, query)); }
  confirmCustomerPaymentOrder(params: unknown, body: unknown, query: unknown): ReturnType<typeof invokeFinanceHttp>;
  @Post(HTTP.confirmCustomerPaymentOrder.path) @HttpCode(200)
  confirmCustomerPaymentOrder(@Param() params: unknown, @Body() body: unknown, @Query() query: unknown) { return this.invoke(who => invokeFinanceHttp(this.service, "confirmCustomerPaymentOrder", who, params, body, query)); }
  customerMessages(query: unknown): ReturnType<ReturnType<typeof createCustomerCommunicationHttpHandlers>["customerMessages"]>;
  @Get(HTTP.customerMessages.path) @Header("Cache-Control", "no-store")
  customerMessages(@Query() query: unknown) { return this.invoke(who => createCustomerCommunicationHttpHandlers(this.service.customerCommunications).customerMessages(who, query)); }
  customerMessage(params: unknown): ReturnType<ReturnType<typeof createCustomerCommunicationHttpHandlers>["customerMessage"]>;
  @Get(HTTP.customerMessage.path) @Header("Cache-Control", "no-store")
  customerMessage(@Param() params: unknown) { return this.invoke(who => createCustomerCommunicationHttpHandlers(this.service.customerCommunications).customerMessage(who, params)); }
  customerMessageChange(body: unknown): ReturnType<ReturnType<typeof createCustomerCommunicationHttpHandlers>["customerMessageChange"]>;
  @Post(HTTP.customerMessageChange.path) @HttpCode(200)
  customerMessageChange(@Body() body: unknown) { return this.invoke(who => createCustomerCommunicationHttpHandlers(this.service.customerCommunications).customerMessageChange(who, body)); }
  customerSubscriptions(): ReturnType<ReturnType<typeof createCustomerCommunicationHttpHandlers>["customerSubscriptions"]>;
  @Get(HTTP.customerSubscriptions.path) @Header("Cache-Control", "no-store")
  customerSubscriptions() { return this.invoke(who => createCustomerCommunicationHttpHandlers(this.service.customerCommunications).customerSubscriptions(who)); }
  customerSubscribe(body: unknown): ReturnType<ReturnType<typeof createCustomerCommunicationHttpHandlers>["customerSubscribe"]>;
  @Post(HTTP.customerSubscribe.path) @HttpCode(200)
  customerSubscribe(@Body() body: unknown) { return this.invoke(who => createCustomerCommunicationHttpHandlers(this.service.customerCommunications).customerSubscribe(who, body)); }
  customerSupport(query: unknown): ReturnType<ReturnType<typeof createCustomerCommunicationHttpHandlers>["customerSupport"]>;
  @Get(HTTP.customerSupport.path) @Header("Cache-Control", "no-store")
  customerSupport(@Query() query: unknown) { return this.invoke(who => createCustomerCommunicationHttpHandlers(this.service.customerCommunications).customerSupport(who, query)); }
  customerSupportDetail(params: unknown): ReturnType<ReturnType<typeof createCustomerCommunicationHttpHandlers>["customerSupportDetail"]>;
  @Get(HTTP.customerSupportDetail.path) @Header("Cache-Control", "no-store")
  customerSupportDetail(@Param() params: unknown) { return this.invoke(who => createCustomerCommunicationHttpHandlers(this.service.customerCommunications).customerSupportDetail(who, params)); }
  customerSupportSubjects(query: unknown): ReturnType<ReturnType<typeof createCustomerCommunicationHttpHandlers>["customerSupportSubjects"]>;
  @Get(HTTP.customerSupportSubjects.path) @Header("Cache-Control", "no-store")
  customerSupportSubjects(@Query() query: unknown) { return this.invoke(who => createCustomerCommunicationHttpHandlers(this.service.customerCommunications).customerSupportSubjects(who, query)); }
  customerSupportSubject(query: unknown): ReturnType<ReturnType<typeof createCustomerCommunicationHttpHandlers>["customerSupportSubject"]>;
  @Get(HTTP.customerSupportSubject.path) @Header("Cache-Control", "no-store")
  customerSupportSubject(@Query() query: unknown) { return this.invoke(who => createCustomerCommunicationHttpHandlers(this.service.customerCommunications).customerSupportSubject(who, query)); }
  customerSupportCreate(body: unknown): ReturnType<ReturnType<typeof createCustomerCommunicationHttpHandlers>["customerSupportCreate"]>;
  @Post(HTTP.customerSupportCreate.path) @HttpCode(200)
  customerSupportCreate(@Body() body: unknown) { return this.invoke(who => createCustomerCommunicationHttpHandlers(this.service.customerCommunications).customerSupportCreate(who, body)); }
  customerSupportResponse(params: unknown, body: unknown): ReturnType<ReturnType<typeof createCustomerCommunicationHttpHandlers>["customerSupportResponse"]>;
  @Post(HTTP.customerSupportResponse.path) @HttpCode(200)
  customerSupportResponse(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => createCustomerCommunicationHttpHandlers(this.service.customerCommunications).customerSupportResponse(who, params, body)); }
  customerInboxOperation(params: unknown): ReturnType<ReturnType<typeof createCustomerCommunicationHttpHandlers>["customerInboxOperation"]>;
  @Get(HTTP.customerInboxOperation.path) @Header("Cache-Control", "no-store")
  customerInboxOperation(@Param() params: unknown) { return this.invoke(who => createCustomerCommunicationHttpHandlers(this.service.customerCommunications).customerInboxOperation(who, params)); }
  customerSubscriptionOperation(params: unknown): ReturnType<ReturnType<typeof createCustomerCommunicationHttpHandlers>["customerSubscriptionOperation"]>;
  @Get(HTTP.customerSubscriptionOperation.path) @Header("Cache-Control", "no-store")
  customerSubscriptionOperation(@Param() params: unknown) { return this.invoke(who => createCustomerCommunicationHttpHandlers(this.service.customerCommunications).customerSubscriptionOperation(who, params)); }
  customerSupportOperation(params: unknown): ReturnType<ReturnType<typeof createCustomerCommunicationHttpHandlers>["customerSupportOperation"]>;
  @Get(HTTP.customerSupportOperation.path) @Header("Cache-Control", "no-store")
  customerSupportOperation(@Param() params: unknown) { return this.invoke(who => createCustomerCommunicationHttpHandlers(this.service.customerCommunications).customerSupportOperation(who, params)); }
  attachmentInvoiceList(body: unknown): ReturnType<typeof invokeAttachmentHttp>;
  @Post(HTTP.attachmentInvoiceList.path) @HttpCode(200) @Header("Cache-Control", "private, no-store")
  attachmentInvoiceList(@Body() body: unknown) { return this.invoke(who => invokeAttachmentHttp(this.service, who, "attachmentInvoiceList", body)); }
  attachmentCloseoutList(body: unknown): ReturnType<typeof invokeAttachmentHttp>;
  @Post(HTTP.attachmentCloseoutList.path) @HttpCode(200) @Header("Cache-Control", "private, no-store")
  attachmentCloseoutList(@Body() body: unknown) { return this.invoke(who => invokeAttachmentHttp(this.service, who, "attachmentCloseoutList", body)); }
  attachmentMerchantList(body: unknown): ReturnType<typeof invokeAttachmentHttp>;
  @Post(HTTP.attachmentMerchantList.path) @HttpCode(200) @Header("Cache-Control", "private, no-store")
  attachmentMerchantList(@Body() body: unknown) { return this.invoke(who => invokeAttachmentHttp(this.service, who, "attachmentMerchantList", body)); }
  attachmentPortalList(body: unknown): ReturnType<typeof invokeAttachmentHttp>;
  @Post(HTTP.attachmentPortalList.path) @HttpCode(200) @Header("Cache-Control", "private, no-store")
  attachmentPortalList(@Body() body: unknown) { return this.invoke(who => invokeAttachmentHttp(this.service, who, "attachmentPortalList", body)); }
  attachmentClientPortalList(body: unknown): ReturnType<typeof invokeAttachmentHttp>;
  @Post(HTTP.attachmentClientPortalList.path) @HttpCode(200) @Header("Cache-Control", "private, no-store")
  attachmentClientPortalList(@Body() body: unknown) { return this.invoke(who => invokeAttachmentHttp(this.service, who, "attachmentClientPortalList", body)); }
  attachmentClientInvoiceList(body: unknown): ReturnType<typeof invokeAttachmentHttp>;
  @Post(HTTP.attachmentClientInvoiceList.path) @HttpCode(200) @Header("Cache-Control", "private, no-store")
  attachmentClientInvoiceList(@Body() body: unknown) { return this.invoke(who => invokeAttachmentHttp(this.service, who, "attachmentClientInvoiceList", body)); }
  attachmentInvoiceCreateUpload(body: unknown): ReturnType<typeof invokeAttachmentHttp>;
  @Post(HTTP.attachmentInvoiceCreateUpload.path) @HttpCode(200) @Header("Cache-Control", "private, no-store")
  attachmentInvoiceCreateUpload(@Body() body: unknown) { return this.invoke(who => invokeAttachmentHttp(this.service, who, "attachmentInvoiceCreateUpload", body)); }
  attachmentInvoiceReadUpload(body: unknown): ReturnType<typeof invokeAttachmentHttp>;
  @Post(HTTP.attachmentInvoiceReadUpload.path) @HttpCode(200) @Header("Cache-Control", "private, no-store")
  attachmentInvoiceReadUpload(@Body() body: unknown) { return this.invoke(who => invokeAttachmentHttp(this.service, who, "attachmentInvoiceReadUpload", body)); }
  attachmentInvoiceReadUploadKey(body: unknown): ReturnType<typeof invokeAttachmentHttp>;
  @Post(HTTP.attachmentInvoiceReadUploadKey.path) @HttpCode(200) @Header("Cache-Control", "private, no-store")
  attachmentInvoiceReadUploadKey(@Body() body: unknown) { return this.invoke(who => invokeAttachmentHttp(this.service, who, "attachmentInvoiceReadUploadKey", body)); }
  attachmentInvoiceCompleteUpload(body: unknown): ReturnType<typeof invokeAttachmentHttp>;
  @Post(HTTP.attachmentInvoiceCompleteUpload.path) @HttpCode(200) @Header("Cache-Control", "private, no-store")
  attachmentInvoiceCompleteUpload(@Body() body: unknown) { return this.invoke(who => invokeAttachmentHttp(this.service, who, "attachmentInvoiceCompleteUpload", body)); }
  attachmentInvoiceInspect(body: unknown): ReturnType<typeof invokeAttachmentHttp>;
  @Post(HTTP.attachmentInvoiceInspect.path) @HttpCode(200) @Header("Cache-Control", "private, no-store")
  attachmentInvoiceInspect(@Body() body: unknown) { return this.invoke(who => invokeAttachmentHttp(this.service, who, "attachmentInvoiceInspect", body)); }
  attachmentInvoiceDownload(body: unknown): ReturnType<typeof invokeAttachmentHttp>;
  @Post(HTTP.attachmentInvoiceDownload.path) @HttpCode(200) @Header("Cache-Control", "private, no-store")
  attachmentInvoiceDownload(@Body() body: unknown) { return this.invoke(who => invokeAttachmentHttp(this.service, who, "attachmentInvoiceDownload", body)); }
  attachmentCloseoutCreateUpload(body: unknown): ReturnType<typeof invokeAttachmentHttp>;
  @Post(HTTP.attachmentCloseoutCreateUpload.path) @HttpCode(200) @Header("Cache-Control", "private, no-store")
  attachmentCloseoutCreateUpload(@Body() body: unknown) { return this.invoke(who => invokeAttachmentHttp(this.service, who, "attachmentCloseoutCreateUpload", body)); }
  attachmentCloseoutReadUpload(body: unknown): ReturnType<typeof invokeAttachmentHttp>;
  @Post(HTTP.attachmentCloseoutReadUpload.path) @HttpCode(200) @Header("Cache-Control", "private, no-store")
  attachmentCloseoutReadUpload(@Body() body: unknown) { return this.invoke(who => invokeAttachmentHttp(this.service, who, "attachmentCloseoutReadUpload", body)); }
  attachmentCloseoutReadUploadKey(body: unknown): ReturnType<typeof invokeAttachmentHttp>;
  @Post(HTTP.attachmentCloseoutReadUploadKey.path) @HttpCode(200) @Header("Cache-Control", "private, no-store")
  attachmentCloseoutReadUploadKey(@Body() body: unknown) { return this.invoke(who => invokeAttachmentHttp(this.service, who, "attachmentCloseoutReadUploadKey", body)); }
  attachmentCloseoutCompleteUpload(body: unknown): ReturnType<typeof invokeAttachmentHttp>;
  @Post(HTTP.attachmentCloseoutCompleteUpload.path) @HttpCode(200) @Header("Cache-Control", "private, no-store")
  attachmentCloseoutCompleteUpload(@Body() body: unknown) { return this.invoke(who => invokeAttachmentHttp(this.service, who, "attachmentCloseoutCompleteUpload", body)); }
  attachmentCloseoutInspect(body: unknown): ReturnType<typeof invokeAttachmentHttp>;
  @Post(HTTP.attachmentCloseoutInspect.path) @HttpCode(200) @Header("Cache-Control", "private, no-store")
  attachmentCloseoutInspect(@Body() body: unknown) { return this.invoke(who => invokeAttachmentHttp(this.service, who, "attachmentCloseoutInspect", body)); }
  attachmentCloseoutDownload(body: unknown): ReturnType<typeof invokeAttachmentHttp>;
  @Post(HTTP.attachmentCloseoutDownload.path) @HttpCode(200) @Header("Cache-Control", "private, no-store")
  attachmentCloseoutDownload(@Body() body: unknown) { return this.invoke(who => invokeAttachmentHttp(this.service, who, "attachmentCloseoutDownload", body)); }
  attachmentMerchantCreateUpload(body: unknown): ReturnType<typeof invokeAttachmentHttp>;
  @Post(HTTP.attachmentMerchantCreateUpload.path) @HttpCode(200) @Header("Cache-Control", "private, no-store")
  attachmentMerchantCreateUpload(@Body() body: unknown) { return this.invoke(who => invokeAttachmentHttp(this.service, who, "attachmentMerchantCreateUpload", body)); }
  attachmentMerchantReadUpload(body: unknown): ReturnType<typeof invokeAttachmentHttp>;
  @Post(HTTP.attachmentMerchantReadUpload.path) @HttpCode(200) @Header("Cache-Control", "private, no-store")
  attachmentMerchantReadUpload(@Body() body: unknown) { return this.invoke(who => invokeAttachmentHttp(this.service, who, "attachmentMerchantReadUpload", body)); }
  attachmentMerchantReadUploadKey(body: unknown): ReturnType<typeof invokeAttachmentHttp>;
  @Post(HTTP.attachmentMerchantReadUploadKey.path) @HttpCode(200) @Header("Cache-Control", "private, no-store")
  attachmentMerchantReadUploadKey(@Body() body: unknown) { return this.invoke(who => invokeAttachmentHttp(this.service, who, "attachmentMerchantReadUploadKey", body)); }
  attachmentMerchantCompleteUpload(body: unknown): ReturnType<typeof invokeAttachmentHttp>;
  @Post(HTTP.attachmentMerchantCompleteUpload.path) @HttpCode(200) @Header("Cache-Control", "private, no-store")
  attachmentMerchantCompleteUpload(@Body() body: unknown) { return this.invoke(who => invokeAttachmentHttp(this.service, who, "attachmentMerchantCompleteUpload", body)); }
  attachmentMerchantInspect(body: unknown): ReturnType<typeof invokeAttachmentHttp>;
  @Post(HTTP.attachmentMerchantInspect.path) @HttpCode(200) @Header("Cache-Control", "private, no-store")
  attachmentMerchantInspect(@Body() body: unknown) { return this.invoke(who => invokeAttachmentHttp(this.service, who, "attachmentMerchantInspect", body)); }
  attachmentMerchantDownload(body: unknown): ReturnType<typeof invokeAttachmentHttp>;
  @Post(HTTP.attachmentMerchantDownload.path) @HttpCode(200) @Header("Cache-Control", "private, no-store")
  attachmentMerchantDownload(@Body() body: unknown) { return this.invoke(who => invokeAttachmentHttp(this.service, who, "attachmentMerchantDownload", body)); }
  attachmentPortalCreateUpload(body: unknown): ReturnType<typeof invokeAttachmentHttp>;
  @Post(HTTP.attachmentPortalCreateUpload.path) @HttpCode(200) @Header("Cache-Control", "private, no-store")
  attachmentPortalCreateUpload(@Body() body: unknown) { return this.invoke(who => invokeAttachmentHttp(this.service, who, "attachmentPortalCreateUpload", body)); }
  attachmentPortalReadUpload(body: unknown): ReturnType<typeof invokeAttachmentHttp>;
  @Post(HTTP.attachmentPortalReadUpload.path) @HttpCode(200) @Header("Cache-Control", "private, no-store")
  attachmentPortalReadUpload(@Body() body: unknown) { return this.invoke(who => invokeAttachmentHttp(this.service, who, "attachmentPortalReadUpload", body)); }
  attachmentPortalReadUploadKey(body: unknown): ReturnType<typeof invokeAttachmentHttp>;
  @Post(HTTP.attachmentPortalReadUploadKey.path) @HttpCode(200) @Header("Cache-Control", "private, no-store")
  attachmentPortalReadUploadKey(@Body() body: unknown) { return this.invoke(who => invokeAttachmentHttp(this.service, who, "attachmentPortalReadUploadKey", body)); }
  attachmentPortalCompleteUpload(body: unknown): ReturnType<typeof invokeAttachmentHttp>;
  @Post(HTTP.attachmentPortalCompleteUpload.path) @HttpCode(200) @Header("Cache-Control", "private, no-store")
  attachmentPortalCompleteUpload(@Body() body: unknown) { return this.invoke(who => invokeAttachmentHttp(this.service, who, "attachmentPortalCompleteUpload", body)); }
  attachmentPortalInspect(body: unknown): ReturnType<typeof invokeAttachmentHttp>;
  @Post(HTTP.attachmentPortalInspect.path) @HttpCode(200) @Header("Cache-Control", "private, no-store")
  attachmentPortalInspect(@Body() body: unknown) { return this.invoke(who => invokeAttachmentHttp(this.service, who, "attachmentPortalInspect", body)); }
  attachmentPortalDownload(body: unknown): ReturnType<typeof invokeAttachmentHttp>;
  @Post(HTTP.attachmentPortalDownload.path) @HttpCode(200) @Header("Cache-Control", "private, no-store")
  attachmentPortalDownload(@Body() body: unknown) { return this.invoke(who => invokeAttachmentHttp(this.service, who, "attachmentPortalDownload", body)); }
  attachmentClientPortalCreateUpload(body: unknown): ReturnType<typeof invokeAttachmentHttp>;
  @Post(HTTP.attachmentClientPortalCreateUpload.path) @HttpCode(200) @Header("Cache-Control", "private, no-store")
  attachmentClientPortalCreateUpload(@Body() body: unknown) { return this.invoke(who => invokeAttachmentHttp(this.service, who, "attachmentClientPortalCreateUpload", body)); }
  attachmentClientPortalReadUpload(body: unknown): ReturnType<typeof invokeAttachmentHttp>;
  @Post(HTTP.attachmentClientPortalReadUpload.path) @HttpCode(200) @Header("Cache-Control", "private, no-store")
  attachmentClientPortalReadUpload(@Body() body: unknown) { return this.invoke(who => invokeAttachmentHttp(this.service, who, "attachmentClientPortalReadUpload", body)); }
  attachmentClientPortalReadUploadKey(body: unknown): ReturnType<typeof invokeAttachmentHttp>;
  @Post(HTTP.attachmentClientPortalReadUploadKey.path) @HttpCode(200) @Header("Cache-Control", "private, no-store")
  attachmentClientPortalReadUploadKey(@Body() body: unknown) { return this.invoke(who => invokeAttachmentHttp(this.service, who, "attachmentClientPortalReadUploadKey", body)); }
  attachmentClientPortalCompleteUpload(body: unknown): ReturnType<typeof invokeAttachmentHttp>;
  @Post(HTTP.attachmentClientPortalCompleteUpload.path) @HttpCode(200) @Header("Cache-Control", "private, no-store")
  attachmentClientPortalCompleteUpload(@Body() body: unknown) { return this.invoke(who => invokeAttachmentHttp(this.service, who, "attachmentClientPortalCompleteUpload", body)); }
  attachmentClientPortalInspect(body: unknown): ReturnType<typeof invokeAttachmentHttp>;
  @Post(HTTP.attachmentClientPortalInspect.path) @HttpCode(200) @Header("Cache-Control", "private, no-store")
  attachmentClientPortalInspect(@Body() body: unknown) { return this.invoke(who => invokeAttachmentHttp(this.service, who, "attachmentClientPortalInspect", body)); }
  attachmentClientPortalDownload(body: unknown): ReturnType<typeof invokeAttachmentHttp>;
  @Post(HTTP.attachmentClientPortalDownload.path) @HttpCode(200) @Header("Cache-Control", "private, no-store")
  attachmentClientPortalDownload(@Body() body: unknown) { return this.invoke(who => invokeAttachmentHttp(this.service, who, "attachmentClientPortalDownload", body)); }
  attachmentClientInvoiceInspect(body: unknown): ReturnType<typeof invokeAttachmentHttp>;
  @Post(HTTP.attachmentClientInvoiceInspect.path) @HttpCode(200) @Header("Cache-Control", "private, no-store")
  attachmentClientInvoiceInspect(@Body() body: unknown) { return this.invoke(who => invokeAttachmentHttp(this.service, who, "attachmentClientInvoiceInspect", body)); }
  attachmentClientInvoiceDownload(body: unknown): ReturnType<typeof invokeAttachmentHttp>;
  @Post(HTTP.attachmentClientInvoiceDownload.path) @HttpCode(200) @Header("Cache-Control", "private, no-store")
  attachmentClientInvoiceDownload(@Body() body: unknown) { return this.invoke(who => invokeAttachmentHttp(this.service, who, "attachmentClientInvoiceDownload", body)); }
  @Get(HTTP.portalClientMedia.path) @Header("Cache-Control", "private, no-store")
  @Header("X-Content-Type-Options", "nosniff") @Header("Cross-Origin-Resource-Policy", "same-origin")
  @SetMetadata(RAW_HTTP_RESPONSE, true)
  portalClientMedia(@Param() params: unknown) {
    return this.invoke(async who => {
      const file = await this.service.readPortalMedia(who, params);
      return new StreamableFile(file.content, { type: file.mimeType, length: file.sizeBytes,
        disposition: `inline; filename*=UTF-8''${encodeURIComponent(file.fileName).replace(/['()*]/g, c => `%${c.charCodeAt(0).toString(16)}`)}` });
    });
  }
  private async invoke<T>(work: (who: CorePrincipal) => Promise<T>) {
    return invokeMultimodalHttp(this.principal, work);
  }
}
@Module({})
export class MultimodalHttpModule {
  static registerFactory(options: { imports?: ModuleMetadata["imports"] } & Pick<FactoryProvider<MultimodalHttpApplication>, "inject" | "useFactory">): DynamicModule {
    return { module: MultimodalHttpModule, imports: options.imports ?? [], controllers: [MultimodalController, WebsiteChannelController, ...MULTIMODAL_SUBDOMAIN_CONTROLLERS], providers: [
      { provide: applicationToken, inject: options.inject ?? [], useFactory: options.useFactory },
      { provide: MultimodalService, inject: [applicationToken], useFactory: (application: MultimodalHttpApplication) => application.service },
      { provide: MULTIMODAL_HTTP_SERVICE, useExisting: MultimodalService },
      { provide: principalToken, inject: [applicationToken], useFactory: (application: MultimodalHttpApplication) => application.httpPrincipals },
      ...MULTIMODAL_SUBDOMAIN_PROVIDERS
    ] };
  }
}
