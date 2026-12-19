/** 子域只创建原物流材料与提交服务；仓储、权限、Native及原发到参加者由中心供给。 */
import type { MultimodalWaybillsService } from "../service";
import type { TransportEventDraftExecution } from "./ports";
import { transportEventDraftOperationStorage } from "./postgres";
import { MultimodalTransportEventDraftService } from "./service";
import { TransportEventDraftSubmissions } from "./submission";

export interface TransportEventDraftModuleContext {
  execution: TransportEventDraftExecution;
  waybills: Pick<MultimodalWaybillsService, "workflow" | "assertReadIn">;
}
export interface TransportEventDraftModuleServices {
  transportEventDrafts: MultimodalTransportEventDraftService;
  transportEventSubmissions: TransportEventDraftSubmissions;
}
export function createTransportEventDraftServices(context: TransportEventDraftModuleContext): TransportEventDraftModuleServices {
  transportEventDraftOperationStorage();
  const transportEventDrafts = new MultimodalTransportEventDraftService(context.execution, context.waybills);
  return { transportEventDrafts, transportEventSubmissions: new TransportEventDraftSubmissions(transportEventDrafts) };
}
