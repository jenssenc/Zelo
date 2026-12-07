/** 客户认证扩展、运营管理与公开Core网关的同源HTTP；外部身份和真实对象各守原边界。 */
import { BadRequestException, Body, Controller, Get, Inject, Module, Param, Post, Put, Query, Req, UnauthorizedException,
  type DynamicModule, type FactoryProvider, type ModuleMetadata } from "@nestjs/common";
import { z } from "zod";
import { PLATFORM_EXTERNAL_CLIENT_PATH, PLATFORM_CLIENT_MANAGE_PERMISSION } from "@rental-os/platform-contracts/external-client";
import { PLATFORM_PUBLIC_CORE_PATH } from "@rental-os/core-contracts/public-portal";
import { coreOpenApiSchema } from "@rental-os/core-contracts";
import { PLATFORM_CLIENT_AUTH_HTTP } from "../client-auth/http";
import { PlatformClientAuthService } from "../client-auth/service";
import { PLATFORM_CLIENT_AUTH_PATH } from "@rental-os/platform-contracts/client-session";
import { PLATFORM_EXTERNAL_CLIENTS, type ExternalClientRuntime } from "./runtime";
import { challengeRequest, verifyRequest, registrationRequest, resetRequest, proofSubmission, phone, purpose,
  changePhoneRequest, closureRequest, invitationRequest, applicationDecision, accountDecision, policyRequest, clientPolicy, requestKey, secret,
  managementOriginal, managementAccountQuery, managementApplicationQuery, accountOriginal } from "./contracts";
import { publicPreparationRequest, publicPreparationStatus, publicPreparationResponse, type TrustedPublicRequest } from "./public-portal";
import { publicMediaQuery, publicMediaResponse } from "./public-media";
import type { VerifiedExternalActor } from "./verification";

const text = (max: number) => z.string().min(1).max(max);
const account = z.object({ id: text(191), displayName: text(100), maskedPhone: text(32), state: z.enum(["pending", "active", "rejected", "suspended", "closure_pending", "closed"]),
  revision: z.number().int().positive(), createdAt: text(40), invitationExpiresAt: text(40).optional() }).strict();
const application = z.object({ id: z.string().uuid(), userId: text(191), kind: z.enum(["registration", "closure"]), state: z.enum(["pending", "approved", "rejected"]),
  reason: text(1000), decisionReason: text(1000).optional(), handledAt: text(40).optional(), revision: z.number().int().positive(), createdAt: text(40),
  customer: z.object({ displayName: text(100), maskedPhone: text(32) }).strict().optional() }).strict();
const receipt = z.object({ operationId: text(64), kind: text(32), state: z.literal("completed"), account: account.optional(), application: application.optional(), signInRequired: z.boolean().optional(),
  policyRevision: z.number().int().positive().optional() }).strict();
const policy = clientPolicy.innerType().extend({ revision: z.number().int().positive() });
const challenge = z.object({ challengeId: z.string().uuid(), purpose, delivery: z.enum(["sending", "sent", "unknown", "failed", "cancelled"]),
  expiresAt: text(40), retryAfterSeconds: z.number().int().nonnegative(), consumed: z.boolean() }).strict();
const proof = z.object({ challengeId: z.string().uuid(), proof: secret, expiresAt: text(40) }).strict();
const signedIn = z.object({ accessToken: text(8192), refreshToken: text(1024), expiresIn: z.number().int().positive(), session: z.object({ audience: z.literal("client"),
  tenant: z.object({ id: text(191), code: text(100), name: text(300) }).strict(), user: z.object({ id: text(191), displayName: text(300), mustChangePassword: z.boolean(), identityKind: z.enum(["internal", "external"]).optional() }).strict(),
  sessionRevision: text(64), authorizationRevision: text(64) }).strict() }).strict();
