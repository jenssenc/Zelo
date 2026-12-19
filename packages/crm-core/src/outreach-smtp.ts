/** CRM窄SMTP适配消费原配置/运输；不使用公共或Rental发送台账，不假定Message-ID提供幂等或结果查询。 */
import type { CoreHostSqlTransaction } from "@rental-os/core-host/postgres";
import type { TenantIntegrationService, TenantIntegrationRuntimeConfig } from "@rental-os/platform-server/tenant-integration";
import { freezeSmtpNetworkPolicy, smtpConnection, normalizeEmail, mimeMessage, runSmtp, SmtpDeliveryUnknownError, SmtpTransportError,
  type StaticSmtpNetworkPolicy } from "@rental-os/platform-server/integration-smtp";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { ServiceUnavailableException } from "@nestjs/common";
import { z } from "zod";
import { CrmOutreachSnapshotSchema } from "./outreach-contracts";
import { CrmLeadOutreachSnapshotSchema } from "./lead-outreach-contracts";
import type { CrmOutreachChannel } from "./outreach-delivery-service";

export function createCrmSmtpOutreachChannel<Tx extends CoreHostSqlTransaction>(input: {
  integrations(): Pick<TenantIntegrationService, "runtimeConfig" | "assertEnabledInTransaction">;
  network?: StaticSmtpNetworkPolicy;
}): CrmOutreachChannel<Tx> {
  // 始终传入静态政策；不回落到运输的历史env私网开关。
  const network = freezeSmtpNetworkPolicy(input.network ?? {});
  const current = (tenantId: string) => input.integrations().runtimeConfig("email", tenantId, "smtp", { requireDefault: true, requireLiveTest: true });
  const eligible = (config: TenantIntegrationRuntimeConfig | undefined) => Boolean(config?.revision && config.capability === "email" && config.provider === "smtp");
  return {
    async status(tenantId) {
      const config = await current(tenantId); if (!eligible(config)) return "unavailable";
      smtpConnection(config!.settings, config!.credentials); return "configured";
    },
    async prepare(tenantId, inputSnapshot) {
      const snapshot = z.union([CrmOutreachSnapshotSchema, CrmLeadOutreachSnapshotSchema]).parse(inputSnapshot), read = await current(tenantId);
      if (!eligible(read)) return undefined;
      const config = structuredClone(read!), account = smtpConnection(config.settings, config.credentials);
      // 公开运输会标准化地址；必须与原批准收件人相同，不能在批准后暗中改写大小写或投向另一个邮箱。
      if (normalizeEmail(snapshot.recipient) !== snapshot.recipient) throw new ServiceUnavailableException("SMTP不能保持原批准收件人，请先核定联系方式");
      mimeMessage(account, { to: snapshot.recipient, subject: snapshot.message.subject, text: snapshot.message.text,
        messageId: `${"0".repeat(64)}@crm.invalid` });
      const configurationHash = requestFingerprint({ id: config.id, revision: { ...config.revision!, updatedAt: config.revision!.updatedAt.toISOString() } });
      const contentHash = requestFingerprint(snapshot);
      return {
        reference: { id: "crm.smtp", version: 1, accountId: config.id, configurationHash },
        assertCurrent: tx => input.integrations().assertEnabledInTransaction(tx, tenantId, "email", "smtp",
          { requireDefault: true, requireLiveTest: true, configRevision: config.revision }),
        async send(message) {
          if (requestFingerprint(message.snapshot) !== contentHash) throw new ServiceUnavailableException("原SMTP内容已变化，不能派发");
          try {
            const result = await runSmtp(account, { to: snapshot.recipient, subject: snapshot.message.subject, text: snapshot.message.text,
              messageId: message.messageId }, network);
            return result.messageId === message.messageId ? "accepted" : "unknown";
          } catch (error) {
            if (error instanceof SmtpDeliveryUnknownError) return "unknown";
            if (error instanceof SmtpTransportError) return "not_accepted";
            return "unknown";
          }
        }
      };
    }
  };
}
