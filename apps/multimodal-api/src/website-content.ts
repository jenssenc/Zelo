/** 单站开发宿主在已配置的租户范围内读取当前公开版本。 */
import { BadRequestException, Controller, Get, Header, HttpException, HttpStatus, Inject, NotFoundException, Req, Res,
  ServiceUnavailableException, type ExecutionContext } from "@nestjs/common";
import { coreOpenApiSchema, type PlatformOpenApiDocument } from "@rental-os/core-contracts";
import { MultimodalError } from "@rental-os/multimodal-core";
import { MULTIMODAL_PORTAL_MEDIA_HTTP as mediaHttp, MULTIMODAL_PORTAL_PUBLIC_HTTP as http, PORTAL_PUBLIC_HANDLER_CONTRACTS as contracts, portalHttpQuery } from "@rental-os/multimodal-core/portal-public-contracts";
import { clientAddress } from "@rental-os/platform-server/public-rate-limit";
import { z } from "zod";
import type { composeMultimodalApplication } from "./assembly";

export const WEBSITE_CONTENT = Symbol("multimodal.website-content");
type Site = {
  code: string;
  read: ReturnType<typeof composeMultimodalApplication>["multimodal"]["websiteContent"];
  tracking?: ReturnType<typeof composeMultimodalApplication>["multimodal"]["websiteTracking"];
  media?: ReturnType<typeof composeMultimodalApplication>["multimodal"]["websiteMedia"];
};
type Request = { ip?: string; socket?: { remoteAddress?: string }; params: unknown; query: unknown };
type Response = { setHeader(name: string, value: string): void; send(body: Buffer): void };
const empty = z.object({}).strict();
const routes = {
  page: { summary: "查询本站公开内容", params: empty, query: contracts.page.input.omit({ state: true }).extend({
    sort: contracts.page.input.shape.sort.removeDefault().exclude(["interest"]).default("public")
  }) },
  detail: { summary: "核对仍可读取的发布版本", params: contracts.detail.input.pick({ id: true }), query: contracts.detail.input.omit({ id: true }) },
  categories: { summary: "读取本站启用的分类", params: empty, query: contracts.categories.input },
  comments: { summary: "读取公开文章已审核的评论", params: contracts.comments.input, query: empty },
  target: { summary: "核对发布版本的下载或外链目标", params: contracts.target.input, query: empty },
  schedules: { summary: "按出发时间查询公开班期", params: empty, query: contracts.schedules.input.omit({ region: true }).extend({
    sort: z.literal("departure_asc").default("departure_asc")
  }) }
};
type Operation = keyof typeof routes;
const trackingRoute = { summary: "按单号与收货手机后 4 位查询脱敏公开运踪", params: empty, query: contracts.tracking.input };
const mediaOpenApiParams = contracts.target.input.extend({ index: z.number().int().min(0).max(29) }).strict();
const mediaRoute = { summary: "读取本站已发布公开内容的受控媒体字节", params: mediaHttp.params, openApiParams: mediaOpenApiParams, query: empty };

// 依照公共 SDK 5a201ab1 的传输上限检验完整投影，避免截断业务正文或分页总数。
function withinBudget(value: unknown, bytes: number): boolean {
  let nodes = 0;
  function visit(item: unknown, depth: number): boolean {
    if (++nodes > 20_000 || depth > 16) return false;
    if (item === null || typeof item === "boolean" || typeof item === "string") return true;
    if (typeof item === "number") return Number.isFinite(item);
    if (typeof item !== "object") return false;
    if (Array.isArray(item)) return item.length <= 1000 && item.every(child => visit(child, depth + 1));
    if (Object.getPrototypeOf(item) !== Object.prototype && Object.getPrototypeOf(item) !== null) return false;
    const values = Object.values(item);
    return values.length <= 200 && values.every(child => child === undefined || visit(child, depth + 1));
  }
  return visit(value, 0) && Buffer.byteLength(JSON.stringify(value)) <= bytes;
}

@Controller("cores/multimodal")
export class WebsiteContentController {
  constructor(@Inject(WEBSITE_CONTENT) private readonly site: Site) {}

  @Get(http.page.path) @Header("Cache-Control", "private, no-store")
  page(@Req() request: Request) { return this.read("page", request); }

