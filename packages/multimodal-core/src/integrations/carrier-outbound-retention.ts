/** 原automation清理器的只读保留参加者；请求或观察仍引用的事件/执行不得失去原依据。 */
import type { AutomationEventRetention, AutomationExecutionRetention, AutomationTransaction } from "@rental-os/platform-server/automation";
import { PlatformId } from "../enterprise-contracts";
import { PostgresCarrierOutboundResultRepository } from "./carrier-outbound-results/postgres";

export function createCarrierOutboundRetention<Native extends AutomationTransaction>() {
  const repository = (native: Native, tenantId: string) => new PostgresCarrierOutboundResultRepository(native, PlatformId.parse(tenantId), false);
  const event: AutomationEventRetention<Native> = { id: "multimodal-carrier-results",
    retain: async (native, tenantId, eventId) => repository(native, tenantId).retainEvent(PlatformId.parse(eventId)) };
  const execution: AutomationExecutionRetention<Native> = { id: "multimodal-carrier-results",
    retain: async (native, tenantId, executionId) => repository(native, tenantId).retainExecution(PlatformId.parse(executionId)) };
  return { event, execution };
}
