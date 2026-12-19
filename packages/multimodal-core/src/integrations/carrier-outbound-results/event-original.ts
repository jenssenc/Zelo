import { readMultimodalPlatformFact } from "../../platform-facts";
/** 同Native回读Webhook源事件的完整领域结果；保留源号/办理人/企业，不执行源业务或生成出站成功收据。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { CoreEventEnvelopeSchema, type CoreEventEnvelope } from "@rental-os/core-contracts/events";
import type { AutomationActionInvocation } from "@rental-os/core-contracts/automation";
import { parseAutomationJson, type AutomationTransaction, type StoredAutomationEvent } from "@rental-os/platform-server/automation";
import { serviceClock } from "@rental-os/platform-server/service-identities";
import { multimodalNative } from "../../postgres";
import type { MultimodalRepository } from "../../service";
import { createPlanEventSource } from "../../plan-communications";
import { createProjectEventSource } from "../../project-communications";
import { createWaybillEventSource } from "../../waybill-communications";
import { createHandoverEventSource } from "../../handover-communications";
import { createContainerEventSource } from "../../container-communications";
import { Id } from "../../enterprise-contracts";
import { CarrierBusinessOutcome, CarrierConnection } from "../carriers/contracts";
import { CarrierOutboundEvent, type CarrierOutboundContext } from "../carriers/outbound";
import type { CarrierManagementContext } from "../carriers/ports";
import { fail } from "../carriers/rules";
import type { CarrierSourceNative } from "../carrier-sources/ports";
import { assertConnectionScope } from "../carrier-sources/objects";
import type { LogisticsAuthority } from "../carrier-logistics/authority";
import { LogisticsAnchor } from "../carrier-logistics/contracts";
import type { LogisticsRepositories } from "../carrier-logistics/ports";
import { exchangeRecordAllowed } from "../carrier-logistics/record-access";
import { originalRecordIn, type SourceRecord } from "../carrier-logistics/records";
import { assertLogisticsFields } from "../carrier-logistics/queries";
import { OutboundDomainReceipt, OutboundDomainResult } from "./contracts";
import { originalReceiptIndexIn } from "./receipts";

export interface CarrierOutboundEventOriginalBasis<Native> {
  context: CarrierManagementContext<Native> & { store: MultimodalRepository };
  anchor: LogisticsAnchor;
}
export interface CarrierOutboundEventOriginalOptions<Native extends CarrierSourceNative & AutomationTransaction> {
  authority: LogisticsAuthority<Native>;
  /** 原当前身份与真实合同/委托来源；在读取完整源信封之前核定，不能从报文字段合成授权。 */
  resolveIn(native: Native, original: CarrierOutboundContext, invocation: AutomationActionInvocation): Promise<CarrierOutboundEventOriginalBasis<Native> | undefined>;
}
/** 源业务结果与本次出站观察是两个原号；此形状不能直接装入domain.readOriginalIn冒充出站业务收据。 */
export interface CarrierOutboundEventOriginalResult {
  eventId: string;
  outboundOperationId: string;
  source: OutboundDomainResult;
}

// 只映射原通信生产者已登记的对象名；共享document/资源名不能推定为另一个领域。
function eventTarget(event: CoreEventEnvelope): { family: SourceRecord["family"]; kind: SourceRecord["record"]["kind"] } | undefined {
  const kind = event.object.objectType;
  switch (kind) {
    case "project-plan": return { family: "project_plans", kind: "plan" };
    case "plan": case "commission": return { family: "plans", kind };
    case "waybill": case "booking": return { family: "waybills", kind };
    case "handover": case "quality": case "task": return { family: "handovers", kind };
    case "grant": case "binding": case "seal": case "tracking": return { family: "containers", kind };
    default: return undefined;
  }
}

