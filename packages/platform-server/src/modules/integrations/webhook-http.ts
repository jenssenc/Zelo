/** 原Guard上的可选Webhook管理与签名接收。接收只持久化；原业务推进必须显式调用并沿原服务范围。
 * 接收响应使用同源协议原文，不包平台信封；rawBody必须由宿主原Nest启动选项保留。 */
import { BadRequestException, Body, Controller, Get, Inject, Module, Param, Post, Put, Query, Req, UnauthorizedException,
  type CanActivate, type DynamicModule, type ExecutionContext, type FactoryProvider, type ModuleMetadata } from "@nestjs/common";
import { firstValueFrom, isObservable } from "rxjs";
import { WEBHOOK_REQUEST_SCHEMAS, WebhookIdSchema } from "@rental-os/core-contracts/external-webhooks";
import { WEBHOOK_MANAGEMENT_PATH, WEBHOOK_RECEIVER_PATH } from "@rental-os/platform-contracts/external-webhooks";
import { SERVICE_IDENTITIES_PERMISSION } from "@rental-os/platform-contracts/service-identities";
import { indexHttpOperations, normalizeHttpReadMethod } from "../../common/http-operation-index";
import { RAW_HTTP_RESPONSE } from "../../common/request-id.interceptor";
import { getRequestIdentity } from "../../common/request-identity";
import { matchableRequestPath } from "../../common/request-path";
import { hasEffectivePermission } from "../../permission-match";
import type { RegisteredCoreHttpAccess } from "../../platform-auth.guard";
import type { WebhookApplication } from "./webhooks";
import type { WebhookTransaction } from "./webhook-store";

export const PLATFORM_WEBHOOKS = Symbol("platform.external-webhooks.runtime");
export interface WebhookHttpRuntime<Tx extends WebhookTransaction = WebhookTransaction> {
  application: WebhookApplication<Tx>;
  limit(request: { ip?: string; socket?: { remoteAddress?: string } }): Promise<void>;
}
interface WebhookRequest { method: string; url: string; rawBody?: Buffer;
  headers: Record<string, string | string[] | undefined>; ip?: string; socket?: { remoteAddress?: string } }
