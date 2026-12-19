/** 同Native回读原已提交命令及完整历史结果；不执行业务、解释远端ACK或把事件源收据改成出站收据。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { serviceClock } from "@rental-os/platform-server/service-identities";
import type { AutomationActionInvocation } from "@rental-os/core-contracts/automation";
import type { AutomationTransaction } from "@rental-os/platform-server/automation";
import { multimodalNative } from "../../postgres";
import type { MultimodalRepository } from "../../service";
import { CarrierBusinessOutcome, CarrierCommand, CarrierConnection } from "../carriers/contracts";
import type { CarrierOutboundContext } from "../carriers/outbound";
import type { CarrierManagementContext } from "../carriers/ports";
import { commandDigest, fail } from "../carriers/rules";
import type { CarrierSourceNative } from "../carrier-sources/ports";
import { assertConnectionScope } from "../carrier-sources/objects";
import type { LogisticsAuthority } from "../carrier-logistics/authority";
import { LogisticsAnchor, LogisticsOriginalQuery } from "../carrier-logistics/contracts";
import { exchangeRecordAllowed, transportFamily } from "../carrier-logistics/record-access";
import { originalRecordIn, type SourceRecord } from "../carrier-logistics/records";
import { assertLogisticsFields } from "../carrier-logistics/queries";
import { OutboundDomainReceipt, OutboundDomainResult } from "./contracts";
import type { OutboundResultOptions } from "./ports";
import { originalReceiptIndexIn } from "./receipts";

export interface CarrierOutboundOriginalBasis<Native> {
  context: CarrierManagementContext<Native>;
  anchor: LogisticsAnchor;
  family: SourceRecord["family"];
  /** 原领域按同一主体、权限、动作、目标和规范化输入核定，不是requestDigest。 */
  action: string;
  fingerprint: string;
}
export interface CarrierOutboundOriginalOptions<Native extends CarrierSourceNative & AutomationTransaction> {
  authority: LogisticsAuthority<Native>;
  /** 宿主原当前身份与领域请求解析；不得合成principal/access或从当前结果猜原输入。 */
  resolveIn(native: Native, original: CarrierOutboundContext, invocation: AutomationActionInvocation): Promise<CarrierOutboundOriginalBasis<Native> | undefined>;
}

