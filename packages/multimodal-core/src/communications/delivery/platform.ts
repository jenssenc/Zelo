/** 仅调用公共短信运行，不实现签名、Provider SDK或回执运输。缺原配置固定围栏时拒绝派发。 */
import { NotificationDeliveryUnknownError } from "@rental-os/platform-server/notification-delivery";
import type { AutomationEventRetention, AutomationOutboundHandoff, AutomationTransaction } from "@rental-os/platform-server/automation";
import type { TenantIntegrationBusinessParticipant } from "@rental-os/platform-server/integration-store";
import type { PublicSmsRuntime, SmsConfigurationFence, SmsContext, SmsTransport } from "./ports";
import type { MultimodalSmsService } from "./service";
import { MultimodalError } from "../../contracts";
export function createPublicSmsTransport(runtime?: PublicSmsRuntime, fence?: SmsConfigurationFence): SmsTransport {
  const connected = Boolean(runtime && fence);
  const requireConnected = () => { if (!runtime || !fence) throw new MultimodalError("state_conflict", "原短信运行或配置固定围栏尚未装配"); };
  return { connected, unavailableReason: !runtime ? "public_runtime_missing" : !fence ? "dispatch_fence_missing" : null,
    async send(principal, binding, phone, variables) {
      requireConnected(); const basis = binding.basis; if (!basis) throw new MultimodalError("state_conflict", "短信缺少原配置及模板依据");
      return fence!.withOriginalConfiguration({ principal, binding, configuration: basis.configuration, purpose: "dispatch" }, async () => {
        const result = await runtime!.sendNotificationSms(binding.tenantId, phone, basis.template.providerTemplateCode, variables, [...basis.template.variableNames], binding.id);
        if (result.configured && result.provider !== basis.configuration.provider) throw new NotificationDeliveryUnknownError("原短信返回提供方与固定配置不符，请核对原投递");
        return result;
      });
    },
    async query(principal, binding, phone, providerMessageId, sentAt) {
      requireConnected(); const basis = binding.basis; if (!basis) throw new MultimodalError("state_conflict", "原短信配置引用缺失");
      return fence!.withOriginalConfiguration({ principal, binding, configuration: basis.configuration, purpose: "original_receipt" }, () =>
        runtime!.queryNotificationDelivery(binding.tenantId, phone, providerMessageId, sentAt, basis.configuration.provider));
    }
  };
}
export function createSmsAutomationParticipant<Tx extends AutomationTransaction>(input: {
  service: MultimodalSmsService;
  /** 原事件生产者或原受权自动政策的当前经营身份，不能构造system万能主体。 */
  context(transaction: Tx, tenantId: string, eventId: string): Promise<SmsContext | null>;
}) {
  const outbound: AutomationOutboundHandoff<Tx> = { id: "multimodal.sms", async append(tx, event, state) {
    if (event.format !== "zelo-core-event-1" || event.coreId !== "multimodal" || state !== "recorded") return;
    const context = await input.context(tx, event.tenantId, event.id);
    if (!context) return;
    await input.service.prepareIn(context, event.id);
  } };
  const retention: AutomationEventRetention<Tx> = { id: "multimodal.sms", async retain(tx, tenantId, eventId) {
    const rows = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM NotificationSendLog
      WHERE tenantId=${tenantId} AND businessType='multimodal.sms' AND businessId=${eventId} LIMIT 1`;
    return rows.length > 0;
  } };
  return { outbound, retention };
}
/** 合并到原配置参加者；只检查本Core原公共日志，不替代其他Core依赖核验。 */
export const assertSmsCanDisableProvider: TenantIntegrationBusinessParticipant["assertCanDisableProvider"] = async (tx, tenantId, capability, provider) => {
  if (capability !== "sms") return;
  const rows = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM NotificationSendLog WHERE tenantId=${tenantId}
    AND businessType='multimodal.sms' AND provider=${provider} AND status IN ('queued','delivery_uncertain','accepted','pending') LIMIT 1`;
  if (rows.length) throw new MultimodalError("state_conflict", "原业务短信仍有待发送或待核回执，请先核对原记录再停用");
};
