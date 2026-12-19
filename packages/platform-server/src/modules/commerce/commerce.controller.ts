/** 经营HTTP仅调用正式服务；租户来自原ALS，匿名开通只认原验证/恢复凭证，回调核原字节。 */
import { BadRequestException, Body, Controller, Get, Header, Inject, Param, Post, Put, Req } from "@nestjs/common";
import { requireRequestTenantId } from "../../common/request-identity";
import { clientAddress } from "../public-rate-limit/postgres-rate-limit";
import { COMMERCE_SCHEMAS } from "./commerce-http-contract";
import { PLATFORM_COMMERCE, type PlatformCommerceRuntime } from "./commerce-runtime";
type Request = { ip?: string; socket?: { remoteAddress?: string }; rawBody?: Buffer; headers: Record<string, string | string[] | undefined> };
function parse<K extends keyof typeof COMMERCE_SCHEMAS>(name: K, input: unknown): import("zod").infer<typeof COMMERCE_SCHEMAS[K]> {
  const result = COMMERCE_SCHEMAS[name].safeParse(input);
  if (!result.success) throw new BadRequestException({ code: "commerce_invalid_input", fields: result.error.issues.map(issue => ({ path: issue.path.join("."), message: issue.message })) });
  return result.data as import("zod").infer<typeof COMMERCE_SCHEMAS[K]>;
}
const id = (value: string) => parse("Id", value);

