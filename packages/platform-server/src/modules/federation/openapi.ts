/** 联邦Controller/Guard的同源文档；只描述公开配置输入，不发布凭据、断言或稳定外部标识。 */
import { coreOpenApiSchema } from "@rental-os/core-contracts";
import { FEDERATION_REQUEST_SCHEMAS, FederationIdSchema, FederationTenantCodeSchema } from "@rental-os/core-contracts/federation";
import { FEDERATION_PERMISSION } from "@rental-os/platform-contracts/federation";
import { FEDERATION_HTTP_OPERATIONS } from "./http";

export function createPlatformFederationOpenApi<T extends { paths: Record<string, Record<string, unknown>>;
  components: { schemas: Record<string, unknown> } }>(document: T): T {
  const result = structuredClone(document);
  for (const [name, schema] of Object.entries(FEDERATION_REQUEST_SCHEMAS)) {
    const key = `Federation.${name}`;
    if (result.components.schemas[key]) throw new Error("federation_openapi_schema_conflict");
    result.components.schemas[key] = coreOpenApiSchema(schema);
  }
  for (const operation of FEDERATION_HTTP_OPERATIONS) {
    const path = `/api${operation.path.replace(":id", "{id}").replace(":tenantCode", "{tenantCode}")}`, method = operation.method.toLowerCase();
    result.paths[path] ??= {};
    if (result.paths[path][method]) throw new Error("federation_openapi_path_conflict");
    const status = operation.raw === "redirect" ? "303" : operation.method === "POST" ? "201" : "200";
    result.paths[path][method] = { operationId: `federation_${operation.id}`, tags: ["Federation"],
      security: operation.access === "anonymous" ? [] : [{ bearerAuth: [] }],
      "x-permissions": operation.access === "management" ? [FEDERATION_PERMISSION] : [],
      "x-audience": operation.access === "anonymous" ? "protocol_entry" : "operator",
      parameters: [...(operation.path.includes(":id") ? [{ name: "id", in: "path", required: true, schema: coreOpenApiSchema(FederationIdSchema) }] : []),
        ...(operation.path.includes(":tenantCode") ? [{ name: "tenantCode", in: "path", required: true, schema: coreOpenApiSchema(FederationTenantCodeSchema) }] : []),
        ...(operation.id === "bindings" ? [{ name: "cursor", in: "query", required: false, schema: coreOpenApiSchema(FederationIdSchema) }] : []),
        ...(["oidc_callback", "social_callback"].includes(operation.id) ? [{ name: "state", in: "query", required: true, schema: { type: "string", maxLength: 200 } },
          { name: "code", in: "query", required: false, schema: { type: "string" } }, { name: "error", in: "query", required: false, schema: { type: "string" } }] : [])],
      ...(operation.request ? { requestBody: { required: true, content: {
        [operation.id === "saml_callback" || operation.id === "social_post_callback" ? "application/x-www-form-urlencoded" : "application/json"]: {
          schema: { $ref: `#/components/schemas/Federation.${operation.request}` } } } } } : {}),
      description: operation.raw === "exchange" ? "仅同源POST，消费HttpOnly一次性短cookie。成功回执的 loginFlowRef 对应本次登录发起，不能用作票据或重定向。"
        : operation.raw === "start" && operation.id !== "bind" ? "登录发起返回 loginFlowRef 供同页签匹配换票回执，不接受客户端返回地址。"
        : operation.raw === "redirect" ? "校验真实IdP响应及浏览器状态后303至固定同源登录页，票据不进入URL。"
        : "租户成员显式绑定；外部邮箱与角色claim不授予本地身份或权限。",
      responses: { [status]: { description: operation.raw === "metadata" ? "受信SP公开元数据XML" : "沿原响应或明确协议响应，不返回配置密钥" },
        "400": { description: "输入或浏览器上下文无效" }, "401": { description: "原会话、协议或绑定不可用" },
        "403": { description: "当前租户成员或管理权限不足" }, "409": { description: "配置/绑定修订冲突" },
        "429": { description: "原持久限流桶超限" } } };
  }
  return result;
}
