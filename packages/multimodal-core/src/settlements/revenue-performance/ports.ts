/** 原业务实例与当前 Native 只读参加者；缺依赖拒绝，不构造订单、货物或履约事实。 */
import type { ExceptionsContext } from "../../exceptions/ports";
import type { MultimodalExceptionsService } from "../../exceptions/service";
import type { MultimodalHandoversService } from "../../handovers/service";
import type { MultimodalOrdersService } from "../../orders/service";
import type { SettlementAccess, SettlementStore } from "../ports";
import type { SettlementContext } from "../context";
import type { Charge } from "../contracts";
import type { RevenuePerformancePreview } from "./contracts";

export interface RevenuePerformanceDependencies {
  contextIn(store: SettlementStore, access: SettlementAccess): ExceptionsContext;
  orders(): Pick<MultimodalOrdersService, "assertReadIn">;
  exceptions(): Pick<MultimodalExceptionsService, "assertReadIn" | "fulfillmentIn">;
  handovers(): Pick<MultimodalHandoversService, "assertReadIn">;
  /** 本企业供应商应收的原接受／核准费用／受托履约参加者，缺时不借销售方合同供值。 */
  supplierPerformance?(context: SettlementContext, charge: Charge): Promise<RevenuePerformancePreview>;
}