const scope = z.object({ coreId: text(128), purpose: text(80), objectType: text(80), objectId: text(191), batchId: text(191), version: text(191), expiresAt: text(40) }).strict();
const adminPath = "/platform/customer-management";
const page = <T extends z.ZodType>(item: T) => z.object({ items: z.array(item).max(100), nextCursor: z.string().uuid().optional() }).strict();
const permission = z.object({ code: text(240), name: text(100) }).strict();
const coreCatalogue = z.array(z.object({ coreId: text(128), name: text(100), version: text(40), businessPermissions: z.array(permission).max(500),
  receiptPermissions: z.array(permission).max(500), agentPermissions: z.array(permission).max(500), agentReceiptPermissions: z.array(permission).max(500) }).strict()).max(100);
const managementResult = z.union([z.object({ state: z.literal("completed"), receipt, invitation: secret.optional() }).strict(),
  z.object({ state: z.enum(["unknown", "cancelled"]) }).strict()]);
const accountResult = z.union([z.object({ state: z.literal("completed"), receipt }).strict(), z.object({ state: z.enum(["unknown", "cancelled"]) }).strict()]);
const grantOriginal = proofSubmission.extend({ grant: secret, verificationRequestKey: requestKey.optional() }).strict();
const grantVerification = grantOriginal.extend({ phone, verificationRequestKey: requestKey }).strict();
const grantResult = z.union([z.object({ state: z.literal("completed"), verification: z.object({ verifiedToken: secret, scope }).strict() }).strict(),
  z.object({ state: z.enum(["unknown", "cancelled"]) }).strict()]);