@Controller("public/commerce")
export class CommercePublicController {
  constructor(@Inject(PLATFORM_COMMERCE) private readonly app: PlatformCommerceRuntime) {}
  @Get() @Header("Cache-Control", "no-store") availability() { return this.app.onboarding.availability(); }
  @Post("start") @Header("Cache-Control", "no-store") async start(@Body() input: unknown, @Req() req: Request) {
    await this.app.onboarding.rate(clientAddress(req), "start"); return this.app.onboarding.start(parse("Start", input));
  }
  @Post("read") @Header("Cache-Control", "no-store") async read(@Body() input: unknown, @Req() req: Request) {
    await this.app.onboarding.rate(clientAddress(req), "read"); const body = parse("Recover", input); return this.app.onboarding.read(body.operationKey, body.recoverySecret);
  }
  @Post("verify") @Header("Cache-Control", "no-store") async verify(@Body() input: unknown, @Req() req: Request) {
    await this.app.onboarding.rate(clientAddress(req), "verify"); return this.app.onboarding.verify(parse("Verify", input).token);
  }
  @Post("finish") @Header("Cache-Control", "no-store") async finish(@Body() input: unknown, @Req() req: Request) {
    await this.app.onboarding.rate(clientAddress(req), "finish"); return this.app.onboarding.finish(parse("Finish", input));
  }
  @Post("dispatch-original") @Header("Cache-Control", "no-store") async dispatch(@Body() input: unknown, @Req() req: Request) {
    await this.app.onboarding.rate(clientAddress(req), "start"); const body = parse("Recover", input);
    return this.app.onboarding.dispatchOriginal(body.operationKey, body.recoverySecret);
  }
  @Post("stripe/:configId") @Header("Cache-Control", "no-store") webhook(@Param("configId") configId: string, @Req() req: Request) {
    const signature = req.headers["stripe-signature"];
    if (!Buffer.isBuffer(req.rawBody) || typeof signature !== "string") throw new BadRequestException("宿主须提供原始回调字节及单一Stripe签名头");
    return this.app.payments.webhook(id(configId), req.rawBody, signature);
  }
}
@Controller("platform/commerce")
export class CommerceTenantController {
  constructor(@Inject(PLATFORM_COMMERCE) private readonly app: PlatformCommerceRuntime) {}
  @Get() tenant() { return this.app.billing.tenant(requireRequestTenantId()); }
  @Get("plans") plans() { return this.app.catalog.list(); }
  @Post("preview") preview(@Body() input: unknown) { return this.app.billing.preview(requireRequestTenantId(), parse("PreviewRequest", input)); }
  @Get("invoices") invoices() { return this.app.billing.list(requireRequestTenantId()); }
  @Post("invoices") create(@Body() input: unknown) { return this.app.billing.createInvoice(requireRequestTenantId(), parse("CreateInvoice", input)); }
  @Post("invoice-result") original(@Body() input: unknown) { return this.app.billing.original(requireRequestTenantId(), parse("Key", input).operationKey); }
  @Get("invoices/:id") invoice(@Param("id") value: string) { return this.app.billing.invoice(requireRequestTenantId(), id(value)); }
  @Post("invoices/:id/void") void(@Param("id") value: string, @Body() input: unknown) { return this.app.billing.void(requireRequestTenantId(), id(value), parse("Reason", input).reason); }
  @Post("invoices/:id/stripe") stripe(@Param("id") value: string, @Body() input: unknown) { return this.app.payments.createStripe(requireRequestTenantId(), id(value), parse("Key", input).operationKey); }
  @Get("payments/:id") payment(@Param("id") value: string) { return this.app.payments.readPayment(requireRequestTenantId(), id(value)); }
  @Post("payments/:id/query") query(@Param("id") value: string, @Body() input: unknown) { parse("Empty", input); return this.app.payments.query(requireRequestTenantId(), id(value)); }
  @Post("payment-result") originalPayment(@Body() input: unknown) { return this.app.payments.originalPayment(requireRequestTenantId(), parse("Key", input).operationKey); }
  @Post("payments/:id/dispatch") dispatchPayment(@Param("id") value: string, @Body() input: unknown) { parse("Empty", input); return this.app.payments.dispatchPayment(requireRequestTenantId(), id(value)); }
  @Post("payments/:id/cancel-prepared") cancelPrepared(@Param("id") value: string, @Body() input: unknown) { parse("Empty", input); return this.app.payments.cancelPreparedPayment(requireRequestTenantId(), id(value)); }
}
@Controller("platform/commerce-operator")
export class CommerceOperatorController {
  constructor(@Inject(PLATFORM_COMMERCE) private readonly app: PlatformCommerceRuntime) {}
  @Get("config") config() { return this.app.configs.read(); }
  @Put("config") saveConfig(@Body() input: unknown) { return this.app.configs.save(parse("SaveConfig", input)); }
  @Get("plans") plans() { return this.app.catalog.list(true); }
  @Post("plans") publish(@Body() input: unknown) { return this.app.catalog.publish(parse("Publish", input)); }
  @Post("plan-result") planResult(@Body() input: unknown) { return this.app.catalog.observePublication(parse("Publish", input)); }
  @Post("plans/:id/retire") retire(@Param("id") value: string, @Body() input: unknown) { parse("Empty", input); return this.app.catalog.retire(id(value)); }
  @Get("tenants/:tenantId") tenant(@Param("tenantId") tenantId: string) { return this.app.billing.tenant(id(tenantId), true); }
  @Get("tenants/:tenantId/invoices") invoices(@Param("tenantId") tenantId: string) { return this.app.billing.list(id(tenantId), true); }
  @Get("tenants/:tenantId/invoices/:id") invoice(@Param("tenantId") tenantId: string, @Param("id") value: string) { return this.app.billing.invoice(id(tenantId), id(value), true); }
  @Post("tenants/:tenantId/preview") preview(@Param("tenantId") tenantId: string, @Body() input: unknown) { return this.app.billing.preview(id(tenantId), parse("PreviewRequest", input), true); }
  @Post("tenants/:tenantId/invoices") create(@Param("tenantId") tenantId: string, @Body() input: unknown) { return this.app.billing.createInvoice(id(tenantId), parse("CreateInvoice", input), true); }
  @Post("tenants/:tenantId/invoices/:id/manual") manual(@Param("tenantId") tenantId: string, @Param("id") value: string, @Body() input: unknown) { return this.app.billing.confirmManual(id(tenantId), id(value), parse("Manual", input)); }
  @Post("tenants/:tenantId/invoices/:id/resolve") resolve(@Param("tenantId") tenantId: string, @Param("id") value: string, @Body() input: unknown) { return this.app.billing.resolvePaid(id(tenantId), id(value), parse("ResolveInvoice", input)); }
  @Post("tenants/:tenantId/invoice-result") originalInvoice(@Param("tenantId") tenantId: string, @Body() input: unknown) { return this.app.billing.original(id(tenantId), parse("Key", input).operationKey, true); }
  @Post("tenants/:tenantId/invoices/:id/void") void(@Param("tenantId") tenantId: string, @Param("id") value: string, @Body() input: unknown) { return this.app.billing.void(id(tenantId), id(value), parse("Reason", input).reason, true); }
  @Post("tenants/:tenantId/payments/:id/query") queryPayment(@Param("tenantId") tenantId: string, @Param("id") value: string, @Body() input: unknown) { parse("Empty", input); return this.app.payments.query(id(tenantId), id(value), true); }
  @Post("tenants/:tenantId/payment-result") originalPayment(@Param("tenantId") tenantId: string, @Body() input: unknown) { return this.app.payments.originalPayment(id(tenantId), parse("Key", input).operationKey, true); }
  @Post("tenants/:tenantId/refunds") refund(@Param("tenantId") tenantId: string, @Body() input: unknown) { return this.app.payments.refund(id(tenantId), parse("RefundRequest", input)); }
  @Get("tenants/:tenantId/refunds/:id") refundResult(@Param("tenantId") tenantId: string, @Param("id") value: string) { return this.app.payments.readRefund(id(tenantId), id(value)); }
  @Post("tenants/:tenantId/refunds/:id/manual") manualRefund(@Param("tenantId") tenantId: string, @Param("id") value: string, @Body() input: unknown) { return this.app.payments.confirmManualRefund(id(tenantId), id(value), parse("ManualRefund", input).externalReference); }
  @Post("tenants/:tenantId/refunds/:id/query") queryRefund(@Param("tenantId") tenantId: string, @Param("id") value: string, @Body() input: unknown) { parse("Empty", input); return this.app.payments.queryRefund(id(tenantId), id(value)); }
  @Post("tenants/:tenantId/refund-result") originalRefund(@Param("tenantId") tenantId: string, @Body() input: unknown) { return this.app.payments.originalRefundByKey(id(tenantId), parse("Key", input).operationKey); }
  @Post("tenants/:tenantId/refunds/:id/dispatch") dispatchRefund(@Param("tenantId") tenantId: string, @Param("id") value: string, @Body() input: unknown) { parse("Empty", input); return this.app.payments.dispatchRefund(id(tenantId), id(value)); }
}
