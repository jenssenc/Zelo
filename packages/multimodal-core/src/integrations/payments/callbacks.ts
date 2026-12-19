/** 原HTTP回调适配：限流、验签、唯一原号定位，再交原事务；应答须等commit成功，不相信正文tenant。 */
import type { PaymentCallbackInput, PaymentWebhookRateLimiter } from "@rental-os/platform-server/integration-payment";
import type { TenantIntegrationService } from "@rental-os/platform-server/tenant-integration";
import type { PaymentDispatchReference, PaymentProvider } from "./contracts";
import { MultimodalPaymentTransport, verifiedPaymentObservation, type VerifiedPaymentObservation } from "./transport";
import { fail } from "./rules";
export interface PaymentCallbackAuthority {
  /** 原Core已验租户读取。匹配全部候选再写入，不能按配置排序随便选第一租户。 */
  locate(tenantId: string, proof: VerifiedPaymentObservation): Promise<PaymentDispatchReference | undefined>;
  /** 原执行器同Native调用recordPaymentObservationIn并commit后返回。不得吞掉持久化失败。 */
  recordCommitted(tenantId: string, reference: PaymentDispatchReference, proof: VerifiedPaymentObservation): Promise<{ evidenceId: string; technical: "recorded"; business: string; reason: string | null }>;
}
export function createPaymentCallbackReceiver(options: { integration: Pick<TenantIntegrationService, "runtimeConfigsForCallback">;
  limiter: Pick<PaymentWebhookRateLimiter, "allow">; authority: PaymentCallbackAuthority; transport?: MultimodalPaymentTransport }) {
  const transport = options.transport ?? new MultimodalPaymentTransport();
  return async (provider: Exclude<PaymentProvider, "stripe">, input: PaymentCallbackInput, trustedIp: string | undefined) => {
    if (!options.limiter.allow(trustedIp)) return { status: 429 as const, reply: "rate limited" as const };
    if (provider !== "alipay" && provider !== "wechat_pay") return fail("denied", "不支持的支付回调产品");
    const matches: Array<{ tenantId: string; proof: VerifiedPaymentObservation; reference: PaymentDispatchReference }> = [];
    for (const config of await options.integration.runtimeConfigsForCallback(provider)) {
      let proof: VerifiedPaymentObservation;
      try { proof = transport.verifyCallback(config, input); } catch { continue; }
      const reference = await options.authority.locate(config.tenantId, proof);
      if (reference) {
        const data = verifiedPaymentObservation(proof).data;
        if (reference.tenantId !== config.tenantId || reference.binding.configurationId !== data.configurationId || reference.binding.merchantOrderNo !== data.merchantOrderNo) fail("denied", "回调原号定位不符");
        matches.push({ tenantId: config.tenantId, proof, reference });
      }
    }
    if (matches.length !== 1) return fail("denied", "支付回调签名或唯一原商户订单未核定");
    const value = matches[0], result = await options.authority.recordCommitted(value.tenantId, value.reference, value.proof);
    if (result.technical !== "recorded" || !result.evidenceId) fail("state_conflict", "原回调证据尚未持久提交");
    return { status: 200 as const, reply: provider === "alipay" ? "success" : { code: "SUCCESS", message: "成功" }, result };
  };
}
