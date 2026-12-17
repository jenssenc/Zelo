/** MM23实际专业出口适配；MM22缺失工具只列依赖，不填假调用。 */
import { createFinanceSpecialistConsumers, type FinanceSpecialistAssignments } from "../finance-supervision/specialists";
import type { FinanceSupervisionIntegration } from "../finance-supervision/ports";
import { definitionTools } from "./tools";
import { CatalogError } from "./contracts";
export function createCatalogFinanceSpecialists(integration: FinanceSupervisionIntegration, assignments: FinanceSpecialistAssignments) {
  if (!assignments?.withAssignment) throw new CatalogError("not_connected", "缺原单层专业分派权威");
  const consumers = createFinanceSpecialistConsumers(integration, { withAssignment(request, call, work) {
    if (request.ownerCode === "multimodal.agent.shipper" || call.context.audience !== "operator")
      throw new CatalogError("not_connected", "client多Agent当前委托未接通，不能借operator专业入口");
    const allowed = definitionTools(request.ownerCode, request.specialistCode);
    if (request.definitionVersion !== "1" || !allowed.some(tool => tool.code === request.toolCode && tool.version === request.toolVersion))
      throw new CatalogError("denied", "原专业工具超出当前目录白名单");
    return assignments.withAssignment(request, call, work);
  } });
  return consumers.map(consumer => ({ ...consumer, collaboration: "not_connected" as const, clientCollaboration: "not_connected" as const,
    owners: consumer.owners.filter(owner => owner.audience === "operator").map(owner => {
    const allowed = definitionTools(owner.ownerCode, consumer.code), connected = new Set<string>(owner.tools.map(tool => tool.code));
    if (owner.tools.some(tool => !allowed.some(value => value.code === tool.code && value.version === tool.version)))
      throw new CatalogError("invalid", "原专业出口与目录不一致");
    return { ...owner, participantDependencies: allowed.filter(tool => !connected.has(tool.code)).map(tool => ({ code: tool.code, version: tool.version,
      implementationOwner: tool.implementationOwner, status: "not_connected" as const })) };
  }) }));
}
