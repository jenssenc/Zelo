/** 原知识绑定七入口的静态贡献；保留同源schema与管理权限，不增加知识、收据或工具入口。 */
import type { SubdomainHttpRoute } from "../subdomains/contracts";
import { KNOWLEDGE_BINDING_HTTP } from "./http";

export const MULTIMODAL_KNOWLEDGE_BINDING_HTTP = KNOWLEDGE_BINDING_HTTP satisfies Readonly<Record<string, SubdomainHttpRoute>>;
export { callKnowledgeBindingEndpoint } from "./http";
