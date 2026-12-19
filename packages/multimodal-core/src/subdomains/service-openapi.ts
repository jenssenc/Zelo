/** 服务凭据接点按子域声明聚合；这里只生成说明，不挂路由或授予服务身份权限。 */
import { coreOpenApiSchema } from "@rental-os/core-contracts";
import type { z } from "zod";
import type { SubdomainServiceHttpRoute } from "./contracts";

interface ServiceOpenApiContribution {
  readonly serviceHttp?: Readonly<Record<string, SubdomainServiceHttpRoute>>;
  openApiSchema(schema: z.ZodTypeAny): Record<string, unknown> | undefined;
}
export function appendSubdomainServiceOpenApi<T extends { paths: Record<string, Record<string, unknown>> }>(
  document: T, modules: readonly ServiceOpenApiContribution[]
): T {
  for (const module of modules) for (const route of Object.values(module.serviceHttp ?? {})) {
    const path = document.paths[route.path] ??= {}, method = route.method.toLowerCase();
    if (path[method]) throw new Error("multimodal_service_openapi_path_conflict");
    const schema = (value: z.ZodTypeAny) => module.openApiSchema(value) ?? coreOpenApiSchema(value);
    path[method] = { operationId: `multimodal.service.${route.operation}.v${route.version}`, tags: ["ServiceIdentity"],
      summary: route.summary, description: route.description, security: [{ bearerAuth: [] }], "x-audience": "service",
      parameters: [{ name: "x-zelo-tenant", in: "header", required: true, schema: { type: "string", minLength: 1, maxLength: 191 } }],
      requestBody: { required: true, content: { "application/json": { schema: schema(route.body) } } },
      responses: { 201: { description: "原服务身份响应信封与当前获权结果", content: { "application/json": { schema: {
        type: "object", required: ["data", "requestId"], properties: { data: schema(route.response), requestId: { type: "string" } }
      } } } }, 400: { description: "输入不符合原合同" }, 401: { description: "原服务凭据无效" },
      403: { description: "当前Core、负责人、连接、对象或字段未获权" }, 409: { description: "映射或原版本已变化" },
      503: { description: "正式能力或权益未就绪" } } };
  }
  return document;
}
