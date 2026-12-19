/** 反馈屏障与原准备/派发共用CRM设置观察边界。只停止旧内容，不授予回复后的新联系或解除拒绝。 */
import type { CoreHostSqlTransaction } from "@rental-os/core-host/postgres";
import { CrmError } from "./contracts";
import type { CrmOutreachIntent } from "./outreach-contracts";
import type { CrmLeadOutreachIntent } from "./lead-outreach-contracts";
import type { CrmOutreachFeedbackScope } from "./lead-outreach-feedback-contracts";
import { sqltag as sql } from "@prisma/client/runtime/library";
import type { CrmContactPurposeSchema } from "./contact-point-contracts";
import type { z } from "zod";

export async function hasCrmOutreachFeedbackStop(tx: CoreHostSqlTransaction, tenantId: string,
  scope: CrmOutreachFeedbackScope, purpose: z.infer<typeof CrmContactPurposeSchema>, preparedAt: string) {
  const relation = "leadId" in scope ? sql`"lead_id"=${scope.leadId} AND "customer_id" IS NULL AND "contact_id" IS NULL`
    : sql`"customer_id"=${scope.customerId} AND "contact_id" IS NOT DISTINCT FROM ${scope.contactId ?? null}`;
  const rows = await tx.$queryRaw<Array<{ id: string }>>(sql`SELECT id FROM "crm_outreach_feedback"
    WHERE "tenant_id"=${tenantId} AND ${relation}
      AND purpose=${purpose} AND kind IN ('reply','unsubscribe') AND "recorded_at">=(CAST(${new Date(preparedAt)} AS TIMESTAMPTZ) AT TIME ZONE 'UTC') LIMIT 1`);
  return rows.length !== 0;
}
export async function assertCrmOutreachFeedbackDispatch(tx: CoreHostSqlTransaction, tenantId: string, intent: CrmOutreachIntent | CrmLeadOutreachIntent) {
  if (await hasCrmOutreachFeedbackStop(tx, tenantId, intent.snapshot, intent.snapshot.purpose, intent.createdAt))
    throw new CrmError("state_conflict", "原准备后已收到回复或退订，旧内容不能派发；后续联系须重新核定");
}
/** 尚未关联的可信回复/拒绝报告只产生待核屏障，不据此写联系决定；原服务核定前没有TTL放行。 */
export async function hasCrmOutreachPendingFeedback(tx: CoreHostSqlTransaction, tenantId: string,
  scope: CrmOutreachFeedbackScope, destinationKey: string) {
  const relation = "leadId" in scope ? sql`"lead_id"=${scope.leadId} AND "customer_id" IS NULL AND "contact_id" IS NULL`
    : sql`"customer_id"=${scope.customerId} AND "contact_id" IS NOT DISTINCT FROM ${scope.contactId ?? null}`;
  const rows = await tx.$queryRaw<Array<{ id: string }>>(sql`SELECT id FROM "crm_outreach_feedback_pending"
    WHERE "tenant_id"=${tenantId} AND ${relation}
      AND "destination_key"=${destinationKey} AND state='pending' AND kind IN ('reply','unsubscribe','permanent_failure') LIMIT 1`);
  return rows.length !== 0;
}
