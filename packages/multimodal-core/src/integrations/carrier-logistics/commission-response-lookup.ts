/** 按明确的委托历史修订定位唯一应答原号，再交原读取器核完整依据；不猜号、重办应答或定义关闭材料。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { getRequestIdentity } from "@rental-os/platform-server/request-identity";
import { multimodalNative } from "../../postgres";
import { CommissionSchema, PlanRecordSchema, type Commission } from "../../transport-plans/contracts";
import { TransportRevision } from "../../transport-resources/contracts";
import type { CarrierSourceNative } from "../carrier-sources/ports";
import type { CarrierWebhookOperatorContext } from "../carrier-webhook-management/ports";
import { fail } from "../carriers/rules";
import { CarrierCommissionResponseReference, createCarrierCommissionResponseReader,
  type CarrierCommissionResponseEvidence, type CarrierCommissionResponseOptions } from "./commission-response";
import { multimodalSql as mmSql } from "../../postgres-sql";


export const CarrierCommissionResponseLookup = CarrierCommissionResponseReference.omit({ operationId: true })
  .extend({ revision: TransportRevision.min(2) }).strict();
export type CarrierCommissionResponseLookup = typeof CarrierCommissionResponseLookup._type;
export type CarrierCommissionResponseLookupEvidence =
  | Exclude<CarrierCommissionResponseEvidence, { availability: "available" }>
  | (Extract<CarrierCommissionResponseEvidence, { availability: "available" }> & { responseOperationId: string })
  | { availability: "pending_authority"; reason: "response_operation_ambiguous" };
const snapshot = (value: unknown) => requestFingerprint(JSON.parse(JSON.stringify(value ?? null)));

export function createCarrierCommissionResponseLookup<Native extends CarrierSourceNative>(options: CarrierCommissionResponseOptions<Native>) {
  const principals = options.principals, currentMethod = principals.current, lockMethod = principals.lock;
  const principalIn = currentMethod.bind(principals), lock = lockMethod.bind(principals), contextIn = options.contextIn;
  const plans = options.plans, assertPlanMethod = plans.assertReadIn, assertPlan = assertPlanMethod.bind(plans);
  const communication = options.communication, assertEventMethod = communication.assertEvent;
  const originals = createCarrierCommissionResponseReader(options);
  return { async readIn(native: Native, input: unknown): Promise<CarrierCommissionResponseLookupEvidence> {
    if (!native || "$transaction" in native || typeof native.$queryRaw !== "function" || typeof native.$executeRaw !== "function")
      return fail("denied", "原委托应答号定位只参加同一Native事务");
    const reference = CarrierCommissionResponseLookup.parse(input), principal = principalIn();
    const frame = () => ({ input, reference, principal: principalIn(), identity: getRequestIdentity() }), fixed = snapshot(frame());
    if (principal.audience !== "operator" || (getRequestIdentity()?.kind ?? "human") !== "human")
      return fail("denied", "原委托应答号定位只接受当前人类operator");
    const query = native.$queryRaw, execute = native.$executeRaw;
    const observed: Array<{ value: unknown; fingerprint: string }> = [];
    const observe = <T>(value: T): T => { observed.push({ value, fingerprint: snapshot(value) }); return value; };
    let assertContext = () => {};
    const assert = () => {
      if ("$transaction" in native || native.$queryRaw !== query || native.$executeRaw !== execute || snapshot(frame()) !== fixed
        || options.principals !== principals || principals.current !== currentMethod || principals.lock !== lockMethod
        || options.contextIn !== contextIn || options.plans !== plans || plans.assertReadIn !== assertPlanMethod
        || options.communication !== communication || communication.assertEvent !== assertEventMethod)
        return fail("denied", "原委托应答号定位的主体、输入、来源或Native变化");
      if (observed.some(value => snapshot(value.value) !== value.fingerprint))
        return fail("revision_conflict", "原委托或应答定位依据在读取中变化");
      assertContext();
    };
    const read = async <T>(work: () => PromiseLike<T>): Promise<T> => { assert(); const value = await work(); assert(); return value; };
    const human = await read(() => lock(native, principal, principal.tenantId)), revalidate = human.revalidate;
    let firstContext: CarrierWebhookOperatorContext<Native> | undefined, accessProof: string | undefined;
    let current: Commission | undefined, historical: Commission | undefined, side: "owner" | "supplier" | undefined;
    const authorize = async (): Promise<"available" | "response_version_missing" | "response_version_inconsistent"> => {
      if (human.revalidate !== revalidate) return fail("denied", "原人类复权来源变化");
      const user = observe(await read(() => revalidate.call(human)));
      if (user.id !== principal.subjectId || user.tenantId !== principal.tenantId || user.isSaasAdmin)
        return fail("denied", "当前应答定位人类主体不符");
      const context = await read(() => contextIn(native, principal)), store = context.store, access = context.access;
      const binding = snapshot({ principal: context.principal, access }), repository = store.transportPlans;
      const get = repository.get, version = repository.version, operation = repository.operation, orders = store.orders, directory = store.directory;
      if (firstContext && firstContext.store !== store || accessProof !== undefined && accessProof !== binding)
        return fail("denied", "原应答定位不能更换仓储或当前读取范围");
      firstContext ??= context; accessProof = binding;
      const bound = () => {
        if (context.native !== native || !Object.is(multimodalNative(store), native) || context.store !== store
          || context.tenantId !== principal.tenantId || snapshot(context.principal) !== snapshot(principal) || context.access !== access
          || access.tenantId !== principal.tenantId || access.userId !== principal.subjectId || access.supervisionRead
          || !access.carrierPermissions.includes("carrier-integrations:read") || !access.planPermissions.includes("plans:read")
          || !access.communicationPermissions.includes("messages:read") || snapshot({ principal: context.principal, access: context.access }) !== binding
          || store.transportPlans !== repository || repository.get !== get || repository.version !== version || repository.operation !== operation
          || store.orders !== orders || store.directory !== directory || human.revalidate !== revalidate)
          return fail("denied", "原应答定位须保持当前人工权限、仓储及同一Native");
      };
      assertContext = bound; bound();
      const raw = observe(await read(() => repository.get("commission", reference.commissionId)));
      if (!raw) return fail("not_found", "原委托不存在或不可读");
      const value = observe(CommissionSchema.parse(raw));
      if (value.id !== reference.commissionId || value.tenantId !== principal.tenantId || value.orderId !== reference.contractId || !value.issuedAt)
        return fail("denied", "原委托不属于本合同及当前租户");
      const selected = value.enterpriseId === reference.enterpriseId ? "owner" : "supplier";
      if (side !== undefined && side !== selected) return fail("denied", "所选企业的原委托读取方变化");
      side = selected;
      await read(() => assertPlan(context, PlanRecordSchema.parse({ kind: "commission", value }), reference.enterpriseId, selected));
      if (current && snapshot(current) !== snapshot(value)) return fail("revision_conflict", "当前原委托在定位中变化");
      current = value;
      const saved = observe(await read(() => repository.version("commission", reference.commissionId, reference.revision)));
      if (!saved) return "response_version_missing";
      const checked = CommissionSchema.safeParse(saved);
      if (!checked.success) return "response_version_inconsistent";
      const original = observe(checked.data);
      if (original.id !== reference.commissionId || original.revision !== reference.revision || original.tenantId !== principal.tenantId
        || original.orderId !== reference.contractId) return fail("denied", "原应答定位的历史委托范围不符");
      await read(() => assertPlan(context, PlanRecordSchema.parse({ kind: "commission", value: original }), reference.enterpriseId, selected));
      if (historical && snapshot(historical) !== snapshot(original)) return fail("revision_conflict", "原委托历史修订在定位中变化");
      historical = original; return "available";
    };
    const initial = await authorize();
    if (initial !== "available") return { availability: "pending_authority", reason: initial };
    // 原应答生产者的收据只有一个commission。所选企业不筛actor企业；双方读取仍核自己的当前及历史权限。
    const candidatesIn = () => native.$queryRaw<Array<{ operationId: string }>>(mmSql`
      SELECT operation_id AS "operationId" FROM "multimodal_operations"
      WHERE tenant_id=${principal.tenantId}
        AND COALESCE((plans_result #>> '{action}'), jsonb_typeof((plans_result #> '{action}')))=${"respond_commission"}
        AND COALESCE((plans_result #>> '{records,0,kind}'), jsonb_typeof((plans_result #> '{records,0,kind}')))=${"commission"}
        AND COALESCE((plans_result #>> '{records,0,id}'), jsonb_typeof((plans_result #> '{records,0,id}')))=${reference.commissionId}
        AND COALESCE((plans_result #>> '{records,0,revision}'), jsonb_typeof((plans_result #> '{records,0,revision}')))=${String(reference.revision)}
      ORDER BY operation_id LIMIT 2`);
    const candidates = observe(await read(candidatesIn));
    if (candidates.length > 2 || new Set(candidates.map(value => value.operationId)).size !== candidates.length)
      return fail("state_conflict", "原委托应答引用重复或超过定位上限");
    if (await authorize() !== "available" || snapshot(await read(candidatesIn)) !== snapshot(candidates))
      return fail("revision_conflict", "原委托或应答原号在定位中变化");
    if (await authorize() !== "available") return fail("revision_conflict", "原委托历史修订在定位后变化");
    if (!candidates.length) return { availability: "pending_authority", reason: "response_operation_missing" };
    if (candidates.length !== 1) return { availability: "pending_authority", reason: "response_operation_ambiguous" };
    const located = CarrierCommissionResponseReference.safeParse({ enterpriseId: reference.enterpriseId, contractId: reference.contractId,
      commissionId: reference.commissionId, operationId: candidates[0].operationId });
    if (!located.success) return { availability: "pending_authority", reason: "response_receipt_inconsistent" };
    // 旧行不JOIN过滤统一索引；坏索引、错误动作、指纹和源事件继续由冻结读取器真实拒绝。
    const evidence = observe(await read(() => originals.readIn(native, located.data)));
    if (snapshot(await read(candidatesIn)) !== snapshot(candidates) || await authorize() !== "available")
      return fail("revision_conflict", "原应答定位引用在返回前变化");
    assert();
    if (evidence.availability !== "available") return evidence;
    if (evidence.historical.revision !== reference.revision || snapshot(evidence.historical) !== snapshot(historical)
      || snapshot(evidence.current) !== snapshot(current) || evidence.receipt.operationId !== located.data.operationId)
      return fail("revision_conflict", "原应答依据不属于指定历史修订或唯一原号");
    return { ...evidence, responseOperationId: located.data.operationId };
  } };
}
