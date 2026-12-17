/** 场站贡献沿中心原Guard/ALS和唯一收据注册；每项写动作独立声明，缺接口时不回空成功。 */
import { z } from "zod";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { HandoversReceiptSchema, type HandoversReceipt } from "./contracts";
import { SaveStation, SaveStationStay, SaveStationTask, StationAction, StationTaskAction, StationTaskProgress } from "./station-contracts";
import type { MultimodalHandoversService } from "./service";
const enterprise = z.object({ enterpriseId: z.string().uuid() }).strict(), target = enterprise.extend({ id: z.string().uuid() }).strict();
const common = { method: "POST", permission: "handovers:manage", purpose: "business", startsNewBusiness: false, response: HandoversReceiptSchema } as const;
type Write<Body extends z.ZodTypeAny, Params extends z.ZodTypeAny = typeof target> = typeof common & { path: string; params: Params; body: Body; summary: string };
type StationsHttp = {
  stationsSave: Write<typeof SaveStation, typeof enterprise>; stationsActivate: Write<typeof StationAction>; stationsSuspend: Write<typeof StationAction>;
  stationStaysSave: Write<typeof SaveStationStay, typeof enterprise>; stationStaysReserve: Write<typeof StationAction>; stationStaysRelease: Write<typeof StationAction>;
  stationTasksSave: Write<typeof SaveStationTask, typeof enterprise>; stationTasksSchedule: Write<typeof StationAction>;
  stationTasksAccept: Write<typeof StationTaskAction>; stationTasksStart: Write<typeof StationTaskAction>; stationTasksPause: Write<typeof StationTaskAction>;
  stationTasksResume: Write<typeof StationTaskAction>; stationTasksProgress: Write<typeof StationTaskProgress>; stationTasksComplete: Write<typeof StationTaskProgress>; stationTasksCancel: Write<typeof StationTaskAction>;
};
export const MULTIMODAL_STATIONS_HTTP: StationsHttp = {
  stationsSave: { ...common, path: "enterprises/:enterpriseId/stations", params: enterprise, body: SaveStation, summary: "保存企业场站存储和处理能力草稿" },
  stationsActivate: { ...common, path: "enterprises/:enterpriseId/stations/:id/activate", params: target, body: StationAction, summary: "启用原场站经营能力" },
  stationsSuspend: { ...common, path: "enterprises/:enterpriseId/stations/:id/suspend", params: target, body: StationAction, summary: "停用场站新增排程并保留历史" },
  stationStaysSave: { ...common, path: "enterprises/:enterpriseId/station-stays", params: enterprise, body: SaveStationStay, summary: "保存原运单到站存储预告" },
  stationStaysReserve: { ...common, path: "enterprises/:enterpriseId/station-stays/:id/reserve", params: target, body: StationAction, summary: "逐存储单位核容量并预留" },
  stationStaysRelease: { ...common, path: "enterprises/:enterpriseId/station-stays/:id/release", params: target, body: StationAction, summary: "核原离库或撤销关系后释放存储预留" },
  stationTasksSave: { ...common, path: "enterprises/:enterpriseId/station-tasks", params: enterprise, body: SaveStationTask, summary: "保存卸货分拣打包装车及返工作业草稿" },
  stationTasksSchedule: { ...common, path: "enterprises/:enterpriseId/station-tasks/:id/schedule", params: target, body: StationAction, summary: "核人员设备培训及小时能力后提交排程" },
  stationTasksAccept: { ...common, path: "enterprises/:enterpriseId/station-tasks/:id/accept", params: target, body: StationTaskAction, summary: "原指派人员接单" },
  stationTasksStart: { ...common, path: "enterprises/:enterpriseId/station-tasks/:id/start", params: target, body: StationTaskAction, summary: "复核前序及资源后开始作业" },
  stationTasksPause: { ...common, path: "enterprises/:enterpriseId/station-tasks/:id/pause", params: target, body: StationTaskAction, summary: "记录实际暂停且保留原占用" },
  stationTasksResume: { ...common, path: "enterprises/:enterpriseId/station-tasks/:id/resume", params: target, body: StationTaskAction, summary: "复核当前资源后恢复作业" },
  stationTasksProgress: { ...common, path: "enterprises/:enterpriseId/station-tasks/:id/progress", params: target, body: StationTaskProgress, summary: "按原操作累计实际处理量" },
  stationTasksComplete: { ...common, path: "enterprises/:enterpriseId/station-tasks/:id/complete", params: target, body: StationTaskProgress, summary: "核原全部指派量后完成作业" },
  stationTasksCancel: { ...common, path: "enterprises/:enterpriseId/station-tasks/:id/cancel", params: target, body: StationTaskAction, summary: "取消未执行余量并保留已做工序事实" }
};
type Handler = (principal: CorePrincipal, params: unknown, body: unknown) => Promise<HandoversReceipt>;
export type StationsHttpHandlers = { [Key in keyof StationsHttp]: Handler };
export function createStationsHttpHandlers(service: MultimodalHandoversService): StationsHttpHandlers {
  const act = (method: (principal: CorePrincipal, enterpriseId: string, id: string, body: unknown) => Promise<HandoversReceipt>): Handler => (principal, params, body) => {
    const value = target.parse(params); return method(principal, value.enterpriseId, value.id, body);
  };
  const task = (action: Parameters<typeof service.tasks.act>[4]): Handler => act((principal, enterpriseId, id, body) => service.tasks.act(principal, enterpriseId, id, body, action));
  return {
    stationsSave: (principal, params, body) => service.stations.save(principal, enterprise.parse(params).enterpriseId, body),
    stationsActivate: act((principal, enterpriseId, id, body) => service.stations.setActive(principal, enterpriseId, id, body, true)),
    stationsSuspend: act((principal, enterpriseId, id, body) => service.stations.setActive(principal, enterpriseId, id, body, false)),
    stationStaysSave: (principal, params, body) => service.stations.saveStay(principal, enterprise.parse(params).enterpriseId, body),
    stationStaysReserve: act(service.stations.reserve.bind(service.stations)), stationStaysRelease: act(service.stations.release.bind(service.stations)),
    stationTasksSave: (principal, params, body) => service.tasks.save(principal, enterprise.parse(params).enterpriseId, body), stationTasksSchedule: act(service.tasks.schedule.bind(service.tasks)),
    stationTasksAccept: task("accept"), stationTasksStart: task("start"), stationTasksPause: task("pause"), stationTasksResume: task("resume"),
    stationTasksProgress: task("progress"), stationTasksComplete: task("complete"), stationTasksCancel: task("cancel")
  };
}
