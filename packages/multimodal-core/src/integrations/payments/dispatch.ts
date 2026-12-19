import { rethrowMultimodalPostgresFailure } from "../../postgres-errors";
/** 原Automation动作参加者；提交后外发、attempt、unknown恢复沿原AsyncJob。无安全配置围栏则拒绝创建。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import type { AutomationActionInvocation, AutomationActionOutcome, CoreAutomationActionParticipant } from "@rental-os/core-contracts/automation";
import type { AutomationTransaction } from "@rental-os/platform-server/automation";
import type { TenantIntegrationService } from "@rental-os/platform-server/tenant-integration";
import type { PaymentOrder } from "../../settlements/payment-orders/contracts";
import { PaymentDispatchReference, type MerchantBinding } from "./contracts";
import type { OriginalPayment, PaymentIntegrationContext, PaymentIntegrationSources, PaymentSafeDispatchFence } from "./ports";
import type { PaymentConfigurations } from "./configuration";
import { assertRuntimeBinding } from "./configuration";
import { assertOriginalPayment, paymentOriginalFromOrderIn } from "./sources";
import { recordPaymentObservationIn } from "./observations";
import { MultimodalPaymentTransport, type PaymentCreationAcceptance } from "./transport";
import { fail, unavailable } from "./rules";
export const PAYMENT_CREATE_ACTION = "payment.atomic.create", PAYMENT_QUERY_ACTION = "payment.atomic.query";
export interface PaymentStartCommitSources<Native> {
  /** 幂等交接原automation事件/执行/AsyncJob，commit前不可外发；只保存下列原引用。 */
  enqueueIn(context: PaymentIntegrationContext<Native>, reference: PaymentDispatchReference): Promise<{ executionId: string; jobId: string; actionKey: string }>;
}
export async function enqueuePaymentStartIn<Native>(context: PaymentIntegrationContext<Native>, order: PaymentOrder, sources: PaymentStartCommitSources<Native>) {
  if (order.tenantId !== context.tenantId || order.state !== "processing" || !order.dispatchOperationId || order.items.length !== 1 || !order.confirmation) fail("state_conflict", "只能交接已保存的单企业原子收款");
  const saved = await context.store.settlements.paymentOrders.order(order.enterpriseId, order.id), receipt = await context.store.receipt(order.dispatchOperationId!);
  if (!saved || requestFingerprint(saved) !== requestFingerprint(order) || receipt?.settlement?.kind !== "payment_order" || receipt.operationId !== order.dispatchOperationId
    || receipt.enterprise.tenantId !== context.tenantId || receipt.enterprise.id !== order.enterpriseId || requestFingerprint(receipt.settlement.value) !== requestFingerprint(order)) fail("state_conflict", "原收款start与唯一操作收据尚未同事务保存");
  const original = await paymentOriginalFromOrderIn(context, order, order.items[0].id), job = await sources.enqueueIn(context, original.reference);
  if (!job.executionId || !job.jobId || !job.actionKey) fail("state_conflict", "原支付作业未返回准确引用"); return { reference: original.reference, job };
}
export interface PaymentAutomationAuthority<Native extends AutomationTransaction> {
  withCurrentAuthority: CoreAutomationActionParticipant<Native>["withCurrentAuthority"];
  /** 当前Core/企业/对象/付款确认/原作业复权；read_original_result不能换商户或解除未知占额。 */
  loadIn(native: Native, invocation: AutomationActionInvocation, purpose: "prepare" | "execute" | "read_original_result"):
    Promise<{ context: PaymentIntegrationContext<Native>; original: OriginalPayment; binding: MerchantBinding; approvalReference: string }>;
  /** 只把已验收银台引用并入原作业/原操作结果；受理不是付款完成，不另存一笔支付单。 */
  recordAcceptanceIn(native: Native, invocation: AutomationActionInvocation, original: OriginalPayment, acceptance: PaymentCreationAcceptance): Promise<void>;
}
export function createPaymentAutomationParticipant<Native extends AutomationTransaction>(options: {
  mode: "create" | "query"; authority: PaymentAutomationAuthority<Native>; sources: PaymentIntegrationSources<Native>;
  configurations: PaymentConfigurations<Native>; integration: Pick<TenantIntegrationService, "runtimeConfig">;
  fence?: PaymentSafeDispatchFence<Native>; transport?: MultimodalPaymentTransport;
}): CoreAutomationActionParticipant<Native> {
  const transport = options.transport ?? new MultimodalPaymentTransport();
  const inspect = (value: Awaited<ReturnType<PaymentAutomationAuthority<Native>["loadIn"]>>, invocation: AutomationActionInvocation) => {
    const reference = assertOriginalPayment(value.context, value.original), input = PaymentDispatchReference.parse(invocation.input);
    if (value.context.tenantId !== invocation.actor.tenantId || invocation.actionVersion !== 1 || requestFingerprint(input) !== requestFingerprint(reference)
      || value.binding.id !== reference.bindingId || value.binding.revision !== reference.bindingRevision || !value.approvalReference
      || value.approvalReference !== value.original.order.confirmation?.reference) fail("denied", "原支付作业、子单或付款人确认不符");
    return { reference: { type: "payment-item", id: reference.itemId }, hash: requestFingerprint({ reference, approval: value.approvalReference }), binding: reference };
  };
  const query = async (native: Native, invocation: AutomationActionInvocation): Promise<AutomationActionOutcome> => {
    const value = await options.authority.loadIn(native, invocation, "read_original_result"), checked = inspect(value, invocation);
    if (!options.sources.applyObservationIn) return { state: "unknown", reference: checked.reference };
    let observation;
    try {
      const config = await options.integration.runtimeConfig("payment", value.context.tenantId, value.binding.provider, { requireLiveTest: false, requireDefault: false });
      if (!config) return { state: "unknown", reference: checked.reference };
      assertRuntimeBinding(config, value.binding); observation = await transport.query(config, value.binding, value.original);
    } catch (error) { rethrowMultimodalPostgresFailure(error); return { state: "unknown", reference: checked.reference }; }
    const result = await recordPaymentObservationIn(value.context, observation, options.configurations, options.sources, value.original);
    if (result.business === "succeeded") return { state: "succeeded", reference: checked.reference };
    if (["closed", "failed"].includes(result.business)) return { state: "failed", reference: checked.reference, code: "original-payment-closed-or-failed" };
    return { state: "unknown", reference: checked.reference };
  };
  return { coreId: "multimodal", actionId: options.mode === "create" ? PAYMENT_CREATE_ACTION : PAYMENT_QUERY_ACTION, version: 1,
    withCurrentAuthority: options.authority.withCurrentAuthority.bind(options.authority),
    async prepare(native, invocation) {
      const value = await options.authority.loadIn(native, invocation, "prepare"), checked = inspect(value, invocation);
      if (!options.sources.applyObservationIn || options.mode === "create" && !options.fence) return { state: "rejected", code: "payment-dispatch-not-connected" };
      if (options.mode === "create") {
        const current = await value.context.store.paymentIntegrations.binding(value.binding.id);
        if (!current || current.state !== "active" || current.revision !== value.binding.revision || value.original.item.state !== "processing" || invocation.attempt > 1) return { state: "rejected", code: "payment-original-query-required" };
      }
      return { state: "ready", preparationHash: checked.hash, approvalReference: value.approvalReference };
    },
    async execute(native, invocation, prepared) {
      if (options.mode === "query") return query(native, invocation);
      const value = await options.authority.loadIn(native, invocation, "execute"), checked = inspect(value, invocation);
      if (!options.fence || options.fence.contract !== "payment-configuration-dispatch-fence-v1") return unavailable("底座安全发送配置版本围栏");
      const current = await value.context.store.paymentIntegrations.binding(value.binding.id);
      if (prepared.preparationHash !== checked.hash || prepared.approvalReference !== value.approvalReference || !current || current.state !== "active"
        || current.revision !== value.binding.revision || invocation.attempt > 1 || value.original.item.state !== "processing") fail("state_conflict", "原绑定、确认或派发事实变化，只能查原号");
      const accepted = await options.fence.executeOnce(native, checked.binding, async config => {
        assertRuntimeBinding(config, value.binding);
        // 围栏必须在实际HTTP期间有效；本模块不提供“先比较然后发送”的不安全默认实现。
        return transport.create(config, value.binding, value.original);
      });
      await options.authority.recordAcceptanceIn(native, invocation, value.original, accepted);
      return { state: "unknown", reference: checked.reference }; // 收银台受理仍未证明客户付款。
    },
    readOriginalResult: query
  };
}
