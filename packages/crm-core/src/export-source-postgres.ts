/** 导出先按原领域谓词筛选，完整结果超过上限就拒绝。来源引用复核不从导出任务获得额外读权。 */
import { empty, join, sqltag as sql } from "@prisma/client/runtime/library";
import type { PlatformCoreTransaction } from "@rental-os/platform-core-host";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { CrmError } from "./contracts";
import { crmCustomerProfilePredicate } from "./customer-postgres";
import { crmLeadReadPredicate } from "./lead-postgres";
import { crmOpportunityCustomerPredicate } from "./opportunity-customer-access";
import { CrmCustomerSchema } from "./customer-contracts";
import { CrmLeadSchema } from "./lead-contracts";
import { CrmContactSchema } from "./contact-contracts";
import { CrmContactPointSchema } from "./contact-point-contracts";
import { CrmOpportunityRecordSchema } from "./opportunity-contracts";
import { CRM_EXPORT_MAX_ROWS, CrmExportReferenceSchema, type CrmExportReference, type CrmExportSelection } from "./export-contracts";
import type { CrmExportAccess } from "./export-platform";
import type { CrmExportSourceRow } from "./export-csv";
const json = (value: unknown) => typeof value === "string" ? JSON.parse(value) : value;
type Row = { id: string; ownerId: string | null; revision: number | bigint; value: unknown };
const ids = (values: string[] | undefined, field: ReturnType<typeof sql>) => values ? sql`AND ${field} IN (${join(values)})` : empty;

