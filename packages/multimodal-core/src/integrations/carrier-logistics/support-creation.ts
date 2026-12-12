/** 原MM20业务工单创建依据，只供关闭参加者内部消费；不关闭工单、不另定Webhook材料格式。
 * 当前办理人独立复权，原创建人/企业/受众不替换；指纹只核原持久索引，不重建未保存的创建预像。 */
import { z } from "zod";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { Id, PlatformId } from "../../enterprise-contracts";
import { CommunicationReceipt, SupportCase } from "../../communications/contracts";
import type { CommunicationContext, StoredCommunicationReceipt } from "../../communications/ports";
import type { MultimodalCommunicationService } from "../../communications/service";
import type { CarrierSourceNative } from "../carrier-sources/ports";
import { originalReceiptIndexIn } from "../carrier-outbound-results/receipts";
import { fail } from "../carriers/rules";

export const CarrierSupportCreationReference = z.object({ supportId: Id, operationId: Id }).strict();
export type CarrierSupportCreationReference = z.infer<typeof CarrierSupportCreationReference>;
export type CarrierSupportCreationEvidence =
  | { availability: "available"; current: SupportCase; initial: SupportCase; receipt: StoredCommunicationReceipt }
  | { availability: "pending_authority"; reason: "support_source_missing" | "business_source_missing" | "initial_version_missing"
    | "initial_version_inconsistent" | "creation_operation_missing" | "creation_receipt_inconsistent" | "creation_index_missing" }
  | { availability: "unavailable"; reason: "support_not_found" };
const Receipt = CommunicationReceipt.extend({ actorId: PlatformId, fingerprint: z.string().regex(/^[a-f0-9]{64}$/) }).strict();
const snapshot = (value: unknown) => requestFingerprint(JSON.parse(JSON.stringify(value ?? null)));
const pending = (reason: Extract<CarrierSupportCreationEvidence, { availability: "pending_authority" }>["reason"]): CarrierSupportCreationEvidence => ({ availability: "pending_authority", reason });