export const EXTERNAL_CLIENT_HTTP = [
  { id: "policy", method: "GET", path: `${PLATFORM_EXTERNAL_CLIENT_PATH}/policy`, access: "anonymous", response: policy },
  { id: "challenge", method: "POST", path: `${PLATFORM_EXTERNAL_CLIENT_PATH}/verification/request`, access: "anonymous", request: challengeRequest, response: challenge },
  { id: "verify", method: "POST", path: `${PLATFORM_EXTERNAL_CLIENT_PATH}/verification/verify`, access: "anonymous", request: verifyRequest, response: proof },
  { id: "challenge_status", method: "POST", path: `${PLATFORM_EXTERNAL_CLIENT_PATH}/verification/status`, access: "anonymous", request: z.object({ challengeId: z.string().uuid().optional(), requestKey }).strict(), response: challenge },
  { id: "register", method: "POST", path: `${PLATFORM_EXTERNAL_CLIENT_PATH}/register`, access: "anonymous", request: registrationRequest, response: receipt },
  { id: "sms_login", method: "POST", path: `${PLATFORM_EXTERNAL_CLIENT_PATH}/sms-login`, access: "anonymous", request: proofSubmission.extend({ phone }).strict(),
    response: z.union([z.object({ status: z.literal("authenticated"), operationId: text(64), login: signedIn }).strict(), z.object({ status: z.literal("completed"), receipt }).strict()]) },
  { id: "reset", method: "POST", path: `${PLATFORM_EXTERNAL_CLIENT_PATH}/reset-password`, access: "anonymous", request: resetRequest, response: receipt },
  { id: "receipt", method: "POST", path: `${PLATFORM_EXTERNAL_CLIENT_PATH}/receipt`, access: "anonymous", request: accountOriginal, response: accountResult },
  { id: "account", method: "GET", path: `${PLATFORM_EXTERNAL_CLIENT_PATH}/account`, access: "client", response: z.object({ account, applications: z.array(application) }).strict() },
  { id: "change_phone", method: "POST", path: `${PLATFORM_EXTERNAL_CLIENT_PATH}/change-phone`, access: "client", request: changePhoneRequest, response: receipt },
  { id: "closure", method: "POST", path: `${PLATFORM_EXTERNAL_CLIENT_PATH}/closure`, access: "client", request: closureRequest, response: receipt },
  { id: "grant_verify", method: "POST", path: `${PLATFORM_EXTERNAL_CLIENT_PATH}/grant/verify`, access: "anonymous", request: grantVerification, response: z.object({ verifiedToken: secret, scope }).strict() },
  { id: "management_policy", method: "GET", path: `${adminPath}/policy`, access: "operator", response: z.union([policy, z.object({ revision: z.literal(0), policy: z.null() }).strict()]) },
  { id: "management_save_policy", method: "PUT", path: `${adminPath}/policy`, access: "operator", request: policyRequest, response: policy },
  { id: "management_accounts", method: "GET", path: `${adminPath}/accounts`, access: "operator", query: managementAccountQuery, response: page(account) },
  { id: "management_invite", method: "POST", path: `${adminPath}/invitations`, access: "operator", request: invitationRequest, response: z.object({ receipt, invitation: secret }).strict() },
  { id: "management_applications", method: "GET", path: `${adminPath}/applications`, access: "operator", query: managementApplicationQuery, response: page(application) },
  { id: "management_decision", method: "POST", path: `${adminPath}/applications/decide`, access: "operator", request: applicationDecision, response: receipt },
  { id: "management_state", method: "POST", path: `${adminPath}/accounts/state`, access: "operator", request: accountDecision, response: receipt },
  { id: "registration_status", method: "POST", path: `${PLATFORM_EXTERNAL_CLIENT_PATH}/registration/status`, access: "anonymous", request: proofSubmission,
    response: z.object({ account, application: application.optional() }).strict() },
  { id: "management_catalogue", method: "GET", path: `${adminPath}/catalogue`, access: "operator", response: coreCatalogue },
  { id: "management_original", method: "POST", path: `${adminPath}/original-result`, access: "operator", request: managementOriginal,
    response: managementResult },
  { id: "management_cancel", method: "POST", path: `${adminPath}/cancel-original`, access: "operator", request: managementOriginal, response: managementResult },
  { id: "management_websites", method: "GET", path: `${adminPath}/websites`, access: "operator", response: z.array(z.object({ id: text(100), origin: text(500) }).strict()).max(100) },
  { id: "management_inspect", method: "POST", path: `${adminPath}/applications/inspect`, access: "operator", request: z.object({ id: z.string().uuid() }).strict(),
    response: z.object({ account, application, closureChecks: z.array(z.object({ coreId: text(128), allowed: z.boolean(), reasons: z.array(text(1000)).max(100) }).strict()).max(100).optional() }).strict() },
  { id: "challenge_cancel", method: "POST", path: `${PLATFORM_EXTERNAL_CLIENT_PATH}/verification/cancel`, access: "anonymous", request: z.object({ requestKey, purpose }).strict(), response: challenge },
  { id: "account_cancel", method: "POST", path: `${PLATFORM_EXTERNAL_CLIENT_PATH}/cancel-original`, access: "anonymous", request: accountOriginal, response: accountResult },
  { id: "grant_original", method: "POST", path: `${PLATFORM_EXTERNAL_CLIENT_PATH}/grant/status`, access: "anonymous", request: grantOriginal, response: grantResult },
  { id: "grant_cancel", method: "POST", path: `${PLATFORM_EXTERNAL_CLIENT_PATH}/grant/cancel`, access: "anonymous", request: grantOriginal, response: grantResult },
  { id: "closure_status", method: "POST", path: `${PLATFORM_EXTERNAL_CLIENT_PATH}/closure/status`, access: "anonymous", request: proofSubmission,
    response: z.object({ application }).strict() },
] as const;
export const PUBLIC_PORTAL_HTTP = [
  { id: "public_prepare", method: "POST", path: `${PLATFORM_PUBLIC_CORE_PATH}/operations/prepare`, access: "anonymous", request: publicPreparationRequest, response: publicPreparationResponse },
  { id: "public_preparation_status", method: "POST", path: `${PLATFORM_PUBLIC_CORE_PATH}/operations/status`, access: "anonymous", request: publicPreparationStatus, response: publicPreparationResponse },
  { id: "public_preparation_cancel", method: "POST", path: `${PLATFORM_PUBLIC_CORE_PATH}/operations/cancel`, access: "anonymous", request: publicPreparationStatus, response: publicPreparationResponse },
  { id: "public_media", method: "GET", path: `${PLATFORM_PUBLIC_CORE_PATH}/operations/media`, access: "anonymous", query: publicMediaQuery, response: publicMediaResponse },
] as const;
function parse<T>(schema: z.ZodType<T>, body: unknown): T { const result = schema.safeParse(body);
  if (!result.success) throw new BadRequestException("客户操作字段不符合合同"); return result.data; }
