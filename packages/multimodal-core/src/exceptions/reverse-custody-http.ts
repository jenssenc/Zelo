/** 纯HTTP/schema声明；服务端处理器仅通过类型引用原服务，不把Node或Nest带入浏览器聚合。 */
import { z } from "zod";
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { MultimodalExceptionsService } from "./service";
import { DeliveryProxyObservation, ExceptionsReceiptSchema } from "./contracts";
import { RespondReverseCustody, ReverseCustodyPreparation, ReverseCustodyChoices } from "./reverse-custody-contracts";
const owned = z.object({ enterpriseId: z.string().uuid(), id: z.string().uuid() }).strict();
interface ReadRoute<Response extends z.ZodTypeAny> { method: "GET"; path: string; purpose: "business"; startsNewBusiness: false;
  permission: "exceptions:read"; summary: string; params: typeof owned; response: Response }
interface PostRoute<Response extends z.ZodTypeAny> { method: "POST"; path: string; purpose: "business" | "original_receipt"; startsNewBusiness: false;
  permission: "exceptions:read" | "exceptions:confirm"; summary: string; params: typeof owned; body: typeof RespondReverseCustody; response: Response }
export interface ReverseCustodyHttp {
  exceptionsReverseCustodyChoices: ReadRoute<typeof ReverseCustodyChoices>;
  exceptionsReverseCustodyPreparation: ReadRoute<typeof ReverseCustodyPreparation>;
  exceptionsReverseCustodyRespond: PostRoute<typeof ExceptionsReceiptSchema>;
  exceptionsReverseCustodyObserve: PostRoute<typeof DeliveryProxyObservation>;
}
const read = { method: "GET", purpose: "business", startsNewBusiness: false, permission: "exceptions:read", params: owned } as const;
const post = { method: "POST", startsNewBusiness: false, params: owned, body: RespondReverseCustody } as const;
export const REVERSE_CUSTODY_HTTP: ReverseCustodyHttp = {
  exceptionsReverseCustodyChoices: { ...read, path: "enterprises/:enterpriseId/received-commissions/:id/reverse-custody-changes", response: ReverseCustodyChoices, summary: "本方原逆向委托的保管接续待办" },
  exceptionsReverseCustodyPreparation: { ...read, path: "enterprises/:enterpriseId/transport-change-requests/:id/reverse-custody", response: ReverseCustodyPreparation, summary: "仅核本企业实际保管与原已确认后继分配" },
  exceptionsReverseCustodyRespond: { ...post, purpose: "business", permission: "exceptions:confirm", path: "enterprises/:enterpriseId/transport-change-requests/:id/reverse-custody/respond", response: ExceptionsReceiptSchema, summary: "本保管企业接受或拒绝继续保管，不变更委托或实物" },
  exceptionsReverseCustodyObserve: { ...post, purpose: "original_receipt", permission: "exceptions:read", path: "enterprises/:enterpriseId/transport-change-requests/:id/reverse-custody/observe", response: DeliveryProxyObservation, summary: "沿完整原命令只读核保管答复，缺原结果保持未知" }
};
export function createReverseCustodyHandlers(service: MultimodalExceptionsService) {
  return {
    exceptionsReverseCustodyChoices: (who: CorePrincipal, params: unknown) => { const p = owned.parse(params); return service.changes.custody.choices(who, p.enterpriseId, p.id); },
    exceptionsReverseCustodyPreparation: (who: CorePrincipal, params: unknown) => { const p = owned.parse(params); return service.changes.custody.prepare(who, p.enterpriseId, p.id); },
    exceptionsReverseCustodyRespond: (who: CorePrincipal, params: unknown, body: unknown) => { const p = owned.parse(params); return service.changes.custody.respond(who, p.enterpriseId, p.id, body); },
    exceptionsReverseCustodyObserve: (who: CorePrincipal, params: unknown, body: unknown) => { const p = owned.parse(params); return service.changes.custody.observe(who, p.enterpriseId, p.id, body); }
  };
}
