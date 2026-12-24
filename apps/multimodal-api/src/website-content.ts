/** 单站开发宿主在已配置的租户范围内读取当前公开版本。 */
import { BadRequestException, Controller, Get, Header, HttpException, HttpStatus, Inject, NotFoundException, Req,
  ServiceUnavailableException, type ExecutionContext } from "@nestjs/common";
import { coreOpenApiSchema, type PlatformOpenApiDocument } from "@rental-os/core-contracts";
import { MultimodalError } from "@rental-os/multimodal-core";
import { MULTIMODAL_PORTAL_PUBLIC_HTTP as http, PORTAL_PUBLIC_HANDLER_CONTRACTS as contracts, portalHttpQuery } from "@rental-os/multimodal-core/portal-public-contracts";
import { clientAddress } from "@rental-os/platform-server/public-rate-limit";
import { z } from "zod";
import type { composeMultimodalApplication } from "./assembly";

export const WEBSITE_CONTENT = Symbol("multimodal.website-content");
type Site = { code: string; read: ReturnType<typeof composeMultimodalApplication>["multimodal"]["websiteContent"] };
type Request = { ip?: string; socket?: { remoteAddress?: string }; params: unknown; query: unknown };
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
export function isWebsiteContentRead(context: ExecutionContext) {
  return context.getClass() === WebsiteContentController
    && operations.some(name => WebsiteContentController.prototype[name] === context.getHandler())
    && context.switchToHttp().getRequest<{ method: string }>().method === "GET";
}

export function addWebsiteContentOpenApi(document: PlatformOpenApiDocument) {
  for (const name of operations) {
    const path = "/api/cores/multimodal/" + http[name].path.replace(/:([a-zA-Z]+)/g, "{$1}");
    if (document.paths[path]) throw new Error("官网公开读取路径重复");
    const route = routes[name];
    const parameters = ["params", "query"].flatMap(key => {
      const shape = coreOpenApiSchema(key === "params" ? route.params : route.query);
      const required = new Set(shape.required as string[] | undefined);
      return Object.entries(shape.properties as Record<string, unknown>).map(([field, schema]) => ({
        name: field, in: key === "params" ? "path" : "query", required: required.has(field), schema
      }));
    });
    const envelope = { type: "object", required: ["data", "requestId"], properties: {
      data: coreOpenApiSchema(contracts[name].output), requestId: { type: "string" }
    } };
    document.paths[path] = { get: { operationId: "multimodal.public." + name, summary: route.summary, security: [], parameters,
      responses: { "200": { description: "公开资料", content: { "application/json": { schema: envelope } } },
        "400": { description: "查询条件无效" }, "404": { description: "资料不可见" },
        "429": { description: "读取过于频繁" }, "503": { description: "站点不可用" } } } };
  }
}
