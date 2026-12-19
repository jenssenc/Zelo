import { readMultimodalPlatformFact } from "../../platform-facts";
/** 承运委托应答与运单状态的原结果接线。只在原授权回调内读取，不登记能力、执行运输动作或访问承运商。 */
import { createHash } from "node:crypto";
import type { AutomationActionInvocation, AutomationAuthorityRequest } from "@rental-os/core-contracts/automation";
import { CoreEventEnvelopeSchema } from "@rental-os/core-contracts/events";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { parseAutomationJson, type AutomationTransaction, type StoredAutomationEvent } from "@rental-os/platform-server/automation";
import { communicationEventName } from "../../communications/event-declarations";
import { Id } from "../../enterprise-contracts";
import { multimodalNative } from "../../postgres";
import type { MultimodalAccess, MultimodalRepository } from "../../service";
import { RespondCommission, type Commission } from "../../transport-plans/contracts";
import { plansOperationFingerprint } from "../../transport-plans/context";
import { LoadWaybill, TripOccurrence, type Waybill } from "../../waybills/contracts";
import type { CarrierOutboundEventOriginalOptions } from "../carrier-outbound-results/event-original";
import type { CarrierOutboundOriginalOptions } from "../carrier-outbound-results/original-domain";
import type { OutboundResultOptions } from "../carrier-outbound-results/ports";
import type { CarrierSourceNative } from "../carrier-sources/ports";
import { assertConnectionScope } from "../carrier-sources/objects";
import { CarrierCommand, CarrierConnection, CarrierReference } from "../carriers/contracts";
import { CarrierOutboundEvent, type CarrierOutboundAuthority, type CarrierOutboundContext } from "../carriers/outbound";
import type { CarrierManagementContext } from "../carriers/ports";
import { commandDigest, fail } from "../carriers/rules";
import type { LogisticsAuthority } from "./authority";
import { LogisticsAnchor } from "./contracts";
import { assertLogisticsFields } from "./queries";

type ResultNative = CarrierSourceNative & AutomationTransaction;
type ReceiptRead<Native extends ResultNative> = OutboundResultOptions<Native>["domain"]["readOriginalIn"];
export type CarrierOriginalReadContext<Native> = CarrierManagementContext<Native> & { store: MultimodalRepository; access: MultimodalAccess };
const actions = ["respond_commission", "load_waybill", "depart_trip", "arrive_trip"] as const;
type OriginalAction = (typeof actions)[number];
const planEvents = new Set<string>([communicationEventName("commission_issued"), communicationEventName("commission_responded")]);
const billEvents = new Set<string>([communicationEventName("waybill_assigned"), communicationEventName("waybill_loaded"),
  communicationEventName("waybill_departed"), communicationEventName("waybill_arrived"), communicationEventName("waybill_cancelled")]);
const originalKey = ({ actor, actionKey, executionId, ruleId, ruleVersion, ruleHash, actionVersion, attempt }: AutomationAuthorityRequest) =>
  requestFingerprint({ actor, actionKey, executionId, ruleId, ruleVersion, ruleHash, actionVersion, attempt });
type Relation = { orderId: string; sellerId: string; commissionId: string | null };
const same = (a: unknown, b: unknown) => requestFingerprint(a) === requestFingerprint(b);