/** 只供domain.readOriginalIn；真实domain.applyResultIn、loadIn及作业围栏仍由原宿主提供。 */
export function createCarrierOutboundDomainReader<Native extends CarrierSourceNative & AutomationTransaction>(
  options: CarrierOutboundOriginalOptions<Native>
): OutboundResultOptions<Native>["domain"]["readOriginalIn"] {
  const authority = options.authority, resolveIn = options.resolveIn;
  const recordLimit = CarrierBusinessOutcome.innerType().shape.records._def.maxLength?.value;
  if (recordLimit === undefined) return fail("state_conflict", "原业务结果缺少有界对象门槛");
  return async (native, original, invocation) => {
    const invocationHash = requestFingerprint({ original, invocation });
    const assertInvocation = () => {
      if (!native || "$transaction" in native || requestFingerprint({ original, invocation }) !== invocationHash)
        return fail("denied", "原出站调用或Native在读取期间变化");
    };
    assertInvocation();
    // Webhook源事件的业务号/主体不天然等于本次出站号，不能复用命令收据规则改号。
    if (original.message.kind !== "command") return undefined;
    const command = CarrierCommand.parse(original.message.value), connection = CarrierConnection.parse(original.connection);
    if (original.executionId !== invocation.executionId || original.actionKey !== invocation.actionKey
      || connection.tenantId !== invocation.actor.tenantId || command.connection.id !== connection.id
      || command.connection.version !== connection.revision || command.mappingVersion !== connection.mappingVersion
      || commandDigest(command) !== command.requestDigest || command.source.system !== "multimodal-platform")
      return fail("denied", "原出站请求、连接或调用绑定不符");
    const basis = await resolveIn(native, original, invocation);
    assertInvocation();
    if (!basis) return undefined;
    const context = basis.context, store = context.store, access = context.access, principal = context.principal;
    const anchor = LogisticsAnchor.parse(basis.anchor), family = LogisticsOriginalQuery.shape.family.parse(basis.family);
    const expectedFingerprint = OutboundDomainReceipt.shape.fingerprint.parse(basis.fingerprint), action = basis.action;
    const basisHash = requestFingerprint({ anchor: basis.anchor, family: basis.family, action: basis.action, fingerprint: basis.fingerprint });
    const identityHash = requestFingerprint({ principal, access });
    const assertBound = () => {
      assertInvocation();
      if (basis.context !== context || context.store !== store || context.access !== access || context.principal !== principal
        || context.native !== native || context.tenantId !== invocation.actor.tenantId
        || !Object.is(multimodalNative(store as MultimodalRepository), native) || access.tenantId !== context.tenantId
        || access.userId !== invocation.actor.userId || principal.subjectId !== access.userId
        || principal.tenantId !== context.tenantId || principal.audience !== "operator"
        || requestFingerprint({ principal, access }) !== identityHash
        || requestFingerprint({ anchor: basis.anchor, family: basis.family, action: basis.action, fingerprint: basis.fingerprint }) !== basisHash)
        return fail("denied", "原领域读取须保留同一仓储、主体及固定请求依据");
    };
    const read = async <T>(work: () => Promise<T>): Promise<T> => {
      assertBound(); const result = await work(); assertBound(); return result;
    };
    const current = await read(() => store.carriers.connection(connection.id));
    const historical = await read(() => store.carriers.version(connection.id, connection.revision));
    if (!current || !historical || current.tenantId !== context.tenantId || current.enterpriseId !== connection.enterpriseId
      || current.id !== connection.id || requestFingerprint(historical) !== requestFingerprint(connection))
      return fail("denied", "原领域结果缺少一致的当前及历史连接");
    const currentHash = requestFingerprint(current);
    for (const value of [historical, current]) assertLogisticsFields(value, "logistics.result.read", ["result"]);
    const kind = family === "waybills" ? "waybill" : ["handovers", "containers"].includes(family) ? "handover" : "plan";
    await read(() => authority.memberIn(context, connection.enterpriseId, access.userId, kind, family));
    const facts = await read(() => authority.anchorIn(context, current, anchor));
    assertConnectionScope(historical, facts.scope);
    const repository = family === "project_plans" ? facts.source.plans.projects : facts.source[family];
    type OriginalOperation = Awaited<ReturnType<typeof repository.operation>>;
    const operation = await read<OriginalOperation>(() => repository.operation(command.operationId));
    if (operation.status !== "recorded") return undefined;
    const receipt = operation.receipt, receiptHash = requestFingerprint(receipt);
    const sourceReceipt = OutboundDomainReceipt.parse({ tenantId: receipt.tenantId, enterpriseId: receipt.enterpriseId,
      operationId: receipt.operationId, actorId: receipt.actorId, fingerprint: receipt.fingerprint });
    if (sourceReceipt.tenantId !== context.tenantId || sourceReceipt.enterpriseId !== connection.enterpriseId
      || sourceReceipt.operationId !== command.operationId || sourceReceipt.actorId !== invocation.actor.userId
      || sourceReceipt.fingerprint !== expectedFingerprint || receipt.action !== action)
      return fail("operation_conflict", "原命令与领域动作、主体或原请求指纹不符");
    const index = await read(() => originalReceiptIndexIn(native, context.tenantId, command.operationId));
    if (!index || requestFingerprint(index) !== requestFingerprint(sourceReceipt)) return undefined;
    // 完整业务结果最多100对象；不能沿普通页面的获权过滤/明细分页裁剪原收据。
    if (!receipt.records.length || receipt.records.length > recordLimit) return undefined;
    const keys = receipt.records.map(ref => requestFingerprint([ref.kind, ref.id, ref.revision]));
    if (new Set(keys).size !== keys.length) return fail("state_conflict", "原领域收据含重复对象，不能核定完整结果");
    const targetId = command.object.id, targetRevision = command.object.expectedRevision;
    if (!targetId || !targetRevision) return undefined;
    const target = transportFamily(command.object.type, Boolean(facts.scope.projectId));
    const references: OutboundDomainResult["outcome"]["records"] = [], dates: string[] = [];
    let targetType: string | undefined;
    // 合同/委托是部分原命令的真实目标，但不会被复制到货物/运单收据中；核准确原版本即可引用。
    if (command.object.type === "order" && targetId === facts.order.id) {
      const version = await read(() => facts.source.orders.version("order", targetId, targetRevision));
      if (!version || version.id !== targetId || version.revision !== targetRevision || version.tenantId !== context.tenantId
        || version.enterpriseId !== facts.order.enterpriseId || version.customerId !== facts.order.customerId) return undefined;
      targetType = "order";
    } else if (command.object.type === "commission" && facts.commission?.id === targetId) {
      const version = await read(() => facts.source.plans.version("commission", targetId, targetRevision));
      if (!version || version.id !== targetId || version.revision !== targetRevision || version.tenantId !== context.tenantId
        || version.orderId !== facts.order.id || version.supplierEnterpriseId !== connection.enterpriseId) return undefined;
      targetType = "commission";
    } else if (!target || target.family !== family) return undefined;
    for (const ref of receipt.records) {
      const record = await read(() => originalRecordIn(facts.source, family, ref.kind, ref.id, ref.revision, facts));
      if (!record) return undefined;
      const value = record.record.value;
      // 新建计划的真实父版本来自原plan.orderRevision，不能用同合同的另一历史版本代替。
      if (command.object.type === "order" && family === "plans" && action === "save_plan"
        && (record.family !== "plans" || record.record.kind !== "plan" || record.record.value.orderRevision !== targetRevision)) return undefined;
      if (!("state" in value) || typeof value.state !== "string") return undefined;
      if (!await read(() => exchangeRecordAllowed(context, authority, facts, access.userId, record)))
        return fail("denied", "原收据包含当前合同或受托段未获权对象，不能释放部分成功");
      if ("state" in ref && ref.state !== value.state) return fail("state_conflict", "原收据状态与准确持久版本不符");
      if ([historical, current].some(value => value.historyFrom && Date.parse(record.record.value.updatedAt) < Date.parse(value.historyFrom)))
        return fail("denied", "原动作早于当前或历史连接的获权起点");
      const type = family === "project_plans" && ref.kind === "plan" ? "project_plan"
        : family === "plans" && ref.kind === "document" ? "plans.document" : ref.kind;
      references.push({ type, id: ref.id, revision: ref.revision, state: value.state }); dates.push(value.updatedAt);
      if (target?.family === family && ref.kind === target.kind && ref.id === targetId && ref.revision >= targetRevision) targetType = type;
    }
    if (!targetType) return undefined;
    const at = dates.sort().at(-1)!, now = await read(() => serviceClock(native));
    if (dates.some(value => !Number.isFinite(Date.parse(value)) || Date.parse(value) > now.getTime()))
      return fail("state_conflict", "原领域结果时间缺失或晚于原当前时间");
    await read(() => authority.anchorIn(context, current, anchor));
    await read(() => authority.memberIn(context, connection.enterpriseId, access.userId, kind, family));
    const refreshed = await read(() => store.carriers.connection(connection.id));
    const saved = await read<OriginalOperation>(() => repository.operation(command.operationId));
    if (!refreshed || requestFingerprint(refreshed) !== currentHash || requestFingerprint(current) !== currentHash
      || saved.status !== "recorded" || requestFingerprint(saved.receipt) !== receiptHash || requestFingerprint(receipt) !== receiptHash)
      return fail("revision_conflict", "原连接、请求或收据在结果释放前变化");
    // completed只确认这次原命令已提交；逐对象state保留草稿/取消/拒绝等原状态。
    return OutboundDomainResult.parse({ receipt: sourceReceipt, outcome: { state: "completed", originalOperationId: command.operationId,
      originalReference: { type: targetType, id: targetId }, records: references, acceptedAt: at, completedAt: at,
      code: null, fields: ["result"], next: "none" } });
  };
}
