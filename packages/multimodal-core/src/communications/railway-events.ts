/** 铁路阶段只映射原九动作；名称与消息标题共用此纯目录，不生成事件、收据或外部成功。 */
import type { RailwayRequestAction } from "../waybills/rail-requests/contracts";

export const RAILWAY_COMMUNICATION_STAGES = {
  create_rail_request: { type: "booking_rail_request_created", title: "铁路请车申请与原到场资料已建立" },
  record_rail_arrival: { type: "booking_rail_goods_arrived", title: "铁路实货到场资料已记录" },
  record_rail_plan: { type: "booking_rail_plan_recorded", title: "铁路内部计划已记录，尚非外部批复" },
  submit_rail_request: { type: "booking_rail_request_submitted", title: "95306提报已登记，仍待原批复核对" },
  observe_rail_request: { type: "booking_rail_request_observed", title: "原铁路提报核对结果已登记" },
  record_rail_allocation: { type: "booking_rail_allocation_recorded", title: "铁路本批配车批复已登记" },
  record_rail_loading: { type: "booking_rail_loading_recorded", title: "铁路本批实装与货票核对已登记" },
  request_rail_cancellation: { type: "booking_rail_cancellation_requested", title: "铁路取消请求已登记，仍待原结果核对" },
  release_rail_request: { type: "booking_rail_request_released", title: "铁路申请预留已按原结果释放" }
} as const satisfies Readonly<Record<RailwayRequestAction, { type: `booking_rail_${string}`; title: string }>>;

export const railwayCommunicationStageTypes = [
  RAILWAY_COMMUNICATION_STAGES.create_rail_request.type, RAILWAY_COMMUNICATION_STAGES.record_rail_arrival.type,
  RAILWAY_COMMUNICATION_STAGES.record_rail_plan.type, RAILWAY_COMMUNICATION_STAGES.submit_rail_request.type,
  RAILWAY_COMMUNICATION_STAGES.observe_rail_request.type, RAILWAY_COMMUNICATION_STAGES.record_rail_allocation.type,
  RAILWAY_COMMUNICATION_STAGES.record_rail_loading.type, RAILWAY_COMMUNICATION_STAGES.request_rail_cancellation.type,
  RAILWAY_COMMUNICATION_STAGES.release_rail_request.type
] as const;
export type RailwayCommunicationEventType = typeof railwayCommunicationStageTypes[number];
const declaration = <Type extends RailwayCommunicationEventType>(stage: { type: Type; title: string }) =>
  ({ topic: "orders", title: stage.title, kind: "booking" } as const);
export const railwayCommunicationEvents = {
  [RAILWAY_COMMUNICATION_STAGES.create_rail_request.type]: declaration(RAILWAY_COMMUNICATION_STAGES.create_rail_request),
  [RAILWAY_COMMUNICATION_STAGES.record_rail_arrival.type]: declaration(RAILWAY_COMMUNICATION_STAGES.record_rail_arrival),
  [RAILWAY_COMMUNICATION_STAGES.record_rail_plan.type]: declaration(RAILWAY_COMMUNICATION_STAGES.record_rail_plan),
  [RAILWAY_COMMUNICATION_STAGES.submit_rail_request.type]: declaration(RAILWAY_COMMUNICATION_STAGES.submit_rail_request),
  [RAILWAY_COMMUNICATION_STAGES.observe_rail_request.type]: declaration(RAILWAY_COMMUNICATION_STAGES.observe_rail_request),
  [RAILWAY_COMMUNICATION_STAGES.record_rail_allocation.type]: declaration(RAILWAY_COMMUNICATION_STAGES.record_rail_allocation),
  [RAILWAY_COMMUNICATION_STAGES.record_rail_loading.type]: declaration(RAILWAY_COMMUNICATION_STAGES.record_rail_loading),
  [RAILWAY_COMMUNICATION_STAGES.request_rail_cancellation.type]: declaration(RAILWAY_COMMUNICATION_STAGES.request_rail_cancellation),
  [RAILWAY_COMMUNICATION_STAGES.release_rail_request.type]: declaration(RAILWAY_COMMUNICATION_STAGES.release_rail_request)
};
export function isRailwayCommunicationEventType(type: unknown): type is RailwayCommunicationEventType {
  return typeof type === "string" && railwayCommunicationStageTypes.some(candidate => candidate === type);
}
