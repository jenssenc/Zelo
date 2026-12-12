/** 普通管理同源HTTP合同；中心并入原Nest/Guard/OpenAPI，不包含知识上传或工具执行入口。 */
import { z } from "zod";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { Id } from "../enterprise-contracts";
import { BindingDecision, BindingPage, BindingPreview, BindingQuery, BindingReceipt, BindingSource,
  KnowledgeBinding, SaveKnowledgeBinding } from "./contracts";
import type { PortalEndpoint } from "../portal/http";
import type { MultimodalKnowledgeBindingsService } from "./service";

const read = { method: "GET", audience: "operator", permission: "portal:manage", purpose: "business", startsNewBusiness: false } as const;
const id = z.object({ id: Id }).strict();
export const KNOWLEDGE_BINDING_HTTP = {
  knowledgeBindingsPage: { ...read, path: "knowledge-bindings", query: BindingQuery, response: BindingPage, summary: "知识来源绑定列表" },
  knowledgeBindingSource: { ...read, path: "knowledge-bindings/sources/:id", params: id,
    response: z.object({ source: BindingSource, title: z.string().max(160), categoryName: z.string().max(100) }).strict(), summary: "读取原内容当前发布版本" },
  knowledgeBindingGet: { ...read, path: "knowledge-bindings/:id", params: id, response: KnowledgeBinding, summary: "知识绑定资料" },
  knowledgeBindingHistory: { ...read, path: "knowledge-bindings/records/:id/history", params: id,
    query: BindingQuery.pick({ offset: true, limit: true }), response: BindingPage, summary: "知识绑定原版本" },
  knowledgeBindingPreview: { ...read, path: "knowledge-bindings/records/:id/preview", params: id, response: BindingPreview, summary: "当前来源与知识权限预览" },
  knowledgeBindingSave: { ...read, method: "POST", path: "knowledge-bindings", body: SaveKnowledgeBinding,
    response: BindingReceipt, summary: "保存知识绑定草稿" },
  knowledgeBindingDecision: { ...read, method: "POST", permission: "portal:publish", path: "knowledge-bindings/:id/decisions",
    params: id, body: BindingDecision, response: BindingReceipt, summary: "确认启用或撤回知识绑定" }
} as const satisfies Record<string, PortalEndpoint>;
export type KnowledgeBindingEndpointKey = keyof typeof KNOWLEDGE_BINDING_HTTP;
export function callKnowledgeBindingEndpoint(service: MultimodalKnowledgeBindingsService, key: KnowledgeBindingEndpointKey,
  principal: CorePrincipal, input: { params?: unknown; query?: unknown; body?: unknown }) {
  const recordId = () => id.parse(input.params).id;
  switch (key) {
    case "knowledgeBindingsPage": return service.page(principal, input.query ?? {});
    case "knowledgeBindingSource": return service.source(principal, recordId());
    case "knowledgeBindingGet": return service.get(principal, recordId());
    case "knowledgeBindingHistory": return service.history(principal, recordId(), input.query ?? {});
    case "knowledgeBindingPreview": return service.preview(principal, recordId());
    case "knowledgeBindingSave": return service.save(principal, input.body);
    case "knowledgeBindingDecision": return service.decide(principal, recordId(), input.body);
  }
}
