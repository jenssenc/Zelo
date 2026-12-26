/** 原业务提交中的可靠事件登记与原收据游标交接。只接受宿主静态登记的业务权威，不开放任意HTTP发事件。
 * 同一tenant先锁原主体/租户，再写业务与本模块；任一失败须由原事务整体回滚。 */
import { createHash } from "node:crypto";
import type { CoreEventEnvelope } from "@rental-os/core-contracts/events";
import { parseRegisteredAutomationEvent, automationEventSourceKey, automationTriggerSourceKey, isPlatformEvent,
  type AutomationEventEnvelope, type AutomationEventRegistry, type PlatformEventEnvelope } from "@rental-os/core-contracts/platform-events";
import { coreObjectKey } from "@rental-os/core-contracts";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import type { PlatformEventState } from "@rental-os/platform-contracts/events";
import type { PlatformDiagnosticRecorder } from "../../diagnostics/recorder";
import { AUTOMATION_POLICY, assertAutomationTransaction, lockAutomationTenant, parseAutomationJson,
  type AutomationTransaction, type StoredAutomationEvent, type StoredAutomationRuleVersion } from "./store";

export interface AutomationEventCommitAuthority<Tx extends AutomationTransaction> {
  /** 必须读取调用方同一原事务的正式业务事实；信封不能凭页面状态或通知日志生成。 */
  confirm(transaction: Tx, event: Readonly<CoreEventEnvelope>, receiptReference: string | null): Promise<void>;
}
export interface AutomationPlatformEventCommitAuthority<Tx extends AutomationTransaction> {
  confirm(transaction: Tx, event: Readonly<PlatformEventEnvelope>, receiptReference: string | null): Promise<void>;
}
export interface AutomationReceiptSource<Tx extends AutomationTransaction> {
  readonly coreId: string;
  readonly sourceId: string;
  /** 原收据源必须稳定排序/可重复读取；nextCursor只在全部事件登记同事务提交后推进。 */
  read(transaction: Tx, tenantId: string, cursor: string | null, limit: number): Promise<{
    items: readonly { event: CoreEventEnvelope; receiptReference: string }[];
    nextCursor: string | null;
  }>;
}
/** 宿主静态登记的外部订阅持久交接。只写本次原事务引用，不发HTTP、不新开根事务。 */
export interface AutomationOutboundHandoff<Tx extends AutomationTransaction> {
  readonly id: string;
  append(transaction: Tx, event: Readonly<AutomationEventEnvelope>, state: PlatformEventState): Promise<void>;
}
/** 下游只在同一租户锁/原清理事务读取引用。true表示仍依赖；失败必须保留，禁止外部I/O。 */
export interface AutomationEventRetention<Tx extends AutomationTransaction> {
  readonly id: string;
  retain(transaction: Tx, tenantId: string, eventId: string): Promise<boolean>;
}
/** 原execution/AsyncJob及结果的一起保留；与事件保留分开，防止只保事件却先删下游外键引用。 */
export interface AutomationExecutionRetention<Tx extends AutomationTransaction> {
  readonly id: string;
  retain(transaction: Tx, tenantId: string, executionId: string): Promise<boolean>;
}

export interface AutomationEventMatch {
  version: StoredAutomationRuleVersion;
  state: PlatformEventState;
}

type EventMaterializer<Tx> =
  | ((transaction: Tx, event: AutomationEventEnvelope, version: StoredAutomationRuleVersion, state: PlatformEventState) => Promise<void>)
  | { materializeEvents(transaction: Tx, event: AutomationEventEnvelope, matches: readonly AutomationEventMatch[]): Promise<void> };

export class AutomationEventHandoff<Tx extends AutomationTransaction = AutomationTransaction> {
  constructor(private readonly registry: AutomationEventRegistry,
    private readonly authorities: ReadonlyMap<string, AutomationEventCommitAuthority<Tx>>,
    /** 内置队列按同一事件批量入账。已有逐条参加者仍按规则顺序在原事务内调用。 */
    private readonly materialize: EventMaterializer<Tx>, private readonly diagnostics?: PlatformDiagnosticRecorder,
    private readonly outbound: readonly AutomationOutboundHandoff<Tx>[] = [],
    private readonly platformAuthorities: ReadonlyMap<string, AutomationPlatformEventCommitAuthority<Tx>> = new Map()) {
    if (outbound.length > 8 || new Set(outbound.map(item => item.id)).size !== outbound.length
      || outbound.some(item => !/^[a-z][a-z0-9.-]{0,79}$/u.test(item.id) || typeof item.append !== "function"))
      throw new Error("automation_outbound_registration_invalid");
    this.outbound = Object.freeze(outbound.map(item => Object.freeze({ id: item.id, append: item.append.bind(item) })));
  }