  @Get(http.detail.path) @Header("Cache-Control", "private, no-store")
  detail(@Req() request: Request) { return this.read("detail", request); }

  @Get(http.categories.path) @Header("Cache-Control", "private, no-store")
  categories(@Req() request: Request) { return this.read("categories", request); }

  @Get(http.comments.path) @Header("Cache-Control", "private, no-store")
  comments(@Req() request: Request) { return this.read("comments", request); }

  @Get(http.target.path) @Header("Cache-Control", "private, no-store")
  target(@Req() request: Request) { return this.read("target", request); }

  @Get(http.schedules.path) @Header("Cache-Control", "private, no-store")
  schedules(@Req() request: Request) { return this.read("schedules", request); }

  @Get(http.tracking.path) @Header("Cache-Control", "private, no-store")
  async tracking(@Req() request: Request) {
    if (!withinBudget([request.params, request.query], 16 * 1024)) throw new BadRequestException("公开运踪查询超出传输范围");
    const params = trackingRoute.params.safeParse(portalHttpQuery(request.params));
    const query = trackingRoute.query.safeParse(portalHttpQuery(request.query));
    if (!params.success || !query.success) throw new BadRequestException("请核对单号与查询验证码");
    if (!this.site.tracking) throw new ServiceUnavailableException("公开快捷查单服务暂未装配");
    try {
      const result = await this.site.tracking(this.site.code, clientAddress(request), query.data);
      if (result === null) throw new HttpException("查询过于频繁，请稍后再试", HttpStatus.TOO_MANY_REQUESTS);
      const data = contracts.tracking.output.parse(result);
      if (!withinBudget(data, 256 * 1024)) throw new ServiceUnavailableException("公开运踪结果超出传输范围");
      return data;
    } catch (error) {
      if (error instanceof HttpException && error.getStatus() === HttpStatus.TOO_MANY_REQUESTS) throw error;
      if (error instanceof MultimodalError && error.code === "not_found") throw new NotFoundException("未查询到匹配的公开运踪记录");
      throw new ServiceUnavailableException("公开运踪查询当前不可用");
    }
  }

  @Get(mediaHttp.path) @Header("Cache-Control", "private, no-store")
  async media(@Req() request: Request, @Res() response: Response) {
    if (!withinBudget([request.params, request.query], 16 * 1024)) throw new BadRequestException("媒体参数超出传输范围");
    const params = mediaRoute.params.safeParse(portalHttpQuery(request.params));
    const query = mediaRoute.query.safeParse(portalHttpQuery(request.query));
    if (!params.success || !query.success) throw new BadRequestException("请核对公开媒体定位参数");
    if (!this.site.media) throw new ServiceUnavailableException("公开媒体存储暂未装配");
    try {
      const file = await this.site.media(this.site.code, clientAddress(request), params.data);
      if (file === null) throw new HttpException("请求过于频繁", HttpStatus.TOO_MANY_REQUESTS);
      response.setHeader("Content-Type", file.mimeType);
      response.setHeader("Content-Length", String(file.sizeBytes));
      response.setHeader("X-Content-Type-Options", "nosniff");
      response.setHeader("Cache-Control", "private, no-store");
      response.send(file.content);
    } catch (error) {
      if (error instanceof HttpException) throw error;
      if (error instanceof MultimodalError && error.code === "not_found") throw new NotFoundException("公开媒体不可用");
      if (error instanceof MultimodalError && error.code === "denied") throw new NotFoundException("公开媒体不可用");
      throw new ServiceUnavailableException("本站媒体当前不可用");
    }
  }

