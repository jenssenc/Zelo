/** 普通Webhook读取只参加原execution及同一Native；复用实际服务租约、企业批准范围和原计划／消息权威。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import type { ServiceIdentitiesApplication } from "@rental-os/platform-server/service-identities";
import { MultimodalError } from "../contracts";
import { multimodalNative } from "../postgres";
import type { MultimodalAccess, MultimodalExecution, MultimodalRepository } from "../service";
import type { CarrierSourceNative } from "../integrations/carrier-sources/ports";
import type { CarrierWebhookOperatorContext } from "../integrations/carrier-webhook-management/ports";
import type { CarrierWebhookResultOptions } from "../integrations/carrier-webhook-results/ports";
import type { CarrierWebhookOriginalResult } from "../integrations/carrier-webhook-results/contracts";
import type { CarrierWebhookOperatorHistoryRead } from "../integrations/carrier-logistics/webhook-read-contracts";
import type { CarrierWebhookSourceReceiptEvidence } from "../integrations/carrier-logistics/webhook-source-receipt";
import { createCarrierCommissionResponseLookup } from "../integrations/carrier-logistics/commission-response-lookup";
import { createCarrierWebhookCommissionResponseEvidence, type CarrierWebhookCommissionResponseEvidence } from "../integrations/carrier-logistics/webhook-commission-response-evidence";
import { createCarrierWebhookReadParticipants, type CarrierWebhookReadParticipantOptions,
  type CarrierWebhookReadParticipants } from "../integrations/carrier-logistics/webhook-read-participants";

export interface CarrierWebhookReadApi {
  original(principal: CorePrincipal, input: unknown): Promise<CarrierWebhookOriginalResult>;
  history(principal: CorePrincipal, input: unknown): Promise<CarrierWebhookOperatorHistoryRead>;
}
export interface CarrierWebhookReadAssembly extends CarrierWebhookReadApi {
  /** 原MM20办理事务内的内部只读依据；保留原签发收据和原办理人，不作为关闭结论。 */
  sourceReceiptIn(current: CarrierWebhookOperatorContext<CarrierSourceNative>, input: unknown): Promise<CarrierWebhookSourceReceiptEvidence>;
  commissionResponseIn(current: CarrierWebhookOperatorContext<CarrierSourceNative>, input: unknown): Promise<CarrierWebhookCommissionResponseEvidence>;
}
export interface CarrierWebhookReadAssemblyHost<Native extends CarrierSourceNative>
  extends Pick<CarrierWebhookReadParticipantOptions<Native>, "principals" | "authentication" | "communication" | "connectionScopes" | "plans"> {
  source: CarrierWebhookResultOptions<Native>;
  /** 薄宿主返回其唯一公共服务身份实例；依赖尚未构造时不能由Core替代。 */
  services(): Pick<ServiceIdentitiesApplication<Native>, "withConnection"> | undefined;
  nativeForStore(store: MultimodalRepository): Native;
}

