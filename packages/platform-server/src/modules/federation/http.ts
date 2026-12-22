/** 可选联邦HTTP与静态Guard包装。匿名仅包含受控协议入口，配置始终走原人类Guard及主体围栏。
 * 回调票据经HttpOnly短cookie交给同源显式exchange，不把token放URL/HTML/日志。 */
import { BadRequestException, Body, Controller, Get, Inject, Module, Param, Post, Put, Query, Req, Res,
  type CanActivate, type DynamicModule, type ExecutionContext, type FactoryProvider, type ModuleMetadata } from "@nestjs/common";
import { FEDERATION_REQUEST_SCHEMAS, FederationIdSchema, FederationTenantCodeSchema } from "@rental-os/core-contracts/federation";
import { FEDERATION_MANAGEMENT_PATH, FEDERATION_PATH, FEDERATION_PERMISSION } from "@rental-os/platform-contracts/federation";
import { indexHttpOperations, normalizeHttpReadMethod } from "../../common/http-operation-index";
import { getRequestIdentity } from "../../common/request-identity";
import { matchableRequestPath } from "../../common/request-path";
import { hasEffectivePermission } from "../../permission-match";
import { RAW_HTTP_RESPONSE } from "../../common/request-id.interceptor";
import type { RegisteredCoreHttpAccess } from "../../platform-auth.guard";
import type { LoginRequest, PlatformLoginResponse } from "@rental-os/platform-contracts";
import type { FederationApplication, FederationStartResult } from "./application";
import type { FederationSessionAuthority } from "./sessions";
import { firstValueFrom, isObservable } from "rxjs";

export const PLATFORM_FEDERATION = Symbol("platform.federation.runtime");
export interface FederationHttpRuntime {
  application: FederationApplication;
  sessions: FederationSessionAuthority;
  auth: { exchangeFederatedSession(ticket: string): Promise<PlatformLoginResponse>; recoverFederationLogin(input: LoginRequest): Promise<PlatformLoginResponse> };
  /** 必须消费原持久限流桶；IP从原宿主代理政策确定，不从header直接拼。 */
  limit(request: { ip?: string; socket?: { remoteAddress?: string } }, operation: "start" | "callback" | "exchange" | "recovery"): Promise<void>;
  publicOrigin: string;
}
interface Request { headers: Record<string, string | string[] | undefined>; originalUrl: string; ip?: string; socket?: { remoteAddress?: string } }
interface Response { setHeader(name: string, value: string | string[]): void; status(code: number): Response; send(value?: unknown): void; redirect(code: number, url: string): void }
function parse<T>(schema: { parse(value: unknown): T }, value: unknown): T {
  try { return schema.parse(value); } catch { throw new BadRequestException("联邦请求不符合当前正式合同"); }
}
function cookie(request: Request, name: string): string {
  const raw = request.headers.cookie;
  if (typeof raw !== "string" || raw.length > 8192) throw new BadRequestException("缺少联邦浏览器状态");
  const values = raw.split(";").map(part => part.trim()).filter(part => part.startsWith(`${name}=`));
  if (values.length !== 1) throw new BadRequestException("联邦浏览器状态无效");
  return values[0].slice(name.length + 1);
}
function origin(request: Request, expected: string) {
  if (request.headers.origin !== expected) throw new BadRequestException("联邦操作仅允许原同源页面发起");
}
function tenantEntry(request: Request, expected: string, code: string) {
  origin(request, expected);
  const referer = request.headers.referer;
  if (typeof referer !== "string") throw new BadRequestException("请从租户专用登录链接进入");
  let url: URL;
  try { url = new URL(referer); } catch { throw new BadRequestException("租户登录链接无效"); }
  const tenant = code.toLowerCase();
  let pathname: string;
  try { pathname = decodeURIComponent(url.pathname).replace(/\/$/, "").toLowerCase(); }
  catch { throw new BadRequestException("租户登录链接无效"); }
  if (url.origin !== expected || url.username || url.password
    || ![`/login/${tenant}`, `/${tenant}`].includes(pathname))
    throw new BadRequestException("第三方登录仅允许从当前租户专用登录页发起");
}
const safe = (response: Response) => { response.setHeader("Cache-Control", "no-store"); response.setHeader("Referrer-Policy", "no-referrer"); };

