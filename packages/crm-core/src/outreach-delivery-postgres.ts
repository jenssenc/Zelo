/** 共享CRM设置锁串行联系拒绝与派发围栏；频控跨规则/负责人，unknown占用不会按TTL释放。 */
import { sqltag as sql } from "@prisma/client/runtime/library";
import type { CoreHostSqlClient, CoreHostSqlTransaction } from "@rental-os/core-host/postgres";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { CrmError, CrmMemberIdSchema } from "./contracts";
import { PostgresCrmRepository } from "./postgres";
import { PostgresCrmOutreachStore } from "./outreach-postgres";
import type { CrmOutreachAccess } from "./outreach-service";
import type { CrmOutreachSnapshot } from "./outreach-contracts";
import { CrmOutreachControlsSchema, CrmOutreachControlsReceiptSchema, CrmOutreachDeliverySchema, CrmOutreachDeliveryReceiptSchema,
  type CrmOutreachControls, type CrmOutreachDelivery } from "./outreach-delivery-contracts";
import { type CrmOutreachDeliveryExecution, type CrmOutreachDeliveryRequest, type CrmOutreachDeliveryStore,
  type CrmStoredOutreachControlsReceipt, type CrmStoredOutreachDeliveryReceipt } from "./outreach-delivery-service";
import { assertCrmOutreachTemplateDelivery } from "./outreach-template-observation";
import { assertCrmOutreachRunDispatch } from "./outreach-run-observation";
import { assertCrmOutreachFeedbackDispatch, hasCrmOutreachPendingFeedback } from "./outreach-feedback-observation";
import { crmOutreachDeliveryColumns, decodeCrmOutreachDelivery, reserveCrmOutreachDispatch, completeCrmOutreachDispatch, readCrmOutreachControls, readCrmOutreachTimeZone,
  type CrmOutreachDeliveryRow, type CrmOutreachDeliveryAudit } from "./outreach-dispatch-postgres";
export { crmOutreachDeliveryColumns, decodeCrmOutreachDelivery, type CrmOutreachDeliveryRow, type CrmOutreachDeliveryAudit } from "./outreach-dispatch-postgres";

