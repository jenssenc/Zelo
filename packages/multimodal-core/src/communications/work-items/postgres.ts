import { readMultimodalPlatformFact } from "../../platform-facts";
/** 只读原事件和原收件关系；不存第二待办/事件/Task表。调用方使用原repository→Native映射。 */
import { CoreEventEnvelopeSchema } from "@rental-os/core-contracts/events";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { parseAutomationJson, type StoredAutomationEvent } from "@rental-os/platform-server/automation";
import { MultimodalError } from "../../contracts";
import { findMultimodalOperationIndex } from "../../operation-index";
import type { EventNatives, EventRecords } from "./ports";
import { multimodalSql as mmSql } from "../../postgres-sql";

export function createPostgresEventRecords(natives: EventNatives): EventRecords {
  const operationIndex: EventRecords["operationIndex"] = (context, operationId) => natives.withNative(context, async native => {
    const index = await findMultimodalOperationIndex(native, context.access.tenantId, operationId);
    if (!index) throw new MultimodalError("state_conflict", "已知原事件的操作号索引不可用，请保留原号核对");
    return index;
  });
  return {
    withNative: (context, work) => natives.withNative(context, work),
    operationIndex,
    supervisionOperation: (context, enterpriseId, caseId, revision) => natives.withNative(context, async native => {
      // 原报告收据已经保存事项和要求版本；只定位这一条原结果，再由同源收据核元数据与权威。
      const rows = await native.$queryRaw<Array<{ operationId: string }>>(mmSql`SELECT operation_id AS "operationId"
        FROM "multimodal_operations" WHERE tenant_id=${context.access.tenantId} AND enterprise_id=${enterpriseId}
          AND COALESCE((reporting_result #>> '{kind}'), jsonb_typeof((reporting_result #> '{kind}')))='supervision_case'
          AND COALESCE((reporting_result #>> '{value,id}'), jsonb_typeof((reporting_result #> '{value,id}')))=${caseId}
          AND COALESCE((reporting_result #>> '{value,revision}'), jsonb_typeof((reporting_result #> '{value,revision}')))=${String(revision)} LIMIT 2`);
      if (rows.length !== 1 || !rows[0]?.operationId)
        throw new MultimodalError("state_conflict", "原监管要求的准确操作关联缺失或重复，请在原事项核对");
      await operationIndex(context, rows[0].operationId);
      return rows[0].operationId;
    }),
    communication: (context, eventId) => natives.withNative(context, async native => {
      const rows = await readMultimodalPlatformFact<StoredAutomationEvent[]>(native, "communications.work_items.postgres.1", [context.access.tenantId, eventId]);
      if (!rows.length) return undefined;
      const row = rows[0];
      if (rows.length !== 1 || !row || row.state !== "recorded" || !row.receiptReference || row.coreId !== "multimodal"
        || row.tenantId !== context.access.tenantId || row.id !== eventId)
        throw new MultimodalError("state_conflict", "原事件尚未持久确认");
      const event = CoreEventEnvelopeSchema.parse(parseAutomationJson(row.envelope));
      if (event.id !== eventId || event.tenantId !== context.access.tenantId || event.coreId !== "multimodal"
        || requestFingerprint(event) !== row.fingerprint || event.type !== row.eventType || event.version !== row.eventVersion)
        throw new MultimodalError("denied", "原事件索引和内容不一致");
      const index = await operationIndex(context, row.receiptReference);
      return { event, operationId: row.receiptReference, fingerprint: row.fingerprint, operationIndex: index };
    }),
    delivery: (context, eventId) => natives.withNative(context, async native => {
      const rows = await native.$queryRaw<Array<{ id: string }>>(mmSql`SELECT id FROM "multimodal_message_recipients"
        WHERE tenant_id=${context.access.tenantId} AND event_id=${eventId} AND user_id=${context.access.userId}
          AND audience=${context.principal.audience} AND cleared_at IS NULL`);
      if (rows.length > 1) throw new MultimodalError("state_conflict", "原事件有重复本人收件关系");
      return { state: rows.length ? "in_app_recorded" : "not_received", messageId: rows[0]?.id ?? null };
    })
  };
}