function parse<T>(schema: { parse(value: unknown): T }, input: unknown): T {
  try { return schema.parse(input); } catch { throw new BadRequestException("Webhook请求不符合正式合同"); }
}
@Controller(WEBHOOK_MANAGEMENT_PATH)
export class WebhookManagementController {
  constructor(@Inject(PLATFORM_WEBHOOKS) private readonly runtime: WebhookHttpRuntime) {}
  @Get() list() { return this.runtime.application.list(); }
  @Post() create(@Body() input: unknown) { return this.runtime.application.save(parse(WEBHOOK_REQUEST_SCHEMAS.Create, input)); }
  @Put(":id") update(@Param("id") id: string, @Body() input: unknown) {
    const { revision, ...definition } = parse(WEBHOOK_REQUEST_SCHEMAS.Update, input);
    return this.runtime.application.save(definition, { id: parse(WebhookIdSchema, id), revision });
  }
  @Post(":id/enabled") enabled(@Param("id") id: string, @Body() input: unknown) {
    const value = parse(WEBHOOK_REQUEST_SCHEMAS.Enable, input);
    return this.runtime.application.setEnabled(parse(WebhookIdSchema, id), value.revision, value.enabled);
  }
  @Post(":id/rotate") rotate(@Param("id") id: string, @Body() input: unknown) {
    const value = parse(WEBHOOK_REQUEST_SCHEMAS.Rotate, input);
    return this.runtime.application.rotate(parse(WebhookIdSchema, id), value.revision, value.overlapSeconds);
  }
  @Post(":id/import-key") importKey(@Param("id") id: string, @Body() input: unknown) {
    const value = parse(WEBHOOK_REQUEST_SCHEMAS.ImportKey, input);
    return this.runtime.application.rotate(parse(WebhookIdSchema, id), value.revision, value.overlapSeconds, value.key);
  }
  @Get("deliveries") deliveries(@Query() input: unknown) {
    return this.runtime.application.deliveries(parse(WEBHOOK_REQUEST_SCHEMAS.Query, input).cursor ?? null);
  }
  @Get("receipts") receipts(@Query() input: unknown) {
    return this.runtime.application.receipts(parse(WEBHOOK_REQUEST_SCHEMAS.Query, input).cursor ?? null);
  }
  @Post("advance") advance(@Body() input: unknown) { return this.runtime.application.advance(parse(WEBHOOK_REQUEST_SCHEMAS.Advance, input).limit); }
  @Post("deliveries/:id/reconcile") reconcile(@Param("id") id: string, @Body() input: unknown) {
    parse(WEBHOOK_REQUEST_SCHEMAS.Empty, input ?? {}); return this.runtime.application.reconcile(parse(WebhookIdSchema, id));
  }
  @Post("receipts/:id/process") process(@Param("id") id: string, @Body() input: unknown) {
    parse(WEBHOOK_REQUEST_SCHEMAS.Empty, input ?? {}); return this.runtime.application.processReceipt(parse(WebhookIdSchema, id));
  }
  @Post("prune") prune(@Body() input: unknown) { parse(WEBHOOK_REQUEST_SCHEMAS.Empty, input ?? {}); return this.runtime.application.prune(); }
}
@Controller(WEBHOOK_RECEIVER_PATH)
export class WebhookReceiverController {
  constructor(@Inject(PLATFORM_WEBHOOKS) private readonly runtime: WebhookHttpRuntime) {}
  private async signed<T>(request: WebhookRequest, work: () => Promise<T>) {
    await this.runtime.limit(request);
    try { return await work(); } catch (error) {
      if (error instanceof Error && /^(?:webhook_signature_|webhook_signing_key_)/u.test(error.message))
        throw new UnauthorizedException("Webhook签名、时效或密钥无效");
      throw error;
    }
  }
  @Post(":id") receive(@Param("id") id: string, @Req() request: WebhookRequest) {
    if (!Buffer.isBuffer(request.rawBody)) throw new BadRequestException("宿主未保留Webhook原始请求字节");
    return this.signed(request, () => this.runtime.application.receive(parse(WebhookIdSchema, id), request.rawBody!, request.headers));
  }
  @Get(":id") query(@Param("id") id: string, @Req() request: WebhookRequest) {
    return this.signed(request, () => this.runtime.application.queryReceipt(parse(WebhookIdSchema, id), request.headers));
  }
}
for (const name of ["receive", "query"] as const) Reflect.defineMetadata(RAW_HTTP_RESPONSE, true, WebhookReceiverController.prototype[name]);
@Module({})
export class PlatformWebhooksModule {
  static register<Tx extends WebhookTransaction>(options: { imports?: ModuleMetadata["imports"]; provider: FactoryProvider<WebhookHttpRuntime<Tx>> }): DynamicModule {
    return { module: PlatformWebhooksModule, imports: options.imports, controllers: [WebhookManagementController, WebhookReceiverController],
      providers: [{ ...options.provider, provide: PLATFORM_WEBHOOKS }], exports: [PLATFORM_WEBHOOKS] };
  }
}
export const WEBHOOK_HTTP_OPERATIONS: readonly { method: "GET" | "POST" | "PUT"; suffix: string; request?: keyof typeof WEBHOOK_REQUEST_SCHEMAS }[] = [
  { method: "GET", suffix: "" }, { method: "POST", suffix: "", request: "Create" }, { method: "PUT", suffix: "/{id}", request: "Update" },
  { method: "POST", suffix: "/{id}/enabled", request: "Enable" }, { method: "POST", suffix: "/{id}/rotate", request: "Rotate" },
  { method: "POST", suffix: "/{id}/import-key", request: "ImportKey" }, { method: "GET", suffix: "/deliveries", request: "Query" },
  { method: "GET", suffix: "/receipts", request: "Query" }, { method: "POST", suffix: "/advance", request: "Advance" },
  { method: "POST", suffix: "/deliveries/{id}/reconcile", request: "Empty" },
  { method: "POST", suffix: "/receipts/{id}/process", request: "Empty" }, { method: "POST", suffix: "/prune", request: "Empty" }
];
const webhookReceiverPattern = new RegExp(`^${WEBHOOK_RECEIVER_PATH}/[0-9a-f-]{36}$`, "u");
const receiver = (method: string, path: string) => {
  const verb = normalizeHttpReadMethod(method);
  return (verb === "GET" || verb === "POST") && webhookReceiverPattern.test(path);
};
const indexedWebhookManagement = indexHttpOperations(
  WEBHOOK_HTTP_OPERATIONS.map(op => ({ method: op.method, path: op.suffix.replace("{id}", ":id") })),
  WEBHOOK_MANAGEMENT_PATH,
  { id: "[0-9a-f-]{36}" },
);
export function withWebhookGuard(previous: CanActivate): { canActivate(context: ExecutionContext): Promise<boolean> } {
  return { async canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<WebhookRequest>();
    if (receiver(request.method, matchableRequestPath(request.url))) return true;
    const result = previous.canActivate(context); return isObservable(result) ? firstValueFrom(result) : result;
  } };
}
export function withWebhookHttpAccess(previous: RegisteredCoreHttpAccess): RegisteredCoreHttpAccess {
  const matches = (method: string, path: string) => Boolean(indexedWebhookManagement(normalizeHttpReadMethod(method), path));
  return { registered(method, path, audience) { return audience === "operator" && matches(method, path) || previous.registered(method, path, audience); },
    async authorize(method, path) {
      if (!matches(method, path)) return previous.authorize(method, path);
      const identity = getRequestIdentity();
      if (identity?.audience !== "operator" || !identity.userId || identity.isSaasAdmin
        || !hasEffectivePermission(identity.permissions ?? [], SERVICE_IDENTITIES_PERMISSION)) throw new UnauthorizedException("需要本租户原集成管理会话");
    } };
}