const json = (value: unknown) => typeof value === "string" ? JSON.parse(value) : value;
class PostgresCrmOutreachDeliveryStore<Tx extends CoreHostSqlTransaction> implements CrmOutreachDeliveryStore {
  constructor(private readonly tx: Tx, private readonly request: CrmOutreachDeliveryRequest, private readonly access: CrmOutreachAccess,
    private readonly audit: (value: CrmOutreachDeliveryAudit) => Promise<void>) {}
  get outreach() {
    if (!this.request.scope) throw new CrmError("denied", "租户触达配置不授客户正文读取权");
    return new PostgresCrmOutreachStore(this.tx, { principal: this.request.principal, scope: this.request.scope, action: "read", purpose: this.request.purpose },
      this.access, async () => { throw new CrmError("denied", "派发不能修改原意图或联系依据"); });
  }
  async controls() {
    return readCrmOutreachControls(this.tx, this.access.tenantId);
  }
  async timeZone() {
    return readCrmOutreachTimeZone(this.tx, this.access.tenantId);
  }
  async saveControls(previous: CrmOutreachControls, value: CrmOutreachControls, reason: string) {
    if (this.request.action !== "configure" || value.revision !== previous.revision + 1 || value.updatedBy !== this.access.userId)
      throw new CrmError("denied", "触达控制必须沿当前专门管理权更新");
    const changed = previous.revision ? await this.tx.$executeRaw`UPDATE "crm_outreach_controls" SET revision=${value.revision},value=CAST(${JSON.stringify(value)} AS JSONB)
      WHERE "tenant_id"=${this.access.tenantId} AND revision=${previous.revision}`
      : await this.tx.$executeRaw`INSERT INTO "crm_outreach_controls" ("tenant_id",revision,value) VALUES (${this.access.tenantId},${value.revision},CAST(${JSON.stringify(value)} AS JSONB))`;
    if (changed !== 1) throw new CrmError("revision_conflict", "触达控制提交前发生变化");
    const written = await this.tx.$executeRaw`INSERT INTO "crm_outreach_control_versions" ("tenant_id",revision,"actor_id",at,reason,value)
      VALUES (${this.access.tenantId},${value.revision},${this.access.userId},(CAST(${new Date(value.updatedAt!)} AS TIMESTAMPTZ) AT TIME ZONE 'UTC'),${reason},CAST(${JSON.stringify(value)} AS JSONB))`;
    if (written !== 1) throw new CrmError("state_conflict", "触达控制原版本未记录");
  }
  async controlsReceipt(id: string) {
    const [row] = await this.tx.$queryRaw<Array<{ actorId: string; fingerprint: string; result: unknown }>>`SELECT "actor_id" AS "actorId",fingerprint,result
      FROM "crm_outreach_control_operations" WHERE "tenant_id"=${this.access.tenantId} AND "operation_id"=${id}`;
    if (!row) return;
    const result = CrmOutreachControlsReceiptSchema.parse(json(row.result));
    if (result.operationId !== id) throw new CrmError("state_conflict", "触达控制原收据不一致");
    return { actorId: CrmMemberIdSchema.parse(row.actorId), fingerprint: row.fingerprint, result };
  }
  async saveControlsReceipt(value: CrmStoredOutreachControlsReceipt) {
    const inserted = await this.tx.$executeRaw`INSERT INTO "crm_outreach_control_operations" ("tenant_id","operation_id","actor_id",fingerprint,result)
      VALUES (${this.access.tenantId},${value.result.operationId},${value.actorId},${value.fingerprint},CAST(${JSON.stringify(value.result)} AS JSONB))`;
    if (inserted !== 1) throw new CrmError("state_conflict", "触达控制原操作未记录");
    await this.audit({ actorId: value.actorId, targetId: this.access.tenantId, operationId: value.result.operationId,
      revision: value.result.revision, fingerprint: value.fingerprint, state: value.result.action });
  }
  async delivery(id: string) {
    if (!this.request.scope) throw new CrmError("denied", "缺少原派发联系范围");
    const [row] = await this.tx.$queryRaw<CrmOutreachDeliveryRow[]>(sql`SELECT ${crmOutreachDeliveryColumns} FROM "crm_outreach_deliveries"
      WHERE "tenant_id"=${this.access.tenantId} AND "intent_id"=${id} AND "owner_id"=${this.access.userId}
        AND "customer_id"=${this.request.scope.customerId} AND "contact_id" IS NOT DISTINCT FROM ${this.request.scope.contactId ?? null} FOR UPDATE`);
    if (!row) return;
    const value = decodeCrmOutreachDelivery(row), intent = await this.outreach.intent(id);
    if (!intent || value.contentHash !== intent.contentHash || row.destinationKey !== intent.snapshot.destinationKey || row.purpose !== intent.snapshot.purpose)
      throw new CrmError("state_conflict", "原派发与固定意图不一致");
    return value;
  }
  async reserve(value: CrmOutreachDelivery, snapshot: CrmOutreachSnapshot, controls: CrmOutreachControls) {
    if (this.request.action !== "send" || !this.request.scope || value.tenantId !== this.access.tenantId || value.ownerId !== this.access.userId
      || value.customerId !== this.request.scope.customerId || value.contactId !== this.request.scope.contactId
      || value.state !== "dispatch_fenced" || controls.revision !== value.controlsRevision || controls.settings.paused
      || value.contentHash !== requestFingerprint(snapshot) || await this.delivery(value.intentId))
      throw new CrmError("state_conflict", "当前派发不符合原批准、限制或唯一键");
    const now = new Date(value.fencedAt);
    const intent = await this.outreach.intent(value.intentId);
    if (!intent) throw new CrmError("not_found", "原派发意图不可读");
    if (snapshot.template.kind === "published") {
      if (!this.access.authorizationsAvailable) throw new CrmError("denied", "当前绑定未提供原模板授权");
      await assertCrmOutreachTemplateDelivery(this.tx, this.access.tenantId, this.access.userId, intent, now, Boolean(this.access.feedbackRecordsAvailable));
    }
    if (this.access.persistentOutreachAvailable) await assertCrmOutreachRunDispatch(this.tx, this.access.tenantId, intent, now);
    if (this.access.feedbackRecordsAvailable) await assertCrmOutreachFeedbackDispatch(this.tx, this.access.tenantId, intent);
    if (this.access.pendingFeedbackRecordsAvailable && await hasCrmOutreachPendingFeedback(this.tx, this.access.tenantId, intent.snapshot, intent.snapshot.destinationKey))
      throw new CrmError("state_conflict", "原地址仍有尚未核定的回复或拒绝报告，不能继续派发");
    await reserveCrmOutreachDispatch(this.tx, this.access.tenantId, value, snapshot, controls);
  }
  async receipt(id: string) {
    const [row] = await this.tx.$queryRaw<Array<{ actorId: string; intentId: string; fingerprint: string; result: unknown }>>`SELECT "actor_id" AS "actorId",
      "intent_id" AS "intentId",fingerprint,result FROM "crm_outreach_delivery_operations" WHERE "tenant_id"=${this.access.tenantId} AND "operation_id"=${id}`;
    if (!row) return;
    const raw = json(row.result);
    if (raw && typeof raw === "object" && "leadId" in raw) throw new CrmError("operation_conflict", "原派发键已用于线索，只能核对原主关联");
    const result = CrmOutreachDeliveryReceiptSchema.parse(raw);
    if (result.operationId !== id || result.intentId !== row.intentId) throw new CrmError("state_conflict", "原派发收据索引不一致");
    return { actorId: CrmMemberIdSchema.parse(row.actorId), fingerprint: row.fingerprint, result };
  }
  async saveReceipt(value: CrmStoredOutreachDeliveryReceipt, reason: string) {
    const inserted = await this.tx.$executeRaw`INSERT INTO "crm_outreach_delivery_operations" ("tenant_id","operation_id","intent_id","actor_id",fingerprint,reason,result)
      VALUES (${this.access.tenantId},${value.result.operationId},${value.result.intentId},${value.actorId},${value.fingerprint},${reason},CAST(${JSON.stringify(value.result)} AS JSONB))`;
    if (inserted !== 1) throw new CrmError("state_conflict", "原派发请求未记录");
    await this.audit({ actorId: value.actorId, targetId: value.result.intentId, operationId: value.result.operationId, revision: 1,
      fingerprint: value.fingerprint, state: value.result.action });
  }
}
export function createPostgresCrmOutreachDelivery<Tx extends CoreHostSqlTransaction>(input: {
  database: CoreHostSqlClient<Tx>; authorize(tx: Tx, request: CrmOutreachDeliveryRequest): Promise<CrmOutreachAccess>;
  audit(tx: Tx, tenantId: string, value: CrmOutreachDeliveryAudit): Promise<void>;
}): CrmOutreachDeliveryExecution<Tx> {
  return {
    run: (request, work, prepared) => input.database.$transaction(async tx => {
      const access = await input.authorize(tx, request);
      await new PostgresCrmRepository(tx, access.tenantId, async () => { throw Error("Outreach cannot change CRM configuration"); }).lockSettings();
      if (prepared) await prepared.assertCurrent(tx);
      const result = await work(new PostgresCrmOutreachDeliveryStore(tx, request, access, value => input.audit(tx, access.tenantId, value)), access);
      if (prepared) await prepared.assertCurrent(tx);
      await access.revalidate(); return result;
    }, { isolationLevel: "ReadCommitted" }),
    complete: (value, outcome, at) => completeCrmOutreachDispatch(input, CrmOutreachDeliverySchema.parse(value), outcome, at)
  };
}
