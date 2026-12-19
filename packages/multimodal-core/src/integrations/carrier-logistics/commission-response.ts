/** 原平台委托应答依据，供历史差异参加者内部消费；不把接收ACK、当前状态或人工文字当原应答。
 * 当前人类独立复权，原操作/办理人/企业保留；不重办应答、定义MM20材料或授予服务身份新读权。 */
import { z } from "zod";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { getRequestIdentity } from "@rental-os/platform-server/request-identity";
import { Id } from "../../enterprise-contracts";
import { multimodalNative } from "../../postgres";
import { CommissionSchema, PlanRecordSchema, RespondCommission, type Commission } from "../../transport-plans/contracts";
import type { StoredPlansReceipt } from "../../transport-plans/ports";
import type { MultimodalTransportPlansService } from "../../transport-plans/service";
import { fail } from "../carriers/rules";
import type { CarrierSourceNative } from "../carrier-sources/ports";
import type { CarrierWebhookManagementOptions, CarrierWebhookOperatorContext } from "../carrier-webhook-management/ports";
import { readOriginalCommissionResponseIn } from "./commission-response-original";

export const CarrierCommissionResponseReference = z.object({ enterpriseId: Id, contractId: Id, commissionId: Id, operationId: Id }).strict();
export type CarrierCommissionResponseReference = z.infer<typeof CarrierCommissionResponseReference>;
export type CarrierCommissionResponseEvidence = { availability: "available"; current: Commission; previous: Commission; historical: Commission;
  /** 由原前后版本重建且已匹配原领域指纹，接受与拒绝取消不会因同为accepted而混淆。 */
  command: z.infer<typeof RespondCommission>; receipt: StoredPlansReceipt; eventId: string }
  | { availability: "pending_authority"; reason: "response_operation_missing" | "response_receipt_inconsistent" | "response_index_missing"
    | "response_version_missing" | "response_version_inconsistent" | "response_event_missing" | "response_event_inconsistent" };
export interface CarrierCommissionResponseOptions<Native extends CarrierSourceNative>
  extends Pick<CarrierWebhookManagementOptions<Native>, "principals" | "contextIn" | "communication"> {
  plans: Pick<MultimodalTransportPlansService, "assertReadIn">;
}
const snapshot = (value: unknown) => requestFingerprint(JSON.parse(JSON.stringify(value ?? null)));

