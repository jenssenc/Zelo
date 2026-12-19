/** 供应商收入只消费本方核准费用和原受托执行；不获取买方内部计价，不借买方身份读取。 */
import type { MultimodalTransportPlansService } from "../../transport-plans/service";
import type { MultimodalWaybillsService } from "../../waybills/service";
import type { SettlementContextRunner } from "../context";
import type { SettlementContext } from "../context";
import type { Charge } from "../contracts";
import type { RevenuePerformanceContractReference, RevenuePerformancePreview, RevenuePerformanceReference } from "../revenue-performance/contracts";
import type { RevenuePerformanceDependencies } from "../revenue-performance/ports";
import type { ProcurementAcceptanceReader } from "../procurement-receivables/ports";
import type { ProcurementReceivableService } from "../procurement-receivables/service";

export interface SupplierRevenuePerformanceOptions extends Omit<RevenuePerformanceDependencies, "orders" | "supplierPerformance"> {
  runner: SettlementContextRunner;
  plans(): Pick<MultimodalTransportPlansService, "assertReadIn">;
  waybills(): Pick<MultimodalWaybillsService, "assertReadIn" | "taskIn">;
  acceptedIn: ProcurementAcceptanceReader;
  feeIn: ProcurementReceivableService["feeIn"];
}
export interface SupplierRevenueStageNode {
  source: RevenuePerformanceReference; contract: typeof RevenuePerformanceContractReference._type; evidence: string;
}
export interface SupplierRevenuePerformanceParticipant {
  (context: SettlementContext, charge: Charge): Promise<RevenuePerformancePreview>;
  stageNodesIn(context: SettlementContext, charge: Charge): Promise<SupplierRevenueStageNode[]>;
}
