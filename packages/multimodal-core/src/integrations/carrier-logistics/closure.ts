/** 差异关闭只核原交换、同号业务收据和当前对象；修复须有原因果关联，不解释客服文字。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { serviceClock } from "@rental-os/platform-server/service-identities";
import { CarrierInbox, CarrierOutbox, type CarrierConnection } from "../carriers/contracts";
import type { CarrierContext } from "../carriers/ports";
import type { CarrierSourceNative } from "../carrier-sources/ports";
import { assertConnectionScope } from "../carrier-sources/objects";
import { fail } from "../carriers/rules";
import type { LogisticsAuthority, LogisticsFacts } from "./authority";
import type { CarrierLogisticsOptions } from "./ports";
import { ExchangeClosure, ExchangeClosureRequest } from "./closure-contracts";
import { currentTransportRecord, exchangeRecordAllowed, transportFamily } from "./record-access";
import { originalRecordIn, type SourceRecord } from "./records";
import { assertLogisticsFields } from "./queries";
import { createCarrierOutboundClosure } from "./outbound-closure";
import { createCarrierCommandClosure } from "./command-closure";
import { OutboundCommandResult } from "../carrier-outbound-results/contracts";
import { WaybillRecordKind } from "../../waybills/contracts";
import { multimodalSql as mmSql } from "../../postgres-sql";

export function createCarrierExchangeClosure<Native extends CarrierSourceNative>(authority: LogisticsAuthority<Native>, options?: CarrierLogisticsOptions<Native>): NonNullable<CarrierLogisticsOptions<Native>["closure"]> {
  const outgoing = options && createCarrierOutboundClosure(options, authority);
  const outgoingCommand = options && createCarrierCommandClosure(options, authority);
  const load = async (context: CarrierContext<Native>, connection: CarrierConnection, operationId: string) => {
    const original = await context.store.carriers.operation(operationId);
    if (original.status !== "recorded") return undefined;
    const receipt = original.receipt;
    if (receipt.tenantId !== context.tenantId || receipt.enterpriseId !== connection.enterpriseId || receipt.connectionId !== connection.id
      || receipt.operationId !== operationId || receipt.action !== "carrier_command" || receipt.record.kind !== "inbox" || !receipt.externalRequestId)
      return fail("denied", "关闭依据不属于当前原交换");
    const values = await context.store.carriers.inboxKey(connection.id, operationId, receipt.externalRequestId), row = values.find(value => value.operationId === operationId);
    if (values.length !== 1 || !row || row.id !== receipt.record.id || row.tenantId !== context.tenantId || row.enterpriseId !== connection.enterpriseId
      || row.connectionRevision !== receipt.connectionRevision || row.digest !== receipt.digest || row.externalRequestId !== receipt.externalRequestId)
      return fail("state_conflict", "关闭依据缺少一致的原入站记录");
    const version = await context.store.carriers.version(connection.id, row.connectionRevision);
    if (!version || version.tenantId !== context.tenantId || version.enterpriseId !== connection.enterpriseId
      || receipt.actor.kind !== "service" || receipt.actor.id !== version.serviceIdentityId || receipt.business && receipt.business.originalOperationId !== operationId)
      return fail("state_conflict", "原交换主体、业务收据或连接版本不符");
    return { row, receipt, version };
  };
  const check = async (context: CarrierContext<Native>, connection: CarrierConnection, userId: string, facts: LogisticsFacts<Native>,
    saved: NonNullable<Awaited<ReturnType<typeof load>>>, family: import("zod").infer<typeof ExchangeClosureRequest>["family"]) => {
    assertConnectionScope(saved.version, facts.scope);
    if ([connection, saved.version].some(value => value.historyFrom && Date.parse(saved.row.receivedAt) < Date.parse(value.historyFrom))) return fail("denied", "原差异早于获权历史起点");
    const business = saved.receipt.business, refs: ExchangeClosure["current"] = [], rows: SourceRecord[] = [];
    if (!business || !["completed", "rejected"].includes(business.state) || saved.row.disposition !== "applied") return { status: "pending_authority" as const, refs, rows, reason: "原交换没有确定的最终业务结果" };
    const repository = family === "project_plans" ? facts.source.plans.projects : facts.source[family], operation = await repository.operation(saved.row.operationId);
    if (operation.status !== "recorded" || operation.receipt.tenantId !== context.tenantId || operation.receipt.operationId !== saved.row.operationId || !operation.receipt.records.length)
      return { status: "pending_authority" as const, refs, rows, reason: "原领域同号收据缺失" };
    // 先核唯一性；数量不同也不能将重复对象当作确定差异，借后继修复越过缺证。
    const originalKeys = operation.receipt.records.map(ref => requestFingerprint([ref.kind, ref.id, ref.revision]));
    const businessKeys = business.records.map(ref => { const type = transportFamily(ref.type, Boolean(facts.scope.projectId));
      return requestFingerprint([type?.family ?? null, type?.kind ?? null, ref.id, ref.revision]); });
    if (new Set(originalKeys).size !== originalKeys.length || new Set(businessKeys).size !== businessKeys.length)
      return { status: "pending_authority" as const, refs, rows, reason: "原领域或交换对象重复，不能核定完整关闭依据" };
    if (operation.receipt.records.length !== business.records.length) return { status: "different" as const, refs, rows, reason: "原领域和交换的对象集合不一致" };
    for (const ref of operation.receipt.records) {
      const record = await originalRecordIn(facts.source, family, ref.kind, ref.id, ref.revision, facts);
      if (!record || !await exchangeRecordAllowed(context, authority, facts, userId, record)) return { status: "pending_authority" as const, refs: [], rows: [], reason: "原领域对象或当前读取范围未核齐" };
      const recordValue = record.record.value;
      if (!("state" in recordValue)) return { status: "pending_authority" as const, refs: [], rows: [], reason: "原对象未提供可核状态" };
      const matches = business.records.filter(item => { const type = transportFamily(item.type, Boolean(facts.scope.projectId));
        return item.id === ref.id && item.revision === ref.revision && type?.family === family && type.kind === ref.kind
          && (!("state" in ref) || item.state === ref.state) && item.state === recordValue.state; });
      if (matches.length !== 1) return { status: "different" as const, refs: [], rows: [], reason: "原交换对象版本或状态与原收据不符" };
      const current = await currentTransportRecord(facts, record);
      if (!current || !("state" in current.record.value) || !await exchangeRecordAllowed(context, authority, facts, userId, current)) return { status: "pending_authority" as const, refs: [], rows: [], reason: "当前原对象版本不可核" };
      refs.push({ type: ref.kind, id: current.record.value.id, revision: current.record.value.revision, state: current.record.value.state }); rows.push(record);
      if (requestFingerprint(current) !== requestFingerprint(record)) return { status: "different" as const, refs, rows, reason: "当前对象已变化，须核原修复关联" };
    }
    return { status: "ready" as const, refs, rows, reason: "原交换、原领域收据与当前对象相符" };
  };
  return { async readIn(context, connection, userId, raw) {
    const query = ExchangeClosureRequest.parse(raw), facts = await authority.anchorIn(context, connection, query.anchor);
    assertLogisticsFields(connection, "logistics.result.read", ["result"]);
    const original = await load(context, connection, query.exchangeOperationId);
    let state: ExchangeClosure["status"] = "pending_authority", reasons = ["原交换业务依据缺失"], current: ExchangeClosure["current"] = [], repairOperationId: string | null = null;
    const outboundProofs: Array<{ kind: string; id: string; digest: string | null }> = [];
    const response = () => {
      const value = { status: state, reasons, originalOperationId: query.exchangeOperationId, repairOperationId, current };
      return ExchangeClosure.parse({ ...value, evidenceDigest: requestFingerprint({ value, query, connectionRevision: connection.revision, outboundProofs }) });
    };
    if (original) {
      if (original.row.digest !== query.expectedDigest) return fail("revision_conflict", "原差异摘要已变化");
      assertConnectionScope(original.version, facts.scope);
      const ref = transportFamily(original.row.object.type, Boolean(facts.scope.projectId));
      if (!ref || ref.family !== query.family || !original.row.object.id || !original.row.object.expectedRevision) return fail("denied", "原差异没有明确运输对象");
      const waybillKind = ref.family === "waybills" ? WaybillRecordKind.parse(ref.kind) : undefined;
      let object: SourceRecord | undefined;
      if (waybillKind && waybillKind !== "waybill") {
        const access = await authority.readWaybillResultIn(context, connection, userId, { anchor: query.anchor, kind: waybillKind,
          id: original.row.object.id, revision: original.row.object.expectedRevision });
        // 缺准确版本或完整运输关系仍是待核；不得进入后继修复把缺证据变成关闭依据。
        if (access.status === "pending_authority") {
          reasons = [access.reason === "missing_original_version" ? "原差异对象准确版本缺失" : "原差异对象完整运输关系未核齐"];
          return response();
        }
        if (access.status === "denied") return fail("denied", "原差异对象不在当前合同范围");
        object = access.record;
      } else object = await originalRecordIn(facts.source, ref.family, ref.kind, original.row.object.id, original.row.object.expectedRevision, facts);
      if (!object || !await exchangeRecordAllowed(context, authority, facts, userId, object)) return fail("denied", "原差异对象不在当前合同范围");
      const result = await check(context, connection, userId, facts, original, query.family);
      state = result.status; reasons = [result.reason]; current = result.refs;
      // 后继修复只处理已核出的明确差异；缺原收据、对象或状态不能由新动作补成关闭依据。
      if (state === "different" && original.receipt.business && !["unknown", "unavailable", "pending_approval"].includes(original.receipt.business.state) && original.row.cause.eventId) {
        const now = await serviceClock(context.native), candidates = await context.native.$queryRaw<Array<{ body: unknown }>>(mmSql`SELECT body FROM "multimodal_carrier_inbox"
          WHERE tenant_id=${context.tenantId} AND connection_id=${connection.id} AND received_at>=${new Date(original.row.receivedAt)} AND received_at<=${now} ORDER BY received_at,id LIMIT 1001`);
        if (candidates.length > 1000) { state = "pending_authority"; reasons.push("修复关联超出有界范围，不能判定关闭"); }
        else {
          const linked = candidates.map(value => CarrierInbox.parse(value.body)).filter(value => value.operationId !== original.row.operationId
            && value.cause.rootId === original.row.cause.rootId && value.cause.parentId === original.row.cause.eventId
            && value.source.system === original.row.source.system && value.object.type === original.row.object.type && value.receivedAt >= original.row.receivedAt);
          const ready = [];
          for (const row of linked) {
            const saved = await load(context, connection, row.operationId); if (!saved) continue;
            const result = await check(context, connection, userId, facts, saved, query.family);
            // 因果头由调用方带入，必须再有原领域自身的修复引用；单纯同对象升版本不证明纠正。
            const repair = result.rows.some(item => {
              const value = item.record.value;
              if (item.family === "handovers" && item.record.kind === "handover") {
                const corrected = item.record.value;
                return corrected.id === original.row.object.id && corrected.revision > original.row.object.expectedRevision!
                  && corrected.state === "reversed" && corrected.reversalDecision === "reversed" && Boolean(corrected.reversedMovementId && corrected.reversalEvidence);
              }
              return "correctionOfId" in value && value.correctionOfId === original.row.object.id
                || "baseCommissionId" in value && value.baseCommissionId === original.row.object.id
                || "basePlanId" in value && value.basePlanId === original.row.object.id;
            });
            if (result.status === "ready" && repair) ready.push({ saved, result });
          }
          if (ready.length === 1) { state = "ready"; reasons = ["原修复交换沿同一因果链，原领域收据与当前对象相符"]; current = ready[0].result.refs; repairOperationId = ready[0].saved.row.operationId; }
          else if (ready.length > 1) { state = "pending_authority"; reasons.push("存在多个修复关联，不能推定唯一结果"); }
        }
      }
      if (state === "ready" && (connection.direction !== "inbound" || original.version.direction !== "inbound")) {
        const repairEventId = repairOperationId ? (await load(context, connection, repairOperationId))?.row.cause.eventId : null;
        const eventIds = [...new Set([original.row.cause.eventId, repairEventId].filter((value): value is string => Boolean(value)))];
        if (!outgoing || !outgoingCommand || !eventIds.length || repairOperationId && !repairEventId) { state = "pending_authority"; reasons = ["原出站核对来源或交换事件关联缺失"]; }
        else {
          const now = await serviceClock(context.native), rows = await context.native.$queryRaw<Array<{ body: unknown }>>(mmSql`SELECT body FROM "multimodal_carrier_outbox"
            WHERE tenant_id=${context.tenantId} AND connection_id=${connection.id} AND created_at<=${now}
              AND (event_id=${eventIds[0]} OR event_id=${eventIds[1] ?? eventIds[0]}
                OR COALESCE((body #>> '{causeEventId}'), jsonb_typeof((body #> '{causeEventId}')))=${eventIds[0]} OR COALESCE((body #>> '{causeEventId}'), jsonb_typeof((body #> '{causeEventId}')))=${eventIds[1] ?? eventIds[0]})
            ORDER BY created_at,id LIMIT 1001`);
          const linked = rows.slice(0, 1000).map(row => CarrierOutbox.parse(row.body)).filter(row => eventIds.includes(row.eventId) || row.causeEventId && eventIds.includes(row.causeEventId));
          const commandRows = new Map<string, OutboundCommandResult>();
          for (const eventId of eventIds) {
            const source = await options?.commandResultsForEventIn?.(context, connection.id, eventId, now.toISOString());
            outboundProofs.push({ kind: "command-source", id: eventId, digest: source ? requestFingerprint(source) : null });
            if (!source?.complete || source.sourceCount > 1000 || source.sourceCount !== source.rows.length
              || new Set(source.rows.map(row => row.binding.operationId)).size !== source.rows.length) {
              state = "pending_authority"; reasons = ["原关联命令来源未接通或不完整，不能判定关闭"]; break;
            }
            for (const raw of source.rows) {
              const command = OutboundCommandResult.parse(raw), existing = commandRows.get(command.binding.operationId);
              if (existing && requestFingerprint(existing) !== requestFingerprint(command)) return fail("state_conflict", "关闭核对中的同号原命令结果已变化");
              commandRows.set(command.binding.operationId, command);
            }
          }
          if (state === "ready" && (rows.length > 1000 || !linked.length && !commandRows.size)) { state = "pending_authority"; reasons = ["原出站修复关联缺失或窗口不完整"]; }
          if (state === "ready") for (const row of linked) {
            const result = await outgoing(context, connection, userId, { anchor: query.anchor, outboxId: row.id });
            outboundProofs.push({ kind: "event", id: row.id, digest: result.evidenceDigest });
            if (result.status !== "ready") { state = result.status; reasons = [result.reason]; break; }
          }
          if (state === "ready") for (const command of commandRows.values()) {
            const result = await outgoingCommand(context, connection, userId, { anchor: query.anchor, operationId: command.binding.operationId }, requestFingerprint(command));
            outboundProofs.push({ kind: "command", id: command.binding.operationId, digest: result.evidenceDigest });
            if (result.status !== "ready") { state = result.status; reasons = [result.reason]; break; }
          }
        }
      }
    }
    return response();
  } };
}