export function createCarrierSupportCreationReader<Native extends CarrierSourceNative>(options: {
  /** 原已组合business来源的MM20实例；不能以空assertSupport或其他领域写实例替代。 */
  communication: Pick<MultimodalCommunicationService, "assertSupport" | "sources">;
  /** 宿主从原仓储登记取同一Native；不新建事务或把服务owner转为人工主体。 */
  nativeIn(context: CommunicationContext): Native;
}) {
  const communication = options.communication, sources = communication.sources, business = sources.business;
  const assertMethod = communication.assertSupport, assertSupport = assertMethod.bind(communication), nativeIn = options.nativeIn;
  return { async readIn(native: Native, context: CommunicationContext, input: unknown): Promise<CarrierSupportCreationEvidence> {
    if (!native || "$transaction" in native || typeof native.$queryRaw !== "function" || typeof native.$executeRaw !== "function")
      return fail("denied", "原工单依据只参加同一Native事务");
    const reference = CarrierSupportCreationReference.parse(input), store = context.store, repository = store.communications;
    const principal = context.principal, access = context.access, query = native.$queryRaw, execute = native.$executeRaw;
    const fixed = snapshot({ principal, access, input });
    const observed: Array<{ value: unknown; fingerprint: string }> = [];
    const observe = <T>(value: T): T => { observed.push({ value, fingerprint: snapshot(value) }); return value; };
    const assert = () => {
      if (!native || "$transaction" in native || nativeIn(context) !== native || native.$queryRaw !== query || native.$executeRaw !== execute
        || typeof query !== "function" || typeof execute !== "function" || context.store !== store || store.communications !== repository
        || context.principal !== principal || context.access !== access || principal.tenantId !== access.tenantId || principal.subjectId !== access.userId
        || !["operator", "client"].includes(principal.audience) || access.supervisionRead || !access.communicationPermissions.includes("support:read")
        || communication.assertSupport !== assertMethod || communication.sources !== sources || sources.business !== business || options.nativeIn !== nativeIn
        || snapshot({ principal: context.principal, access: context.access, input }) !== fixed)
        return fail("denied", "原工单依据须当前人工主体、原权限/仓储及同一Native");
      if (observed.some(value => snapshot(value.value) !== value.fingerprint)) return fail("revision_conflict", "原工单或创建依据在同一读取中变化");
    };
    const read = async <T>(work: () => PromiseLike<T>): Promise<T> => { assert(); const value = await work(); assert(); return value; };
    assert();
    const raw = observe(await read(() => repository.support(reference.supportId)));
    if (!raw) return { availability: "unavailable", reason: "support_not_found" };
    const current = observe(SupportCase.parse(raw));
    if (current.id !== reference.supportId || current.tenantId !== access.tenantId) return fail("denied", "原工单不属于当前租户或所查原号");
    await read(() => assertSupport(context, current));
    if (!current.source || !current.enterpriseId) return pending("support_source_missing");
    if (!business) return pending("business_source_missing");
    // 原MM20普通职员的工单读权不等于合同/委托读权；关闭依据再交同一原business来源复核。
    const authorize = async () => {
      await read(() => assertSupport(context, current));
      await read(() => business(context, current.enterpriseId!, current.customerId, current.source!));
    };
    await authorize();
    const first = observe(await read(() => repository.supportVersion(current.id, 1)));
    if (!first) return pending("initial_version_missing");
    const initial = observe(SupportCase.parse(first));
    if (initial.id !== current.id || initial.revision !== 1 || initial.tenantId !== current.tenantId || !initial.enterpriseId || !initial.source
      || initial.governance || current.governance || initial.state !== "open" || initial.assignedUserId !== null || initial.dueAt !== null || initial.resolution !== null
      || initial.pendingAssignment || initial.suggestionDecision !== "pending" || initial.decisionEvidence !== null
      || initial.updatedBy !== initial.requesterUserId || initial.updatedAt !== initial.createdAt || initial.createdAt !== current.createdAt
      || initial.requesterUserId !== current.requesterUserId || initial.requesterAudience !== current.requesterAudience
      || initial.customerId !== current.customerId || snapshot(initial.source) !== snapshot(current.source)
      || initial.title !== current.title || initial.description !== current.description || initial.category !== current.category || initial.severity !== current.severity)
      return pending("initial_version_inconsistent");
    const operation = observe(await read(() => repository.operation(reference.operationId)));
    if (operation.status !== "recorded") return pending("creation_operation_missing");
    const decoded = Receipt.safeParse(operation.receipt);
    if (!decoded.success) return pending("creation_receipt_inconsistent");
    const receipt = observe(decoded.data);
    if (receipt.operationId !== reference.operationId || receipt.tenantId !== initial.tenantId || receipt.enterpriseId !== initial.enterpriseId
      || receipt.actorId !== initial.requesterUserId || receipt.communications.actorAudience !== initial.requesterAudience
      || receipt.communications.kind !== "support" || receipt.communications.id !== initial.id || receipt.communications.revision !== 1
      || receipt.communications.action !== "create" || receipt.communications.targets.length)
      return pending("creation_receipt_inconsistent");
    const index = observe(await read(() => originalReceiptIndexIn(native, access.tenantId, reference.operationId)));
    if (!index) return pending("creation_index_missing");
    const metadata = { tenantId: receipt.tenantId, operationId: receipt.operationId, enterpriseId: receipt.enterpriseId,
      actorId: receipt.actorId, fingerprint: receipt.fingerprint };
    if (snapshot(index) !== snapshot(metadata)) return pending("creation_receipt_inconsistent");
    const originalProof = snapshot({ raw, first, operation, index });
    const latest = await read(() => repository.support(current.id)), latestFirst = await read(() => repository.supportVersion(current.id, 1));
    const latestOperation = await read(() => repository.operation(reference.operationId));
    const latestIndex = await read(() => originalReceiptIndexIn(native, access.tenantId, reference.operationId));
    if (snapshot({ raw: latest, first: latestFirst, operation: latestOperation, index: latestIndex }) !== originalProof)
      return fail("revision_conflict", "原工单版本或创建收据在释放前变化");
    // 末次异步索引回读也可能遇到撤权，当前权限须在它之后复核，不能沿用较早的放行。
    await authorize();
    assert();
    // 原企业保留在创建收据中；MM20确实接手后的当前责任企业可不同，不能改原收据迁就当前办理人。
    return { availability: "available", current, initial, receipt };
  } };
}
