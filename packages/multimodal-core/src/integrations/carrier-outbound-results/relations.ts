import { readMultimodalPlatformFact } from "../../platform-facts";
/** 关闭来源沿原automation事件因果头，不信任命令payload或客服文本声称的修复关系。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { CoreEventEnvelopeSchema } from "@rental-os/core-contracts/events";
import { parseAutomationJson, type AutomationTransaction, type StoredAutomationEvent } from "@rental-os/platform-server/automation";
import type { CarrierContext } from "../carriers/ports";
import { fail } from "../carriers/rules";
import { originalReceiptIndexIn } from "./receipts";
import type { OutboundCommandResult, OutboundCommandWindow } from "./contracts";
import type { OutboundResultRepository } from "./ports";
export function createCommandRelations<Native extends AutomationTransaction>(repository: (context: CarrierContext<Native>, write: boolean) => OutboundResultRepository<Native>,
  commandResultIn: (context: CarrierContext<Native>, connectionId: string, operationId: string) => Promise<OutboundCommandResult | undefined>) {
  return async (context: CarrierContext<Native>, connectionId: string, eventId: string, cutoffAt: string): Promise<OutboundCommandWindow> => {
    if (!Number.isFinite(Date.parse(cutoffAt)))
      return fail("state_conflict", "原命令关闭关联须保留准确时间范围");
    const source = await repository(context, false).commandOperationsForEvent(connectionId, eventId, cutoffAt), selected = source.slice(0, 1000), rows: OutboundCommandResult[] = [];
    if (new Set(source.map(item => item.operationId)).size !== source.length) return fail("state_conflict", "原命令关闭关联重复");
    let complete = source.length <= 1000;
    for (const item of selected) {
      const result = await commandResultIn(context, connectionId, item.operationId);
      if (!result?.binding.eventId) { complete = false; continue; }
      if (Date.parse(result.firstRecordedAt) !== Date.parse(item.firstRecordedAt)
        || Date.parse(item.firstRecordedAt) > Date.parse(cutoffAt)) return fail("state_conflict", "原命令关闭关联时间不符");
      const events = await readMultimodalPlatformFact<StoredAutomationEvent[]>(context.native, "integrations.carrier_outbound_results.relations.1", [context.tenantId, result.binding.eventId]);
      if (events.length !== 1) { complete = false; continue; }
      const saved = events[0], event = CoreEventEnvelopeSchema.parse(parseAutomationJson(saved.envelope));
      if (saved.tenantId !== context.tenantId || saved.id !== result.binding.eventId || event.tenantId !== context.tenantId || event.id !== saved.id
        || saved.coreId !== "multimodal" || event.coreId !== "multimodal" || event.object.tenantId !== context.tenantId || event.object.coreId !== "multimodal"
        || saved.eventType !== event.type || saved.eventVersion !== event.version || saved.fingerprint !== requestFingerprint(event)
        || event.id !== eventId && event.causeEventId !== eventId) return fail("state_conflict", "原命令与事件因果关联不符");
      if (saved.state !== "recorded" || !saved.receiptReference || !await originalReceiptIndexIn(context.native, context.tenantId, saved.receiptReference)) {
        complete = false; continue;
      }
      rows.push(result);
    }
    return { rows, complete, sourceCount: selected.length };
  };
}
