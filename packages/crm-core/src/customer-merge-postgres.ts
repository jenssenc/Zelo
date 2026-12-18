/** 原客户按稳定ID顺序观察。预览只写自己的账，不迁移业务引用或改写历史；不可读引用只返回阻断种类。 */
import { sqltag as sql, join, type Sql } from "@prisma/client/runtime/library";
import type { CoreHostSqlTransaction } from "@rental-os/core-host/postgres";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { CrmError } from "./contracts";
import { readCrmMergeMaintenanceDates } from "./maintenance-date-merge";
import { CrmCustomerSchema, CrmPartySchema, type CrmCustomer } from "./customer-contracts";
import { CRM_CUSTOMER_MERGE_MAX_REFERENCES, CRM_CUSTOMER_MERGE_PREVIEW_AGE_MS, CrmCustomerMergeReferenceSchema,
  CrmCustomerMergeReceiptSchema, CrmStoredCustomerMergePreviewSchema, type CrmCustomerMergeBlocker, type CrmCustomerMergeSnapshot,
  type CrmStoredCustomerMergePreview, type CrmCustomerMergeReceipt, type CrmCustomerMergeReference } from "./customer-merge-contracts";
import type { CrmCustomerMergeAccess } from "./customer-merge-platform";
import { crmCustomerOriginIds, resolveCrmCustomerId } from "./customer-merge-location";
import { readCrmMergePointConflicts } from "./customer-merge-commit-postgres";
import { hasCrmPendingOutreach } from "./outreach-postgres";