/** 只核原业务提交及全部获权版本；原AsyncJob围栏、投递双方结果和根装配仍由原宿主执行。 */
export function createCarrierOutboundEventOriginalReader<Native extends CarrierSourceNative & AutomationTransaction>(
  options: CarrierOutboundEventOriginalOptions<Native>
): (native: Native, original: CarrierOutboundContext, invocation: AutomationActionInvocation) => Promise<CarrierOutboundEventOriginalResult | undefined> {
  const authority = options.authority, resolveIn = options.resolveIn;
  const recordLimit = CarrierBusinessOutcome.innerType().shape.records._def.maxLength?.value;
  if (recordLimit === undefined) return fail("state_conflict", "原事件结果缺少有界对象门槛");
  return async (native, original, invocation) => {
    const invocationHash = requestFingerprint({ original, invocation });
    const assertInvocation = () => {
      if (!native || "$transaction" in native || typeof native.$queryRaw !== "function" || typeof native.$executeRaw !== "function"
        || requestFingerprint({ original, invocation }) !== invocationHash) return fail("denied", "原事件读取调用或Native变化");
    };
    assertInvocation();
    if (original.message.kind !== "event") return undefined;
    const message = CarrierOutboundEvent.parse(original.message.value), connection = CarrierConnection.parse(original.connection);
    if (original.executionId !== invocation.executionId || original.actionKey !== invocation.actionKey || invocation.actor.audience !== "operator"
      || connection.tenantId !== invocation.actor.tenantId || message.connection.id !== connection.id || message.connection.version !== connection.revision
      || message.mappingVersion !== connection.mappingVersion || message.event.tenantId !== connection.tenantId || message.event.coreId !== "multimodal"
      || message.event.object.tenantId !== connection.tenantId || message.event.object.coreId !== "multimodal"
      || !invocation.event || invocation.event.id !== message.event.id || message.sourceSystems.at(-1) !== "multimodal-platform"
      || message.sourceSystems.includes(connection.sourceSystem) || new Set(message.sourceSystems).size !== message.sourceSystems.length
      || new Set(message.fields).size !== message.fields.length || Object.keys(message.event.payload).some(field => !message.fields.includes(field)))
      return fail("denied", "原Webhook事件、连接、字段或调用绑定不符");
    const target = eventTarget(message.event);
    if (!target) return undefined;
    const basis = await resolveIn(native, original, invocation);
    assertInvocation();
    if (!basis) return undefined;
    const context = basis.context, store = context.store, access = context.access, principal = context.principal;
    const anchor = LogisticsAnchor.parse(basis.anchor), anchorHash = requestFingerprint(basis.anchor), identityHash = requestFingerprint({ principal, access });
    const source: LogisticsRepositories<Native> = { native, tenantId: context.tenantId, orders: store.orders, directory: store.directory,
      plans: store.transportPlans, waybills: store.waybills, handovers: store.handovers, containers: store.containers };
    const assertBound = () => {
      assertInvocation();
      if (basis.context !== context || context.store !== store || context.access !== access || context.principal !== principal || context.native !== native
        || !Object.is(multimodalNative(store), native) || context.tenantId !== invocation.actor.tenantId || access.tenantId !== context.tenantId
        || access.userId !== invocation.actor.userId || principal.subjectId !== access.userId || principal.tenantId !== context.tenantId || principal.audience !== "operator"
        || requestFingerprint({ principal, access }) !== identityHash || requestFingerprint(basis.anchor) !== anchorHash
        || source.plans !== store.transportPlans || source.waybills !== store.waybills || source.handovers !== store.handovers || source.containers !== store.containers)
        return fail("denied", "源事件读取须保留原仓储、当前主体及合同/委托依据");
    };
    const read = async <T>(work: () => PromiseLike<T>): Promise<T> => { assertBound(); const result = await work(); assertBound(); return result; };
    const current = await read(() => store.carriers.connection(connection.id)), historical = await read(() => store.carriers.version(connection.id, connection.revision));
    if (!current || !historical || current.id !== connection.id || current.tenantId !== context.tenantId || current.enterpriseId !== connection.enterpriseId
      || requestFingerprint(historical) !== requestFingerprint(connection)) return fail("denied", "源事件缺少一致的当前及历史连接");
    const currentHash = requestFingerprint(current);
    for (const value of [current, historical]) assertLogisticsFields(value, "logistics.result.read", ["result"]);
    const declared = historical.capabilities.find(value => value.kind === "event" && value.operation === message.event.type && value.version === message.event.version);
    if (!declared || message.fields.some(field => !declared.fields.includes(field))) return fail("denied", "原事件没有对应的历史字段授权");
    await read(() => authority.memberIn(context, connection.enterpriseId, access.userId, target.kind, target.family));
    const facts = await read(() => authority.anchorIn(context, current, anchor));
    assertConnectionScope(historical, facts.scope);
    const events = await read(() => readMultimodalPlatformFact<StoredAutomationEvent[]>(native, "integrations.carrier_outbound_results.event_original.1", [context.tenantId, message.event.id]));
    if (events.length > 1) return fail("state_conflict", "原源事件重复");
    if (!events.length) return undefined;
    const saved = events[0], event = CoreEventEnvelopeSchema.parse(parseAutomationJson(saved.envelope));
    const { payload: _payload, ...eventHead } = event, { payload, ...messageHead } = message.event;
    if (saved.id !== event.id || saved.id !== message.event.id || saved.tenantId !== context.tenantId || saved.coreId !== "multimodal"
      || saved.eventType !== event.type || saved.eventVersion !== event.version || event.tenantId !== context.tenantId || event.coreId !== "multimodal"
      || event.object.tenantId !== context.tenantId || event.object.coreId !== "multimodal" || saved.fingerprint !== requestFingerprint(event)
      || requestFingerprint(eventHead) !== requestFingerprint(messageHead) || Object.keys(payload).some(field => requestFingerprint(payload[field]) !== requestFingerprint(event.payload[field])))
      return fail("state_conflict", "原源事件与Webhook获权投影不符");
    const sourceId = Id.safeParse(saved.receiptReference);
    if (saved.state !== "recorded" || !sourceId.success || !["business_transaction", "original_receipt"].includes(saved.handoff)) return undefined;
    const eventHash = requestFingerprint(saved), index = await read(() => originalReceiptIndexIn(native, context.tenantId, sourceId.data));
    if (!index) return undefined;
    const repository = target.family === "project_plans" ? source.plans.projects : source[target.family];
    type OriginalOperation = Awaited<ReturnType<typeof repository.operation>>;
    const operation = await read<OriginalOperation>(() => repository.operation(sourceId.data));
    if (operation.status !== "recorded") return undefined;
    const receipt = operation.receipt, receiptHash = requestFingerprint(receipt);
    const sourceReceipt = OutboundDomainReceipt.parse({ tenantId: receipt.tenantId, enterpriseId: receipt.enterpriseId,
      operationId: receipt.operationId, actorId: receipt.actorId, fingerprint: receipt.fingerprint });
    if (sourceReceipt.tenantId !== context.tenantId || sourceReceipt.operationId !== sourceId.data || requestFingerprint(sourceReceipt) !== requestFingerprint(index))
      return fail("operation_conflict", "源事件与原领域收据、办理人或企业索引不符");
    if (!receipt.records.length || receipt.records.length > recordLimit) return undefined;
    const keys = receipt.records.map(ref => requestFingerprint([ref.kind, ref.id, ref.revision]));
    if (new Set(keys).size !== keys.length) return fail("state_conflict", "源事件原收据含重复对象，不能释放部分结果");
    const targetRevision = Number(event.object.revision);
    if (!Number.isSafeInteger(targetRevision) || targetRevision < 1 || String(targetRevision) !== event.object.revision
      || !receipt.records.some(ref => ref.kind === target.kind && ref.id === event.object.objectId && ref.revision === targetRevision)) return undefined;
    const references: OutboundDomainResult["outcome"]["records"] = [], originals: SourceRecord[] = [], dates: string[] = [];
    for (const ref of receipt.records) {
      const record = await read(() => originalRecordIn(facts.source, target.family, ref.kind, ref.id, ref.revision, facts));
      if (!record) return undefined;
      const value = record.record.value;
      if (!("state" in value) || typeof value.state !== "string") return undefined;
      if ("state" in ref && ref.state !== value.state) return fail("state_conflict", "源事件收据状态与准确版本不符");
      if (!await read(() => exchangeRecordAllowed(context, authority, facts, access.userId, record)))
        return fail("denied", "源事件完整收据含当前合同/委托未获权对象");
      if ([current, historical].some(value => value.historyFrom && Date.parse(record.record.value.updatedAt) < Date.parse(value.historyFrom)))
        return fail("denied", "源业务结果早于当前或历史连接的获权起点");
      const type = target.family === "project_plans" && ref.kind === "plan" ? "project-plan"
        : target.family === "plans" && ref.kind === "document" ? "plans.document" : ref.kind.replaceAll("_", "-");
      references.push({ type, id: ref.id, revision: ref.revision, state: value.state }); originals.push(record); dates.push(value.updatedAt);
    }
    // 复用原领域的信封重建：源号和源办理企业参与原事件键，不允许拿出站号重建。
    const input = { version: event.coreVersion, repository(tx: Native, tenantId: string) {
      assertBound(); if (tx !== native || tenantId !== context.tenantId) return fail("denied", "原事件确认须参加同一Native及租户"); return store;
    } };
    const confirmer = target.family === "plans" ? createPlanEventSource(input) : target.family === "project_plans" ? createProjectEventSource(input)
      : target.family === "waybills" ? createWaybillEventSource(input) : target.family === "handovers" ? createHandoverEventSource(input) : createContainerEventSource(input);
    await read(() => confirmer.confirm(native, event, sourceId.data));
    const now = await read(() => serviceClock(native));
    if (dates.some(value => !Number.isFinite(Date.parse(value)) || Date.parse(value) > now.getTime()) || Date.parse(event.occurredAt) > now.getTime())
      return fail("state_conflict", "源业务结果缺少准确时间或晚于原当前时间");
    const refreshedFacts = await read(() => authority.anchorIn(context, current, anchor));
    for (const record of originals) if (!await read(() => exchangeRecordAllowed(context, authority, refreshedFacts, access.userId, record)))
      return fail("denied", "源业务结果在释放前已失去原合同/委托读权");
    await read(() => authority.memberIn(context, connection.enterpriseId, access.userId, target.kind, target.family));
    const refreshed = await read(() => store.carriers.connection(connection.id)), savedOperation = await read<OriginalOperation>(() => repository.operation(sourceId.data));
    const refreshedIndex = await read(() => originalReceiptIndexIn(native, context.tenantId, sourceId.data));
    const refreshedEvents = await read(() => readMultimodalPlatformFact<StoredAutomationEvent[]>(native, "integrations.carrier_outbound_results.event_original.2", [context.tenantId, event.id]));
    if (!refreshed || requestFingerprint(refreshed) !== currentHash || requestFingerprint(current) !== currentHash || savedOperation.status !== "recorded"
      || requestFingerprint(savedOperation.receipt) !== receiptHash || requestFingerprint(receipt) !== receiptHash || !refreshedIndex
      || requestFingerprint(refreshedIndex) !== requestFingerprint(sourceReceipt) || refreshedEvents.length !== 1
      || requestFingerprint(refreshedEvents[0]) !== eventHash || requestFingerprint(saved) !== eventHash)
      return fail("revision_conflict", "源事件、原收据或连接在结果释放前变化");
    const at = dates.sort().at(-1)!;
    return { eventId: event.id, outboundOperationId: message.operationId, source: OutboundDomainResult.parse({ receipt: sourceReceipt,
      outcome: { state: "completed", originalOperationId: sourceId.data, originalReference: { type: event.object.objectType, id: event.object.objectId },
        records: references, acceptedAt: at, completedAt: at, code: null, fields: ["result"], next: "none" } }) };
  };
}
