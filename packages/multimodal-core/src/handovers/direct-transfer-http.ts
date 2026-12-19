/** 原交接实例拥有全部授权与事务；handlers只解析单点入口。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { DirectTransferEnterpriseParams, DirectTransferWaybillParams } from "./direct-transfer-http-contracts";
import type { ProjectDirectTransfers } from "./direct-transfer";
import type { DirectTransferPending, DirectTransferTargets, ProjectDirectTransferPreparation } from "./direct-transfer-contracts";
import type { HandoversReceipt } from "./contracts";
import type { WaybillReceipt } from "../waybills/contracts";

function page(query: unknown) {
  const input = query && typeof query === "object" && !Array.isArray(query) ? { ...query } as Record<string, unknown> : query;
  if (input && typeof input === "object" && !Array.isArray(input)) for (const key of ["offset", "limit"] as const) {
    const value = (input as Record<string, unknown>)[key];
    if (typeof value === "string" && /^\d+$/.test(value)) (input as Record<string, unknown>)[key] = Number(value);
  }
  return input;
}
export function createDirectTransferHttpHandlers(service: ProjectDirectTransfers) {
  return {
    directTransferTargets(principal: CorePrincipal, params: unknown, query: unknown): Promise<DirectTransferTargets> {
      const value = DirectTransferWaybillParams.parse(params); return service.targets(principal, value.enterpriseId, value.id, page(query));
    },
    directTransferPending(principal: CorePrincipal, params: unknown): Promise<DirectTransferPending> {
      const value = DirectTransferWaybillParams.parse(params); return service.pending(principal, value.enterpriseId, value.id);
    },
    directTransferPreview(principal: CorePrincipal, params: unknown, body: unknown): Promise<ProjectDirectTransferPreparation> {
      return service.prepare(principal, DirectTransferEnterpriseParams.parse(params).enterpriseId, body);
    },
    directTransferSaveSource(principal: CorePrincipal, params: unknown, body: unknown): Promise<HandoversReceipt> {
      return service.handovers.saveDirectSource(principal, DirectTransferEnterpriseParams.parse(params).enterpriseId, body);
    },
    directTransferConfirm(principal: CorePrincipal, params: unknown, body: unknown): Promise<WaybillReceipt> {
      return service.confirm(principal, DirectTransferEnterpriseParams.parse(params).enterpriseId, body);
    }
  };
}
