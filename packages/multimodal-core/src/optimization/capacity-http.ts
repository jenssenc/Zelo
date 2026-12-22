/** 企业与原监管读权共用普通容量观察，中心装配后才成为可访问HTTP。 */
import { z } from "zod";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { CapacityObservation, CapacityObservationQuery } from "./capacity-contracts";
import type { MultimodalCapacityObservationService } from "./capacity-service";
const enterprise = z.object({ enterpriseId: z.string().uuid() }).strict();
export const MULTIMODAL_CAPACITY_OBSERVATION_HTTP = {
  capacityObserve: { method: "POST", path: "enterprises/:enterpriseId/capacity-observation", params: enterprise, body: CapacityObservationQuery,
    response: CapacityObservation, permission: "optimization:read", purpose: "business", startsNewBusiness: false, summary: "查询原资源时段容量和安全限制，不预留" }
} as const;
export function createCapacityObservationHandlers(service: MultimodalCapacityObservationService) {
  return { capacityObserve: (principal: CorePrincipal, params: unknown, input: unknown) => service.observe(principal, enterprise.parse(params).enterpriseId, input) };
}
