/** 记录交接保留原主关联。这里只核冻结记录与原转化证明，调用方须持有当前源或目标授权。 */
import { join, sqltag as sql } from "@prisma/client/runtime/library";
import type { CoreHostSqlTransaction } from "@rental-os/core-host/postgres";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { CrmError } from "./contracts";
import { CrmManualActivitySchema, CrmManualActivityVersionSchema } from "./manual-activity-contracts";
import type { CrmAttachmentScope } from "./attachment-contracts";
import { CrmLeadConversionResultSchema } from "./lead-conversion-contracts";
import { crmCustomerOriginIds } from "./customer-merge-location";
import { CrmLeadRecordCandidateSchema, CrmLeadRecordTransferSchema, crmLeadRecordMapping,
  type CrmLeadRecordCandidate, type CrmLeadRecordQuery, type CrmLeadRecordTransfer } from "./lead-record-contracts";

const json = (value: unknown): unknown => typeof value === "string" ? JSON.parse(value) : value;
export type CrmLeadRecordAttachmentReader = (scope: CrmAttachmentScope, fileId: string) => Promise<{
  row: { contentHash: string; attachedAt: string }; display: Extract<CrmLeadRecordCandidate, { kind: "attachment" }>["attachment"];
}>;

type ActivityRow = { id: string; revision: number | bigint; occurredAt: Date;
  revoked: number | bigint | boolean; value: unknown; version: unknown };

