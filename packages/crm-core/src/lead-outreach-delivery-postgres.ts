/** 派发在原线索/配置锁内核权；外部运输复用唯一CRM结果账，回写不取得新业务权。 */
import { sqltag as sql } from "@prisma/client/runtime/library";
import type { CoreHostSqlClient } from "@rental-os/core-host/postgres";
import type { PlatformCoreBusinessAudit, PlatformCoreTransaction } from "@rental-os/platform-core-host";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { CRM_CORE_ID, CrmError, CrmMemberIdSchema } from "./contracts";
import type { CrmLeadAccess } from "./lead-ports";
import { lockCrmLeadParent } from "./lead-postgres";
import { createPostgresCrmLeadContactPointUnit } from "./lead-contact-point-postgres";
import { createPostgresCrmLeadOutreachStore } from "./lead-outreach-postgres";
import { CrmOutreachDeliveryReceiptSchema } from "./outreach-delivery-contracts";
import { CrmLeadOutreachDeliverySchema, CrmLeadOutreachDeliveryReceiptSchema } from "./lead-outreach-delivery-contracts";
import { crmLeadOutreachDeliveryColumns, decodeCrmLeadOutreachDelivery, reserveCrmOutreachDispatch, completeCrmOutreachDispatch,
  readCrmOutreachControls, readCrmOutreachTimeZone, type CrmLeadOutreachDeliveryRow } from "./outreach-dispatch-postgres";
import type { CrmLeadOutreachDeliveryRequest, CrmLeadOutreachDeliveryExecution, CrmLeadOutreachDeliveryStore } from "./lead-outreach-delivery-service";
import { assertCrmLeadOutreachTemplateDelivery } from "./outreach-template-observation";
import { assertCrmOutreachRunDispatch } from "./outreach-run-observation";

