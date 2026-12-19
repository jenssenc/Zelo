/** 商户管理与原财务来源共用当前Native；只接原配置和已存证据，不运行支付网络或新作业。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { TenantIntegrationReadPort, TenantIntegrationTransaction } from "@rental-os/platform-server/integration-store";
import type { TenantIntegrationService } from "@rental-os/platform-server/tenant-integration";
import { MultimodalError } from "./contracts";
import { multimodalNative, type MultimodalSqlTransaction } from "./postgres";
import type { MultimodalAccess, MultimodalExecution, MultimodalRepository, MultimodalService } from "./service";
import { PaymentConfigurations } from "./integrations/payments/configuration";
import { MultimodalPaymentIntegrationService } from "./integrations/payments/service";
import { createPaymentOrderIntegrationSources, findPaymentOriginalForProviderIn, paymentOriginalFromOrderIn } from "./integrations/payments/sources";
import type { PaymentIntegrationExecution, PaymentIntegrationSources, StoredPaymentIntegrationReceipt } from "./integrations/payments/ports";
import { MerchantVerificationConfigurations } from "./integrations/merchant-verification/configuration";
import { MerchantVerificationService } from "./integrations/merchant-verification/service";
import { createOriginalMerchantIdentityReader, createVerifiedMerchantIdentitySource } from "./integrations/merchant-verification/payments";
import type { MerchantVerificationExecution, StoredMerchantVerificationReceipt } from "./integrations/merchant-verification/ports";
export interface PaymentManagementHost {
  integration: Pick<TenantIntegrationService, "assertEnabledInTransaction">;
  transaction(native: MultimodalSqlTransaction): TenantIntegrationTransaction;
  /** 可选独立平台集成只读窄端口；L2/L3 分库宿主可注入远端桥接实现，避免在 Core 连接池读取平台集成配置。 */
  reader?: TenantIntegrationReadPort<MultimodalSqlTransaction>;
  auditEvidenceIn: PaymentIntegrationSources<MultimodalSqlTransaction>["auditEvidenceIn"];
}
export function createPaymentManagement(execution: MultimodalExecution, services: () => MultimodalService,
  host: PaymentManagementHost, clock: () => Date) {
  const context = (store: MultimodalRepository, access: MultimodalAccess, principal: CorePrincipal) => ({
    native: multimodalNative(store), tenantId: access.tenantId, store, access, principal
  });
  const participant: PaymentIntegrationExecution<MultimodalSqlTransaction> & MerchantVerificationExecution<MultimodalSqlTransaction> = {
    run: (request, work) => execution.run(request, (store, access) => work(context(store, access, request.principal)))
  };
  let merchants = new MerchantVerificationService(participant,
    new MerchantVerificationConfigurations(host.integration, native => host.transaction(native), host.reader), undefined, clock);
  const identity = { contextIn: (current: Parameters<PaymentIntegrationSources<MultimodalSqlTransaction>["verifiedMerchantIn"]>[0]) => {
    const store = current.store as MultimodalRepository;
    if (multimodalNative(store) !== current.native) throw new MultimodalError("denied", "商户身份必须参加原支付事务");
    return { native: current.native, tenantId: current.tenantId, store };
  } };
  const sources: PaymentIntegrationSources<MultimodalSqlTransaction> = {
    ...createVerifiedMerchantIdentitySource(identity), originalMerchantIdentityIn: createOriginalMerchantIdentityReader(identity),
    auditEvidenceIn: host.auditEvidenceIn, originalForProviderIn: findPaymentOriginalForProviderIn,
    async originalForOperatorIn(current, itemId, enterpriseId) {
      const store = current.store as MultimodalRepository, access = current.access as MultimodalAccess;
      if (multimodalNative(store) !== current.native || !access.settlementPermissions.includes("settlements:read"))
        throw new MultimodalError("denied", "缺少本方原付款读取权限");
      const order = await store.settlements.paymentOrders.itemOrder(enterpriseId, itemId);
      const item = order?.items.find(value => value.id === itemId && value.enterpriseId === enterpriseId);
      if (!order || !item || order.tenantId !== current.tenantId) return undefined;
      const business = await store.orders.get("order", item.contract.business.id);
      if (!business || business.tenantId !== current.tenantId || business.enterpriseId !== enterpriseId || business.kind !== item.contract.business.kind
        || business.customerId !== item.customerId) return undefined;
      await services().orders.assertReadIn({ store, access, principal: current.principal }, { kind: "order", value: business }, "enterprise", enterpriseId);
      return paymentOriginalFromOrderIn(current, order, itemId);
    },
    // 作业提交尚未接通，缺完整原在途读源不能推定可清理配置或无历史。
    async usageIn() { throw new MultimodalError("state_conflict", "原支付作业及未决依赖权威尚未接通，不能核定配置可变更"); }
  };
  const payments = new MultimodalPaymentIntegrationService(participant,
    new PaymentConfigurations(host.integration, {
      transaction: native => host.transaction(native),
      ...(host.reader ? {
        readConfigIn: (native, tenantId, provider) => host.reader!.findConfig(native, { tenantId, capability: "payment", provider }),
        listConfigsIn: (native, tenantId) => host.reader!.listConfigs(native, { tenantId, capability: "payment" })
      } : {})
    }), sources, clock);
  const paymentSources = createPaymentOrderIntegrationSources(payments, { contextIn(store, access) {
    const repository = store as MultimodalRepository;
    return { native: multimodalNative(repository), tenantId: access.tenantId, store: repository };
  } });
  return { payments, get merchants() { return merchants; }, paymentSources,
    connectFiles(files: NonNullable<MerchantVerificationService<MultimodalSqlTransaction>["files"]>, downloads: NonNullable<MerchantVerificationService<MultimodalSqlTransaction>["downloads"]>) {
      if (merchants.files) throw new MultimodalError("state_conflict", "商户原文件来源不可重复登记");
      merchants = new MerchantVerificationService(participant, merchants.configurations, files, clock, downloads);
    },
    receiptIn(current: { store: MultimodalRepository; access: MultimodalAccess; principal: CorePrincipal },
      receipt: StoredPaymentIntegrationReceipt | StoredMerchantVerificationReceipt) {
      const bound = context(current.store, current.access, current.principal);
      return "bindingId" in receipt ? payments.assertReceiptIn(bound, receipt) : merchants.assertReceiptIn(bound, receipt);
    }
  };
}
