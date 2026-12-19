/** 分票通知只证明独立原收据及父子申请；读权由原票据参加者复核，投递仍参加原Native和handoff。 */
import { CoreEventEnvelopeSchema, type CoreEventEnvelope } from "@rental-os/core-contracts/events";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "./contracts";
import { Id, PlatformId } from "./enterprise-contracts";
import { CommunicationEvent, type CommunicationAudience } from "./communications/contracts";
import { communicationEnvelope } from "./communications/events";
import type { CommunicationContext, CommunicationSources, CommunicationStore } from "./communications/ports";
import type { MultimodalSqlTransaction } from "./postgres";
import { InvoiceRequestSchema, type InvoiceRequest } from "./invoices/contracts";
import type { InvoiceStore } from "./invoices/ports";
import { assertStoredInvoiceRequestSplit } from "./invoices/request-splits/integrity";
import type { StoredInvoiceRequestSplitReceipt } from "./invoices/request-splits/contracts";
import type { InvoiceRequestSplitOptions, InvoiceRequestSplitRepository } from "./invoices/request-splits/ports";
import type { InvoiceRequestSplitService } from "./invoices/request-splits/service";

export type InvoiceSplitCommunicationStore = InvoiceStore & CommunicationStore & { invoiceRequestSplits: InvoiceRequestSplitRepository };
export interface InvoiceSplitCommunicationBindings<Native extends MultimodalSqlTransaction = MultimodalSqlTransaction> {
  version: string;
  /** 原仓储登记返回同一Native，不能从HTTP或receipt构造句柄。 */
  nativeIn(store: InvoiceStore | CommunicationStore): Native;
  repository(native: Native, tenantId: string): InvoiceSplitCommunicationStore;
  /** 根绑定原分票服务的同Native全票族读取；不借原actor收据入口或复制票据授权。 */
  assertFamilyReadIn: InvoiceRequestSplitService["assertFamilyReadIn"];
}
const denied = (): never => { throw new MultimodalError("denied", "当前票据岗位或本人合同费用关系不能读取该分票通知"); };
const conflict = (message: string): never => { throw new MultimodalError("state_conflict", message); };
const same = (left: unknown, right: unknown) => requestFingerprint(left) === requestFingerprint(right);

/** 只绑定根已创建的原服务；保留其this／Native／全票族复权，不建立第二服务或授权。 */
export function createInvoiceSplitFamilyReadPort(service: Pick<InvoiceRequestSplitService, "assertFamilyReadIn">):
  Pick<InvoiceSplitCommunicationBindings, "assertFamilyReadIn"> {
  if (typeof service?.assertFamilyReadIn !== "function") return conflict("原分票全票族读服务尚未接入");
  return { assertFamilyReadIn: service.assertFamilyReadIn.bind(service) };
}