const json = (value: unknown) => typeof value === "string" ? JSON.parse(value) : value;
const yes = (value: boolean | number | bigint) => value === true || value === 1 || value === 1n;
type PreviewRow = { id: string; sourceId: string; targetId: string; actorId: string; expiresAt: Date; value: unknown };
export class PostgresCrmCustomerMergeRepository<Tx extends CoreHostSqlTransaction> {
  constructor(readonly tx: Tx, readonly tenantId: string, readonly userId: string,
    private readonly pendingCustomerUploads?: (tx: Tx, tenantId: string, customerIds: string[]) => Promise<boolean>) {}
  async customers(sourceId: string, targetId: string, allowMerged = false): Promise<{ source: CrmCustomer; target: CrmCustomer }> {
    const rows = await this.tx.$queryRaw<Array<{ id: string; partyId: string; ownerId: string; kind: string; name: string; lifecycle: string;
      archived: boolean | number | bigint; revision: number | bigint; value: unknown }>>`
      SELECT id,"party_id" AS "partyId","owner_id" AS "ownerId",kind,name,lifecycle,archived,revision,value FROM "crm_customers"
      WHERE "tenant_id"=${this.tenantId} AND id IN (${sourceId},${targetId}) AND "owner_id"=${this.userId} ORDER BY id FOR UPDATE`;
    if (sourceId === targetId || rows.length !== 2) throw new CrmError("not_found", "合并的两条客户须为当前本人负责且分别存在的记录");
    const decoded = rows.map(row => {
      const customer = CrmCustomerSchema.parse(json(row.value));
      if (customer.tenantId !== this.tenantId || customer.ownerId !== this.userId || customer.id !== row.id || customer.partyId !== row.partyId
        || customer.ownerId !== row.ownerId || customer.kind !== row.kind || customer.name !== row.name || customer.lifecycle !== row.lifecycle
        || customer.archived !== yes(row.archived) || customer.revision !== Number(row.revision))
        throw new CrmError("state_conflict", "客户原资料与当前索引不一致"); return customer;
    });
    if (!allowMerged && decoded.some(value => value.mergedIntoId)) throw new CrmError("state_conflict", "已并入客户须先定位最终主记录，不能再次作为合并输入");
    return { source: decoded.find(value => value.id === sourceId)!, target: decoded.find(value => value.id === targetId)! };
  }
  async canReadPair(sourceId: string, targetId: string) {
    const ids = [...new Set([await resolveCrmCustomerId(this.tx, this.tenantId, sourceId), await resolveCrmCustomerId(this.tx, this.tenantId, targetId)])];
    if (ids.some(id => !id)) throw new CrmError("not_found", "原合并关联的最终客户不可读");
    const rows = await this.tx.$queryRaw<Array<{ id: string }>>(sql`SELECT id FROM "crm_customers"
      WHERE "tenant_id"=${this.tenantId} AND id IN (${join(ids)}) AND "owner_id"=${this.userId} AND (value #> '{mergedIntoId}') IS NULL ORDER BY id FOR UPDATE`);
    if (rows.length !== ids.length) throw new CrmError("not_found", "原合并关联的最终客户不在当前本人范围");
  }
  pointConflicts(sourceId: string, targetId: string) { return readCrmMergePointConflicts(this.tx, this.tenantId, sourceId, targetId); }
  async observe(sourceId: string, targetId: string, access: CrmCustomerMergeAccess, postMerge = false): Promise<CrmCustomerMergeSnapshot> {
    const { source, target } = await this.customers(sourceId, targetId, postMerge), tenant = this.tenantId, user = this.userId;
    const sourceOrigins = postMerge ? [] : await crmCustomerOriginIds(this.tx, tenant, sourceId);
    const targetOrigins = await crmCustomerOriginIds(this.tx, tenant, targetId);
    const origins = [...new Set([...sourceOrigins, ...targetOrigins])], originalIds = sql`(${join(origins)})`;
    const sourceOriginIds = sourceOrigins.length ? sql`(${join(sourceOrigins)})` : sql`(NULL)`;
    const currentCustomer = (column: Sql) => sql`(CASE WHEN ${column} IN ${sourceOriginIds} THEN ${sourceId} ELSE ${targetId} END)`;
    const parties = await this.tx.$queryRaw<Array<{ id: string; kind: string; value: unknown }>>`SELECT id,kind,value FROM "crm_parties"
      WHERE "tenant_id"=${tenant} AND id IN (${source.partyId},${target.partyId}) ORDER BY id FOR UPDATE`;
    if (parties.length !== 2 || source.partyId === target.partyId) throw new CrmError("state_conflict", "合并的客户主体关系不完整或不唯一");
    const partyObservation = requestFingerprint(parties.map(row => {
      const value = CrmPartySchema.parse(json(row.value)), customer = source.partyId === row.id ? source : target;
      if (value.id !== row.id || value.tenantId !== tenant || value.kind !== row.kind || value.kind !== customer.kind || !postMerge && value.mergedIntoId)
        throw new CrmError("state_conflict", "客户主体类型与原身份不一致"); return value;
    }));
    const ids = postMerge ? sql`(${targetId})` : sql`(${sourceId},${targetId})`, branches: Sql[] = [];
    const opportunities = sql`o."tenant_id"=${tenant} AND o."customer_id" IN ${ids}`;
    const activityScope = sql`a."tenant_id"=${tenant} AND (a."object_type"='customer' AND a."object_id" IN ${ids}
      OR a."object_type"='opportunity' AND o."customer_id" IN ${ids})`;
    const activityJoin = sql`FROM "crm_manual_activities" a LEFT JOIN "crm_opportunities" o ON o."tenant_id"=a."tenant_id" AND a."object_type"='opportunity' AND o.id=a."object_id"`;
    const activityOwner = sql`(a."object_type"='customer' OR ${access.opportunities} AND o."owner_id"=${user})`;
    const attachmentJoin = sql`FROM "crm_attachment_bindings" b
      LEFT JOIN "crm_opportunities" o ON o."tenant_id"=b."tenant_id" AND b."object_type"='opportunity' AND o.id=b."object_id"
      LEFT JOIN "crm_manual_activities" a ON a."tenant_id"=b."tenant_id" AND b."object_type"='activity' AND a.id=b."object_id"
      LEFT JOIN "crm_opportunities" ao ON ao."tenant_id"=a."tenant_id" AND a."object_type"='opportunity' AND ao.id=a."object_id"`;
    const attachmentScope = sql`b."tenant_id"=${tenant} AND (b."object_type"='customer' AND b."object_id" IN ${originalIds}
      OR b."object_type"='opportunity' AND o."customer_id" IN ${ids}
      OR b."object_type"='activity' AND (a."object_type"='customer' AND a."object_id" IN ${ids} OR a."object_type"='opportunity' AND ao."customer_id" IN ${ids}))`;
    const attachmentOwner = sql`(b."object_type"='customer' OR b."object_type"='opportunity' AND ${access.opportunities} AND o."owner_id"=${user}
      OR b."object_type"='activity' AND ${access.activities} AND (a."object_type"='customer' OR ${access.opportunities} AND ao."owner_id"=${user}))`;
    if (access.contacts) branches.push(sql`SELECT 'contact' AS "recordType",id,"customer_id" AS "customerId",revision,NULL AS "parentId",encode(sha256("convert_to"(CAST(value AS TEXT), 'UTF8')), 'hex') AS "contentHash"
      FROM "crm_contact_relations" WHERE "tenant_id"=${tenant} AND "customer_id" IN ${ids}`);
    if (access.points) branches.push(sql`SELECT 'contact-point' AS "recordType",id,"customer_id" AS "customerId",revision,"contact_id" AS "parentId",encode(sha256("convert_to"(CAST(value AS TEXT), 'UTF8')), 'hex') AS "contentHash"
      FROM "crm_contact_points" WHERE "tenant_id"=${tenant} AND "customer_id" IN ${ids} AND ("contact_id" IS NULL OR ${access.contacts})`);
    if (access.opportunities) branches.push(sql`SELECT 'opportunity' AS "recordType",o.id,o."customer_id" AS "customerId",o.revision,NULL AS "parentId",encode(sha256("convert_to"(CAST(o.value AS TEXT), 'UTF8')), 'hex') AS "contentHash"
      FROM "crm_opportunities" o WHERE ${opportunities} AND o."owner_id"=${user}`);
    if (access.activities) branches.push(sql`SELECT 'activity' AS "recordType",a.id,(CASE WHEN a."object_type"='customer' THEN a."object_id" ELSE o."customer_id" END) AS "customerId",
      a.revision,(CASE WHEN a."object_type"='opportunity' THEN o.id ELSE NULL END) AS "parentId",encode(sha256("convert_to"(CAST(a.value AS TEXT), 'UTF8')), 'hex') AS "contentHash" ${activityJoin}
      WHERE ${activityScope} AND ${activityOwner}`);
    if (access.tasks) {
      branches.push(sql`SELECT 'customer-task' AS "recordType",id,"customer_id" AS "customerId",revision,NULL AS "parentId",encode(sha256("convert_to"(CAST(value AS TEXT), 'UTF8')), 'hex') AS "contentHash"
        FROM "crm_customer_tasks" WHERE "tenant_id"=${tenant} AND "customer_id" IN ${ids} AND "assignee_id"=${user}`);
      if (access.opportunities) branches.push(sql`SELECT 'opportunity-task' AS "recordType",t.id,o."customer_id" AS "customerId",t.revision,o.id AS "parentId",encode(sha256("convert_to"(CAST(t.value AS TEXT), 'UTF8')), 'hex') AS "contentHash"
        FROM "crm_opportunity_tasks" t INNER JOIN "crm_opportunities" o ON o."tenant_id"=t."tenant_id" AND o.id=t."opportunity_id"
        WHERE ${opportunities} AND o."owner_id"=${user} AND (t.value #>> '{assigneeId}')=${user}`);
    }
    if (access.attachments) branches.push(sql`SELECT 'attachment' AS "recordType",b."file_asset_id" AS id,
      CASE WHEN b."object_type"='customer' THEN ${currentCustomer(sql`b."object_id"`)} WHEN b."object_type"='opportunity' THEN o."customer_id"
        WHEN a."object_type"='customer' THEN a."object_id" ELSE ao."customer_id" END AS "customerId",1 AS revision,
      (CASE WHEN b."object_type"='customer' THEN NULL ELSE b."object_id" END) AS "parentId",encode(sha256("convert_to"(CONCAT(b."content_hash",b."attached_at",COALESCE(b."detached_at",'')), 'UTF8')), 'hex') AS "contentHash"
      ${attachmentJoin} WHERE ${attachmentScope} AND ${attachmentOwner}`);
    if (access.leads) {
      branches.push(sql`SELECT 'lead-conversion' AS "recordType",c.id,${currentCustomer(sql`c."customer_id"`)} AS "customerId",l.revision,l.id AS "parentId",encode(sha256("convert_to"(CAST(c.value AS TEXT), 'UTF8')), 'hex') AS "contentHash"
        FROM "crm_lead_conversions" c INNER JOIN "crm_leads" l ON l."tenant_id"=c."tenant_id" AND l.id=c."lead_id"
        WHERE c."tenant_id"=${tenant} AND c."customer_id" IN ${originalIds} AND l."owner_id"=${user} AND COALESCE(l."history_owner_id",l."owner_id")=${user}`);
      branches.push(sql`SELECT 'lead-record' AS "recordType",h."record_id" AS id,${currentCustomer(sql`h."customer_id"`)} AS "customerId",COALESCE(h."source_revision",1) AS revision,
        h."conversion_id" AS "parentId",encode(sha256("convert_to"(CAST(h.value AS TEXT), 'UTF8')), 'hex') AS "contentHash"
        FROM "crm_lead_record_handoffs" h INNER JOIN "crm_leads" l ON l."tenant_id"=h."tenant_id" AND l.id=h."lead_id"
        WHERE h."tenant_id"=${tenant} AND h."customer_id" IN ${originalIds} AND l."owner_id"=${user} AND COALESCE(l."history_owner_id",l."owner_id")=${user}
          AND (h."record_type"='activity' AND ${access.activities} OR h."record_type"='attachment' AND ${access.attachments})`);
    }
    const rows = branches.length ? await this.tx.$queryRaw<Array<{ recordType: string; id: string; customerId: string; revision: number | bigint; parentId: string | null; contentHash: string }>>(sql`
      SELECT * FROM (${join(branches, ' UNION ALL ')}) refs ORDER BY "recordType","customerId",id,"parentId" LIMIT ${CRM_CUSTOMER_MERGE_MAX_REFERENCES + 1}`) : [];
    if (rows.length > CRM_CUSTOMER_MERGE_MAX_REFERENCES) throw new CrmError("state_conflict", "获权引用超过500项，未保存不完整的合并预览；请交获权管理员核定范围");
    const references = rows.map(row => CrmCustomerMergeReferenceSchema.parse({ ...row, revision: Number(row.revision), parentId: row.parentId ?? undefined }));
    const [checks] = await this.tx.$queryRaw<Array<{ inaccessible: boolean | number | bigint; personScope: boolean | number | bigint;
      contactCollision: boolean | number | bigint; visibilityExpansion: boolean | number | bigint; serviceReference: boolean | number | bigint;
      retainedReference: boolean | number | bigint }>>(sql`SELECT
      (EXISTS(SELECT 1 FROM "crm_contact_relations" WHERE "tenant_id"=${tenant} AND "customer_id" IN ${ids} AND NOT ${access.contacts})
        OR EXISTS(SELECT 1 FROM "crm_contact_points" WHERE "tenant_id"=${tenant} AND "customer_id" IN ${ids} AND (NOT ${access.points} OR "contact_id" IS NOT NULL AND NOT ${access.contacts}))
        OR EXISTS(SELECT 1 FROM "crm_opportunities" o WHERE ${opportunities} AND (NOT ${access.opportunities} OR o."owner_id"<>${user}))
        OR EXISTS(SELECT 1 ${activityJoin} WHERE ${activityScope} AND (NOT ${access.activities} OR NOT ${activityOwner}))
        OR EXISTS(SELECT 1 FROM "crm_customer_tasks" WHERE "tenant_id"=${tenant} AND "customer_id" IN ${ids} AND (NOT ${access.tasks} OR "assignee_id"<>${user}))
        OR EXISTS(SELECT 1 FROM "crm_opportunity_tasks" t INNER JOIN "crm_opportunities" o ON o."tenant_id"=t."tenant_id" AND o.id=t."opportunity_id"
          WHERE ${opportunities} AND (NOT ${access.tasks} OR NOT ${access.opportunities} OR o."owner_id"<>${user} OR NOT ((t.value #>> '{assigneeId}')IS NOT DISTINCT FROM${user})))
        OR EXISTS(SELECT 1 ${attachmentJoin} WHERE ${attachmentScope} AND (NOT ${access.attachments} OR NOT ${attachmentOwner}))
        OR EXISTS(SELECT 1 FROM "crm_lead_conversions" c INNER JOIN "crm_leads" l ON l."tenant_id"=c."tenant_id" AND l.id=c."lead_id"
          WHERE c."tenant_id"=${tenant} AND c."customer_id" IN ${originalIds} AND (NOT ${access.leads} OR NOT (l."owner_idIS" NOT DISTINCT FROM${user}) OR NOT (COALESCE(l."history_owner_id",l."owner_id")IS NOT DISTINCT FROM${user})))) AS inaccessible,
      (${source.kind === "person" || target.kind === "person"} AND EXISTS(SELECT 1 FROM "crm_contact_relations"
        WHERE "tenant_id"=${tenant} AND "person_id" IN (${source.partyId},${target.partyId}) AND "customer_id" NOT IN ${ids})) AS "personScope",
      EXISTS(SELECT 1 FROM "crm_contact_relations" a INNER JOIN "crm_contact_relations" b ON b."tenant_id"=a."tenant_id"
        WHERE a."tenant_id"=${tenant} AND a."customer_id"=${sourceId} AND b."customer_id"=${targetId}
          AND (a.id=b.id OR a."person_id"=b."person_id" AND a.active=TRUE AND b.active=TRUE)) AS "contactCollision",
      (EXISTS(SELECT 1 FROM "crm_customer_shares" a WHERE a."tenant_id"=${tenant} AND a."customer_id" IN ${ids} AND a.enabled=TRUE AND a."owner_id"=${user}
        AND NOT EXISTS(SELECT 1 FROM "crm_customer_shares" b WHERE b."tenant_id"=a."tenant_id" AND b."customer_id"=(CASE WHEN a."customer_id"=${sourceId} THEN ${targetId} ELSE ${sourceId} END)
          AND b."member_id"=a."member_id" AND b."assignment_revision"=a."assignment_revision" AND b.enabled=TRUE AND b."owner_id"=${user}))
        OR EXISTS(SELECT 1 FROM "crm_opportunity_customer_access" WHERE "tenant_id"=${tenant} AND "customer_id" IN ${ids})) AS "visibilityExpansion",
      (EXISTS(SELECT 1 FROM "crm_activities" WHERE "tenant_id"=${tenant} AND "customer_id" IN ${originalIds})
        OR EXISTS(SELECT 1 FROM "crm_followup_tasks" WHERE "tenant_id"=${tenant} AND "customer_id" IN ${originalIds})) AS "serviceReference",
      (EXISTS(SELECT 1 FROM "crm_lead_conversions" WHERE "tenant_id"=${tenant} AND "customer_id" IN ${originalIds})
        OR EXISTS(SELECT 1 FROM "crm_lead_record_handoffs" WHERE "tenant_id"=${tenant} AND "customer_id" IN ${originalIds})
        OR EXISTS(SELECT 1 FROM "crm_customer_handoff_operations" WHERE "tenant_id"=${tenant} AND "customer_id" IN ${originalIds})) AS "retainedReference"`);
    if (!checks) throw new CrmError("state_conflict", "合并引用观察不完整");
    const blockers: CrmCustomerMergeBlocker[] = [];
    if (source.archived || target.archived) blockers.push("archived");
    if (source.kind !== target.kind) blockers.push("different_kind");
    if (yes(checks.inaccessible)) blockers.push("reference_access");
    if (yes(checks.personScope)) blockers.push("person_scope");
    if (yes(checks.contactCollision)) blockers.push("contact_collision");
    if (yes(checks.visibilityExpansion)) blockers.push("visibility_expansion");
    if (yes(checks.serviceReference)) blockers.push("service_reference");
    if (!access.canCommit && yes(checks.retainedReference)) blockers.push("retained_reference");
    if (source.mergedIntoId || target.mergedIntoId) blockers.push("merged_record");
    // 原客户上传会话的冻结 businessId 不迁移。先完成或沿原文件流程终结在途上传，再提交合并。
    if (!postMerge && this.pendingCustomerUploads && await this.pendingCustomerUploads(this.tx, tenant, sourceOrigins)) blockers.push("pending_upload");
    if (!postMerge && access.outreachIntentsAvailable && (await hasCrmPendingOutreach(this.tx, tenant, sourceId, access.outreachDeliveryAvailable, access.outreachRunsAvailable, access.outreachRulesAvailable, access.outreachPendingFeedbackAvailable)
      || await hasCrmPendingOutreach(this.tx, tenant, targetId, access.outreachDeliveryAvailable, access.outreachRunsAvailable, access.outreachRulesAvailable, access.outreachPendingFeedbackAvailable))) blockers.push("pending_outreach");
    if (!postMerge && access.maintenanceAvailable) {
      const [maintenance] = await this.tx.$queryRaw<Array<{ dates: number | bigint | boolean; triggers: number | bigint | boolean; unmappedDates: number | bigint | boolean }>>(sql`SELECT
        EXISTS(SELECT 1 FROM "crm_maintenance_due_dates" WHERE "tenant_id"=${tenant} AND "customer_id" IN ${originalIds}) AS dates,
        EXISTS(SELECT 1 FROM "crm_maintenance_triggers" WHERE "tenant_id"=${tenant} AND "customer_id" IN ${originalIds}) AS triggers,
        EXISTS(SELECT 1 FROM "crm_maintenance_due_dates" WHERE "tenant_id"=${tenant} AND "customer_id" IN ${originalIds}
          AND "customer_id" NOT IN ${ids} AND revoked=FALSE) AS "unmappedDates"`);
      if (!maintenance) throw new CrmError("state_conflict", "维护合并引用观察缺失");
      // 触发仍保持原执行屏障；0.10日期用明确方案关闭源依据并保留原证明。
      if (yes(maintenance.triggers) || yes(maintenance.unmappedDates) || yes(maintenance.dates) && !access.maintenanceDateMergeAvailable)
        blockers.push("maintenance_reference");
    }
    if (access.maintenanceDateMergeAvailable) {
      const dates = await readCrmMergeMaintenanceDates(this.tx, tenant, sourceId, targetId, access, postMerge);
      if (dates.restricted && !blockers.includes("reference_access")) blockers.push("reference_access");
      if (dates.writeRestricted && !blockers.includes("write_access")) blockers.push("write_access");
      references.push(...dates.references);
      if (references.length > CRM_CUSTOMER_MERGE_MAX_REFERENCES) throw new CrmError("state_conflict", "当前获权引用超过完整合并核定范围");
      const key = (ref: CrmCustomerMergeReference) => `${ref.recordType}\0${ref.customerId}\0${ref.id}\0${ref.parentId ?? ""}`;
      references.sort((a, b) => key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0);
    }
    if (!blockers.includes("write_access") && references.some(ref => ref.customerId === sourceId && (
      ref.recordType === "contact" && !access.writeContacts || ref.recordType === "contact-point" && !access.writePoints
      || ref.recordType === "opportunity" && !access.writeOpportunities || ref.recordType === "activity" && !ref.parentId && !access.writeActivities
      || ["customer-task", "opportunity-task"].includes(ref.recordType) && !access.writeTasks))) blockers.push("write_access");
    const fields = ["name", "sourceId", "lifecycle", "region", "industry", "tags"] as const;
    const conflicts = fields.filter(field => requestFingerprint(source[field]) !== requestFingerprint(target[field]))
      .map(field => ({ field, source: source[field], target: target[field] }));
    return { source, target, references, conflicts, blockers, partyObservation, authorization: access.authorization,
      observationHash: requestFingerprint([source, target, references, blockers, partyObservation]) };
  }
  async preview(id: string) {
    const [row] = await this.tx.$queryRaw<PreviewRow[]>`SELECT id,"source_id" AS "sourceId","target_id" AS "targetId","actor_id" AS "actorId","expires_at" AS "expiresAt",value
      FROM "crm_customer_merge_previews" WHERE "tenant_id"=${this.tenantId} AND id=${id} AND "actor_id"=${this.userId} FOR UPDATE`;
    if (!row) throw new CrmError("not_found", "原合并预览不存在或不属于本人");
    const value = CrmStoredCustomerMergePreviewSchema.parse(json(row.value));
    if (value.id !== id || value.tenantId !== this.tenantId || value.actorId !== this.userId || row.actorId !== this.userId
      || value.snapshot.source.id !== row.sourceId || value.snapshot.target.id !== row.targetId || row.sourceId === row.targetId
      || value.snapshot.source.tenantId !== this.tenantId || value.snapshot.target.tenantId !== this.tenantId
      || value.snapshot.source.ownerId !== this.userId || value.snapshot.target.ownerId !== this.userId
      || !(row.expiresAt instanceof Date) || row.expiresAt.getTime() !== Date.parse(value.expiresAt)
      || Date.parse(value.expiresAt) - Date.parse(value.createdAt) !== CRM_CUSTOMER_MERGE_PREVIEW_AGE_MS
      || value.snapshot.observationHash !== requestFingerprint([value.snapshot.source, value.snapshot.target, value.snapshot.references, value.snapshot.blockers, value.snapshot.partyObservation]))
      throw new CrmError("state_conflict", "原合并预览与客户、时间或观察指纹不一致"); return value;
  }
  async create(value: CrmStoredCustomerMergePreview, receipt: CrmCustomerMergeReceipt) {
    const preview = CrmStoredCustomerMergePreviewSchema.parse(value), result = CrmCustomerMergeReceiptSchema.parse(receipt);
    if (preview.tenantId !== this.tenantId || preview.actorId !== this.userId || result.previewId !== preview.id || result.operationId !== preview.operationId)
      throw new CrmError("denied", "合并预览和原收据主体不一致");
    await this.tx.$executeRaw`INSERT INTO "crm_customer_merge_previews" ("tenant_id",id,"source_id","target_id","actor_id","expires_at",value)
      VALUES (${this.tenantId},${preview.id},${preview.snapshot.source.id},${preview.snapshot.target.id},${this.userId},(CAST(${new Date(preview.expiresAt)} AS TIMESTAMPTZ) AT TIME ZONE 'UTC'),CAST(${JSON.stringify(preview)} AS JSONB))`;
    await this.tx.$executeRaw`INSERT INTO "crm_customer_merge_operations" ("tenant_id","operation_id","preview_id","actor_id",fingerprint,value)
      VALUES (${this.tenantId},${result.operationId},${result.previewId},${this.userId},${preview.fingerprint},CAST(${JSON.stringify(result)} AS JSONB))`;
  }
  async original(operationId: string) {
    const [row] = await this.tx.$queryRaw<Array<{ previewId: string; actorId: string; fingerprint: string; value: unknown }>>`
      SELECT "preview_id" AS "previewId","actor_id" AS "actorId",fingerprint,value FROM "crm_customer_merge_operations"
      WHERE "tenant_id"=${this.tenantId} AND "operation_id"=${operationId}`;
    if (!row) return; const receipt = CrmCustomerMergeReceiptSchema.parse(json(row.value));
    if (receipt.operationId !== operationId || receipt.previewId !== row.previewId) throw new CrmError("state_conflict", "合并预览原请求账不一致");
    return { ...row, receipt };
  }
}
