/** 物流材料的服务端handlers；纯路由/schema从http-contracts复用，业务仍由原同事务服务核权。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { MultimodalTransportEventDraftService } from "./service";
import { TransportEventDraftSubmissions } from "./submission";
import { TransportEventDraftEnterpriseParams as enterprise, TransportEventDraftOwnedParams as owned } from "./http-contracts";
export { MULTIMODAL_TRANSPORT_EVENT_DRAFT_HTTP, type TransportEventDraftRouteName } from "./http-contracts";
function paging(input: unknown) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return input;
  const value = { ...input } as Record<string, unknown>;
  for (const key of ["offset", "limit"]) if (typeof value[key] === "string" && /^\d+$/.test(value[key] as string)) value[key] = Number(value[key]); return value;
}
export function createTransportEventDraftHandlers(service: MultimodalTransportEventDraftService) {
  const submissions = new TransportEventDraftSubmissions(service); return {
  eventDraftSource: (principal: CorePrincipal, params: unknown) => { const value = owned.parse(params); return service.source(principal, value.enterpriseId, value.id); },
  eventDraftPage: (principal: CorePrincipal, params: unknown, query: unknown) => service.page(principal, enterprise.parse(params).enterpriseId, paging(query)),
  eventDraftGet: (principal: CorePrincipal, params: unknown) => { const value = owned.parse(params); return service.get(principal, value.enterpriseId, value.id); },
  eventDraftSave: (principal: CorePrincipal, params: unknown, body: unknown) => service.save(principal, enterprise.parse(params).enterpriseId, body),
  eventDraftWithdraw: (principal: CorePrincipal, params: unknown, body: unknown) => { const value = owned.parse(params); return service.withdraw(principal, value.enterpriseId, value.id, body); },
  eventDraftReceipt: (principal: CorePrincipal, params: unknown) => { const value = owned.parse(params); return service.receipt(principal, value.enterpriseId, value.id); },
  eventDraftPreview: (principal: CorePrincipal, params: unknown) => { const value = owned.parse(params); return submissions.preview(principal, value.enterpriseId, value.id); },
  eventDraftSubmit: (principal: CorePrincipal, params: unknown, body: unknown) => { const value = owned.parse(params); return submissions.submit(principal, value.enterpriseId, value.id, body); },
  eventDraftObserve: (principal: CorePrincipal, params: unknown, body: unknown) => { const value = owned.parse(params); return submissions.observe(principal, value.enterpriseId, value.id, body); }
}; }