export function createPostgresCrmLeadRecordSource(tx: CoreHostSqlTransaction, tenantId: string, leadId: string,
  readAttachment?: CrmLeadRecordAttachmentReader) {
  const activities = async (ids: readonly string[]): Promise<CrmLeadRecordCandidate[]> => {
    if (!ids.length) return [];
    // IDs come from the ordered page or a single original record. Do not lock the lookahead row.
    const rows = await tx.$queryRaw<ActivityRow[]>(sql`
      SELECT a.id,a.revision,a."occurred_at" AS "occurredAt",a.revoked,a.value,v.value AS version
      FROM "crm_manual_activities" a JOIN "crm_manual_activity_versions" v ON v."tenant_id"=a."tenant_id" AND v."activity_id"=a.id AND v.revision=a.revision
      WHERE a."tenant_id"=${tenantId} AND a."object_type"='lead' AND a."object_id"=${leadId}
        AND a.id IN (${join(ids)}) ORDER BY a.id FOR UPDATE`);
    return ids.map((id, at) => {
      const row = rows[at];
      if (!row || row.id !== id || Boolean(row.revoked)) throw new CrmError("not_found", "所选活动不在本线索的有效记录范围");
      const value = CrmManualActivitySchema.parse(json(row.value)), version = CrmManualActivityVersionSchema.parse(json(row.version));
      const contentHash = requestFingerprint(value);
      if (value.id !== row.id || value.scope.objectType !== "lead" || value.scope.objectId !== leadId || value.revoked
        || value.revision !== Number(row.revision) || value.occurredAt !== row.occurredAt.toISOString()
        || contentHash !== requestFingerprint(version.activity) || version.action === "revoked")
        throw new CrmError("state_conflict", "原活动与其冻结修订不一致");
      return CrmLeadRecordCandidateSchema.parse({ kind: "activity", recordId: id, sourceRevision: value.revision,
        contentHash, activity: value });
    });
  };
  const activity = async (id: string) => (await activities([id]))[0];
  const attachment = async (id: string): Promise<CrmLeadRecordCandidate> => {
    if (!readAttachment) throw new CrmError("denied", "当前宿主未装配原文件读取参加者");
    const [row] = await tx.$queryRaw<Array<{ objectType: "lead" | "activity"; objectId: string }>>`
      SELECT b."object_type" AS "objectType",b."object_id" AS "objectId" FROM "crm_attachment_bindings" b
      LEFT JOIN "crm_manual_activities" a ON b."object_type"='activity' AND a."tenant_id"=b."tenant_id" AND a.id=b."object_id"
      WHERE b."tenant_id"=${tenantId} AND b."file_asset_id"=${id} AND b."detached_at" IS NULL
        AND ((b."object_type"='lead' AND b."object_id"=${leadId}) OR
          (b."object_type"='activity' AND a."object_type"='lead' AND a."object_id"=${leadId} AND a.revoked=FALSE))`;
    if (!row) throw new CrmError("not_found", "所选附件不在本线索的有效原记录范围");
    if (row.objectType === "activity") await activity(row.objectId);
    const original = await readAttachment(row, id);
    return CrmLeadRecordCandidateSchema.parse({ kind: "attachment", recordId: id, source: row,
      contentHash: original.row.contentHash, attachedAt: original.row.attachedAt, attachment: original.display });
  };
  return { activity, attachment, async list(query: CrmLeadRecordQuery) {
    const ids = query.kind === "activity" ? await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM "crm_manual_activities" WHERE "tenant_id"=${tenantId} AND "object_type"='lead' AND "object_id"=${leadId}
        AND revoked=FALSE AND id>${query.after ?? ""} ORDER BY id LIMIT ${query.limit + 1}`
      : await tx.$queryRaw<Array<{ id: string }>>`
        SELECT b."file_asset_id" AS id FROM "crm_attachment_bindings" b
        LEFT JOIN "crm_manual_activities" a ON b."object_type"='activity' AND a."tenant_id"=b."tenant_id" AND a.id=b."object_id"
        WHERE b."tenant_id"=${tenantId} AND b."detached_at" IS NULL AND b."file_asset_id">${query.after ?? ""}
          AND ((b."object_type"='lead' AND b."object_id"=${leadId}) OR
            (b."object_type"='activity' AND a."object_type"='lead' AND a."object_id"=${leadId} AND a.revoked=FALSE))
        ORDER BY b."file_asset_id" LIMIT ${query.limit + 1}`;
    const pageIds = ids.slice(0, query.limit).map(({ id }) => id);
    const rows = query.kind === "activity" ? await activities(pageIds) : [];
    if (query.kind === "attachment") for (const id of pageIds) rows.push(await attachment(id));
    return { rows, ...(ids.length > query.limit ? { next: rows.at(-1)!.recordId } : {}) };
  } };
}

export async function saveCrmLeadRecordTransfer(tx: CoreHostSqlTransaction, tenantId: string, input: CrmLeadRecordTransfer) {
  const transfer = CrmLeadRecordTransferSchema.parse(input), record = transfer.record;
  const scope = record.kind === "activity" ? { objectType: "lead", objectId: transfer.leadId } : record.source;
  const changed = await tx.$executeRaw`INSERT INTO "crm_lead_record_handoffs"
    ("tenant_id","conversion_id","customer_id","lead_id","record_type","record_id","source_type","source_id","source_revision","content_hash","transferred_at",value)
    VALUES (${tenantId},${transfer.conversionId},${transfer.customerId},${transfer.leadId},${record.kind},${record.recordId},
      ${scope.objectType},${scope.objectId},${record.kind === "activity" ? record.sourceRevision : null},${record.contentHash},
      (CAST(${new Date(transfer.transferredAt)} AS TIMESTAMPTZ) AT TIME ZONE 'UTC'),CAST(${JSON.stringify(transfer)} AS JSONB))`;
  if (changed !== 1) throw new CrmError("state_conflict", "选定记录的交接未保存");
}

type TransferRow = { conversionId: string; leadId: string; customerId: string; recordId: string; kind: string;
  sourceType: string; sourceId: string; sourceRevision: number | bigint | null; contentHash: string; transferredAt: Date; value: unknown; conversion: unknown };
const columns = sql`h."conversion_id" AS "conversionId",h."lead_id" AS "leadId",h."customer_id" AS "customerId",h."record_id" AS "recordId",
  h."record_type" AS kind,h."source_type" AS "sourceType",h."source_id" AS "sourceId",h."source_revision" AS "sourceRevision",
  h."content_hash" AS "contentHash",h."transferred_at" AS "transferredAt",h.value,c.value AS conversion`;
function checked(row: TransferRow, customerId: string) {
  const transfer = CrmLeadRecordTransferSchema.parse(json(row.value)), record = transfer.record;
  const document = json(row.conversion), conversion = CrmLeadConversionResultSchema.parse(
    document && typeof document === "object" && "result" in document ? document.result : undefined);
  const scope = record.kind === "activity" ? { objectType: "lead", objectId: transfer.leadId } : record.source;
  const mapping = conversion.recordHandoffs.find(item => item.kind === record.kind && item.recordId === record.recordId);
  if (row.customerId !== customerId || transfer.customerId !== customerId || transfer.leadId !== row.leadId
    || transfer.conversionId !== row.conversionId || record.recordId !== row.recordId || record.kind !== row.kind
    || scope.objectType !== row.sourceType || scope.objectId !== row.sourceId || record.contentHash !== row.contentHash
    || (record.kind === "activity" ? record.sourceRevision !== Number(row.sourceRevision)
      || record.activity.scope.objectType !== "lead" || record.activity.scope.objectId !== transfer.leadId
      || record.activity.id !== record.recordId || record.activity.revision !== record.sourceRevision || record.activity.revoked
      || requestFingerprint(record.activity) !== record.contentHash : row.sourceRevision !== null || record.attachment.fileAssetId !== record.recordId)
    || transfer.transferredAt !== row.transferredAt.toISOString() || conversion.customerId !== customerId
    || conversion.leadId !== transfer.leadId || conversion.conversionId !== transfer.conversionId
    || !mapping || requestFingerprint(mapping) !== requestFingerprint(crmLeadRecordMapping(record)))
    throw new CrmError("state_conflict", "记录交接与原转化冻结证明不一致");
  return transfer;
}

/** 目标读权由调用方独立核定。只有原转化结果明确列出的记录才能出现在这里。 */
export async function readCrmLeadRecordTransfers(tx: CoreHostSqlTransaction, tenantId: string, customerId: string,
  query: CrmLeadRecordQuery, onlyRecordId?: string) {
  const origins = await crmCustomerOriginIds(tx, tenantId, customerId);
  const rows = await tx.$queryRaw<TransferRow[]>(sql`SELECT ${columns} FROM "crm_lead_record_handoffs" h
    JOIN "crm_lead_conversions" c ON c."tenant_id"=h."tenant_id" AND c.id=h."conversion_id" AND c."lead_id"=h."lead_id" AND c."customer_id"=h."customer_id"
    JOIN "crm_leads" l ON l."tenant_id"=c."tenant_id" AND l.id=c."lead_id" AND l.state='converted'
      AND (l.value #>> '{conversionId}')=c.id
    WHERE h."tenant_id"=${tenantId} AND h."customer_id" IN (${join(origins)}) AND h."record_type"=${query.kind}
      AND h."record_id">${query.after ?? ""} AND (CAST(${onlyRecordId ?? null} AS TEXT) IS NULL OR h."record_id"=${onlyRecordId ?? null})
    ORDER BY h."record_id" LIMIT ${onlyRecordId ? 2 : query.limit + 1}`);
  if (onlyRecordId && rows.length !== 1) throw new CrmError("not_found", "该记录没有当前客户的明确交接引用");
  const selected = rows.slice(0, query.limit).map(row => {
    if (!origins.includes(row.customerId)) throw new CrmError("state_conflict", "原记录交接不属于当前客户的合并来源");
    return checked(row, row.customerId);
  });
  return { rows: selected, ...(rows.length > query.limit ? { next: selected.at(-1)!.record.recordId } : {}) };
}
