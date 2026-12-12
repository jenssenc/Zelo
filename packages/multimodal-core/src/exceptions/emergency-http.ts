/** 应急普通入口绑定原权限和闭合DTO；企业记录事实，客户后补确认与真实书面原件代录分开。 */
import { z } from "zod";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { ExceptionAction, ExceptionsReceiptSchema, type ExceptionPermission } from "./contracts";
import { CloseEmergency, DecideEmergency, EmergencyPlanOptionsSchema, EmergencyPreparationSchema, RecordEmergency, RegisterEmergencyDecision, SaveEmergencyPlan } from "./emergency-contracts";
import type { MultimodalExceptionsService } from "./service";
const enterprise = z.object({ enterpriseId: z.string().uuid() }).strict(), id = z.object({ id: z.string().uuid() }).strict(), owned = enterprise.extend(id.shape),
  order = z.object({ orderId: z.string().uuid() }).strict();
type Endpoint<Response extends z.ZodTypeAny> = { method: "GET" | "POST"; path: string; purpose: "business"; startsNewBusiness: false;
  permission: ExceptionPermission | "orders:self"; summary: string; response: Response; audience?: "client" };
type Write<Body extends z.ZodTypeAny> = Endpoint<typeof ExceptionsReceiptSchema> & { body: Body };
export interface TransportEmergencyHttp {
  exceptionsEmergencyOptions: Endpoint<typeof EmergencyPlanOptionsSchema> & { params: typeof enterprise; query: typeof order };
  exceptionsEmergencyPlanSave: Write<typeof SaveEmergencyPlan> & { params: typeof enterprise };
  exceptionsEmergencyPlanActivate: Write<typeof ExceptionAction> & { params: typeof owned };
  exceptionsEmergencyPlanRetire: Write<typeof ExceptionAction> & { params: typeof owned };
  exceptionsEmergencyPreparation: Endpoint<typeof EmergencyPreparationSchema> & { params: typeof owned };
  exceptionsEmergencyRecord: Write<typeof RecordEmergency> & { params: typeof enterprise };
  exceptionsEmergencyDecision: Write<typeof RegisterEmergencyDecision> & { params: typeof owned };
  exceptionsEmergencyClose: Write<typeof CloseEmergency> & { params: typeof owned };
  customerEmergencyDecide: Write<typeof DecideEmergency> & { params: typeof id };
}
const read = { method: "GET", purpose: "business", startsNewBusiness: false, permission: "exceptions:read" } as const,
  write = { ...read, method: "POST", permission: "exceptions:manage", response: ExceptionsReceiptSchema } as const,
  confirm = { ...write, permission: "exceptions:confirm" } as const;
export const TRANSPORT_EMERGENCY_HTTP: TransportEmergencyHttp = {
  exceptionsEmergencyOptions: { ...read, path: "enterprises/:enterpriseId/transport-emergency-plan-options", params: enterprise, query: order, response: EmergencyPlanOptionsSchema, summary: "读取本企业原合同和真实受托段预案范围" },
  exceptionsEmergencyPlanSave: { ...write, path: "enterprises/:enterpriseId/transport-emergency-plans", params: enterprise, body: SaveEmergencyPlan, summary: "保存本企业原运输范围应急预案草稿" },
  exceptionsEmergencyPlanActivate: { ...confirm, path: "enterprises/:enterpriseId/transport-emergency-plans/:id/activate", params: owned, body: ExceptionAction, summary: "人工核定启用预案，不执行运输或救援" },
  exceptionsEmergencyPlanRetire: { ...confirm, path: "enterprises/:enterpriseId/transport-emergency-plans/:id/retire", params: owned, body: ExceptionAction, summary: "停用预案，保留历史使用事实" },
  exceptionsEmergencyPreparation: { ...read, path: "enterprises/:enterpriseId/transport-incidents/:id/emergency-preparation", params: owned, response: EmergencyPreparationSchema, summary: "读取本异常原货物和可用预案范围" },
  exceptionsEmergencyRecord: { ...write, path: "enterprises/:enterpriseId/transport-emergencies", params: enterprise, body: RecordEmergency, summary: "登记已经发生的紧急保全措施及后补确认时限" },
  exceptionsEmergencyDecision: { ...confirm, path: "enterprises/:enterpriseId/transport-emergencies/:id/decision-external", params: owned, body: RegisterEmergencyDecision, summary: "合同责任企业登记真实客户后补确认或争议" },
  exceptionsEmergencyClose: { ...confirm, path: "enterprises/:enterpriseId/transport-emergencies/:id/close", params: owned, body: CloseEmergency, summary: "按后补确认及实际完成依据核结保全措施" },
  customerEmergencyDecide: { ...write, permission: "orders:self", audience: "client", path: "my/transport/emergencies/:id/decide", params: id, body: DecideEmergency, summary: "本人核对应急事实并作后补确认或提出争议" }
};
type Handler = (principal: CorePrincipal, params?: unknown, input?: unknown) => Promise<unknown>;
export type TransportEmergencyHandlers = { [K in keyof TransportEmergencyHttp]: Handler };
export function createTransportEmergencyHandlers(service: MultimodalExceptionsService): TransportEmergencyHandlers {
  return {
    exceptionsEmergencyOptions: (p, params, query) => service.emergency.options(p, enterprise.parse(params).enterpriseId, order.parse(query).orderId),
    exceptionsEmergencyPlanSave: (p, params, input) => service.emergency.savePlan(p, enterprise.parse(params).enterpriseId, input),
    exceptionsEmergencyPlanActivate: (p, params, input) => { const v = owned.parse(params); return service.emergency.activatePlan(p, v.enterpriseId, v.id, input); },
    exceptionsEmergencyPlanRetire: (p, params, input) => { const v = owned.parse(params); return service.emergency.retirePlan(p, v.enterpriseId, v.id, input); },
    exceptionsEmergencyPreparation: (p, params) => { const v = owned.parse(params); return service.emergency.preparation(p, v.enterpriseId, v.id); },
    exceptionsEmergencyRecord: (p, params, input) => service.emergency.record(p, enterprise.parse(params).enterpriseId, input),
    exceptionsEmergencyDecision: (p, params, input) => { const v = owned.parse(params); return service.emergency.registerDecision(p, v.enterpriseId, v.id, input); },
    exceptionsEmergencyClose: (p, params, input) => { const v = owned.parse(params); return service.emergency.close(p, v.enterpriseId, v.id, input); },
    customerEmergencyDecide: (p, params, input) => service.emergency.decide(p, id.parse(params).id, input)
  };
}
