/** 节点交接的纯 HTTP 声明和薄 handler；原 operator Guard/ALS 及唯一收据保持在宿主原装配。 */
import { z } from "zod";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { ConfirmPickupHandover, PickupHandoverPreparationQuery, HandoverAction, HandoversReceiptSchema, PickupHandoverPreparation, PickupHandoverSuccessors, SavePickupHandover, type HandoversReceipt } from "./contracts";
import type { PickupHandoversPort } from "./pickup-services";
const enterprise = z.object({ enterpriseId: z.string().uuid() }).strict(), target = enterprise.extend({ id: z.string().uuid() }).strict();
const common = { purpose: "business", startsNewBusiness: false } as const;
const write = { ...common, method: "POST", response: HandoversReceiptSchema } as const;
export const MULTIMODAL_PICKUP_HANDOVERS_HTTP = {
  pickupHandoverSuccessors: { ...common, method: "GET", permission: "handovers:read", path: "enterprises/:enterpriseId/pickup-handover-successors/:id",
    params: target, response: PickupHandoverSuccessors, summary: "原保管企业读取本方可交出的后继受托范围" },
  pickupHandoverPreparation: { ...common, method: "GET", permission: "handovers:read", path: "enterprises/:enterpriseId/pickup-handover-preparation/:id",
    params: target, query: PickupHandoverPreparationQuery, response: PickupHandoverPreparation, summary: "从原已接受运输委托读取节点可交出量" },
  pickupHandoversSave: { ...write, permission: "handovers:manage", path: "enterprises/:enterpriseId/pickup-handovers", params: enterprise, body: SavePickupHandover, summary: "保存原接回或后继节点交接草稿" },
  pickupHandoversSubmit: { ...write, permission: "handovers:manage", path: "enterprises/:enterpriseId/pickup-handovers/:id/submit", params: target, body: HandoverAction, summary: "提交并冻结原节点待交量" },
  pickupHandoversConfirm: { ...write, permission: "handovers:confirm", path: "enterprises/:enterpriseId/pickup-handovers/:id/confirm", params: target, body: ConfirmPickupHandover, summary: "原受托方异人实签接管节点货物" },
  pickupHandoversReject: { ...write, permission: "handovers:confirm", path: "enterprises/:enterpriseId/pickup-handovers/:id/reject", params: target, body: HandoverAction, summary: "原受托方拒绝尚未实收的节点交接" },
  pickupHandoversWithdraw: { ...write, permission: "handovers:manage", path: "enterprises/:enterpriseId/pickup-handovers/:id/withdraw", params: target, body: HandoverAction, summary: "原交出方撤回尚未实收的节点交接" },
  pickupHandoversRequestReversal: { ...write, permission: "handovers:manage", path: "enterprises/:enterpriseId/pickup-handovers/:id/request-reversal", params: target, body: HandoverAction, summary: "原交出方申请节点交接反向更正" },
  pickupHandoversRejectReversal: { ...write, permission: "handovers:confirm", path: "enterprises/:enterpriseId/pickup-handovers/:id/reject-reversal", params: target, body: HandoverAction, summary: "原接收方拒绝节点交接更正" },
  pickupHandoversWithdrawReversal: { ...write, permission: "handovers:manage", path: "enterprises/:enterpriseId/pickup-handovers/:id/withdraw-reversal", params: target, body: HandoverAction, summary: "原交出方撤回节点交接更正" },
  pickupHandoversReverse: { ...write, permission: "handovers:confirm", path: "enterprises/:enterpriseId/pickup-handovers/:id/reverse", params: target, body: HandoverAction, summary: "原接收方异人确认节点交接反向更正" }
} as const;
export function createPickupHandoversHttpHandlers(service: PickupHandoversPort) {
  const act = (method: (principal: CorePrincipal, enterpriseId: string, id: string, body: unknown) => Promise<HandoversReceipt>) =>
    (principal: CorePrincipal, params: unknown, body: unknown) => { const value = target.parse(params); return method(principal, value.enterpriseId, value.id, body); };
  return {
    pickupHandoverSuccessors: (principal: CorePrincipal, params: unknown) => { const value = target.parse(params); return service.successors(principal, value.enterpriseId, value.id); },
    pickupHandoverPreparation: (principal: CorePrincipal, params: unknown, query: unknown = {}) => { const value = target.parse(params); return service.preparation(principal, value.enterpriseId, value.id, PickupHandoverPreparationQuery.parse(query).flowId); },
    pickupHandoversSave: (principal: CorePrincipal, params: unknown, body: unknown) => service.save(principal, enterprise.parse(params).enterpriseId, body),
    pickupHandoversSubmit: act(service.submit.bind(service)), pickupHandoversConfirm: act(service.confirm.bind(service)),
    pickupHandoversReject: act((principal, enterpriseId, id, body) => service.end(principal, enterpriseId, id, body, true)),
    pickupHandoversWithdraw: act((principal, enterpriseId, id, body) => service.end(principal, enterpriseId, id, body, false)),
    pickupHandoversRequestReversal: act(service.requestReversal.bind(service)), pickupHandoversReverse: act(service.reverse.bind(service)),
    pickupHandoversRejectReversal: act((principal, enterpriseId, id, body) => service.endReversal(principal, enterpriseId, id, body, true)),
    pickupHandoversWithdrawReversal: act((principal, enterpriseId, id, body) => service.endReversal(principal, enterpriseId, id, body, false))
  };
}
