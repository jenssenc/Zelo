/** 申请子域复用中心原财务上下文；构造服务不加载控制器、不生成权限或资金依据。 */
import type { MultimodalExecution } from "../../service";
import type { SettlementContextRunner } from "../context";
import type { SettlementSources } from "../ports";
import { RefundApplicationClosureReader } from "./closure";
import { RefundApplicationService } from "./service";

export interface RefundApplicationModuleContext {
  execution: MultimodalExecution;
  settlementRunner: SettlementContextRunner;
  settlementSources: Pick<SettlementSources, "business" | "customerBusiness">;
}
export interface RefundApplicationModuleServices {
  refundApplications: RefundApplicationService;
  refundApplicationClosure: RefundApplicationClosureReader;
}
export function createRefundApplicationServices(context: RefundApplicationModuleContext): RefundApplicationModuleServices {
  return { refundApplications: new RefundApplicationService(context.execution, context.settlementRunner),
    refundApplicationClosure: new RefundApplicationClosureReader(context.settlementSources) };
}
