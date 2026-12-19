/** 管理读取沿当前原会话与Core对象/字段ACL；列表有界扫描，去除无权记录，不泄露业务payload或原错误。 */
import { ForbiddenException, NotFoundException } from "@nestjs/common";
import { AutomationEventEnvelopeSchema, isPlatformEvent, type AutomationEventEnvelope } from "@rental-os/core-contracts/platform-events";
import type { SystemUserRow } from "@rental-os/platform-contracts";
import type { PlatformEventSummary } from "@rental-os/platform-contracts/events";
import type { AutomationManagementAuthority } from "./authority";
import type { AutomationRuleAccess } from "./rules";
import { AUTOMATION_TRANSACTION_OPTIONS, parseAutomationJson, type AutomationDatabase, type AutomationTransaction,
  type StoredAutomationEvent, type StoredAutomationExecution } from "./store";

export interface AutomationObservationAccess<Tx extends AutomationTransaction> {
  event(transaction: Tx, user: SystemUserRow, event: AutomationEventEnvelope): Promise<readonly string[]>;
}
export class AutomationObservations<Tx extends AutomationTransaction = AutomationTransaction> {
  constructor(private readonly database: AutomationDatabase<Tx>, private readonly authority: AutomationManagementAuthority<Tx>,
    private readonly access: AutomationObservationAccess<Tx>, private readonly rules: AutomationRuleAccess<Tx>) {}
  private run<T>(work: (transaction: Tx, user: SystemUserRow) => Promise<T>): Promise<T> {
    return this.database.$transaction(transaction => this.authority.withCurrent(transaction,
      user => work(transaction, user)), AUTOMATION_TRANSACTION_OPTIONS);
  }
  events(cursor = "") {
    return this.run(async (transaction, user) => {
      const scanned = await transaction.$queryRaw<StoredAutomationEvent[]>`
        SELECT * FROM automation_events WHERE "tenantId" = ${user.tenantId} AND "id" > ${cursor} ORDER BY "id" LIMIT 51`;
      const rows: PlatformEventSummary[] = [];
      for (const row of scanned.slice(0, 50)) {
        const event = AutomationEventEnvelopeSchema.parse(parseAutomationJson(row.envelope));
        try { await this.access.event(transaction, user, event); }
        catch (error) { if (error instanceof ForbiddenException || error instanceof NotFoundException) continue; throw error; }
        rows.push({ id: row.id, ...(isPlatformEvent(event) ? { sourceKind: "platform" as const, source: event.source } : { coreId: row.coreId }), type: row.eventType, version: row.eventVersion,
          occurredAt: row.occurredAt.toISOString(), recordedAt: row.recordedAt.toISOString(), state: row.state,
          objectType: event.object.objectType, objectId: event.object.objectId, objectVersion: event.object.revision,
          sequence: event.object.sequence, rootEventId: event.rootEventId, causeEventId: event.causeEventId,
          depth: event.depth, handoff: row.handoff, replayUntil: row.replayUntil.toISOString() });
      }
      return { rows, nextCursor: scanned.length > 50 ? scanned[49].id : null };
    });
  }
  executions(cursor = "", ruleId: string | null = null) {
    return this.run(async (transaction, user) => {
      const scanned = await transaction.$queryRaw<StoredAutomationExecution[]>`
        SELECT e.*, j."status", j."attempt", j."maxAttempts", j."createdAt" FROM automation_executions e
        JOIN "AsyncJob" j ON j."tenantId" = e."tenantId" AND j."id" = e."id"
        WHERE e."tenantId" = ${user.tenantId} AND e."id" > ${cursor} AND (CAST(${ruleId} AS TEXT) IS NULL OR e."ruleId" = ${ruleId})
        ORDER BY e."id" LIMIT 51`;
      const rows = [];
      for (const row of scanned.slice(0, 50)) {
        try { await this.rules.assertExecution(transaction, user, row.id); }
        catch (error) { if (error instanceof ForbiddenException || error instanceof NotFoundException) continue; throw error; }
        rows.push({ id: row.id, ruleId: row.ruleId, ruleVersion: row.ruleVersion, state: row.status, reason: row.reason,
          attempt: row.attempt, maxAttempts: row.maxAttempts, createdAt: row.createdAt.toISOString() });
      }
      return { rows, nextCursor: scanned.length > 50 ? scanned[49].id : null };
    });
  }
  inbox(cursor = "") {
    return this.run(async (transaction, user) => {
      const scanned = await transaction.$queryRaw<Array<{ id: string; businessId: string; requestJson: unknown; sentAt: Date }>>`
        SELECT "id", "businessId", "requestJson", "sentAt" FROM "NotificationSendLog" WHERE "tenantId" = ${user.tenantId}
          AND "targetType" = 'user' AND "targetName" = ${user.id} AND "templateCode" = 'automation-in-app-1' AND "status" = 'delivered'
          AND "id" > ${cursor} ORDER BY "id" LIMIT 51`;
      const rows = [];
      for (const row of scanned.slice(0, 50)) {
        try { await this.rules.assertExecution(transaction, user, row.businessId); }
        catch (error) { if (error instanceof ForbiddenException || error instanceof NotFoundException) continue; throw error; }
        const content = parseAutomationJson<{ title: string; text: string }>(row.requestJson);
        rows.push({ id: row.id, executionId: row.businessId, title: content.title, text: content.text, sentAt: row.sentAt.toISOString() });
      }
      return { rows, nextCursor: scanned.length > 50 ? scanned[49].id : null };
    });
  }
}
