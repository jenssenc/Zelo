/** 显式客户认证HTTP与同源合同；不自动注册、不创建客户或分配Core。 */
import { BadRequestException, Body, Controller, Get, Headers, Inject, Module, Post, type DynamicModule, type FactoryProvider, type ModuleMetadata } from "@nestjs/common";
import { z } from "zod";
import { PLATFORM_CLIENT_AUTH_PATH } from "@rental-os/platform-contracts/client-session";
import { coreOpenApiSchema } from "@rental-os/core-contracts";
import { PlatformClientAuthService } from "./service";

const text = (max: number) => z.string().min(1).max(max);
const login = z.object({ tenantCode: text(100), account: text(191), password: text(1024) }).strict();
const refresh = z.object({ refreshToken: text(1024) }).strict();
const password = z.object({ currentPassword: text(1024), newPassword: text(1024) }).strict();
const session = z.object({ audience: z.literal("client"), tenant: z.object({ id: text(191), code: text(100), name: text(300) }).strict(),
  user: z.object({ id: text(191), displayName: text(300), mustChangePassword: z.boolean(), identityKind: z.enum(["internal", "external"]).optional() }).strict(),
  sessionRevision: text(64), authorizationRevision: text(64) }).strict();
const signedIn = z.object({ accessToken: text(8192), refreshToken: text(1024), expiresIn: z.number().int().positive(), session }).strict();
function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new BadRequestException("客户认证请求字段无效");
  return result.data;
}
export const PLATFORM_CLIENT_AUTH_HTTP = [
  { id: "login", method: "POST", path: `${PLATFORM_CLIENT_AUTH_PATH}/login`, anonymous: true, request: login, response: signedIn },
  { id: "refresh", method: "POST", path: `${PLATFORM_CLIENT_AUTH_PATH}/refresh`, anonymous: true, request: refresh, response: signedIn },
  { id: "logout", method: "POST", path: `${PLATFORM_CLIENT_AUTH_PATH}/logout`, anonymous: true, request: refresh, response: z.object({ loggedOut: z.literal(true) }) },
  { id: "session", method: "GET", path: `${PLATFORM_CLIENT_AUTH_PATH}/session`, anonymous: false, request: undefined, response: session },
  { id: "change_password", method: "POST", path: `${PLATFORM_CLIENT_AUTH_PATH}/change-password`, anonymous: false, request: password, response: signedIn },
] as const;

@Controller(PLATFORM_CLIENT_AUTH_PATH.slice(1))
export class PlatformClientAuthController {
  constructor(@Inject(PlatformClientAuthService) private readonly auth: PlatformClientAuthService) {}
  @Post("login") login(@Body() body: unknown) { return this.auth.clientLogin(parse(login, body)); }
  @Post("refresh") refresh(@Body() body: unknown) { return this.auth.clientRefresh(parse(refresh, body)); }
  @Post("logout") logout(@Body() body: unknown) { return this.auth.clientLogout(parse(refresh, body)); }
  @Get("session") session(@Headers("authorization") authorization?: string) { return this.auth.clientSession(authorization); }
  @Post("change-password") changePassword(@Headers("authorization") authorization: string | undefined, @Body() body: unknown) {
    return this.auth.clientChangePassword(authorization, parse(password, body));
  }
}

@Module({})
export class PlatformClientAuthModule {
  static register(options: { imports?: ModuleMetadata["imports"]; provider: Omit<FactoryProvider<PlatformClientAuthService>, "provide"> }): DynamicModule {
    return { module: PlatformClientAuthModule, imports: options.imports, controllers: [PlatformClientAuthController],
      providers: [{ ...options.provider, provide: PlatformClientAuthService }], exports: [PlatformClientAuthService] };
  }
}

export function createPlatformClientAuthOpenApi<T extends { paths: Record<string, Record<string, unknown>> }>(document: T): T {
  const result = structuredClone(document);
  for (const operation of PLATFORM_CLIENT_AUTH_HTTP) {
    const path = `/api${operation.path}`, method = operation.method.toLowerCase();
    result.paths[path] ??= {};
    if (result.paths[path][method]) throw new Error("client_auth_openapi_conflict");
    result.paths[path][method] = { operationId: `platform_client_${operation.id}`, tags: ["Client identity"],
      security: operation.anonymous ? [] : [{ bearerAuth: [] }], "x-audience": "client", "x-requiredPermissions": [], "x-permissions": [],
      ...(operation.request ? { requestBody: { required: true, content: { "application/json": { schema: coreOpenApiSchema(operation.request) } } } } : {}),
      responses: { [operation.method === "POST" ? "201" : "200"]: { description: "公共客户会话；不授Core或对象使用权",
        content: { "application/json": { schema: { type: "object", required: ["data", "requestId"], properties: {
          data: coreOpenApiSchema(operation.response), requestId: { type: "string" } } } } } },
        "400": { description: "输入不符合合同" }, "401": { description: "凭据、受众或原会话不可用" },
        "403": { description: "账号或租户不可用" }, "409": { description: "原状态冲突" }, "429": { description: "登录保护限制" } } };
  }
  return result;
}