@Controller(PLATFORM_CLIENT_AUTH_PATH.slice(1))
export class ExternalClientSessionController {
  constructor(@Inject(PLATFORM_EXTERNAL_CLIENTS) private readonly runtime: ExternalClientRuntime) {}
  private async site(req: TrustedPublicRequest) { this.runtime.assertReady(); return this.runtime.portal.site(req); }
  private async bearer(req: TrustedPublicRequest) {
    const { tenantId } = await this.site(req), header = req.headers.authorization;
    const authorization = typeof header === "string" ? header : undefined;
    const current = await this.runtime.auth.resolveAccessContext(authorization);
    if (!current || current.user.tenantId !== tenantId) throw new UnauthorizedException("客户会话不属于当前官网");
    return authorization;
  }
  @Post("login") async login(@Req() req: TrustedPublicRequest, @Body() body: unknown) {
    const { site, tenantId } = await this.site(req), input = parse(PLATFORM_CLIENT_AUTH_HTTP[0].request, body);
    if (input.tenantCode.toLowerCase() !== site.tenantCode.toLowerCase()) throw new UnauthorizedException("客户登录不属于当前官网");
    await this.runtime.verification.limitCredentialSubmission(tenantId, req);
    return this.runtime.auth.clientLogin(input);
  }
  @Post("refresh") async refresh(@Req() req: TrustedPublicRequest, @Body() body: unknown) {
    const { tenantId } = await this.site(req), input = parse(PLATFORM_CLIENT_AUTH_HTTP[1].request, body);
    await this.runtime.auth.assertRefreshTenant(input.refreshToken, tenantId); return this.runtime.auth.clientRefresh(input);
  }
  @Post("logout") async logout(@Req() req: TrustedPublicRequest, @Body() body: unknown) {
    const { tenantId } = await this.site(req), input = parse(PLATFORM_CLIENT_AUTH_HTTP[2].request, body);
    await this.runtime.auth.assertRefreshTenant(input.refreshToken, tenantId); return this.runtime.auth.clientLogout(input);
  }
  @Get("session") async session(@Req() req: TrustedPublicRequest) { return this.runtime.auth.clientSession(await this.bearer(req)); }
  @Post("change-password") async password(@Req() req: TrustedPublicRequest, @Body() body: unknown) {
    return this.runtime.auth.clientChangePassword(await this.bearer(req), parse(PLATFORM_CLIENT_AUTH_HTTP[4].request, body));
  }
}
@Controller(PLATFORM_EXTERNAL_CLIENT_PATH.slice(1))
export class ExternalClientController {
  constructor(@Inject(PLATFORM_EXTERNAL_CLIENTS) private readonly runtime: ExternalClientRuntime) {}
  private async tenant(request: TrustedPublicRequest) { this.runtime.assertReady(); return (await this.runtime.portal.site(request)).tenantId; }
  private async actor(request: TrustedPublicRequest, required = true): Promise<VerifiedExternalActor | undefined> {
    const authorization = request.headers.authorization, current = await this.runtime.auth.resolveAccessContext(typeof authorization === "string" ? authorization : undefined);
    if (!current || current.user.identityKind !== "external") { if (required) throw new UnauthorizedException("请登录本人外部客户账号"); return undefined; }
    return { tenantId: current.user.tenantId, userId: current.user.id, sessionId: current.accessSession.sessionId, accessExpiresAt: current.accessSession.expiresAt };
  }
  @Get("policy") async policy(@Req() req: TrustedPublicRequest) { return this.runtime.customers.policy(await this.tenant(req)); }
  @Post("verification/request") async request(@Req() req: TrustedPublicRequest, @Body() body: unknown) {
    return this.runtime.verification.request(await this.tenant(req), parse(challengeRequest, body), req, await this.actor(req, false)); }
  @Post("verification/verify") async verify(@Req() req: TrustedPublicRequest, @Body() body: unknown) {
    const input = parse(verifyRequest, body); return this.runtime.verification.verify(await this.tenant(req), input.challengeId, input.code, req); }
  @Post("verification/status") async status(@Req() req: TrustedPublicRequest, @Body() body: unknown) {
    const input = parse(EXTERNAL_CLIENT_HTTP[3].request, body); return this.runtime.verification.read(await this.tenant(req), input.challengeId, input.requestKey, req); }
  @Post("verification/cancel") async cancel(@Req() req: TrustedPublicRequest, @Body() body: unknown) {
    const input = parse(z.object({ requestKey, purpose }).strict(), body); return this.runtime.verification.cancel(await this.tenant(req), input.requestKey, input.purpose, req); }
  @Post("register") async register(@Req() req: TrustedPublicRequest, @Body() body: unknown) {
    const input = parse(registrationRequest, body), tenantId = await this.tenant(req);
    await this.runtime.verification.limitCredentialSubmission(tenantId, req); return this.runtime.customers.register(tenantId, input); }
  @Post("sms-login") async login(@Req() req: TrustedPublicRequest, @Body() body: unknown) {
    const input = parse(proofSubmission.extend({ phone }).strict(), body), tenantId = await this.tenant(req);
    await this.runtime.verification.limitCredentialSubmission(tenantId, req); return this.runtime.customers.smsLogin(tenantId, input); }
  @Post("reset-password") async reset(@Req() req: TrustedPublicRequest, @Body() body: unknown) {
    const input = parse(resetRequest, body), tenantId = await this.tenant(req);
    await this.runtime.verification.limitCredentialSubmission(tenantId, req); return this.runtime.customers.resetPassword(tenantId, input); }
  @Post("receipt") async receipt(@Req() req: TrustedPublicRequest, @Body() body: unknown) { return this.runtime.customers.receipt(await this.tenant(req), parse(EXTERNAL_CLIENT_HTTP[7].request, body), req); }
  @Post("cancel-original") async cancelOriginal(@Req() req: TrustedPublicRequest, @Body() body: unknown) { return this.runtime.customers.cancelOriginal(await this.tenant(req), parse(accountOriginal, body), req); }
  @Post("registration/status") async progress(@Req() req: TrustedPublicRequest, @Body() body: unknown) { return this.runtime.customers.registrationProgress(await this.tenant(req), parse(proofSubmission, body), req); }
  @Post("closure/status") async closureProgress(@Req() req: TrustedPublicRequest, @Body() body: unknown) { return this.runtime.customers.closureProgress(await this.tenant(req), parse(proofSubmission, body), req); }
  @Get("account") async account(@Req() req: TrustedPublicRequest) { return this.runtime.customers.ownAccount(await this.tenant(req), (await this.actor(req))!); }
  @Post("change-phone") async changePhone(@Req() req: TrustedPublicRequest, @Body() body: unknown) { return this.runtime.customers.changePhone(await this.tenant(req), (await this.actor(req))!, parse(changePhoneRequest, body)); }
  @Post("closure") async closure(@Req() req: TrustedPublicRequest, @Body() body: unknown) { return this.runtime.customers.requestClosure(await this.tenant(req), (await this.actor(req))!, parse(closureRequest, body)); }
  @Post("grant/verify") async grant(@Req() req: TrustedPublicRequest, @Body() body: unknown) { return this.runtime.portal.verifyAction(await this.tenant(req), parse(grantVerification, body), req); }
  @Post("grant/status") async grantStatus(@Req() req: TrustedPublicRequest, @Body() body: unknown) { return this.runtime.portal.verificationOriginal(await this.tenant(req), parse(grantOriginal, body), req); }
  @Post("grant/cancel") async grantCancel(@Req() req: TrustedPublicRequest, @Body() body: unknown) { return this.runtime.portal.verificationOriginal(await this.tenant(req), parse(grantOriginal, body), req, true); }
}
@Controller(adminPath.slice(1))
export class ExternalClientManagementController {
  constructor(@Inject(PLATFORM_EXTERNAL_CLIENTS) private readonly runtime: ExternalClientRuntime) {}
  @Get("policy") policy() { return this.runtime.customers.managementPolicy(); }
  @Put("policy") savePolicy(@Body() body: unknown) { return this.runtime.customers.savePolicy(parse(policyRequest, body)); }
  @Get("accounts") accounts(@Query() query: unknown) { return this.runtime.customers.accounts(parse(managementAccountQuery, query)); }
  @Post("invitations") invite(@Body() body: unknown) { return this.runtime.customers.invite(parse(invitationRequest, body)); }
  @Get("applications") applications(@Query() query: unknown) { return this.runtime.customers.applications(parse(managementApplicationQuery, query)); }
  @Post("applications/decide") decide(@Body() body: unknown) { return this.runtime.customers.decideApplication(parse(applicationDecision, body)); }
  @Post("accounts/state") state(@Body() body: unknown) { return this.runtime.customers.setActive(parse(accountDecision, body)); }
  @Get("catalogue") catalogue() { return this.runtime.customers.coreCatalogue(); }
  @Post("original-result") original(@Body() body: unknown) { return this.runtime.customers.managementReceipt(parse(managementOriginal, body)); }
  @Post("cancel-original") cancel(@Body() body: unknown) { return this.runtime.customers.cancelManagementOperation(parse(managementOriginal, body)); }
  @Get("websites") websites() { return this.runtime.customers.websites(); }
  @Post("applications/inspect") inspect(@Body() body: unknown) { return this.runtime.customers.inspectApplication(parse(z.object({ id: z.string().uuid() }).strict(), body).id); }
}
@Controller(PLATFORM_PUBLIC_CORE_PATH.slice(1))
export class PublicCoreController {
  constructor(@Inject(PLATFORM_EXTERNAL_CLIENTS) private readonly runtime: ExternalClientRuntime) {}
  @Post("operations/prepare") prepare(@Req() req: TrustedPublicRequest, @Body() body: unknown) {
    this.runtime.assertReady(); return this.runtime.portal.prepare(req, body); }
  @Post("operations/status") status(@Req() req: TrustedPublicRequest, @Body() body: unknown) {
    this.runtime.assertReady(); return this.runtime.portal.preparationStatus(req, body); }
  @Post("operations/cancel") cancel(@Req() req: TrustedPublicRequest, @Body() body: unknown) {
    this.runtime.assertReady(); return this.runtime.portal.cancelPreparation(req, body); }
  @Get("operations/media") media(@Req() req: TrustedPublicRequest, @Query() query: unknown) {
    this.runtime.assertReady(); return this.runtime.media.download(req, parse(publicMediaQuery, query)); }
}
/** 仅在同一静态Core目录声明了GET操作时挂载；未声明操作仍由原公开网关拒绝。 */
@Controller(PLATFORM_PUBLIC_CORE_PATH.slice(1))
export class PublicCoreReadController {
  constructor(@Inject(PLATFORM_EXTERNAL_CLIENTS) private readonly runtime: ExternalClientRuntime) {}
  @Get(":coreId/:operationId") get(@Req() req: TrustedPublicRequest, @Param("coreId") coreId: string, @Param("operationId") operationId: string, @Query() query: unknown) {
    this.runtime.assertReady(); return this.runtime.portal.execute(req, coreId, operationId, "GET", query); }
}
/** 提交与原收据分发只消费已登记POST操作，不因账号能力启用而自动开放业务路由。 */
@Controller(PLATFORM_PUBLIC_CORE_PATH.slice(1))
export class PublicCoreCommandController {
  constructor(@Inject(PLATFORM_EXTERNAL_CLIENTS) private readonly runtime: ExternalClientRuntime) {}
  @Post(":coreId/:operationId") post(@Req() req: TrustedPublicRequest, @Param("coreId") coreId: string, @Param("operationId") operationId: string, @Body() body: unknown) {
    this.runtime.assertReady(); return this.runtime.portal.execute(req, coreId, operationId, "POST", body); }
}
@Module({})
export class ExternalClientsModule {
  static register(options: { imports?: ModuleMetadata["imports"]; provider: Omit<FactoryProvider<ExternalClientRuntime>, "provide">;
    /** 宿主从生成OpenAPI的同一静态Core贡献提取方法；零Core不挂业务分发。 */
    publicCoreMethods?: readonly ("GET" | "POST")[] }): DynamicModule {
    return { module: ExternalClientsModule, imports: options.imports,
      controllers: [ExternalClientController, ExternalClientManagementController, PublicCoreController, ExternalClientSessionController,
        ...(options.publicCoreMethods?.includes("GET") ? [PublicCoreReadController] : []),
        ...(options.publicCoreMethods?.includes("POST") ? [PublicCoreCommandController] : [])],
      providers: [{ ...options.provider, provide: PLATFORM_EXTERNAL_CLIENTS }, { provide: PlatformClientAuthService, inject: [PLATFORM_EXTERNAL_CLIENTS],
        useFactory: (runtime: ExternalClientRuntime) => runtime.auth }], exports: [PLATFORM_EXTERNAL_CLIENTS, PlatformClientAuthService] };
  }
}
/** 仅对本模块确切的政策refinement和按Core选择的JSON输入补文档；不自动剥离其他校验。 */
function externalClientOpenApiSchema(schema: z.ZodTypeAny): Record<string, unknown> {
  const policySchema = () => ({ ...coreOpenApiSchema(clientPolicy.innerType()),
    "x-server-validation": "开启客户入口须至少一种登录方式；Core及其权限不得重复、权限必须精确属于该Core，并由当前固定目录及准入再次核验" });
  if (schema === clientPolicy) return policySchema();
  if (schema === policy) return { ...coreOpenApiSchema(policy), "x-server-validation": policySchema()["x-server-validation"] };
  if (schema === policyRequest || schema === publicPreparationRequest) {
    const field = schema === policyRequest ? "policy" : "input";
    const base = coreOpenApiSchema(schema === policyRequest ? policyRequest.omit({ policy: true }) : publicPreparationRequest.omit({ input: true }));
    return { ...base, properties: { ...base.properties as Record<string, unknown>, [field]: schema === policyRequest ? policySchema() : {
      description: "必填JSON输入；具体结构由coreId和operationId对应的固定Core处理器schema裁定",
      "x-server-validation": "公开网关先核有界JSON及明确登记的操作，再按同一Core输入schema、发布范围、对象和提交点核验" } },
      required: [...((base.required as string[] | undefined) ?? []), field] };
  }
  return coreOpenApiSchema(schema);
}
export function createExternalClientsOpenApi<T extends { paths: Record<string, Record<string, unknown>> }>(document: T): T {
  const result = structuredClone(document);
  for (const operation of [...EXTERNAL_CLIENT_HTTP, ...PUBLIC_PORTAL_HTTP]) {
    const path = `/api${operation.path}`, method = operation.method.toLowerCase(); result.paths[path] ??= {};
    if (result.paths[path][method]) throw new Error("external_client_openapi_conflict");
    result.paths[path][method] = { operationId: `external_client_${operation.id}`, tags: [operation.access === "operator" ? "Customer management" : "External customers"],
      security: operation.access === "anonymous" ? [] : [{ bearerAuth: [] }], "x-audience": operation.access,
      "x-requiredPermissions": operation.access === "operator" ? [PLATFORM_CLIENT_MANAGE_PERMISSION] : [],
      ...("request" in operation ? { requestBody: { required: true, content: { "application/json": { schema: externalClientOpenApiSchema(operation.request) } } } } : {}),
      ...("query" in operation ? { parameters: queryParameters(operation.query) } : {}),
      responses: { [operation.method === "POST" ? "201" : "200"]: { description: "原响应信封；不会授予Core业务身份", content: { "application/json": {
        schema: { type: "object", required: ["data", "requestId"], properties: { data: externalClientOpenApiSchema(operation.response), requestId: { type: "string" } } } } } },
        "400": { description: "字段/手机号/验证码无效" }, "401": { description: "原客户或管理会话无效" }, "403": { description: "用途/来源/权限不匹配" },
        "409": { description: "原操作或状态冲突" }, "429": { description: "频率/错误次数限制" }, "503": { description: "原数据或实际服务不可用" } } };
  }
  return result;
}

