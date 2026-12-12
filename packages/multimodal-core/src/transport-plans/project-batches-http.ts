/** 项目批次整理的纯HTTP合同；处理器只调用原货物服务，不运行服务端实现导入。 */
import { z } from "zod";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { Id } from "../enterprise-contracts";
import type { SubdomainHttpRoute } from "../subdomains/contracts";
import { ProjectPlansReceiptSchema, RestructureProjectCargo } from "./project-contracts";
import type { ProjectBatchesPort } from "./project-batches-services";
const enterprise = z.object({ enterpriseId: Id }).strict();
export const MULTIMODAL_PROJECT_BATCHES_HTTP = {
  projectCargoRestructure: { method: "POST", path: "enterprises/:enterpriseId/project-cargo/restructure", permission: "plans:manage",
    purpose: "business", startsNewBusiness: false, params: enterprise, body: RestructureProjectCargo, response: ProjectPlansReceiptSchema,
    summary: "同合同同保管关系整理项目节点可用批次" }
} as const satisfies Readonly<Record<string, SubdomainHttpRoute>>;
export function createProjectBatchesHttpHandlers(service: ProjectBatchesPort) {
  return { projectCargoRestructure: (principal: CorePrincipal, params: unknown, body: unknown) =>
    service.restructure(principal, enterprise.parse(params).enterpriseId, RestructureProjectCargo.parse(body)) };
}