export function createCarrierWebhookReadAssembly<Native extends CarrierSourceNative>(input: CarrierWebhookReadAssemblyHost<Native>
  & { execution: MultimodalExecution }): CarrierWebhookReadAssembly {
  type Work<T> = (reads: CarrierWebhookReadParticipants<Native>, context: CarrierWebhookOperatorContext<Native>,
    parts: CarrierWebhookReadParticipantOptions<Native>) => Promise<T>;
  const inContext = async <T>(store: MultimodalRepository, access: MultimodalAccess, principal: CorePrincipal, principalHash: string, work: Work<T>,
    support?: CarrierWebhookOperatorContext<CarrierSourceNative>) => {
    const native = input.nativeForStore(store), services = input.services();
    if (!Object.is(multimodalNative(store), native) || "$transaction" in native || typeof access.revalidate !== "function"
      || access.tenantId !== principal.tenantId || access.userId !== principal.subjectId || !access.principal
      || requestFingerprint(access.principal) !== principalHash)
      throw new MultimodalError("denied", "Webhook读取须保留原仓储、人工主体、权限及Native");
    if (!services || typeof services.withConnection !== "function")
      throw new MultimodalError("state_conflict", "原公共服务租约尚未装配，不能读取Webhook结果");
    const context: CarrierWebhookOperatorContext<Native> = { native, tenantId: access.tenantId, store, access, principal };
    const accessHash = requestFingerprint(access), revalidate = access.revalidate, query = native.$queryRaw, execute = native.$executeRaw;
    const assert = () => {
      if ("$transaction" in native || native.$queryRaw !== query || native.$executeRaw !== execute
        || context.store !== store || context.access !== access || context.principal !== principal
        || !Object.is(multimodalNative(store), native) || requestFingerprint(principal) !== principalHash
        || requestFingerprint(input.principals.current()) !== principalHash || requestFingerprint(access) !== accessHash
        || access.revalidate !== revalidate || input.services() !== services
        || support && (support.native !== native || support.tenantId !== access.tenantId || support.store !== store || support.access !== access
          || support.principal !== principal || access.supervisionRead || !access.communicationPermissions.includes("support:read")))
        throw new MultimodalError("denied", "Webhook原读取上下文、主体或服务实例已变化");
    };
    assert();
    const parts: CarrierWebhookReadParticipantOptions<Native> = { ...input,
      authentication: { async findUserByIdInPostgresTransaction(id, transaction) {
        assert();
        if (transaction !== native || id !== principal.subjectId)
          throw new MultimodalError("denied", "Webhook人工读取不能借其他主体或事务");
        const user = await input.authentication.findUserByIdInPostgresTransaction(id, transaction);
        assert(); return user;
      } }, async contextIn(transaction, current) {
        assert();
        if (transaction !== native || requestFingerprint(current) !== principalHash)
          throw new MultimodalError("denied", "Webhook复权离开原人工执行上下文");
        await revalidate.call(access);
        assert(); return context;
      }, services: { withConnection(transaction, connection, target, assertBinding, workInLease) {
        assert();
        if (transaction !== native) throw new MultimodalError("denied", "Webhook服务租约须参加同一原Native");
        return services.withConnection(transaction, connection, target, assertBinding, workInLease);
      } }
    };
    const reads = createCarrierWebhookReadParticipants(parts);
    if (support) { await revalidate.call(access); assert(); }
    const value = await work(reads, context, parts);
    assert();
    if (support) { await revalidate.call(access); assert(); }
    return value;
  };
  const run = <T>(principal: CorePrincipal, work: Work<T>) => {
    if (principal.audience !== "operator") throw new MultimodalError("denied", "Webhook普通读取只接受当前人工会话");
    const principalHash = requestFingerprint(principal);
    return input.execution.run({ principal, permission: "carrier-integrations:read", purpose: "original_receipt",
      write: false, startsNewBusiness: false, targetAudience: "operator" },
      (store, access) => inContext(store, access, principal, principalHash, work));
  };
  // 每次只捕获本次原execution的上下文；不跨请求保留身份、权限或Native，内部源收据不提供HTTP出口。
  return {
    original: (principal, value) => run(principal, (reads, { native }) => reads.operator.originalIn(native, value)),
    history: (principal, value) => run(principal, (reads, { native }) => reads.operator.historyIn(native, value)),
    async sourceReceiptIn(current, value) {
      const { store, access, principal } = current;
      if (principal.audience !== "operator") throw new MultimodalError("denied", "Webhook源签发依据仅由原人工工单事务读取");
      return inContext(store, access, principal, requestFingerprint(principal),
        (reads, { native }) => reads.sourceReceipt.operatorIn(native, value), current);
    },
    async commissionResponseIn(current, value) {
      const { store, access, principal } = current;
      if (principal.audience !== "operator") throw new MultimodalError("denied", "委托应答依据仅由原人工工单事务读取");
      return inContext<CarrierWebhookCommissionResponseEvidence>(store, access, principal, requestFingerprint(principal), async (reads, context, parts) => {
        if (!parts.plans) return { availability: "pending_authority", reason: "response_evidence_unavailable" };
        const response = createCarrierCommissionResponseLookup({ ...parts, plans: parts.plans });
        return createCarrierWebhookCommissionResponseEvidence({
          sourceReceiptIn(selected, request) {
            if (selected !== context) throw new MultimodalError("denied", "原签发依据必须沿本次工单上下文");
            return reads.sourceReceipt.operatorIn(context.native, request);
          },
          responseIn: response.readIn.bind(response)
        }).readIn(context, value);
      }, current);
    }
  };
}
