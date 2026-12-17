/** 请车事件与客户权威由原中心供给；本模块不另建消息、客户身份或事务。 */
import type { OrdersWorkflow } from "../../orders/context";
import type { WaybillsContext } from "../ports";
import type { RailwayRequestAction, RailwayRequestPhase } from "./contracts";
import type { z } from "zod";

export interface RailwayRequestsDependencies {
  customer?: Pick<OrdersWorkflow, "context" | "require" | "customer" | "customerParty">;
  events?: { appendIn(context: WaybillsContext, event: { tenantId: string; enterpriseId: string; actorEnterpriseId: string;
    orderId: string; requesterUserId: string; operationId: string; action: RailwayRequestAction;
    record: { kind: "booking"; id: string; revision: number; state: string }; phase: z.infer<typeof RailwayRequestPhase>;
    occurredAt: string; evidence: string }): Promise<void> };
}