/** 只输出原号、父申请及准确替代修订；不输出金额、完整申请、原指纹或开具／支付成功。 */
export function invoiceSplitCommunicationEvent(input: StoredInvoiceRequestSplitReceipt): CommunicationEvent {
  const receipt = assertStoredInvoiceRequestSplit(input);
  return CommunicationEvent.parse({ tenantId: receipt.tenantId, enterpriseId: receipt.enterpriseId, operationId: receipt.operationId,
    requesterUserId: null, type: "invoice_request_split", record: { kind: "invoice_request_split", id: receipt.parentRequestId,
      revision: receipt.parent.revision, state: "recorded" }, evidence: "原申请已分票；子申请已审核，尚待各自真实开具", occurredAt: receipt.recordedAt });
}
function storeIn<Native extends MultimodalSqlTransaction>(input: InvoiceSplitCommunicationBindings<Native>, native: Native, tenantId: string) {
  PlatformId.parse(tenantId);
  if (!native || "$transaction" in native || typeof native.$queryRaw !== "function" || typeof native.$executeRaw !== "function")
    throw new MultimodalError("denied", "分票消息只接受原SQL Native，不接受根客户端或新事务");
  const store = input.repository(native, tenantId);
  if (!store?.invoiceRequestSplits || store.invoiceRequestSplits.native !== native || store.invoiceRequestSplits.tenantId !== tenantId
    || typeof store.invoices?.request !== "function" || typeof store.members !== "function" || typeof store.directory?.party !== "function"
    || typeof store.directory.customerMembers !== "function" || input.nativeIn(store) !== native) return conflict("分票消息的同Native原仓储未接齐");
  return store;
}
async function recordedIn(store: InvoiceSplitCommunicationStore, tenantId: string, operationId: string) {
  Id.parse(operationId);
  const original = await store.invoiceRequestSplits.operation(operationId);
  if (original.status !== "recorded") return conflict("分票通知缺少该原号的完整独立收据，不能由当前申请状态补认");
  const receipt = assertStoredInvoiceRequestSplit(original.receipt);
  if (receipt.tenantId !== tenantId || receipt.operationId !== operationId) return conflict("分票原收据与租户或操作号不符");
  const links = await store.invoiceRequestSplits.links(receipt.enterpriseId, operationId);
  if (links.length !== receipt.children.length || links.some((link, index) => link.parentRequestId !== receipt.parentRequestId
    || link.childRequestId !== receipt.children[index].id || link.ordinal !== index + 1)) return conflict("分票通知缺少完整原父子关联");
  return receipt;
}
async function currentFamily(store: InvoiceSplitCommunicationStore, receipt: StoredInvoiceRequestSplitReceipt) {
  const current: InvoiceRequest[] = [];
  for (const historical of [receipt.parent, ...receipt.children]) {
    const raw = await store.invoices.request(receipt.enterpriseId, historical.id);
    if (!raw) return conflict("分票通知的当前父子申请未接齐");
    const value = InvoiceRequestSchema.parse(raw);
    if (value.id !== historical.id || value.tenantId !== receipt.tenantId || value.enterpriseId !== receipt.enterpriseId
      || value.revision < historical.revision) return conflict("分票通知的当前申请身份不符或修订倒退");
    current.push(value);
  }
  return current;
}
async function eventIn<Native extends MultimodalSqlTransaction>(input: InvoiceSplitCommunicationBindings<Native>, native: Native, raw: CoreEventEnvelope) {
  const event = CoreEventEnvelopeSchema.parse(raw);
  if (event.coreId !== "multimodal" || event.object.coreId !== "multimodal" || event.object.tenantId !== event.tenantId
    || event.object.objectType !== "invoice-request-split" || event.type !== "invoice.request.split" || event.version !== 1)
    return conflict("未登记的原申请分票消息");
  const store = storeIn(input, native, event.tenantId), receipt = await recordedIn(store, event.tenantId, Id.parse(event.payload.operationId));
  if (!same(communicationEnvelope(invoiceSplitCommunicationEvent(receipt), input.version), event))
    return conflict("分票信封与独立原号、准确父子版本或历史时间不符");
  return { event, store, receipt };
}
async function customerMembers(store: InvoiceSplitCommunicationStore, receipt: StoredInvoiceRequestSplitReceipt, current: readonly InvoiceRequest[]) {
  const customerId = receipt.original.counterpartyId;
  if (!customerId || current.some(request => request.counterpartyId !== customerId)) return [];
  const party = await store.directory.party(receipt.enterpriseId, customerId);
  if (!party || party.tenantId !== receipt.tenantId || party.enterpriseId !== receipt.enterpriseId || party.id !== customerId
    || party.kind !== "customer" || party.state === "deleted") return [];
  const members = await store.directory.customerMembers(receipt.enterpriseId, customerId);
  if (members.some(member => member.enterpriseId !== receipt.enterpriseId || member.partyId !== customerId))
    return conflict("分票消息的当前客户成员范围不符");
  return members.filter(member => member.active);
}
async function readInvoiceSplitCommunicationIn<Native extends MultimodalSqlTransaction>(input: InvoiceSplitCommunicationBindings<Native>, context: CommunicationContext, event: CoreEventEnvelope) {
    if (!context.access.communicationPermissions.includes("messages:read") || context.principal.tenantId !== context.access.tenantId
      || context.principal.subjectId !== context.access.userId || !["operator", "client"].includes(context.principal.audience)) return denied();
    const contextStore = context.store, native = input.nativeIn(contextStore), original = await eventIn(input, native, event);
    if (context.access.tenantId !== original.receipt.tenantId) return denied();
    const fingerprint = requestFingerprint({ principal: context.principal, access: context.access }), access = context.access, principal = context.principal;
    const customerId = principal.audience === "client" ? original.receipt.original.counterpartyId ?? undefined : undefined;
    if (principal.audience === "client" && !customerId) return denied();
    await input.assertFamilyReadIn(principal, original.store, access, original.receipt, customerId);
    const latest = await eventIn(input, native, event);
    if (context.store !== contextStore || context.access !== access || context.principal !== principal || input.nativeIn(context.store) !== native
      || requestFingerprint({ principal, access }) !== fingerprint || !same(latest.receipt, original.receipt)) return denied();
    // 原消息读取可能在复权期间被撤销；释放前仍调用原票据参加者，不把首次通过当永久读权。
    await input.assertFamilyReadIn(principal, latest.store, access, latest.receipt, customerId);
    if (context.store !== contextStore || context.access !== access || context.principal !== principal || input.nativeIn(context.store) !== native
      || requestFingerprint({ principal, access }) !== fingerprint) return denied();
    return latest.receipt;
}
export function createInvoiceSplitCommunicationSource<Native extends MultimodalSqlTransaction>(input: InvoiceSplitCommunicationBindings<Native>) {
  if (typeof input.assertFamilyReadIn !== "function") return conflict("原分票全票族读参加者尚未接入");
  return (context: CommunicationContext, event: CoreEventEnvelope): Promise<void> =>
    readInvoiceSplitCommunicationIn(input, context, event).then(() => undefined);
}
/** 客户定位只从已核原分票收据派生；不输出actor、指纹、账行或其他当前客户的事实。 */
export function createInvoiceSplitMessageSource<Native extends MultimodalSqlTransaction>(input: InvoiceSplitCommunicationBindings<Native>): NonNullable<CommunicationSources["messageSource"]> {
  if (typeof input.assertFamilyReadIn !== "function") return conflict("原分票全票族读参加者尚未接入");
  return async (context, event) => {
    if (context.principal.audience !== "client") return denied();
    const receipt = await readInvoiceSplitCommunicationIn(input, context, event), customerId = receipt.original.counterpartyId;
    if (!customerId) return denied();
    return { enterpriseId: receipt.enterpriseId,
      source: { kind: "invoice_request_split", id: receipt.parentRequestId, revision: receipt.parent.revision, customerId } };
  };
}
export function createInvoiceSplitEventSource<Native extends MultimodalSqlTransaction>(input: InvoiceSplitCommunicationBindings<Native>) {
  if (typeof input.assertFamilyReadIn !== "function") return conflict("原分票全票族读参加者尚未接入");
  return {
    async confirm(native: Native, event: CoreEventEnvelope, reference: string): Promise<void> {
      const original = await eventIn(input, native, event);
      if (reference !== original.receipt.operationId) return conflict("分票消息与原操作引用不符");
    },
    async recipients(native: Native, event: CoreEventEnvelope): Promise<Array<{ userId: string; audience: CommunicationAudience }>> {
      const original = await eventIn(input, native, event), current = await currentFamily(original.store, original.receipt);
      const candidates: Array<{ userId: string; audience: CommunicationAudience }> = [];
      for (const member of await original.store.members(original.receipt.enterpriseId))
        if (member.active && ["administrator", "finance"].includes(member.role)) candidates.push({ userId: member.userId, audience: "operator" });
      for (const member of await customerMembers(original.store, original.receipt, current)) candidates.push({ userId: member.userId, audience: "client" });
      // 这里只交当前关系候选；原handoff仍逐人解析主体、核本源票据读权和本人订阅后写唯一收件。
      return [...new Map(candidates.map(value => [JSON.stringify([value.userId, value.audience]), value])).values()];
    }
  };
}
/** 精确匹配原afterSplitIn；须在独立收据已保存后交原handoff，失败传播给原外层事务。 */
export function createInvoiceSplitAfterSplitIn<Native extends MultimodalSqlTransaction>(input: InvoiceSplitCommunicationBindings<Native> & {
  stageIn(native: Native, event: CoreEventEnvelope, receiptReference: string): Promise<void>;
}): InvoiceRequestSplitOptions["afterSplitIn"] {
  if (typeof input.stageIn !== "function" || typeof input.assertFamilyReadIn !== "function") return conflict("原分票消息handoff或全票族读参加者尚未接入");
  return async (context, rawReceipt) => {
    const contextStore = context.store, receipt = assertStoredInvoiceRequestSplit(rawReceipt), native = input.nativeIn(contextStore), store = storeIn(input, native, receipt.tenantId);
    if (!context.write || context.principal.audience !== "operator" || context.principal.tenantId !== receipt.tenantId
      || context.principal.subjectId !== receipt.actorId || context.access.tenantId !== receipt.tenantId || context.access.userId !== receipt.actorId
      || context.enterprise.id !== receipt.enterpriseId || context.access.supervisionRead || context.access.operationsRead
      || !(["invoices:read", "invoices:prepare", "invoices:review"] as const).every(permission => context.access.invoicePermissions?.includes(permission))) return denied();
    const original = await recordedIn(store, receipt.tenantId, receipt.operationId), current = await currentFamily(store, original);
    if (context.store !== contextStore || input.nativeIn(contextStore) !== native || !same(original, receipt)
      || !same(current, [receipt.parent, ...receipt.children])) return conflict("分票通知不对应本次实际保存的整体原结果");
    await input.stageIn(native, communicationEnvelope(invoiceSplitCommunicationEvent(original), input.version), receipt.operationId);
  };
}