@Controller(FEDERATION_MANAGEMENT_PATH)
export class FederationManagementController {
  constructor(@Inject(PLATFORM_FEDERATION) private readonly runtime: FederationHttpRuntime) {}
  @Get() list() { return this.runtime.application.list(); }
  @Post("prune") prune(@Body() input: unknown) { parse(FEDERATION_REQUEST_SCHEMAS.Empty, input); return this.runtime.application.prune(); }
  @Post() create(@Body() input: unknown) { return this.runtime.application.save(parse(FEDERATION_REQUEST_SCHEMAS.Create, input)); }
  @Put(":id") update(@Param("id") id: string, @Body() input: unknown) {
    const { revision, definition } = parse(FEDERATION_REQUEST_SCHEMAS.Update, input);
    return this.runtime.application.save(definition, { id: parse(FederationIdSchema, id), revision });
  }
  @Post(":id/enable") enable(@Param("id") id: string, @Body() input: unknown) {
    return this.runtime.application.setEnabled(parse(FederationIdSchema, id), parse(FEDERATION_REQUEST_SCHEMAS.Disable, input).revision, true);
  }
  @Post(":id/disable") disable(@Param("id") id: string, @Body() input: unknown) {
    return this.runtime.application.setEnabled(parse(FederationIdSchema, id), parse(FEDERATION_REQUEST_SCHEMAS.Disable, input).revision, false);
  }
  @Post("policy") policy(@Body() input: unknown) { return this.runtime.application.policy(parse(FEDERATION_REQUEST_SCHEMAS.Policy, input)); }
  @Get("bindings") bindings(@Query("cursor") cursor?: string) { return this.runtime.application.bindings(cursor ?? null); }
  @Post("bindings/:id/revoke") revoke(@Param("id") id: string, @Body() input: unknown) {
    return this.runtime.application.revokeBinding(parse(FederationIdSchema, id), parse(FEDERATION_REQUEST_SCHEMAS.RevokeBinding, input).revision);
  }
  @Post("bindings/:id/restore") restore(@Param("id") id: string, @Body() input: unknown) {
    return this.runtime.application.restoreBinding(parse(FederationIdSchema, id), parse(FEDERATION_REQUEST_SCHEMAS.RevokeBinding, input).revision);
  }
}

