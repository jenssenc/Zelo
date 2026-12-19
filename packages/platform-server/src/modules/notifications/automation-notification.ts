/** 自动化站内通知沿原NotificationSendLog保存真实本地交付收据。没有邮件/SMS运输，也不消费comment.mention队列。
 * 调用者须在同一原事务内核当前委托和源对象读权；稳定动作键对应唯一通知，不从超时重建消息。 */
import { createHash } from "node:crypto";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import type { AutomationActor, AutomationOriginalReference } from "@rental-os/core-contracts/automation";
import type { AutomationTransaction } from "../automation/store";
import { parseAutomationJson } from "../automation/store";

export interface AutomationNotificationInput {
  executionId: string; ruleId: string; ruleVersion: number; title: string; text: string;
}
const idFor = (tenantId: string, actionKey: string) => `automation_${createHash("sha256").update(JSON.stringify([tenantId, actionKey])).digest("hex")}`;
export async function deliverAutomationNotification(transaction: AutomationTransaction, actor: AutomationActor, actionKey: string,
  input: AutomationNotificationInput): Promise<AutomationOriginalReference> {
  if (!input.title || input.title.length > 100 || !input.text || input.text.length > 1000) throw new Error("automation_notification_invalid");
  const id = idFor(actor.tenantId, actionKey), fingerprint = requestFingerprint({ actor, actionKey, input });
  const rows = await transaction.$queryRaw<Array<{ requestJson: unknown; status: string }>>`
    SELECT "requestJson", "status" FROM "NotificationSendLog" WHERE "tenantId" = ${actor.tenantId} AND "id" = ${id} FOR UPDATE`;
  if (rows.length) {
    const original = parseAutomationJson<{ fingerprint: string }>(rows[0].requestJson);
    if (original.fingerprint !== fingerprint || rows[0].status !== "delivered") throw new Error("automation_notification_original_conflict");
    return { type: "platform.notification", id };
  }
  const request = JSON.stringify({ format: "zelo-automation-notification-1", fingerprint, ...input });
  const response = JSON.stringify({ delivery: "in_app", executionId: input.executionId });
  await transaction.$executeRaw`INSERT INTO "NotificationSendLog"
    ("id", "tenantId", "templateCode", "businessType", "businessId", "targetType", "targetName", "channels", "provider", "status", "requestJson", "responseJson", "sentAt", "createdAt")
    VALUES (${id}, ${actor.tenantId}, 'automation-in-app-1', 'automation', ${input.executionId}, 'user', ${actor.userId},
      CAST('["IN_APP"]' AS JSONB), 'platform', 'delivered', CAST(${request} AS JSONB), CAST(${response} AS JSONB), (CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC'), (CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC'))`;
  return { type: "platform.notification", id };
}
export async function readAutomationNotificationResult(transaction: AutomationTransaction, actor: AutomationActor,
  actionKey: string): Promise<AutomationOriginalReference | null> {
  const id = idFor(actor.tenantId, actionKey);
  const rows = await transaction.$queryRaw<Array<{ id: string }>>`
    SELECT "id" FROM "NotificationSendLog" WHERE "tenantId" = ${actor.tenantId} AND "id" = ${id} AND "targetType" = 'user'
      AND "targetName" = ${actor.userId} AND "templateCode" = 'automation-in-app-1' AND "status" = 'delivered'`;
  return rows.length === 1 ? { type: "platform.notification", id } : null;
}