  private async read(operation: Operation, request: Request) {
    const route = routes[operation];
    if (!withinBudget([request.params, request.query], 128 * 1024)) throw new BadRequestException("公开查询超出传输范围");
    const params = route.params.safeParse(portalHttpQuery(request.params));
    const query = route.query.safeParse(portalHttpQuery(request.query));
    if (!params.success || !query.success) throw new BadRequestException("请核对公开资料的查询条件");
    const filters = query.data, values = filters as Record<string, unknown>;
    const from = typeof values.from === "string" ? values.from : typeof values.fromTime === "string" ? values.fromTime : undefined;
    const until = typeof values.until === "string" ? values.until : typeof values.toTime === "string" ? values.toTime : undefined;
    if (from && until && Date.parse(from) > Date.parse(until))
      throw new BadRequestException("查询起始时间须早于或等于结束时间");
    try {
      const result = await this.site.read(this.site.code, clientAddress(request), operation, params.data, filters);
      if (result === null) throw new HttpException("请求过于频繁", HttpStatus.TOO_MANY_REQUESTS);
      const data = contracts[operation].output.parse(result);
      if (!withinBudget(data, 1024 * 1024)) throw new ServiceUnavailableException("公开结果超出传输范围");
      return data;
    } catch (error) {
      if (error instanceof HttpException && error.getStatus() === HttpStatus.TOO_MANY_REQUESTS) throw error;
      if (error instanceof MultimodalError && error.code === "not_found") throw new NotFoundException("公开资料不可用");
      throw new ServiceUnavailableException("本站资料当前不可用");
    }
  }
}

const operations = Object.keys(routes) as Operation[];
const allHandlers: ReadonlyArray<Operation | "tracking" | "media"> = [...operations, "tracking", "media"];
export function isWebsiteContentRead(context: ExecutionContext) {
  return context.getClass() === WebsiteContentController
    && allHandlers.some(name => WebsiteContentController.prototype[name] === context.getHandler())
    && context.switchToHttp().getRequest<{ method: string }>().method === "GET";
}

export function addWebsiteContentOpenApi(document: PlatformOpenApiDocument) {
  const jsonEndpoints: ReadonlyArray<{ name: Operation | "tracking"; routePath: string; summary: string; params: z.ZodTypeAny; query: z.ZodTypeAny; output: z.ZodTypeAny }> = [
    ...operations.map(name => ({ name, routePath: http[name].path, summary: routes[name].summary, params: routes[name].params, query: routes[name].query, output: contracts[name].output })),
    { name: "tracking", routePath: http.tracking.path, summary: trackingRoute.summary, params: trackingRoute.params, query: trackingRoute.query, output: contracts.tracking.output }
  ];
  for (const entry of jsonEndpoints) {
    const path = "/api/cores/multimodal/" + entry.routePath.replace(/:([a-zA-Z]+)/g, "{$1}");
    if (document.paths[path]) throw new Error("官网公开读取路径重复");
    const parameters = ["params", "query"].flatMap(key => {
      const shape = coreOpenApiSchema(key === "params" ? entry.params : entry.query);
      const required = new Set(shape.required as string[] | undefined);
      return Object.entries(shape.properties as Record<string, unknown>).map(([field, schema]) => ({
        name: field, in: key === "params" ? "path" : "query", required: required.has(field), schema
      }));
    });
    const envelope = { type: "object", required: ["data", "requestId"], properties: {
      data: coreOpenApiSchema(entry.output), requestId: { type: "string" }
    } };
    document.paths[path] = { get: { operationId: "multimodal.public." + entry.name, summary: entry.summary, security: [], parameters,
      responses: { "200": { description: "公开资料", content: { "application/json": { schema: envelope } } },
        "400": { description: "查询条件无效" }, "404": { description: "资料不可见" },
        "429": { description: "读取过于频繁" }, "503": { description: "站点不可用" } } } };
  }
  const mediaPath = "/api/cores/multimodal/" + mediaHttp.path.replace(/:([a-zA-Z]+)/g, "{$1}");
  if (document.paths[mediaPath]) throw new Error("官网公开媒体路径重复");
  const mediaParamsShape = coreOpenApiSchema(mediaRoute.openApiParams);
  const mediaRequired = new Set(mediaParamsShape.required as string[] | undefined);
  document.paths[mediaPath] = { get: { operationId: "multimodal.public.media", summary: mediaRoute.summary, security: [],
    parameters: Object.entries(mediaParamsShape.properties as Record<string, unknown>).map(([field, schema]) => ({
      name: field, in: "path", required: mediaRequired.has(field), schema
    })),
    responses: { "200": { description: "公开媒体字节流" }, "400": { description: "定位参数无效" },
      "404": { description: "媒体不可见" }, "429": { description: "读取过于频繁" }, "503": { description: "站点或存储不可用" } } } };
}