@Controller(FEDERATION_PATH)
export class FederationController {
  constructor(@Inject(PLATFORM_FEDERATION) private readonly runtime: FederationHttpRuntime) {}
  @Get("providers") memberProviders() { return this.runtime.application.memberProviders(); }
  private returnStart(response: Response, result: FederationStartResult) {
    safe(response);
    const browser = result.browser;
    if (browser.sameSite === "none" && !browser.secure) throw new BadRequestException("此提供方的浏览器往返要求HTTPS回调");
    response.setHeader("Set-Cookie", `${browser.name}=${browser.value}; Path=/; HttpOnly; Max-Age=${browser.seconds}; SameSite=${browser.sameSite === "none" ? "None" : "Lax"}${browser.secure ? "; Secure" : ""}`);
    response.status(201).send({ data: { providerId: result.providerId, protocol: result.protocol, redirect: result.redirect,
      ...(result.loginFlowRef ? { loginFlowRef: result.loginFlowRef } : {}) } });
  }
  @Post("discover") async discover(@Req() request: Request, @Body() input: unknown) {
    await this.runtime.limit(request, "start");
    return this.runtime.application.discover(parse(FEDERATION_REQUEST_SCHEMAS.Discover, input).tenantCode);
  }
  @Post("start") async start(@Req() request: Request, @Res() response: Response, @Body() input: unknown) {
    origin(request, this.runtime.publicOrigin); await this.runtime.limit(request, "start");
    const value = parse(FEDERATION_REQUEST_SCHEMAS.Start, input);
    this.returnStart(response, await this.runtime.application.startLogin(value.tenantCode, value.providerId));
  }
  @Post("tenant/:tenantCode/discover") async socialDiscover(@Req() request: Request, @Param("tenantCode") rawCode: string, @Body() input: unknown) {
    const code = parse(FederationTenantCodeSchema, rawCode).toLowerCase();
    tenantEntry(request, this.runtime.publicOrigin, code); parse(FEDERATION_REQUEST_SCHEMAS.Empty, input);
    await this.runtime.limit(request, "start");
    return this.runtime.application.discover(code, true);
  }
  @Post("tenant/:tenantCode/start") async socialStart(@Req() request: Request, @Res() response: Response,
    @Param("tenantCode") rawCode: string, @Body() input: unknown) {
    const code = parse(FederationTenantCodeSchema, rawCode).toLowerCase();
    tenantEntry(request, this.runtime.publicOrigin, code); await this.runtime.limit(request, "start");
    const value = parse(FEDERATION_REQUEST_SCHEMAS.SocialStart, input);
    this.returnStart(response, await this.runtime.application.startLogin(code, value.providerId, true));
  }
  @Post("bind") async bind(@Req() request: Request, @Res() response: Response, @Body() input: unknown) {
    origin(request, this.runtime.publicOrigin); await this.runtime.limit(request, "start");
    this.returnStart(response, await this.runtime.application.startBinding(parse(FEDERATION_REQUEST_SCHEMAS.Bind, input).providerId));
  }
  private async finish(request: Request, response: Response, id: string, state: string,
    input: { url?: string; samlResponse?: string; form?: Record<string, string | undefined> }) {
    await this.runtime.limit(request, "callback"); safe(response);
    const name = this.runtime.application.browserCookie(state), browser = cookie(request, name);
    const result = await this.runtime.application.finish(parse(FederationIdSchema, id), state, browser, input);
    const secure = this.runtime.publicOrigin.startsWith("https:"), ticketName = `${secure ? "__Host-" : ""}zf-exchange`;
    const cookies = [`${name}=; Path=/; HttpOnly; Max-Age=0; SameSite=Lax${secure ? "; Secure" : ""}`];
    if (result.ticket) cookies.push(`${ticketName}=${result.ticket}; Path=/; HttpOnly; Max-Age=60; SameSite=Strict${secure ? "; Secure" : ""}`);
    response.setHeader("Set-Cookie", cookies);
    // 固定后台路由消费票据；外部claim/RelayState不能提供redirect目标。
    response.redirect(303, `${this.runtime.publicOrigin}${result.returnPath}?federation=${result.bound ? "bound" : "complete"}`);
  }
  @Get(":id/oidc/callback") oidc(@Req() request: Request, @Res() response: Response, @Param("id") id: string, @Query("state") state: string) {
    if (typeof state !== "string") throw new BadRequestException("OIDC状态无效");
    const url = new URL(request.originalUrl, this.runtime.publicOrigin);
    return this.finish(request, response, id, state, { url: url.href });
  }
  @Post(":id/saml/callback") saml(@Req() request: Request, @Res() response: Response, @Param("id") id: string,
    @Body() input: unknown) {
    const value = parse(FEDERATION_REQUEST_SCHEMAS.SamlCallback, input);
    return this.finish(request, response, id, value.RelayState, { samlResponse: value.SAMLResponse });
  }
  @Get(":id/social/callback") social(@Req() request: Request, @Res() response: Response, @Param("id") id: string, @Query("state") state: string) {
    if (typeof state !== "string") throw new BadRequestException("第三方登录状态无效");
    return this.finish(request, response, id, state, { url: new URL(request.originalUrl, this.runtime.publicOrigin).href });
  }
  @Post(":id/social/callback") socialPost(@Req() request: Request, @Res() response: Response, @Param("id") id: string, @Body() input: unknown) {
    const form = parse(FEDERATION_REQUEST_SCHEMAS.SocialCallback, input);
    return this.finish(request, response, id, form.state, { form });
  }
  @Get(":id/saml/metadata") async metadata(@Req() request: Request, @Res() response: Response, @Param("id") id: string) {
    await this.runtime.limit(request, "start");
    safe(response); response.setHeader("Content-Type", "application/samlmetadata+xml; charset=utf-8");
    response.status(200).send(await this.runtime.application.metadata(parse(FederationIdSchema, id)));
  }
  private async exchangeTicket(request: Request, response: Response, tenantCode?: string) {
    origin(request, this.runtime.publicOrigin); await this.runtime.limit(request, "exchange"); safe(response);
    const secure = this.runtime.publicOrigin.startsWith("https:"), name = `${secure ? "__Host-" : ""}zf-exchange`;
    const ticket = cookie(request, name);
    const loginFlowRef = await this.runtime.application.assertTicketEntry(ticket, tenantCode);
    const result = await this.runtime.auth.exchangeFederatedSession(ticket);
    response.setHeader("Set-Cookie", `${name}=; Path=/; HttpOnly; Max-Age=0; SameSite=Strict${secure ? "; Secure" : ""}`);
    response.status(201).send({ data: { ...result, loginFlowRef } });
  }
  @Post("exchange") exchange(@Req() request: Request, @Res() response: Response) { return this.exchangeTicket(request, response); }
  @Post("tenant/:tenantCode/exchange") socialExchange(@Req() request: Request, @Res() response: Response, @Param("tenantCode") rawCode: string) {
    const code = parse(FederationTenantCodeSchema, rawCode).toLowerCase();
    tenantEntry(request, this.runtime.publicOrigin, code);
    return this.exchangeTicket(request, response, code);
  }
  @Post("recovery") async recovery(@Req() request: Request, @Body() input: unknown) {
    origin(request, this.runtime.publicOrigin); await this.runtime.limit(request, "recovery");
    return this.runtime.auth.recoverFederationLogin(parse(FEDERATION_REQUEST_SCHEMAS.Recovery, input));
  }
}
for (const name of ["start", "socialStart", "bind", "oidc", "saml", "social", "socialPost", "metadata", "exchange", "socialExchange"] as const)
  Reflect.defineMetadata(RAW_HTTP_RESPONSE, true, FederationController.prototype[name]);