export async function readCrmExportSource<Tx extends PlatformCoreTransaction>(tx: Tx, selection: CrmExportSelection, access: CrmExportAccess,
  originalReferences?: CrmExportReference[]): Promise<CrmExportSourceRow[]> {
  const { tenantId, userId } = access, selectedIds = originalReferences?.map(row => row.id) ?? selection.filters.ids;
  // 已生成文件只复核实际覆盖的对象；不因后来出现的新对象扩大旧文件范围。
  if (originalReferences?.length === 0) return [];
  const historical = Boolean(originalReferences), includeArchived = historical || selection.filters.includeArchived;
  let result: CrmExportSourceRow[];
  if (selection.recordType === "customer") {
    if (!access.customer) throw new CrmError("denied", "导出缺少原客户读取资格");
    const filters = selection.filters, search = historical ? "" : filters.search ?? "", kind = historical ? null : filters.kind ?? null;
    const lifecycle = historical ? null : filters.lifecycle ?? null;
    const rows = await tx.$queryRaw<Array<Row & { kind: string; name: string; lifecycle: string; archived: boolean | number | bigint }>>(sql`
      SELECT c.id,c."owner_id" AS "ownerId",c.revision,c.kind,c.name,c.lifecycle,c.archived,c.value FROM "crm_customers" c
      WHERE c."tenant_id"=${tenantId} AND ${await crmCustomerProfilePredicate(tx, tenantId, userId, access.customer.profileRead)}
        AND (${includeArchived} OR c.archived=FALSE) AND (CAST(${kind} AS TEXT) IS NULL OR c.kind=${kind}) AND (CAST(${lifecycle} AS TEXT) IS NULL OR c.lifecycle=${lifecycle})
        AND (${search}='' OR strpos(c.name, ${search})>0) ${ids(selectedIds, sql`c.id`)} ORDER BY c.id LIMIT ${CRM_EXPORT_MAX_ROWS + 1} FOR UPDATE`);
    result = rows.map(row => {
      const value = CrmCustomerSchema.parse(json(row.value));
      if (value.id !== row.id || value.tenantId !== tenantId || value.ownerId !== row.ownerId || value.revision !== Number(row.revision)
        || value.kind !== row.kind || value.name !== row.name || value.lifecycle !== row.lifecycle || value.archived !== Boolean(row.archived))
        throw new CrmError("state_conflict", "导出客户索引与原事实不一致");
      return { reference: { id: value.id, ownerId: value.ownerId, revision: value.revision }, values: { ...value, tags: JSON.stringify(value.tags) } };
    });
  } else if (selection.recordType === "lead") {
    if (!access.lead || selection.filters.scope === "tenant" && !access.lead.readTenant) throw new CrmError("denied", "导出缺少原线索读取资格");
    const filters = selection.filters, search = historical ? "" : filters.search ?? "", state = historical ? null : filters.state ?? null;
    const sourceId = historical ? null : filters.sourceId ?? null, ownerId = historical ? null : filters.ownerId ?? null;
    const rows = await tx.$queryRaw<Array<Row & { historyOwnerId: string | null; state: string; archived: boolean | number | bigint; name: string; kind: string; sourceId: string; demand: string }>>(sql`
      SELECT id,"owner_id" AS "ownerId","history_owner_id" AS "historyOwnerId",revision,state,archived,name,kind,"source_id" AS "sourceId",demand,value FROM "crm_leads"
      WHERE "tenant_id"=${tenantId} AND ${crmLeadReadPredicate(userId, selection.filters.scope === "tenant" && access.lead.readTenant)}
        AND (${includeArchived} OR archived=FALSE) AND (CAST(${state} AS TEXT) IS NULL OR state=${state}) AND (CAST(${sourceId} AS TEXT) IS NULL OR "source_id"=${sourceId})
        AND (CAST(${ownerId} AS TEXT) IS NULL OR "owner_id"=${ownerId}) AND (${search}='' OR strpos(name, ${search})>0 OR strpos(demand, ${search})>0)
        ${ids(selectedIds, sql`id`)} ORDER BY id LIMIT ${CRM_EXPORT_MAX_ROWS + 1} FOR UPDATE`);
    result = rows.map(row => {
      const value = CrmLeadSchema.parse(json(row.value));
      if (value.id !== row.id || value.tenantId !== tenantId || value.ownerId !== row.ownerId || (value.historyOwnerId ?? null) !== row.historyOwnerId
        || value.historyOwnerId && value.state !== "converted" || value.revision !== Number(row.revision) || value.state !== row.state
        || value.archived !== Boolean(row.archived) || value.name !== row.name || value.kind !== row.kind || value.sourceId !== row.sourceId || value.demand !== row.demand)
        throw new CrmError("state_conflict", "导出线索索引与原事实不一致");
      const { engagement: _engagement, contactPath: _path, ...fields } = value;
      return { reference: { id: value.id, ownerId: value.ownerId, revision: value.revision }, values: fields };
    });
  } else if (selection.recordType === "contact") {
    if (!access.customer) throw new CrmError("denied", "导出缺少原联系人关系资格");
    const contactValues = selection.fields.some(field => field === "email" || field === "phone");
    if (contactValues && !access.contactValuesAvailable) throw new CrmError("denied", "导出联系字段当前不可读");
    const filters = selection.filters, search = historical ? "" : filters.search ?? "", active = historical || filters.status === "all" ? null : filters.status === "active";
    const customerId = historical ? null : filters.customerId ?? null;
    const rows = await tx.$queryRaw<Array<Row & { customerId: string; customerRevision: number | bigint; customerValue: unknown; active: boolean | number | bigint }>>(sql`
      SELECT r.id,c."owner_id" AS "ownerId",r.revision,r."customer_id" AS "customerId",c.revision AS "customerRevision",c.value AS "customerValue",r.active,r.value
      FROM "crm_contact_relations" r JOIN "crm_customers" c ON c."tenant_id"=r."tenant_id" AND c.id=r."customer_id"
      WHERE r."tenant_id"=${tenantId} AND c."owner_id"=${userId} AND c.kind='organization' AND (${includeArchived} OR c.archived=FALSE)
        AND (CAST(${customerId} AS TEXT) IS NULL OR r."customer_id"=${customerId}) AND (CAST(${active} AS TEXT) IS NULL OR r.active=${active})
        AND (${search}='' OR strpos((r.value #>> '{displayName}'), ${search})>0)
        ${ids(selectedIds, sql`r.id`)} ORDER BY r.id LIMIT ${CRM_EXPORT_MAX_ROWS + 1} FOR UPDATE`);
    result = [];
    for (const row of rows) {
      const value = CrmContactSchema.parse(json(row.value));
      const customer = CrmCustomerSchema.parse(json(row.customerValue));
      if (value.id !== row.id || value.customerId !== row.customerId || value.revision !== Number(row.revision) || Boolean(value.endedAt) === Boolean(row.active))
        throw new CrmError("state_conflict", "导出联系人索引与原关系不一致");
      if (customer.id !== row.customerId || customer.tenantId !== tenantId || customer.ownerId !== userId || customer.ownerId !== row.ownerId
        || customer.revision !== Number(row.customerRevision) || customer.kind !== "organization") throw new CrmError("state_conflict", "导出联系人原客户索引不一致");
      let points: Array<{ id: string; revision: number; kind: string; value: string }> = [];
      if (contactValues) {
        const expected = originalReferences?.find(reference => reference.id === value.id)?.points;
        if (historical && !expected) throw new CrmError("state_conflict", "原导出缺少联系字段覆盖依据");
        if (expected?.length !== 0) {
          const found = await tx.$queryRaw<Array<{ id: string; contactId: string | null; revision: number | bigint; active: boolean | number | bigint; value: unknown }>>(sql`
            SELECT id,"contact_id" AS "contactId",revision,active,value FROM "crm_contact_points" WHERE "tenant_id"=${tenantId}
              AND "customer_id"=${value.customerId} AND "contact_id"=${value.id} AND "relation_key"=${`contact:${value.id}`}
              ${historical ? ids(expected?.map(point => point.id) ?? [], sql`id`) : sql`AND active=TRUE`}
            ORDER BY id LIMIT 101 FOR UPDATE`);
          if (found.length > 100) throw new CrmError("state_conflict", "关系联系点超过完整导出上限，未生成部分字段");
          points = found.map(index => {
            const point = CrmContactPointSchema.parse(json(index.value));
            if (point.id !== index.id || point.customerId !== value.customerId || point.contactId !== value.id || index.contactId !== value.id
              || point.revision !== Number(index.revision) || Boolean(point.retiredAt) === Boolean(index.active))
              throw new CrmError("state_conflict", "导出联系点与当前关系不一致");
            return { id: point.id, revision: point.revision, kind: point.kind, value: point.value };
          });
        }
      }
      const { customerMerge: _merge, ...exportValues } = value;
      result.push({ reference: { id: value.id, ownerId: row.ownerId, revision: value.revision,
        parent: { id: value.customerId, ownerId: userId, revision: Number(row.customerRevision) },
        ...(contactValues ? { points: points.map(({ id, revision }) => ({ id, revision })) } : {}) }, values: { ...exportValues,
          email: contactValues ? JSON.stringify(points.filter(point => point.kind === "email").map(point => point.value)) : undefined,
          phone: contactValues ? JSON.stringify(points.filter(point => point.kind === "phone").map(point => point.value)) : undefined } });
    }
  } else {
    if (!access.customer?.opportunityFields) throw new CrmError("denied", "导出缺少原商机字段资格");
    const filters = selection.filters, search = historical ? "" : filters.search ?? "", status = historical ? null : filters.status ?? null;
    const customerId = historical ? null : filters.customerId ?? null, pipeline = historical ? null : filters.pipelineVersion ?? null, stage = historical ? null : filters.stageId ?? null;
    const rows = await tx.$queryRaw<Array<Row & { customerId: string; customerOwnerId: string; customerRevision: number | bigint; customerValue: unknown; pipelineVersion: number | bigint }>>(sql`
      SELECT o.id,o."owner_id" AS "ownerId",o.revision,o."customer_id" AS "customerId",c."owner_id" AS "customerOwnerId",c.revision AS "customerRevision",
        c.value AS "customerValue",o."pipeline_version" AS "pipelineVersion",o.value FROM "crm_opportunities" o JOIN "crm_customers" c ON c."tenant_id"=o."tenant_id" AND c.id=o."customer_id"
      WHERE o."tenant_id"=${tenantId} AND o."owner_id"=${userId} AND ${await crmOpportunityCustomerPredicate(tx, tenantId, userId, access.customer.opportunityProjections === true)}
        AND (${includeArchived} OR c.archived=FALSE) AND (CAST(${customerId} AS TEXT) IS NULL OR o."customer_id"=${customerId}) AND (CAST(${pipeline} AS TEXT) IS NULL OR o."pipeline_version"=${pipeline})
        AND (CAST(${stage} AS TEXT) IS NULL OR (o.value #>> '{stageId}')=${stage})
        AND (CAST(${status} AS TEXT) IS NULL OR COALESCE((o.value #>> '{status}'),'open')=${status})
        AND (${search}='' OR strpos((o.value #>> '{title}'), ${search})>0)
        ${ids(selectedIds, sql`o.id`)} ORDER BY o.id LIMIT ${CRM_EXPORT_MAX_ROWS + 1} FOR UPDATE`);
    result = rows.map(row => {
      const value = CrmOpportunityRecordSchema.parse(json(row.value));
      const customer = CrmCustomerSchema.parse(json(row.customerValue));
      if (value.id !== row.id || value.ownerId !== userId || value.customerId !== row.customerId || value.revision !== Number(row.revision)
        || value.pipelineVersion !== Number(row.pipelineVersion) || (value.status === "open") !== (value.currentCloseId === undefined))
        throw new CrmError("state_conflict", "导出商机与原主关联不一致");
      if (customer.id !== row.customerId || customer.tenantId !== tenantId || customer.ownerId !== row.customerOwnerId || customer.revision !== Number(row.customerRevision))
        throw new CrmError("state_conflict", "导出商机客户索引不一致");
      if (selection.fields.some(field => field === "expectedAmount" || field === "expectedCurrency") && !access.customer!.opportunityFields!.readAmount
        || selection.fields.includes("probability") && !access.customer!.opportunityFields!.readProbability) throw new CrmError("denied", "导出不能推断当前无权的金额或概率");
      const { expectedAmount, probability, customerMerge: _merge, ...fields } = value;
      return { reference: { id: value.id, ownerId: userId, revision: value.revision,
        parent: { id: value.customerId, ownerId: row.customerOwnerId, revision: Number(row.customerRevision) } },
        values: { ...fields, expectedAmount: expectedAmount?.value ?? null, expectedCurrency: expectedAmount?.currency ?? null, probability: probability.value } };
    });
  }
  if (result.length > CRM_EXPORT_MAX_ROWS) throw new CrmError("state_conflict", "完整导出超过500行，请缩小查询；未截取当前页生成文件");
  if (selectedIds && (new Set(selectedIds).size !== selectedIds.length || result.length !== selectedIds.length))
    throw new CrmError("not_found", "明确选择的部分对象当前不可读或不符合查询，未生成部分文件");
  return result.map(row => ({ ...row, reference: CrmExportReferenceSchema.parse(row.reference) }));
}

export function assertCrmExportReferences(expected: CrmExportReference[], actual: CrmExportReference[], unchanged: boolean) {
  const project = (value: CrmExportReference) => unchanged ? value : { id: value.id, ownerId: value.ownerId,
    parent: value.parent && { id: value.parent.id, ownerId: value.parent.ownerId }, points: value.points?.map(point => point.id) };
  if (requestFingerprint(expected.map(project)) !== requestFingerprint(actual.map(project)))
    throw new CrmError("revision_conflict", unchanged ? "导出来源已变化，请重新准备；原文件不会改写" : "原导出覆盖对象已转交或不可读，请重新生成");
}