export function createCarrierOutboundOriginalResolvers<Native extends ResultNative>(options: {
  authority: Pick<CarrierOutboundAuthority<Native>, "withCurrentAuthority" | "loadIn">;
  logistics: Pick<LogisticsAuthority<Native>, "memberIn" | "anchorIn">;
  /** 宿主从原授权回调取原仓储和承运读权，必须保留原current access及复权。 */
  contextIn(native: Native, invocation: AutomationAuthorityRequest, purpose: "original_receipt"): Promise<CarrierOriginalReadContext<Native>>;
  /** 只在原 execute 授权回调取当前执行主体、原仓储和既有复权；不得使用原号恢复上下文。 */
  executeContextIn?(native: Native, invocation: AutomationAuthorityRequest): Promise<CarrierOriginalReadContext<Native>>;
  /** 仅宿主静态批准的能力映射；缺部署接点不登记外部能力。 */
  commands?: readonly { capability: ReturnType<typeof CarrierReference.parse>; action: OriginalAction }[];
}) {
  const { authority, logistics, contextIn, executeContextIn } = options;
  const originalAuthority = authority.withCurrentAuthority.bind(authority), loadIn = authority.loadIn.bind(authority);
  const mappings = new Map<string, OriginalAction>();
  for (const { capability, action } of options.commands ?? []) {
    const target = CarrierReference.parse(capability), key = `${target.id}:${target.version}`;
    if (!actions.includes(action) || mappings.has(key)) return fail("state_conflict", "原承运动作映射未获支持或重复");
    mappings.set(key, action);
  }
  type Frame = { key: string; context: CarrierOriginalReadContext<Native>; assert(): void; revalidate(): Promise<void> };
  const open = new WeakMap<Native, Frame>();
  const executing = new WeakMap<Native, { key: string; receipt?: Frame; assert(): void }>();
  function pinContext(native: Native, request: AutomationAuthorityRequest, key: string, context: CarrierOriginalReadContext<Native>): Frame {
    const { store, principal, access, tenantId } = context;
    const currentAccess = access.revalidate, identity = requestFingerprint({ principal, access }), query = native.$queryRaw, execute = native.$executeRaw;
    const assert = () => {
      if (originalKey(request) !== key || "$transaction" in native || typeof query !== "function" || typeof execute !== "function"
        || native.$queryRaw !== query || native.$executeRaw !== execute || context.native !== native || context.tenantId !== tenantId
        || context.store !== store || context.principal !== principal || context.access !== access || !Object.is(multimodalNative(store), native)
        || typeof currentAccess !== "function" || access.revalidate !== currentAccess || requestFingerprint({ principal, access }) !== identity
        || principal.audience !== "operator" || request.actor.audience !== "operator" || principal.tenantId !== tenantId || request.actor.tenantId !== tenantId
        || access.tenantId !== tenantId || principal.subjectId !== access.userId || request.actor.userId !== access.userId
        || access.supervisionRead || !access.carrierPermissions.includes("carrier-integrations:read"))
        return fail("denied", "原承运读取的Native、当前人或原动作已变化");
    };
    return { key, context, assert, async revalidate() { assert(); await currentAccess!.call(access); assert(); } };
  }
  const withCurrentAuthority: CarrierOutboundAuthority<Native>["withCurrentAuthority"] = (request, purpose, work) => {
    if (purpose === "prepare") return originalAuthority(request, purpose, work);
    const key = originalKey(request);
    return originalAuthority(request, purpose, async native => {
      if (!native || "$transaction" in native || open.has(native) || executing.has(native) || originalKey(request) !== key)
        return fail("denied", "原承运收据须进入本次唯一原授权事务");
      if (purpose === "execute") {
        const query = native.$queryRaw, execute = native.$executeRaw;
        const assertNative = () => {
          if (originalKey(request) !== key || "$transaction" in native || typeof query !== "function" || typeof execute !== "function"
            || native.$queryRaw !== query || native.$executeRaw !== execute) return fail("denied", "原执行收据的动作或Native已变化");
        };
        const receipt = executeContextIn ? pinContext(native, request, key, await executeContextIn(native, request)) : undefined;
        assertNative();
        if (open.has(native) || executing.has(native)) return fail("denied", "承运原执行收据不能嵌套绑定");
        const frame = { key, receipt, assert() { assertNative(); receipt?.assert(); } };
        executing.set(native, frame);
        try { frame.assert(); await receipt?.revalidate(); const result = await work(native); frame.assert(); await receipt?.revalidate(); return result; }
        finally { executing.delete(native); }
      }
      const frame = pinContext(native, request, key, await contextIn(native, request, "original_receipt"));
      if (open.has(native) || executing.has(native)) return fail("denied", "承运原号恢复不能嵌套绑定");
      open.set(native, frame);
      try { await frame.revalidate(); const result = await work(native); await frame.revalidate(); return result; }
      finally { open.delete(native); }
    });
  };

  async function resolve<T>(native: Native, original: CarrierOutboundContext, invocation: AutomationActionInvocation,
    purpose: "execute" | "read_original_result",
    work: (context: CarrierOriginalReadContext<Native>, current: CarrierConnection, historical: CarrierConnection,
      read: <R>(task: () => PromiseLike<R>) => Promise<R>) => Promise<T | undefined>): Promise<T | undefined> {
    const active = () => purpose === "execute" ? executing.get(native)?.receipt : open.get(native);
    const frame = active();
    if (!frame || originalKey(invocation) !== frame.key) return fail("denied", "resolveIn 只接受本次对应阶段的原授权");
    const pin = requestFingerprint({ original, invocation });
    const assert = () => {
      frame.assert();
      if (active() !== frame || requestFingerprint({ original, invocation }) !== pin)
        return fail("denied", "原承运准备、调用或固定批准在读取中变化");
    };
    const read = async <R>(task: () => PromiseLike<R>) => { assert(); const value = await task(); assert(); return value; };
    const context = frame.context, connection = CarrierConnection.parse(original.connection), message = original.message.value;
    if (original.executionId !== invocation.executionId || original.actionKey !== invocation.actionKey || connection.tenantId !== context.tenantId
      || connection.direction === "inbound" || message.connection.id !== connection.id || message.connection.version !== connection.revision
      || message.mappingVersion !== connection.mappingVersion) return fail("denied", "原作业、连接或能力映射不符");
    const approved = await read(() => loadIn(native, invocation, purpose));
    if (!same(approved, original)) return fail("denied", "本次输入与原固定请求、连接或批准不符");
    if (approved.approval.state !== "ready") return undefined;
    const current = await read(() => context.store.carriers.connection(connection.id));
    const historical = await read(() => context.store.carriers.version(connection.id, connection.revision));
    if (!current || !historical || current.id !== connection.id || current.tenantId !== context.tenantId || current.enterpriseId !== connection.enterpriseId
      || !same(historical, connection)) return fail("denied", "当前与历史连接不属于同一企业和原版本");
    for (const value of [current, historical]) assertLogisticsFields(value, "logistics.result.read", ["result"]);
    const result = await work(context, current, historical, read);
    await read(frame.revalidate);
    return result;
  }

  const commissionRelation = (value: Commission, enterpriseId: string): Relation | undefined => value.issuedAt && value.state !== "draft"
    && (value.enterpriseId === enterpriseId || value.arrangement === "delegated" && value.supplierEnterpriseId === enterpriseId && value.supplier?.linkedEnterpriseId === enterpriseId)
    ? { orderId: value.orderId, sellerId: value.enterpriseId, commissionId: value.enterpriseId === enterpriseId ? null : value.id } : undefined;
  const billRelation = (value: Waybill, enterpriseId: string): Relation | undefined => value.enterpriseId === enterpriseId || value.operatorEnterpriseId === enterpriseId && value.commissionId
    ? { orderId: value.orderId, sellerId: value.enterpriseId, commissionId: value.enterpriseId === enterpriseId ? null : value.commissionId } : undefined;
  async function anchorIn(context: CarrierOriginalReadContext<Native>, current: CarrierConnection, historical: CarrierConnection, relation: Relation,
    family: "plans" | "waybills", read: <R>(work: () => PromiseLike<R>) => Promise<R>) {
    const { store, tenantId, access } = context, enterpriseId = current.enterpriseId;
    await read(() => logistics.memberIn(context, enterpriseId, access.userId, family === "plans" ? "commission" : "waybill", family));
    let input: LogisticsAnchor;
    if (relation.commissionId) {
      const currentCommission = await read(() => store.transportPlans.get("commission", relation.commissionId!));
      if (!currentCommission || currentCommission.id !== relation.commissionId || currentCommission.tenantId !== tenantId
        || !same(commissionRelation(currentCommission, enterpriseId) ?? null, relation)) return undefined;
      input = LogisticsAnchor.parse({ kind: "commission", id: currentCommission.id, revision: currentCommission.revision });
    } else {
      const order = await read(() => store.orders.get("order", relation.orderId));
      if (!order || order.id !== relation.orderId || order.tenantId !== tenantId || order.enterpriseId !== enterpriseId
        || relation.sellerId !== enterpriseId || order.kind !== "transport") return undefined;
      input = LogisticsAnchor.parse({ kind: "sale", id: order.id, revision: order.revision });
    }
    const facts = await read(() => logistics.anchorIn(context, current, input));
    if (facts.source.native !== context.native || facts.source.tenantId !== tenantId || facts.order.id !== relation.orderId
      || facts.order.enterpriseId !== relation.sellerId || (facts.commission?.id ?? null) !== relation.commissionId)
      return fail("denied", "本次合同事实不属于原对象或原Native");
    assertConnectionScope(historical, facts.scope);
    return input;
  }

  function resolveCommand(native: Native, original: CarrierOutboundContext, invocation: AutomationActionInvocation,
    purpose: "execute" | "read_original_result"): ReturnType<CarrierOutboundOriginalOptions<Native>["resolveIn"]> {
    if (original.message.kind !== "command") return Promise.resolve(undefined);
    const command = CarrierCommand.parse(original.message.value), target = Id.safeParse(command.object.id), revision = command.object.expectedRevision;
    const action = mappings.get(`${command.capability.id}:${command.capability.version}`);
    if (!action || !target.success || revision === null) return Promise.resolve(undefined);
    return resolve(native, original, invocation, purpose, async (context, current, historical, read) => {
      const { store, tenantId, principal } = context, id = target.data, enterpriseId = historical.enterpriseId;
      const family = action === "respond_commission" ? "plans" as const : "waybills" as const;
      const type = action === "respond_commission" ? "commission" : action === "load_waybill" ? "waybill" : "trip";
      const parsed = (action === "respond_commission" ? RespondCommission : action === "load_waybill" ? LoadWaybill : TripOccurrence).safeParse(command.payload);
      if (command.object.type !== type || command.source.system !== "multimodal-platform" || commandDigest(command) !== command.requestDigest
        || !historical.capabilities.some(cap => cap.kind === "command" && cap.operation === command.capability.id && cap.version === command.capability.version
          && cap.domain === (family === "plans" ? "contracts" : "execution"))) return fail("denied", "命令不是原固定运输能力及目标");
      if (!parsed.success || !same(parsed.data, command.payload) || parsed.data.operationId !== command.operationId || parsed.data.expectedRevision !== revision
        || action === "respond_commission" && ("signedBy" in parsed.data || "signedAt" in parsed.data)) return undefined;
      const fingerprint = action === "respond_commission"
        ? plansOperationFingerprint(principal, enterpriseId, "commissions:respond", action, id, parsed.data)
        // WaybillsWorkflow.change 的原预像含原execute权限/趟次目标；不能用交换报文摘要。
        : createHash("sha256").update(JSON.stringify([principal.tenantId, principal.subjectId, principal.audience, enterpriseId, "waybills:execute", action, id, parsed.data])).digest("hex");
      await read(() => logistics.memberIn(context, enterpriseId, principal.subjectId, type, family));
      let relation: Relation | undefined;
      if (family === "plans") {
        const previous = await read(() => store.transportPlans.version("commission", id, revision));
        if (previous?.tenantId === tenantId && previous.id === id && previous.revision === revision && previous.supplierEnterpriseId === enterpriseId)
          relation = commissionRelation(previous, enterpriseId);
      } else if (type === "waybill") {
        const previous = await read(() => store.waybills.version("waybill", id, revision));
        if (previous?.tenantId === tenantId && previous.id === id && previous.revision === revision && previous.operatorEnterpriseId === enterpriseId)
          relation = billRelation(previous, enterpriseId);
      } else {
        const previous = await read(() => store.waybills.version("trip", id, revision)), operation = await read(() => store.waybills.operation(command.operationId));
        if (!previous || previous.tenantId !== tenantId || previous.enterpriseId !== enterpriseId || previous.id !== id || previous.revision !== revision
          || operation.status !== "recorded") return undefined;
        const receipt = operation.receipt;
        if (receipt.tenantId !== tenantId || receipt.enterpriseId !== enterpriseId || receipt.operationId !== command.operationId
          || receipt.actorId !== principal.subjectId || receipt.action !== action || receipt.fingerprint !== fingerprint)
          return fail("operation_conflict", "原趟次操作号与原动作、输入或办理人不符");
        if (!receipt.records.length || receipt.records.length > 100 || !receipt.records.some(ref => ref.kind === "trip" && ref.id === id && ref.revision === revision + 1)) return undefined;
        for (const ref of receipt.records.filter(ref => ref.kind === "waybill")) {
          const bill = await read(() => store.waybills.version("waybill", ref.id, ref.revision));
          if (!bill || bill.id !== ref.id || bill.revision !== ref.revision || bill.tenantId !== tenantId || bill.tripId !== id || bill.operatorEnterpriseId !== enterpriseId) return undefined;
          const next = billRelation(bill, enterpriseId);
          if (!next || relation && !same(next, relation)) return undefined;
          relation = next;
        }
      }
      const anchor = relation && await anchorIn(context, current, historical, relation, family, read);
      return anchor ? { context, anchor, family, action, fingerprint } : undefined;
    });
  }
  const resolveCommandIn: CarrierOutboundOriginalOptions<Native>["resolveIn"] = (native, original, invocation) =>
    resolveCommand(native, original, invocation, "read_original_result");
  const resolveExecutionCommandIn: CarrierOutboundOriginalOptions<Native>["resolveIn"] = (native, original, invocation) =>
    resolveCommand(native, original, invocation, "execute");

  const resolveEventIn: CarrierOutboundEventOriginalOptions<Native>["resolveIn"] = (native, original, invocation) => {
    if (original.message.kind !== "event") return Promise.resolve(undefined);
    const message = CarrierOutboundEvent.parse(original.message.value);
    const family = planEvents.has(message.event.type) ? "plans" : billEvents.has(message.event.type) ? "waybills" : undefined;
    if (!family) return Promise.resolve(undefined);
    return resolve(native, original, invocation, "read_original_result", async (context, current, historical, read) => {
      const { store, tenantId, principal } = context, kind = family === "plans" ? "commission" : "waybill";
      const declared = historical.capabilities.find(item => item.kind === "event" && item.operation === message.event.type && item.version === message.event.version);
      if (!declared || message.fields.some(field => !declared.fields.includes(field)) || invocation.event?.id !== message.event.id
        || message.event.object.objectType !== kind || message.event.coreId !== "multimodal" || message.event.tenantId !== tenantId)
        return fail("denied", "原事件不属于本次运输对象或历史字段范围");
      await read(() => logistics.memberIn(context, historical.enterpriseId, principal.subjectId, kind, family));
      const rows = await read(() => readMultimodalPlatformFact<StoredAutomationEvent[]>(native, "integrations.carrier_logistics.outbound_original_resolvers.1", [tenantId, message.event.id]));
      if (rows.length > 1) return fail("state_conflict", "原运输事件重复");
      const row = rows[0];
      if (!row || row.state !== "recorded" || !Id.safeParse(row.receiptReference).success || !["business_transaction", "original_receipt"].includes(row.handoff)) return undefined;
      const event = CoreEventEnvelopeSchema.parse(parseAutomationJson(row.envelope)), { payload: _payload, ...head } = event, { payload: projected, ...sent } = message.event;
      if (row.tenantId !== tenantId || row.coreId !== "multimodal" || row.eventType !== event.type || row.eventVersion !== event.version || row.id !== event.id
        || event.id !== message.event.id || event.object.tenantId !== tenantId || event.object.coreId !== "multimodal" || row.fingerprint !== requestFingerprint(event)
        || !same(head, sent) || Object.keys(projected).some(field => !message.fields.includes(field) || !Object.hasOwn(event.payload, field) || projected[field] !== event.payload[field]))
        return fail("denied", "原事件或原获权投影与固定源不符");
      const id = Id.safeParse(event.object.objectId), revision = Number(event.object.revision);
      if (!id.success || !Number.isSafeInteger(revision) || revision < 1 || String(revision) !== event.object.revision) return undefined;
      let relation: Relation | undefined;
      if (family === "plans") {
        const saved = await read(() => store.transportPlans.version("commission", id.data, revision));
        if (saved?.tenantId === tenantId && saved.id === id.data && saved.revision === revision) relation = commissionRelation(saved, historical.enterpriseId);
      } else {
        const saved = await read(() => store.waybills.version("waybill", id.data, revision));
        if (saved?.tenantId === tenantId && saved.id === id.data && saved.revision === revision) relation = billRelation(saved, historical.enterpriseId);
      }
      const anchor = relation && await anchorIn(context, current, historical, relation, family, read);
      // 原事件读取器随后独立核源receiptReference。这里不将源操作/办理人换成本次出站号/当前人。
      return anchor ? { context, anchor } : undefined;
    });
  };
  /** 原结果生产者在execute和原号恢复都调用同一接口；按真实阶段交既有读者，不造业务收据。 */
  function bindReceiptReads(readers: { executeIn: ReceiptRead<Native>; recoverIn: ReceiptRead<Native> }): ReceiptRead<Native> {
    const { executeIn, recoverIn } = readers;
    if (typeof executeIn !== "function" || typeof recoverIn !== "function") return fail("state_conflict", "缺原执行或原号恢复的领域收据读取器");
    return async (native, original, invocation) => {
      const recovery = open.get(native), execution = executing.get(native), frame = recovery ?? execution;
      if (!frame || frame.key !== originalKey(invocation) || original.executionId !== invocation.executionId
        || original.actionKey !== invocation.actionKey || original.connection.tenantId !== invocation.actor.tenantId)
        return fail("denied", "领域收据须在本次原执行或原号恢复阶段读取");
      const pin = requestFingerprint({ original, invocation });
      frame.assert();
      const result = await (recovery ? recoverIn : executeIn).call(readers, native, original, invocation);
      frame.assert();
      if ((recovery ? open.get(native) : executing.get(native)) !== frame || pin !== requestFingerprint({ original, invocation }))
        return fail("denied", "领域收据读取离开本次原动作或Native");
      return result;
    };
  }
  return { withCurrentAuthority, resolveCommandIn, resolveExecutionCommandIn, resolveEventIn, bindReceiptReads };
}