@Module({})
export class PlatformFederationModule {
  static register(options: { imports?: ModuleMetadata["imports"]; provider: FactoryProvider<FederationHttpRuntime> }): DynamicModule {
    return { module: PlatformFederationModule, imports: options.imports, controllers: [FederationController, FederationManagementController],
      providers: [{ ...options.provider, provide: PLATFORM_FEDERATION }], exports: [PLATFORM_FEDERATION] };
  }
}
export const FEDERATION_HTTP_OPERATIONS: readonly { id: string; method: "GET" | "POST" | "PUT"; path: string;
  access: "anonymous" | "member" | "management"; request?: keyof typeof FEDERATION_REQUEST_SCHEMAS; raw?: "start" | "redirect" | "metadata" | "exchange" }[] = [
  { id: "list", method: "GET", path: FEDERATION_MANAGEMENT_PATH, access: "management" },
  { id: "prune", method: "POST", path: `${FEDERATION_MANAGEMENT_PATH}/prune`, access: "management", request: "Empty" },
  { id: "create", method: "POST", path: FEDERATION_MANAGEMENT_PATH, access: "management", request: "Create" },
  { id: "update", method: "PUT", path: `${FEDERATION_MANAGEMENT_PATH}/:id`, access: "management", request: "Update" },
  ...["enable", "disable"].map(id => ({ id, method: "POST" as const, path: `${FEDERATION_MANAGEMENT_PATH}/:id/${id}`, access: "management" as const, request: "Disable" as const })),
  { id: "policy", method: "POST", path: `${FEDERATION_MANAGEMENT_PATH}/policy`, access: "management", request: "Policy" },
  { id: "bindings", method: "GET", path: `${FEDERATION_MANAGEMENT_PATH}/bindings`, access: "management" },
  ...["revoke", "restore"].map(id => ({ id: `binding_${id}`, method: "POST" as const, path: `${FEDERATION_MANAGEMENT_PATH}/bindings/:id/${id}`,
    access: "management" as const, request: "RevokeBinding" as const })),
  { id: "discover", method: "POST", path: `${FEDERATION_PATH}/discover`, access: "anonymous", request: "Discover" },
  { id: "start", method: "POST", path: `${FEDERATION_PATH}/start`, access: "anonymous", request: "Start", raw: "start" },
  { id: "social_discover", method: "POST", path: `${FEDERATION_PATH}/tenant/:tenantCode/discover`, access: "anonymous", request: "Empty" },
  { id: "social_start", method: "POST", path: `${FEDERATION_PATH}/tenant/:tenantCode/start`, access: "anonymous", request: "SocialStart", raw: "start" },
  { id: "social_exchange", method: "POST", path: `${FEDERATION_PATH}/tenant/:tenantCode/exchange`, access: "anonymous", raw: "exchange" },
  { id: "bind", method: "POST", path: `${FEDERATION_PATH}/bind`, access: "member", request: "Bind", raw: "start" },
  { id: "member_providers", method: "GET", path: `${FEDERATION_PATH}/providers`, access: "member" },
  { id: "oidc_callback", method: "GET", path: `${FEDERATION_PATH}/:id/oidc/callback`, access: "anonymous", raw: "redirect" },
  { id: "saml_callback", method: "POST", path: `${FEDERATION_PATH}/:id/saml/callback`, access: "anonymous", request: "SamlCallback", raw: "redirect" },
  { id: "social_callback", method: "GET", path: `${FEDERATION_PATH}/:id/social/callback`, access: "anonymous", raw: "redirect" },
  { id: "social_post_callback", method: "POST", path: `${FEDERATION_PATH}/:id/social/callback`, access: "anonymous", request: "SocialCallback", raw: "redirect" },
  { id: "metadata", method: "GET", path: `${FEDERATION_PATH}/:id/saml/metadata`, access: "anonymous", raw: "metadata" },
  { id: "exchange", method: "POST", path: `${FEDERATION_PATH}/exchange`, access: "anonymous", raw: "exchange" },
  { id: "recovery", method: "POST", path: `${FEDERATION_PATH}/recovery`, access: "anonymous", request: "Recovery" }
];
const indexedFederationOperations = indexHttpOperations(FEDERATION_HTTP_OPERATIONS, "", {
  id: "[0-9a-f-]{36}",
  tenantCode: "[a-zA-Z0-9_-]{1,100}",
});
const policy = (method: string, path: string) => indexedFederationOperations(normalizeHttpReadMethod(method), path);
/** 宿主请求生命周期与Guard共用精确登记；不识别任意前缀或员工分面。 */
export const federationHttpRoute = (method: string, path: string) => Boolean(policy(method, path));
export function withFederationGuard(previous: CanActivate): { canActivate(context: ExecutionContext): Promise<boolean> } {
  return { async canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<{ method: string; url: string }>();
    if (policy(request.method, matchableRequestPath(request.url))?.access === "anonymous") return true;
    const result = previous.canActivate(context);
    return isObservable(result) ? firstValueFrom(result) : result;
  } };
}
export function withFederationHttpAccess(previous: RegisteredCoreHttpAccess): RegisteredCoreHttpAccess {
  const protectedOperation = (method: string, path: string) => {
    const match = policy(method, path); return match?.access !== "anonymous" ? match : undefined;
  };
  return { registered(method, path, audience) { return audience === "operator" && Boolean(protectedOperation(method, path)) || previous.registered(method, path, audience); },
    async authorize(method, path) {
      const operation = protectedOperation(method, path);
      if (!operation) return previous.authorize(method, path);
      const identity = getRequestIdentity();
      if (identity?.audience !== "operator" || !identity.userId || identity.isSaasAdmin
        || operation.access === "management" && !hasEffectivePermission(identity.permissions ?? [], FEDERATION_PERMISSION))
        throw new BadRequestException("当前身份不能访问联邦入口");
    } };
}