export function createCarrierCommissionResponseReader<Native extends CarrierSourceNative>(options: CarrierCommissionResponseOptions<Native>) {
  const principalIn = options.principals.current.bind(options.principals), lock = options.principals.lock.bind(options.principals);
  const contextIn = options.contextIn, assertPlan = options.plans.assertReadIn.bind(options.plans), assertEvent = options.communication.assertEvent.bind(options.communication);
  return { async readIn(native: Native, input: unknown): Promise<CarrierCommissionResponseEvidence> {
    if (!native || "$transaction" in native || typeof native.$queryRaw !== "function" || typeof native.$executeRaw !== "function")
      return fail("denied", "原委托应答依据只参加同一Native事务");
    const reference = CarrierCommissionResponseReference.parse(input), principal = principalIn();
    const frame = () => ({ input, reference, principal: principalIn(), identity: getRequestIdentity() }), fixed = snapshot(frame());
    const query = native.$queryRaw, execute = native.$executeRaw;
    if (principal.audience !== "operator" || (getRequestIdentity()?.kind ?? "human") !== "human") return fail("denied", "原应答依据只接受当前人类operator");
    const observed: Array<{ value: unknown; fingerprint: string }> = [];
    const observe = <T>(value: T) => { observed.push({ value, fingerprint: snapshot(value) }); return value; };
    let assertContext = () => {};
    const assert = () => {
      if ("$transaction" in native || native.$queryRaw !== query || native.$executeRaw !== execute || snapshot(frame()) !== fixed)
        return fail("denied", "原应答读取的主体、输入或Native变化");
      if (observed.some(value => snapshot(value.value) !== value.fingerprint)) return fail("revision_conflict", "原应答依据在读取中变化");
      assertContext();
    };
    const read = async <T>(work: () => PromiseLike<T>): Promise<T> => { assert(); const value = await work(); assert(); return value; };
    const human = await read(() => lock(native, principal, principal.tenantId));
    let current: Commission | undefined;
    let firstContext: CarrierWebhookOperatorContext<Native> | undefined, accessProof: string | undefined;
    let side: "owner" | "supplier" | undefined;
    const authorize = async (): Promise<CarrierWebhookOperatorContext<Native>> => {
      const user = observe(await read(() => human.revalidate()));
      if (user.id !== principal.subjectId || user.tenantId !== principal.tenantId || user.isSaasAdmin) return fail("denied", "当前应答读取人类主体不符");
      const context = await read(() => contextIn(native, principal)), store = context.store;
      const access = context.access, binding = snapshot({ principal: context.principal, access });
      const repository = store.transportPlans, orders = store.orders, directory = store.directory;
      const operation = repository.operation, version = repository.version, get = repository.get;
      if (firstContext && firstContext.store !== store || accessProof !== undefined && accessProof !== binding)
        return fail("denied", "原应答复权不能更换仓储或当前读取范围");
      firstContext ??= context; accessProof = binding;
      const bound = () => {
        if (context.native !== native || !Object.is(multimodalNative(store), native) || context.store !== store || context.tenantId !== principal.tenantId
          || snapshot(context.principal) !== snapshot(principal) || context.access !== access || access.tenantId !== principal.tenantId
          || access.userId !== principal.subjectId || !access.carrierPermissions.includes("carrier-integrations:read")
          || !access.planPermissions.includes("plans:read") || !access.communicationPermissions.includes("messages:read")
          || access.supervisionRead || snapshot({ principal: context.principal, access: context.access }) !== binding
          || store.transportPlans !== repository || store.orders !== orders || store.directory !== directory
          || repository.operation !== operation || repository.version !== version || repository.get !== get)
          return fail("denied", "当前人工原计划权限、仓储或Native变化");
      };
      assertContext = bound;
      const checked = async <T>(work: () => PromiseLike<T>): Promise<T> => {
        bound(); const result = await read(work); bound(); return result;
      };
      const raw = await checked(() => store.transportPlans.get("commission", reference.commissionId));
      if (!raw) return fail("not_found", "原委托不存在或不可读");
      const value = observe(CommissionSchema.parse(raw));
      if (value.id !== reference.commissionId || value.tenantId !== principal.tenantId || value.orderId !== reference.contractId || !value.issuedAt)
        return fail("denied", "原委托不属于本合同及当前租户");
      const selected = value.enterpriseId === reference.enterpriseId ? "owner" : "supplier";
      if (side !== undefined && side !== selected) return fail("denied", "所选企业的原委托读取方变化");
      side = selected;
      await checked(() => assertPlan(context, PlanRecordSchema.parse({ kind: "commission", value }), reference.enterpriseId, selected));
      if (current && snapshot(current) !== snapshot(value)) return fail("revision_conflict", "当前原委托在读取中变化");
      current = value; return context;
    };
    const pending = async (reason: Extract<CarrierCommissionResponseEvidence, { availability: "pending_authority" }>["reason"]): Promise<CarrierCommissionResponseEvidence> => {
      await authorize(); assert(); return { availability: "pending_authority", reason };
    };
    const context = await authorize();
    const verify = async (forContext: CarrierWebhookOperatorContext<Native>, previous: Commission, historical: Commission) => {
      for (const value of [previous, historical]) await read(() => assertPlan(forContext, PlanRecordSchema.parse({ kind: "commission", value }), reference.enterpriseId, side!));
    };
    const evidence = await read(() => readOriginalCommissionResponseIn({ native, store: context.store, tenantId: principal.tenantId,
      reference: { contractId: reference.contractId, commissionId: reference.commissionId, operationId: reference.operationId }, assertCurrent: assert,
      authorizeVersionsIn: (previous, historical) => verify(context, previous, historical), authorizeEventIn: event => assertEvent(context, event) }));
    if (evidence.availability !== "available") return pending(evidence.reason);
    const { previous, historical, command, receipt, event } = observe(evidence);
    const finalContext = await authorize();
    await verify(finalContext, previous, historical);
    await read(() => assertEvent(finalContext, event)); assert();
    return { availability: "available", current: current!, previous, historical, command, receipt, eventId: event.id };
  } };
}