  append(transaction: Tx, input: unknown, receiptReference: string | null = null): Promise<{
    id: string; state: PlatformEventState; duplicate: boolean;
  }> {
    assertAutomationTransaction(transaction);
    const event = parseRegisteredAutomationEvent(this.registry, input);
    // 这里只观察原事务内交接耗时；是否提交仍以原事件/业务账为准，采样不是提交收据。
    const work = () => this.appendRegistered(transaction, event, receiptReference);
    return this.diagnostics?.policy.enabled ? this.diagnostics.measure({ kind: "event", tenantId: event.tenantId, id: event.id },
      "automation.event.handoff", work) : work();
  }
  private async appendRegistered(transaction: Tx, event: AutomationEventEnvelope, receiptReference: string | null): Promise<{
    id: string; state: PlatformEventState; duplicate: boolean;
  }> {
    if (receiptReference !== null && (receiptReference.length < 1 || receiptReference.length > 191))
      throw new Error("automation_receipt_reference_invalid");
    // 经营付款可能在冻结后到达。仍记录正式原事实；新领取/通知沿原active主体门槛，不据此恢复派发。
    await lockAutomationTenant(transaction, event.tenantId, !isPlatformEvent(event));
    if (isPlatformEvent(event)) {
      const authority = this.platformAuthorities.get(event.source);
      if (!authority) throw new Error("automation_platform_event_authority_unavailable");
      await authority.confirm(transaction, event, receiptReference);
    } else {
      const authority = this.authorities.get(event.coreId);
      if (!authority) throw new Error("automation_event_authority_unavailable");
      await authority.confirm(transaction, event, receiptReference);
    }
    const fingerprint = requestFingerprint(event);
    // 无原事件时也返回数据库时钟。重复交接只读指纹、原收据和状态，不加载完整信封。
    const [existing] = await transaction.$queryRaw<Array<{
      now: Date; fingerprint: string | null; receiptReference: string | null; state: PlatformEventState | null;
    }>>`
      SELECT clock."now", e."fingerprint", e."receiptReference", e."state"
      FROM (SELECT (CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC') AS "now") clock
      LEFT JOIN (SELECT "fingerprint", "receiptReference", "state" FROM automation_events
        WHERE "tenantId" = ${event.tenantId} AND "id" = ${event.id} FOR UPDATE) e ON TRUE`;
    if (existing.state !== null) {
      if (existing.fingerprint !== fingerprint || existing.receiptReference !== receiptReference)
        throw new Error("automation_event_identity_conflict");
      return { id: event.id, state: existing.state, duplicate: true };
    }
    const now = existing.now, occurred = new Date(event.occurredAt);
    if (occurred.getTime() > now.getTime() + 60_000
      || occurred.getTime() < now.getTime() - AUTOMATION_POLICY.eventReplayDays * 86_400_000)
      throw new Error("automation_event_outside_handoff_window");
    if (event.causeEventId !== null) {
      const causes = await transaction.$queryRaw<StoredAutomationEvent[]>`
        SELECT * FROM automation_events WHERE "tenantId" = ${event.tenantId} AND "id" = ${event.causeEventId}`;
      if (causes.length !== 1) throw new Error("automation_cause_event_missing");
      const cause = parseAutomationJson<AutomationEventEnvelope>(causes[0].envelope);
      if (cause.rootEventId !== event.rootEventId || cause.depth + 1 !== event.depth) throw new Error("automation_event_chain_invalid");
    }
    // 旧Core对象键逐字保持；平台来源拥有独立前缀，不能与任何合法Core ID碰撞。
    const reference = isPlatformEvent(event) ? JSON.stringify(["platform", event.source, event.tenantId, event.object.objectType, event.object.objectId])
      : (() => { const { sequence: _sequence, ...object } = event.object; return coreObjectKey(object); })();
    const objectKey = createHash("sha256").update(JSON.stringify([reference, event.type])).digest("hex");
    const sourceKey = automationEventSourceKey(event);
    let state: PlatformEventState = "recorded";
    if (event.object.sequence !== null) {
      const positions = await transaction.$queryRaw<Array<{ sequenceNo: bigint | number }>>`
        SELECT "sequenceNo" FROM automation_object_positions WHERE "tenantId" = ${event.tenantId} AND "objectKey" = ${objectKey} FOR UPDATE`;
      const previous = positions.length ? Number(positions[0].sequenceNo) : 0;
      state = event.object.sequence <= previous ? "late" : event.object.sequence === previous + 1 ? "recorded" : "sequence_gap";
      if (state === "recorded") await transaction.$executeRaw`
        INSERT INTO automation_object_positions ("tenantId", "objectKey", "sequenceNo") VALUES (${event.tenantId}, ${objectKey}, ${event.object.sequence})
        ON CONFLICT ("tenantId", "objectKey") DO UPDATE SET "sequenceNo" = EXCLUDED."sequenceNo"`;
    }
    const envelope = JSON.stringify(event), replayUntil = new Date(occurred.getTime() + AUTOMATION_POLICY.eventReplayDays * 86_400_000);
    const handoff = receiptReference === null ? "business_transaction" : "original_receipt";
    await transaction.$executeRaw`INSERT INTO automation_events
      ("tenantId", "id", "coreId", "eventType", "eventVersion", "objectKey", "sequenceNo", "envelope", "fingerprint", "handoff", "receiptReference", "state", "occurredAt", "recordedAt", "replayUntil")
      VALUES (${event.tenantId}, ${event.id}, ${sourceKey}, ${event.type}, ${event.version}, ${objectKey}, ${event.object.sequence},
        CAST(${envelope} AS JSONB), ${fingerprint}, ${handoff}, ${receiptReference}, ${state},
        (CAST(${occurred} AS TIMESTAMPTZ) AT TIME ZONE 'UTC'), (CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC'),
        (CAST(${replayUntil} AS TIMESTAMPTZ) AT TIME ZONE 'UTC'))`;
    // 租户锁下冻结此提交实际订阅的已发布版本。日后改规则不会给历史事件换动作或悄悄补订阅。
    const versions = await transaction.$queryRaw<StoredAutomationRuleVersion[]>`
      SELECT v.* FROM automation_rules r JOIN automation_rule_versions v
        ON v."tenantId" = r."tenantId" AND v."ruleId" = r."id" AND v."version" = r."publishedVersion"
      WHERE r."tenantId" = ${event.tenantId} AND r."enabled" = TRUE ORDER BY r."id" LIMIT 101`;
    if (versions.length > AUTOMATION_POLICY.tenantRules) throw new Error("automation_rule_capacity");
    const matches: AutomationEventMatch[] = [];
    for (const version of versions) {
      const rule = parseAutomationJson<{ trigger: { kind: string; coreId?: string; source?: string; type?: string; version?: number } }>(version.definition);
      if (automationTriggerSourceKey(rule.trigger) !== sourceKey || rule.trigger.type !== event.type) continue;
      const matchedState = rule.trigger.version === event.version ? state : "unsupported_version";
      if (typeof this.materialize === "function") await this.materialize(transaction, event, version, matchedState);
      else matches.push({ version, state: matchedState });
    }
    if (matches.length && typeof this.materialize !== "function")
      await this.materialize.materializeEvents(transaction, event, matches);
    // 接收实际顺序状态；异常传播使业务、事件、规则实例和外部交接全部回滚。
    // 重复事件在前面返回，不因配置变化给历史事实补订阅。
    for (const participant of this.outbound) await participant.append(transaction, event, state);
    return { id: event.id, state, duplicate: false };
  }

