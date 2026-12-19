/** 运单受控动作定义；由原宿主Guard、ALS与事务接入，查询和操作收据不自建会话或执行器。 */
import { z } from "zod";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { AssignWaybill, LoadWaybill, RegisterCarrierDocument, SaveTrip, SaveWaybill, TripOccurrence, WaybillAction, WaybillCargoOptions,
  WaybillDocumentsProjection, WaybillReceiptSchema, WaybillRecordKind, WaybillRecordSchema, WaybillsPage, WaybillsQuery, WaybillTaskSchema, WaybillTasksPage, WaybillTasksQuery, TripCapacityOptions, DirectContractTaskQuery, DirectContractTaskSchema, ReverseWaybillTaskQuery, ReverseWaybillTaskSchema } from "./contracts";
import type { MultimodalWaybillsService } from "./service";

const enterprise = z.object({ enterpriseId: z.string().uuid() }).strict(), owned = enterprise.extend({ id: z.string().uuid() }).strict();
const common = { purpose: "business", startsNewBusiness: false } as const;
const read = { ...common, method: "GET", permission: "waybills:read" } as const, write = { ...common, method: "POST", response: WaybillReceiptSchema } as const;
export const MULTIMODAL_WAYBILLS_HTTP = {
  waybillsPage: { ...read, path: "enterprises/:enterpriseId/transport-execution", params: enterprise, query: WaybillsQuery, response: WaybillsPage, summary: "查询本企业运单、趟次、占用和原单" },
  waybillsGet: { ...read, path: "enterprises/:enterpriseId/transport-execution/:kind/:id", params: owned.extend({ kind: WaybillRecordKind }),
    query: z.object({ summary: z.literal("arrival").optional() }).strict(), response: WaybillRecordSchema, summary: "读取当前受权运输执行对象，可核对运单到达后的办理方向" },
  waybillsTasks: { ...read, path: "enterprises/:enterpriseId/transport-tasks", params: enterprise, query: WaybillTasksQuery, response: WaybillTasksPage, summary: "查询本企业已接受的可执行任务" },
  waybillsTask: { ...read, path: "enterprises/:enterpriseId/transport-tasks/:id", params: owned, response: WaybillTaskSchema, summary: "按原委托读取必要承运范围" },
  waybillsDirectTask: { ...read, path: "enterprises/:enterpriseId/transport-contract-tasks/:id", params: owned, query: DirectContractTaskQuery, response: DirectContractTaskSchema, summary: "读取本企业真实项目合同的直接执行范围" },
  waybillsReverseTask: { ...read, path: "enterprises/:enterpriseId/reverse-transport-tasks/:id", params: owned, query: ReverseWaybillTaskQuery, response: ReverseWaybillTaskSchema, summary: "沿原接回与计划确认读取本企业逆向执行范围" },
  waybillsCargo: { ...read, path: "enterprises/:enterpriseId/waybills/:id/cargo-options", params: owned, response: WaybillCargoOptions, summary: "查询任务起点可领用货物" },
  waybillsDocuments: { ...read, path: "enterprises/:enterpriseId/waybills/:id/documents", params: owned, response: WaybillDocumentsProjection, summary: "读取本运单的承运原单分配" },
  tripsCapacities: { ...read, path: "enterprises/:enterpriseId/trips/:id/capacity-options", params: owned, response: TripCapacityOptions, summary: "核对原趟次各维确认容量与实际占用" },
  waybillsSave: { ...write, permission: "waybills:manage", startsNewBusiness: true, path: "enterprises/:enterpriseId/waybills", params: enterprise, body: SaveWaybill, summary: "按真实合同、已接受委托或原确认退运保存四类运单草稿" },
  waybillsAssign: { ...write, permission: "waybills:manage", startsNewBusiness: true, path: "enterprises/:enterpriseId/waybills/:id/assign", params: owned, body: AssignWaybill, summary: "同事务分派货物和确认容量" },
  waybillsLoad: { ...write, permission: "waybills:execute", path: "enterprises/:enterpriseId/waybills/:id/load", params: owned, body: LoadWaybill, summary: "按真实装载一次转移货物保管量" },
  waybillsUnload: { ...write, permission: "waybills:execute", path: "enterprises/:enterpriseId/waybills/:id/unload", params: owned, body: TripOccurrence, summary: "将未发运已装货物真实卸回原节点" },
  waybillsCancel: { ...write, permission: "waybills:manage", path: "enterprises/:enterpriseId/waybills/:id/cancel", params: owned, body: WaybillAction, summary: "取消未装载运单并释放原预留" },
  waybillsDelete: { ...write, permission: "waybills:manage", path: "enterprises/:enterpriseId/waybills/:id/delete-draft", params: owned, body: WaybillAction, summary: "删除无执行和接受历史的草稿" },
  tripsSave: { ...write, permission: "waybills:manage", startsNewBusiness: true, path: "enterprises/:enterpriseId/trips", params: enterprise, body: SaveTrip, summary: "保存真实资源趟次安排" },
  tripsSchedule: { ...write, permission: "waybills:manage", startsNewBusiness: true, path: "enterprises/:enterpriseId/trips/:id/schedule", params: owned, body: WaybillAction, summary: "核安全和冲突后预留趟次实体资源" },
  tripsDepart: { ...write, permission: "waybills:execute", path: "enterprises/:enterpriseId/trips/:id/depart", params: owned, body: TripOccurrence, summary: "登记整趟实际发运，不重复扣货" },
  tripsArrive: { ...write, permission: "waybills:execute", path: "enterprises/:enterpriseId/trips/:id/arrive", params: owned, body: TripOccurrence, summary: "登记实际到达，仍待真实交接" },
  tripsFinish: { ...write, permission: "waybills:execute", path: "enterprises/:enterpriseId/trips/:id/finish", params: owned, body: WaybillAction, summary: "核无保管货物后结束趟次释放占用" },
  tripsCancel: { ...write, permission: "waybills:execute", path: "enterprises/:enterpriseId/trips/:id/cancel", params: owned, body: WaybillAction, summary: "取消未发趟次，须先解除原运单责任" },
  carrierDocumentsRegister: { ...write, permission: "waybills:execute", path: "enterprises/:enterpriseId/carrier-documents", params: enterprise, body: RegisterCarrierDocument, summary: "据实关联原承运单据及航空主分单分配" }
} as const;
function paging(input: unknown) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return input;
  const query = { ...input } as Record<string, unknown>;
  for (const key of ["offset", "limit"]) if (typeof query[key] === "string" && /^\d+$/.test(query[key] as string)) query[key] = Number(query[key]); return query;
}
export function createWaybillsHttpHandlers(service: MultimodalWaybillsService) {
  const scope = owned.parse.bind(owned);
  return {
    waybillsPage: (principal: CorePrincipal, params: unknown, query: unknown) => service.page(principal, enterprise.parse(params).enterpriseId, paging(query)),
    waybillsGet: (principal: CorePrincipal, params: unknown, query: unknown = {}) => {
      const endpoint = MULTIMODAL_WAYBILLS_HTTP.waybillsGet, value = endpoint.params.parse(params);
      return service.get(principal, value.enterpriseId, value.kind, value.id, endpoint.query.parse(query).summary === "arrival");
    },
    waybillsTasks: (principal: CorePrincipal, params: unknown, query: unknown) => service.tasks(principal, enterprise.parse(params).enterpriseId, paging(query)),
    waybillsTask: (principal: CorePrincipal, params: unknown) => { const value = scope(params); return service.task(principal, value.enterpriseId, value.id); },
    waybillsDirectTask: (principal: CorePrincipal, params: unknown, query: unknown) => { const value = scope(params); return service.directTask(principal, value.enterpriseId, value.id, query); },
    waybillsReverseTask: (principal: CorePrincipal, params: unknown, query: unknown) => { const value = scope(params); return service.reverseTask(principal, value.enterpriseId, value.id, query); },
    waybillsCargo: (principal: CorePrincipal, params: unknown) => { const value = scope(params); return service.cargoOptions(principal, value.enterpriseId, value.id); },
    waybillsDocuments: (principal: CorePrincipal, params: unknown) => { const value = scope(params); return service.carrierDocuments(principal, value.enterpriseId, value.id); },
    tripsCapacities: (principal: CorePrincipal, params: unknown) => { const value = scope(params); return service.tripCapacities(principal, value.enterpriseId, value.id); },
    waybillsSave: (principal: CorePrincipal, params: unknown, body: unknown) => service.lifecycle.save(principal, enterprise.parse(params).enterpriseId, body),
    waybillsAssign: (principal: CorePrincipal, params: unknown, body: unknown) => { const value = scope(params); return service.lifecycle.assign(principal, value.enterpriseId, value.id, body); },
    waybillsLoad: (principal: CorePrincipal, params: unknown, body: unknown) => { const value = scope(params); return service.lifecycle.load(principal, value.enterpriseId, value.id, body); },
    waybillsUnload: (principal: CorePrincipal, params: unknown, body: unknown) => { const value = scope(params); return service.lifecycle.unload(principal, value.enterpriseId, value.id, body); },
    waybillsCancel: (principal: CorePrincipal, params: unknown, body: unknown) => { const value = scope(params); return service.lifecycle.cancel(principal, value.enterpriseId, value.id, body); },
    waybillsDelete: (principal: CorePrincipal, params: unknown, body: unknown) => { const value = scope(params); return service.lifecycle.cancel(principal, value.enterpriseId, value.id, body, true); },
    tripsSave: (principal: CorePrincipal, params: unknown, body: unknown) => service.trips.save(principal, enterprise.parse(params).enterpriseId, body),
    tripsSchedule: (principal: CorePrincipal, params: unknown, body: unknown) => { const value = scope(params); return service.trips.schedule(principal, value.enterpriseId, value.id, body); },
    tripsDepart: (principal: CorePrincipal, params: unknown, body: unknown) => { const value = scope(params); return service.trips.depart(principal, value.enterpriseId, value.id, body); },
    tripsArrive: (principal: CorePrincipal, params: unknown, body: unknown) => { const value = scope(params); return service.trips.arrive(principal, value.enterpriseId, value.id, body); },
    tripsFinish: (principal: CorePrincipal, params: unknown, body: unknown) => { const value = scope(params); return service.trips.finish(principal, value.enterpriseId, value.id, body); },
    tripsCancel: (principal: CorePrincipal, params: unknown, body: unknown) => { const value = scope(params); return service.trips.finish(principal, value.enterpriseId, value.id, body, true); },
    carrierDocumentsRegister: (principal: CorePrincipal, params: unknown, body: unknown) => service.documents.register(principal, enterprise.parse(params).enterpriseId, body)
  };
}
