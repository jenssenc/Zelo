/** 按原工单第1版定位唯一创建收据，再交原创建读取器核证据；不猜操作号或另定Webhook关闭材料。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { SupportCase } from "../../communications/contracts";
import type { CommunicationContext } from "../../communications/ports";
import type { CarrierSourceNative } from "../carrier-sources/ports";
import { fail } from "../carriers/rules";
import { CarrierSupportCreationReference, createCarrierSupportCreationReader, type CarrierSupportCreationEvidence } from "./support-creation";
import { multimodalSql as mmSql } from "../../postgres-sql";


export const CarrierSupportCreationLookup = CarrierSupportCreationReference.pick({ supportId: true });
export type CarrierSupportCreationLookupEvidence =
  | Exclude<CarrierSupportCreationEvidence, { availability: "available" }>
  | (Extract<CarrierSupportCreationEvidence, { availability: "available" }> & { creationOperationId: string })
  | { availability: "pending_authority"; reason: "creation_operation_ambiguous" };
const snapshot = (value: unknown) => requestFingerprint(JSON.parse(JSON.stringify(value ?? null)));

export function createCarrierSupportCreationLookup<Native extends CarrierSourceNative>(
  options: Parameters<typeof createCarrierSupportCreationReader<Native>>[0]
) {
  const communication = options.communication, sources = communication.sources, business = sources.business;
  const assertSupportMethod = communication.assertSupport, assertSupport = assertSupportMethod.bind(communication), nativeIn = options.nativeIn;
  const originals = createCarrierSupportCreationReader(options);
  return { async readIn(native: Native, context: CommunicationContext, input: unknown): Promise<CarrierSupportCreationLookupEvidence> {
    if (!native || "$transaction" in native || typeof native.$queryRaw !== "function" || typeof native.$executeRaw !== "function")
      return fail("denied", "原工单创建号定位只能参加同一Native事务");
    const reference = CarrierSupportCreationLookup.parse(input), store = context.store, repository = store.communications;
    const principal = context.principal, access = context.access, query = native.$queryRaw, execute = native.$executeRaw;
    const support = repository.support, version = repository.supportVersion, operation = repository.operation;
    const fixed = snapshot({ principal, access, input, reference });
    const observed: Array<{ value: unknown; fingerprint: string }> = [];
    const observe = <T>(value: T): T => { observed.push({ value, fingerprint: snapshot(value) }); return value; };
    const assert = () => {
      if ("$transaction" in native || nativeIn(context) !== native || native.$queryRaw !== query || native.$executeRaw !== execute
        || context.store !== store || store.communications !== repository || repository.support !== support || repository.supportVersion !== version
        || repository.operation !== operation || context.principal !== principal || context.access !== access
        || principal.tenantId !== access.tenantId || principal.subjectId !== access.userId || !["operator", "client"].includes(principal.audience)
        || access.supervisionRead || !access.communicationPermissions.includes("support:read") || options.communication !== communication
        || options.nativeIn !== nativeIn || communication.sources !== sources || sources.business !== business
        || communication.assertSupport !== assertSupportMethod || snapshot({ principal: context.principal, access: context.access, input, reference }) !== fixed)
        return fail("denied", "原工单创建号定位离开当前主体、权限或原仓储");
      if (observed.some(value => snapshot(value.value) !== value.fingerprint)) return fail("revision_conflict", "原工单或创建引用在定位中变化");
    };
    const read = async <T>(work: () => PromiseLike<T>): Promise<T> => { assert(); const value = await work(); assert(); return value; };
    assert();
    const raw = observe(await read(() => repository.support(reference.supportId)));
    if (!raw) return { availability: "unavailable", reason: "support_not_found" };
    const current = observe(SupportCase.parse(raw));
    if (current.id !== reference.supportId || current.tenantId !== access.tenantId) return fail("denied", "原工单不属于当前租户或所查原号");
    await read(() => assertSupport(context, current));
    if (!current.source || !current.enterpriseId) return { availability: "pending_authority", reason: "support_source_missing" };
    if (!business) return { availability: "pending_authority", reason: "business_source_missing" };
    const authorize = async () => {
      await read(() => assertSupport(context, current));
      await read(() => business(context, current.enterpriseId!, current.customerId, current.source!));
    };
    await authorize();
    // 只定位该工单第1版。旧行不JOIN过滤统一索引；索引损坏仍交原读取器拒绝。
    const candidatesIn = () => native.$queryRaw<Array<{ operationId: string }>>(mmSql`
      SELECT operation_id AS "operationId" FROM "multimodal_operations"
      WHERE tenant_id=${access.tenantId}
        AND COALESCE((communications_result #>> '{communications,kind}'), jsonb_typeof((communications_result #> '{communications,kind}')))=${"support"}
        AND COALESCE((communications_result #>> '{communications,id}'), jsonb_typeof((communications_result #> '{communications,id}')))=${reference.supportId}
        AND COALESCE((communications_result #>> '{communications,revision}'), jsonb_typeof((communications_result #> '{communications,revision}')))=${"1"}
      ORDER BY operation_id LIMIT 2`);
    const candidates = observe(await read(candidatesIn));
    if (candidates.length > 2 || new Set(candidates.map(value => value.operationId)).size !== candidates.length)
      return fail("state_conflict", "原工单创建引用重复或超过定位上限");
    await authorize();
    const latest = await read(() => repository.support(current.id)), latestCandidates = await read(candidatesIn);
    if (snapshot(latest) !== snapshot(raw) || snapshot(latestCandidates) !== snapshot(candidates))
      return fail("revision_conflict", "原工单或第1版创建号在定位中变化");
    await authorize();
    if (!candidates.length) return { availability: "pending_authority", reason: "creation_operation_missing" };
    if (candidates.length !== 1) return { availability: "pending_authority", reason: "creation_operation_ambiguous" };
    const creation = CarrierSupportCreationReference.safeParse({ supportId: current.id, operationId: candidates[0].operationId });
    if (!creation.success) return { availability: "pending_authority", reason: "creation_receipt_inconsistent" };
    // 原创建读取器是最后一次异步核验；当前授权、原初版、源actor/企业/受众及索引均由它复核。
    const evidence = await read(() => originals.readIn(native, context, creation.data));
    assert();
    if (evidence.availability !== "available") return evidence;
    if (snapshot(evidence.current) !== snapshot(current) || evidence.receipt.operationId !== creation.data.operationId)
      return fail("revision_conflict", "原工单当前版本或唯一创建号在返回前变化");
    return { ...evidence, creationOperationId: creation.data.operationId };
  } };
}