function queryParameters(schema: z.ZodType): unknown[] {
  const description = coreOpenApiSchema(schema) as { properties?: Record<string, unknown>; required?: string[] };
  return Object.entries(description.properties ?? {}).map(([name, value]) => ({ name, in: "query", required: description.required?.includes(name) ?? false, schema: value }));
}
/** 注册操作与真实handler的schema同源；宿主使用实际贡献生成文档，未登记操作不会出现在文档中。 */
export function createPublicCoreOpenApi<T extends { paths: Record<string, Record<string, unknown>> }>(document: T,
  entries: ReturnType<ExternalClientRuntime["portal"]["entries"]>): T {
  const result = structuredClone(document);
  for (const { coreId, operation, input, output } of entries) {
    const path = `/api${PLATFORM_PUBLIC_CORE_PATH}/${coreId}/${operation.id}`, method = operation.method.toLowerCase(); result.paths[path] ??= {};
    if (result.paths[path][method]) throw new Error("public_core_openapi_conflict");
    const request = operation.purpose === "anonymous_read" ? input : operation.purpose === "original_receipt"
      ? publicReceiptInput(input) : publicPreparationRequest.omit({ coreId: true, operationId: true }).extend({ input });
    const response = ["submission", "verified_action"].includes(operation.purpose)
      ? publicPreparationResponse.extend({ original: z.boolean(), result: output.optional() }).strict() : output;
    result.paths[path][method] = { operationId: `public_core_${coreId}_${operation.id}`, tags: [`Public ${coreId}`], security: [],
      "x-audience": "public", "x-requiredPermissions": [], "x-purpose": operation.purpose, "x-starts-new-business": operation.startsNewBusiness,
      ...(operation.method === "GET" ? { parameters: queryParameters(request) } : { requestBody: { required: true,
        content: { "application/json": { schema: coreOpenApiSchema(request) } } } }),
      responses: { [operation.method === "POST" ? "201" : "200"]: { description: "当前发布投影或原操作回执", content: { "application/json": { schema: {
        type: "object", required: ["data", "requestId"], properties: { data: coreOpenApiSchema(response), requestId: { type: "string" } } } } } },
        "400": { description: "公开字段无效" }, "403": { description: "发布/对象/来源或用途不匹配" }, "409": { description: "原状态冲突或结果待核" },
        "429": { description: "访问频率限制" }, "503": { description: "实际Core/发布依据不可用" } } };
  }
  return result;
}
function publicReceiptInput(input: z.ZodType) { return z.object({ reference: publicPreparationResponse.shape.reference, receiptToken: secret,
  input: input.optional(), grant: secret.optional() }).strict(); }