export function createPostgresCrmLeadOutreachDelivery<Tx extends PlatformCoreTransaction>(input: {
  database: CoreHostSqlClient<Tx>; audit: PlatformCoreBusinessAudit<Tx>;
  authorize(tx: Tx, request: CrmLeadOutreachDeliveryRequest): Promise<CrmLeadAccess & { revalidate(): Promise<void> }>;
}): CrmLeadOutreachDeliveryExecution<Tx> {
  return {
    run: (request, work, prepared) => input.database.$transaction(async tx => {
      if (!["delivery_read", "send"].includes(request.action) || !["business", "original_receipt"].includes(request.purpose)
        || request.purpose === "original_receipt" && request.action !== "delivery_read") throw new CrmError("denied", "线索派发用途未登记");
      const access = await input.authorize(tx, request), { tenantId, userId } = access;
      if (!access.leadOutreachDeliveryAvailable || tenantId !== request.principal.tenantId || userId !== request.principal.subjectId)
        throw new CrmError("denied", "当前绑定或主体未提供线索派发");
      const parent = () => lockCrmLeadParent(tx, tenantId, userId, request.leadId, false);
      await parent(); if (prepared) await prepared.assertCurrent(tx);
      const points = createPostgresCrmLeadContactPointUnit(tx, access, request.leadId, parent, input.audit);
      const outreach = createPostgresCrmLeadOutreachStore(tx, access, { ...request, action: "read" }, parent, points, input.audit);
      const store: CrmLeadOutreachDeliveryStore = {
        outreach,
        controls: () => readCrmOutreachControls(tx, tenantId), timeZone: () => readCrmOutreachTimeZone(tx, tenantId),
        async delivery(id) {
          const [row] = await tx.$queryRaw<CrmLeadOutreachDeliveryRow[]>(sql`SELECT ${crmLeadOutreachDeliveryColumns} FROM "crm_outreach_deliveries"
            WHERE "tenant_id"=${tenantId} AND "intent_id"=${id} AND "lead_id"=${request.leadId} AND "owner_id"=${userId} FOR UPDATE`);
          if (!row) return;
          const value = decodeCrmLeadOutreachDelivery(row), intent = await outreach.intent(id);
          if (!intent || value.contentHash !== intent.contentHash || row.destinationKey !== intent.snapshot.destinationKey || row.purpose !== intent.snapshot.purpose)
            throw new CrmError("state_conflict", "原线索派发与固定意图不一致");
          return value;
        },
        async reserve(value, snapshot, controls) {
          const intent = await outreach.intent(value.intentId);
          if (request.action !== "send" || value.tenantId !== tenantId || value.leadId !== request.leadId || value.ownerId !== userId
            || !intent || intent.state !== "approved" || !intent.approval
            || intent.revision < 2 && !(intent.snapshot.template.kind === "published" && intent.snapshot.template.mode === "bounded_automatic" && intent.approval.basis)
            || value.contentHash !== intent.contentHash
            || requestFingerprint(snapshot) !== requestFingerprint(intent.snapshot) || await store.delivery(value.intentId))
            throw new CrmError("state_conflict", "当前线索派发不符合原意图、本人归属或唯一键");
          if (await outreach.feedbackStop(intent) || await outreach.feedbackPending(intent))
            throw new CrmError("state_conflict", "原线索回复或待核报告已阻断旧内容，不能派发");
          if (intent.snapshot.template.kind === "published") {
            if (!access.leadOutreachTemplatesAvailable || intent.snapshot.template.mode === "bounded_automatic" && !access.automaticApprovalAllowed)
              throw new CrmError("denied", "当前绑定或显式批准/发送资格不允许原模板派发");
            await assertCrmLeadOutreachTemplateDelivery(tx, tenantId, userId, intent, new Date(value.fencedAt), Boolean(access.leadOutreachFeedbackAvailable));
          }
          if (access.leadOutreachRunsAvailable) await assertCrmOutreachRunDispatch(tx, tenantId, intent, new Date(value.fencedAt));
          await reserveCrmOutreachDispatch(tx, tenantId, value, snapshot, controls);
        },
        async receipt(id) {
          const [row] = await tx.$queryRaw<Array<{ actorId: string; intentId: string; fingerprint: string; result: unknown }>>`SELECT "actor_id" AS "actorId",
            "intent_id" AS "intentId",fingerprint,result FROM "crm_outreach_delivery_operations" WHERE "tenant_id"=${tenantId} AND "operation_id"=${id}`;
          if (!row) return;
          const raw = typeof row.result === "string" ? JSON.parse(row.result) : row.result;
          if (CrmOutreachDeliveryReceiptSchema.safeParse(raw).success) throw new CrmError("operation_conflict", "原派发键已用于客户，只能核对原主关联");
          const result = CrmLeadOutreachDeliveryReceiptSchema.parse(raw);
          if (result.operationId !== id || result.intentId !== row.intentId) throw new CrmError("state_conflict", "原线索派发收据索引不一致");
          return { actorId: CrmMemberIdSchema.parse(row.actorId), fingerprint: row.fingerprint, result };
        },
        async saveReceipt(value, reason) {
          const delivery = await store.delivery(value.result.intentId);
          if (request.action !== "send" || value.actorId !== userId || value.result.leadId !== request.leadId
            || !delivery || delivery.operationId !== value.result.operationId || delivery.dispatchKey !== value.result.dispatchKey
            || !/^[a-f0-9]{64}$(?![\s\S])/.test(value.fingerprint)) throw new CrmError("denied", "原线索派发收据缺少同一围栏和动作");
          const written = await tx.$executeRaw`INSERT INTO "crm_outreach_delivery_operations" ("tenant_id","operation_id","intent_id","actor_id",fingerprint,reason,result)
            VALUES (${tenantId},${value.result.operationId},${value.result.intentId},${userId},${value.fingerprint},${reason},CAST(${JSON.stringify(value.result)} AS JSONB))`;
          if (written !== 1) throw new CrmError("state_conflict", "原线索派发请求未记录");
          await input.audit.recordCoreBusinessReceipt(tx, { tenantId, userId, coreId: CRM_CORE_ID, targetType: "crm-outreach-delivery",
            targetId: value.result.intentId, operationId: value.result.operationId, revision: 1, fingerprint: value.fingerprint, state: value.result.action });
        }
      };
      const result = await work(store, access);
      if (prepared) await prepared.assertCurrent(tx);
      await access.revalidate(); return result;
    }, { isolationLevel: "ReadCommitted" }),
    complete: (value, outcome, at) => completeCrmOutreachDispatch({ database: input.database,
      audit: (tx, tenantId, receipt) => input.audit.recordCoreBusinessReceipt(tx, { tenantId, userId: receipt.actorId, coreId: CRM_CORE_ID,
        targetType: "crm-outreach-delivery", targetId: receipt.targetId, operationId: receipt.operationId,
        revision: receipt.revision, fingerprint: receipt.fingerprint, state: receipt.state }) }, CrmLeadOutreachDeliverySchema.parse(value), outcome, at)
  };
}