  async scanOriginalReceipts(transaction: Tx, tenantId: string, source: AutomationReceiptSource<Tx>): Promise<{ registered: number; cursor: string | null }> {
    assertAutomationTransaction(transaction);
    if (!/^[a-z][a-z0-9.-]{0,79}$/u.test(source.sourceId) || !this.authorities.has(source.coreId))
      throw new Error("automation_receipt_source_not_registered");
    await lockAutomationTenant(transaction, tenantId);
    const stored = await transaction.$queryRaw<Array<{ cursor: string | null; revision: number }>>`
      SELECT "cursor", "revision" FROM automation_receipt_cursors
      WHERE "tenantId" = ${tenantId} AND "coreId" = ${source.coreId} AND "sourceId" = ${source.sourceId} FOR UPDATE`;
    const cursor = stored[0]?.cursor ?? null;
    const batch = await source.read(transaction, tenantId, cursor, AUTOMATION_POLICY.sourceBatch);
    if (!Array.isArray(batch.items) || batch.items.length > AUTOMATION_POLICY.sourceBatch
      || batch.nextCursor !== null && (typeof batch.nextCursor !== "string" || batch.nextCursor.length > 191)
      || batch.items.length && batch.nextCursor === cursor) throw new Error("automation_receipt_batch_invalid");
    for (const item of batch.items) {
      if (item.event.tenantId !== tenantId || item.event.coreId !== source.coreId) throw new Error("automation_receipt_source_mismatch");
      await this.append(transaction, item.event, item.receiptReference);
    }
    await transaction.$executeRaw`INSERT INTO automation_receipt_cursors ("tenantId", "coreId", "sourceId", "cursor", "revision")
      VALUES (${tenantId}, ${source.coreId}, ${source.sourceId}, ${batch.nextCursor}, 1)
      ON CONFLICT ("tenantId", "coreId", "sourceId") DO UPDATE SET "cursor" = EXCLUDED."cursor", "revision" = automation_receipt_cursors."revision" + 1`;
    return { registered: batch.items.length, cursor: batch.nextCursor };
  }
}
