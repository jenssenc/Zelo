/** 显式交接API定义供中心Guard/ALS注册；无通用任意动作入口，也不直接注册宿主路由。 */
import { z } from "zod";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { ConfirmHandover, HandoverAction, HandoverRecordKind, HandoverRecordSchema, HandoversPage, HandoversQuery, HandoversReceiptSchema, ProjectReceivingOptions, ProjectReceivingQuery,
  ReverseReceivingOptions, ReverseReceivingQuery, ReverseStationTaskPreparation, ReverseStationTaskQuery, RejectHandover, ReverseHandover, SaveHandover, SaveQuality, type HandoversReceipt } from "./contracts";
import type { MultimodalHandoversService } from "./service";
const enterprise = z.object({ enterpriseId: z.string().uuid() }).strict(), target = enterprise.extend({ id: z.string().uuid() }).strict();
const common = { purpose: "business", startsNewBusiness: false } as const;
const read = { ...common, method: "GET", permission: "handovers:read" } as const;
const write = { ...common, method: "POST", response: HandoversReceiptSchema } as const;
function paginationInput(query: unknown) {
  if (!query || typeof query !== "object" || Array.isArray(query)) return query;
  const input = { ...query } as Record<string, unknown>;
  for (const key of ["offset", "limit"]) if (typeof input[key] === "string" && /^\d+$/.test(input[key] as string)) input[key] = Number(input[key]);
  return input;
}
export const MULTIMODAL_HANDOVERS_HTTP = {
  handoversPage: { ...read, path: "enterprises/:enterpriseId/handovers", params: enterprise, query: HandoversQuery, response: HandoversPage, summary: "查询原交接和货物检验" },
  handoversGet: { ...read, path: "enterprises/:enterpriseId/handovers/:kind/:id", params: target.extend({ kind: HandoverRecordKind }), response: HandoverRecordSchema, summary: "读取当前受权交接对象" },
  handoversProjectReceiving: { ...read, path: "enterprises/:enterpriseId/project-receiving-options/:id", params: target, query: ProjectReceivingQuery,
    response: ProjectReceivingOptions, summary: "按本方真实下段合同或委托读取最小上段接收资料" },
  handoversReverseReceiving: { ...read, path: "enterprises/:enterpriseId/reverse-receiving-options/:id", params: target, query: ReverseReceivingQuery,
    response: ReverseReceivingOptions, summary: "按原确认逆向下段读取同次接回的最小上段实到资料" },
  handoversReverseStationTask: { ...read, path: "enterprises/:enterpriseId/reverse-station-task-preparation/:id", params: target, query: ReverseStationTaskQuery,
    response: ReverseStationTaskPreparation, summary: "按原逆向存储读取真实卸货或已预留装车范围" },
  handoversSave: { ...write, permission: "handovers:manage", path: "enterprises/:enterpriseId/handovers", params: enterprise, body: SaveHandover, summary: "保存实际到达货物的交出草稿" },
  handoversSubmit: { ...write, permission: "handovers:manage", path: "enterprises/:enterpriseId/handovers/:id/submit", params: target, body: HandoverAction, summary: "提交并冻结原待交接保管量" },
  handoversConfirm: { ...write, permission: "handovers:confirm", path: "enterprises/:enterpriseId/handovers/:id/confirm", params: target, body: ConfirmHandover, summary: "接收方确认实收并保留差异冻结" },
  handoversReject: { ...write, permission: "handovers:confirm", path: "enterprises/:enterpriseId/handovers/:id/reject", params: target, body: RejectHandover, summary: "接收方拒绝未完成交接" },
  handoversWithdraw: { ...write, permission: "handovers:manage", path: "enterprises/:enterpriseId/handovers/:id/withdraw", params: target, body: HandoverAction, summary: "交出方撤回未确认交接" },
  handoversRequestReversal: { ...write, permission: "handovers:manage", path: "enterprises/:enterpriseId/handovers/:id/request-reversal", params: target, body: HandoverAction, summary: "申请已确认交接反向更正" },
  handoversRejectReversal: { ...write, permission: "handovers:confirm", path: "enterprises/:enterpriseId/handovers/:id/reject-reversal", params: target, body: ReverseHandover, summary: "接收方拒绝原交接更正申请" },
  handoversWithdrawReversal: { ...write, permission: "handovers:manage", path: "enterprises/:enterpriseId/handovers/:id/withdraw-reversal", params: target, body: HandoverAction, summary: "交出方撤回原交接更正申请" },
  handoversReverse: { ...write, permission: "handovers:confirm", path: "enterprises/:enterpriseId/handovers/:id/reverse", params: target, body: ReverseHandover, summary: "对方确认后按原数量位置反向更正" },
  cargoQualitySave: { ...write, permission: "handovers:inspect", path: "enterprises/:enterpriseId/cargo-quality", params: enterprise, body: SaveQuality, summary: "保存原标准和实际货物检验样本" },
  cargoQualityRecord: { ...write, permission: "handovers:inspect", path: "enterprises/:enterpriseId/cargo-quality/:id/record", params: target, body: HandoverAction, summary: "核原样本并隔离不合格或待核货物" }
} as const;
export function createHandoversHttpHandlers(service: MultimodalHandoversService) {
  const act = (method: (principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) => Promise<HandoversReceipt>) => (principal: CorePrincipal, params: unknown, body: unknown): Promise<HandoversReceipt> => {
    const value = target.parse(params); return method(principal, value.enterpriseId, value.id, body);
  };
  return {
    handoversProjectReceiving: (principal: CorePrincipal, params: unknown, query: unknown): ReturnType<MultimodalHandoversService["projectReceiving"]> => {
      const value = target.parse(params); return service.projectReceiving(principal, value.enterpriseId, value.id, paginationInput(query));
    },
    handoversReverseReceiving: (principal: CorePrincipal, params: unknown, query: unknown): ReturnType<MultimodalHandoversService["reverseReceiving"]> => {
      const value = target.parse(params); return service.reverseReceiving(principal, value.enterpriseId, value.id, paginationInput(query));
    },
    handoversReverseStationTask: (principal: CorePrincipal, params: unknown, query: unknown): ReturnType<MultimodalHandoversService["reverseStationTaskPreparation"]> => {
      const value = target.parse(params); return service.reverseStationTaskPreparation(principal, value.enterpriseId, value.id, query);
    },
    handoversPage: (principal: CorePrincipal, params: unknown, query: unknown) => {
      return service.page(principal, enterprise.parse(params).enterpriseId, paginationInput(query));
    },
    handoversGet: (principal: CorePrincipal, params: unknown) => { const value = MULTIMODAL_HANDOVERS_HTTP.handoversGet.params.parse(params); return service.get(principal, value.enterpriseId, value.kind, value.id); },
    handoversSave: (principal: CorePrincipal, params: unknown, body: unknown) => service.handovers.save(principal, enterprise.parse(params).enterpriseId, body),
    handoversSubmit: act(service.handovers.submit.bind(service.handovers)), handoversConfirm: act(service.handovers.confirm.bind(service.handovers)),
    handoversReject: act((principal, enterpriseId, id, body) => service.handovers.end(principal, enterpriseId, id, body, true)),
    handoversWithdraw: act((principal, enterpriseId, id, body) => service.handovers.end(principal, enterpriseId, id, body, false)),
    handoversRequestReversal: act(service.handovers.requestReversal.bind(service.handovers)), handoversReverse: act(service.handovers.reverse.bind(service.handovers)),
    handoversRejectReversal: act((principal, enterpriseId, id, body) => service.handovers.endReversal(principal, enterpriseId, id, body, true)),
    handoversWithdrawReversal: act((principal, enterpriseId, id, body) => service.handovers.endReversal(principal, enterpriseId, id, body, false)),
    cargoQualitySave: (principal: CorePrincipal, params: unknown, body: unknown) => service.quality.save(principal, enterprise.parse(params).enterpriseId, body),
    cargoQualityRecord: act(service.quality.record.bind(service.quality))
  };
}
