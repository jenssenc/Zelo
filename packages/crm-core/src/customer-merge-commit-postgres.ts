/** 合并只迁移当前引用。原联系人外键锚点、版本、收据、成交及文件冻结身份保留；全部变更与映射在原事务提交。 */
import { z } from "zod";
import { join, sqltag as sql } from "@prisma/client/runtime/library";
import type { CoreHostSqlTransaction } from "@rental-os/core-host/postgres";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { CrmError, CrmSourceSchema } from "./contracts";
import { CrmCustomerSchema, CrmPartySchema } from "./customer-contracts";
import { CrmContactSchema } from "./contact-contracts";
import { CrmContactPointSchema, type CrmContactPoint, type CrmContactPreference } from "./contact-point-contracts";
import { normalizeCrmContactPoint } from "./contact-point-service";
import { CrmOpportunityRecordSchema, CrmOpportunityStakeholderSchema } from "./opportunity-contracts";
import { CrmCustomerTaskSchema, CrmCustomerTaskVersionSchema } from "./customer-task-contracts";
import { CrmOpportunityTaskSchema } from "./opportunity-task-contracts";
import { CrmManualActivitySchema, CrmManualActivityVersionSchema } from "./manual-activity-contracts";
import { CrmStoredCustomerMergeResultSchema, type CommitCrmCustomerMerge, type CrmStoredCustomerMergePreview,
  type CrmCustomerMergePreferenceConflict, type CrmStoredCustomerMergeResult } from "./customer-merge-contracts";
import { commitCrmMergeMaintenanceDates, verifyCrmMergeMaintenanceDates } from "./maintenance-date-merge";

const json = (value: unknown) => typeof value === "string" ? JSON.parse(value) : value;
type ValueRow = { id: string; revision: number | bigint; value: unknown; hash: string };
type PointRow = ValueRow & { customerId: string; contactId: string | null; kind: string; normalized: string; active: boolean | number | bigint };
const increment = (value: number) => {
  if (!Number.isSafeInteger(value) || value < 1 || value >= Number.MAX_SAFE_INTEGER) throw new CrmError("revision_conflict", "合并引用修订不能继续递增");
  return value + 1;
};
function pointValue(row: PointRow) {
  const point = CrmContactPointSchema.parse(json(row.value));
  if (point.id !== row.id || point.customerId !== row.customerId || point.contactId !== (row.contactId ?? undefined)
    || point.kind !== row.kind || point.revision !== Number(row.revision) || Boolean(row.active) !== !point.retiredAt
    || normalizeCrmContactPoint(point.kind, point.value) !== row.normalized || point.mergedIntoId
    || new Set(point.preferences.map(item => `${item.channel}:${item.purpose}`)).size !== point.preferences.length
    || point.preferences.some(item => item.decision === "allowed" && item.scope !== "relationship"))
    throw new CrmError("state_conflict", "合并联系点与原关系、规范化地址或偏好不一致");
  return point;
}
async function pointRows(tx: CoreHostSqlTransaction, tenantId: string, sourceId: string, targetId: string) {
  const rows = await tx.$queryRaw<PointRow[]>`SELECT id,"customer_id" AS "customerId","contact_id" AS "contactId",kind,normalized,active,revision,value,
    encode(sha256("convert_to"(CAST(value AS TEXT), 'UTF8')), 'hex') AS hash FROM "crm_contact_points"
    WHERE "tenant_id"=${tenantId} AND "customer_id" IN (${sourceId},${targetId}) ORDER BY "customer_id",id LIMIT 501 FOR UPDATE`;
  if (rows.length > 500) throw new CrmError("state_conflict", "联系点超过完整合并核定范围");
  return rows.map(row => ({ row, point: pointValue(row) }));
}
function combined(source: CrmContactPoint, target: CrmContactPoint): CrmCustomerMergePreferenceConflict[] {
  const channels = source.kind === "email" ? ["email"] as const : ["call", "sms"] as const;
  return channels.flatMap(channel => (["sales_follow_up", "service", "marketing"] as const).map(purpose => {
    const sourceDecision = source.preferences.find(item => item.channel === channel && item.purpose === purpose)?.decision ?? "unknown";
    const targetDecision = target.preferences.find(item => item.channel === channel && item.purpose === purpose)?.decision ?? "unknown";
    const retireTarget = Boolean(source.retiredAt || target.retiredAt);
    const effectiveDecision = retireTarget || sourceDecision === "denied" || targetDecision === "denied" ? "denied"
      : sourceDecision === "allowed" && targetDecision === "allowed" ? "allowed" : "unknown";
    return { sourcePointId: source.id, targetPointId: target.id, channel, purpose, sourceDecision, targetDecision, effectiveDecision, retireTarget };
  }));
}
export async function readCrmMergePointConflicts(tx: CoreHostSqlTransaction, tenantId: string, sourceId: string, targetId: string) {
  const values = await pointRows(tx, tenantId, sourceId, targetId), result: CrmCustomerMergePreferenceConflict[] = [];
  for (const source of values.filter(item => item.point.customerId === sourceId && !item.point.contactId)) {
    const target = values.find(item => item.point.customerId === targetId && !item.point.contactId
      && item.point.kind === source.point.kind && item.row.normalized === source.row.normalized);
    if (target) result.push(...combined(source.point, target.point).filter(item => item.sourceDecision !== item.targetDecision || item.retireTarget));
  }
  return result;
}

/** 当前列表不再覆盖旧联系人锚点和被合并点，提交前仍逐项核这些保留事实及原参与关系。 */
export async function verifyCrmMergeRetainedFacts(tx: CoreHostSqlTransaction, result: CrmStoredCustomerMergeResult) {
  await verifyCrmMergeMaintenanceDates(tx, result);
  const tenant = result.tenantId;
  for (const change of result.changes) {
    const after = change.after as Record<string, unknown>;
    if (change.recordType === "contact") {
      const retained = after.retained as z.infer<typeof CrmContactSchema>;
      const [row] = await tx.$queryRaw<Array<{ value: unknown }>>`SELECT value FROM "crm_contact_relations"
        WHERE "tenant_id"=${tenant} AND "customer_id"=${result.receipt.sourceId} AND id=${change.id}`;
      if (!row || requestFingerprint(json(row.value)) !== requestFingerprint(retained)) throw new CrmError("revision_conflict", "合并保留的原联系人锚点已变化");
    } else if (change.recordType === "contact-point") {
      const [row] = await tx.$queryRaw<Array<{ value: unknown }>>`SELECT value FROM "crm_contact_points" WHERE "tenant_id"=${tenant} AND id=${change.id}`;
      if (!row || requestFingerprint(json(row.value)) !== requestFingerprint(change.after)) throw new CrmError("revision_conflict", "合并联系点或严格偏好已变化");
    } else if (change.recordType === "opportunity" && "stakeholder" in after) {
      const [row] = await tx.$queryRaw<Array<{ value: unknown }>>`SELECT value FROM "crm_opportunity_stakeholders"
        WHERE "tenant_id"=${tenant} AND "opportunity_id"=${change.id} AND "relation_key"=${after.relationKey as string}`;
      if (!row || requestFingerprint(json(row.value)) !== requestFingerprint(after.stakeholder)) throw new CrmError("revision_conflict", "合并后的商机参与关系已变化");
    }
  }
  const mappings = await tx.$queryRaw<Array<{ sourcePointId: string; targetPointId: string }>>`SELECT "source_point_id" AS "sourcePointId","target_point_id" AS "targetPointId"
    FROM "crm_customer_merge_point_mappings" WHERE "tenant_id"=${tenant} AND "merge_id"=${result.receipt.mergeId} ORDER BY "source_point_id"`;
  if (requestFingerprint(mappings) !== requestFingerprint([...result.pointMappings].sort((a,b) => a.sourcePointId < b.sourcePointId ? -1 : 1)))
    throw new CrmError("revision_conflict", "原联系点合并映射已变化");
}
export async function readCrmCustomerMergeResult(tx: CoreHostSqlTransaction, tenantId: string, lookup: { operationId?: string; previewId?: string }) {
  if (!lookup.operationId && !lookup.previewId) throw new Error("merge_result_requires_original_id");
  const [row] = await tx.$queryRaw<Array<{ id: string; actorId: string; sourceId: string; targetId: string; sourcePartyId: string; targetPartyId: string;
    sourceRevision: number | bigint; targetRevision: number | bigint; previewId: string; operationId: string; at: Date; fingerprint: string; value: unknown }>>`
    SELECT id,"actor_id" AS "actorId","source_id" AS "sourceId","target_id" AS "targetId","source_party_id" AS "sourcePartyId","target_party_id" AS "targetPartyId",
      "source_revision" AS "sourceRevision","target_revision" AS "targetRevision","preview_id" AS "previewId","operation_id" AS "operationId","created_at" AS at,fingerprint,value
    FROM "crm_customer_merge_results" WHERE "tenant_id"=${tenantId}
      AND (CAST(${lookup.operationId ?? null} AS TEXT) IS NULL OR "operation_id"=${lookup.operationId ?? null})
      AND (CAST(${lookup.previewId ?? null} AS TEXT) IS NULL OR "preview_id"=${lookup.previewId ?? null})`;
  if (!row) return undefined;
  const value = CrmStoredCustomerMergeResultSchema.parse(json(row.value)), receipt = value.receipt;
  if (value.tenantId !== tenantId || value.actorId !== row.actorId || value.fingerprint !== row.fingerprint || receipt.mergeId !== row.id
    || receipt.operationId !== row.operationId || receipt.previewId !== row.previewId || receipt.sourceId !== row.sourceId || receipt.targetId !== row.targetId
    || value.source.id !== row.sourceId || value.target.id !== row.targetId || value.source.partyId !== row.sourcePartyId || value.target.partyId !== row.targetPartyId
    || value.source.mergedIntoId !== row.targetId || value.source.mergedAt !== receipt.at || value.target.mergedIntoId
    || receipt.sourceRevision !== Number(row.sourceRevision) || receipt.targetRevision !== Number(row.targetRevision)
    || value.source.revision !== receipt.sourceRevision || value.target.revision !== receipt.targetRevision || !(row.at instanceof Date) || row.at.toISOString() !== receipt.at
    || value.preview.id !== receipt.previewId || value.preview.actorId !== value.actorId || value.command.operationId !== receipt.operationId
    || value.fingerprint !== requestFingerprint([tenantId, value.actorId, "customer.merge", receipt.previewId, value.command]))
    throw new CrmError("state_conflict", "原客户合并结果与映射、预览或操作身份不一致");
  return value;
}

export async function commitCrmCustomerReferences(tx: CoreHostSqlTransaction, input: { tenantId: string; userId: string;
  preview: CrmStoredCustomerMergePreview; command: CommitCrmCustomerMerge; fingerprint: string; mergeId: string; at: string }): Promise<CrmStoredCustomerMergeResult> {
  const { tenantId, userId, preview, command, fingerprint, mergeId, at } = input, { source, target, references } = preview.snapshot;
  const origin = { mergeId, customerId: source.id, at }, changes: CrmStoredCustomerMergeResult["changes"] = [], pointMappings: CrmStoredCustomerMergeResult["pointMappings"] = [];
  const ensure = (count: number) => { if (count !== 1) throw new CrmError("revision_conflict", "合并引用在提交前已变化"); };
  const match = (kind: CrmStoredCustomerMergeResult["changes"][number]["recordType"], row: ValueRow) => {
    const ref = references.find(ref => ref.recordType === kind && ref.id === row.id && ref.customerId === source.id);
    if (!ref || ref.revision !== Number(row.revision) || ref.contentHash !== row.hash) throw new CrmError("revision_conflict", "引用与原合并预览不一致");
  };
  const fields = { ...target };
  for (const key of ["name", "sourceId", "lifecycle", "region", "industry"] as const) Object.assign(fields, { [key]: command.fieldChoices[key] === "source" ? source[key] : target[key] });
  fields.tags = command.fieldChoices.tags === "union" ? [...new Set([...target.tags, ...source.tags])]
    : command.fieldChoices.tags === "source" ? source.tags : target.tags;
  if (fields.tags.length > 20 || new Set(fields.tags).size !== fields.tags.length) throw new CrmError("state_conflict", "合并标签超过20项或重复，请调整明确去向");
  if (fields.sourceId !== target.sourceId) {
    const [row] = await tx.$queryRaw<Array<{ sources: unknown }>>`SELECT sources FROM "crm_settings" WHERE "tenant_id"=${tenantId}`;
    if (!row || !z.array(CrmSourceSchema).min(1).max(100).parse(json(row.sources)).some(item => item.id === fields.sourceId && item.active))
      throw new CrmError("state_conflict", "合并所选来源当前已停用，请保留有效来源");
  }
  const mergedTarget = CrmCustomerSchema.parse({ ...fields, revision: increment(target.revision), updatedBy: userId, updatedAt: at });
  const mergedSource = CrmCustomerSchema.parse({ ...source, revision: increment(source.revision), updatedBy: userId, updatedAt: at, mergedIntoId: target.id, mergedAt: at });
  const partyRows = await tx.$queryRaw<Array<{ id: string; value: unknown }>>`SELECT id,value FROM "crm_parties"
    WHERE "tenant_id"=${tenantId} AND id IN (${source.partyId},${target.partyId}) ORDER BY id FOR UPDATE`;
  const parties = partyRows.map(row => CrmPartySchema.parse(json(row.value)));
  if (parties.length !== 2 || parties.some(party => party.tenantId !== tenantId || party.mergedIntoId)
    || !parties.some(party => party.id === source.partyId && party.kind === source.kind) || !parties.some(party => party.id === target.partyId && party.kind === target.kind))
    throw new CrmError("state_conflict", "合并主体与原客户关系不一致");
  const points = await pointRows(tx, tenantId, source.id, target.id);
  const contacts = await tx.$queryRaw<Array<ValueRow & { personId: string; active: boolean | number | bigint }>>`SELECT id,"person_id" AS "personId",active,revision,value,
    encode(sha256("convert_to"(CAST(value AS TEXT), 'UTF8')), 'hex') AS hash FROM "crm_contact_relations" WHERE "tenant_id"=${tenantId} AND "customer_id"=${source.id} ORDER BY id FOR UPDATE`;
  for (const row of contacts) {
    match("contact", row); const original = CrmContactSchema.parse(json(row.value));
    if (original.customerId !== source.id || original.id !== row.id || original.revision !== Number(row.revision) || Boolean(row.active) !== !original.endedAt)
      throw new CrmError("state_conflict", "原联系人关系与合并引用不一致");
    const current = CrmContactSchema.parse({ ...original, customerId: target.id, revision: increment(original.revision), updatedBy: userId, updatedAt: at, customerMerge: origin });
    // 原复合外键仍锚定旧行；新增当前关系并停用旧关系，保留同一Person/关系ID和原收据，不删除旧锚点。
    const retained = CrmContactSchema.parse({ ...original, endedAt: original.endedAt ?? at, revision: increment(original.revision), updatedBy: userId, updatedAt: at, customerMerge: origin });
    ensure(await tx.$executeRaw`UPDATE "crm_contact_relations" SET active=FALSE,revision=${retained.revision},value=CAST(${JSON.stringify(retained)} AS JSONB)
      WHERE "tenant_id"=${tenantId} AND "customer_id"=${source.id} AND id=${row.id} AND revision=${original.revision}`);
    ensure(await tx.$executeRaw`INSERT INTO "crm_contact_relations" ("tenant_id","customer_id",id,"person_id",active,revision,value)
      VALUES (${tenantId},${target.id},${current.id},${row.personId},${!current.endedAt},${current.revision},CAST(${JSON.stringify(current)} AS JSONB))`);
    changes.push({ recordType: "contact", id: current.id, before: json(row.value), after: { current, retained } });
  }
  for (const item of points.filter(item => item.point.customerId === source.id)) {
    match("contact-point", item.row); const original = item.point;
    const duplicate = !original.contactId && points.find(candidate => candidate.point.customerId === target.id && !candidate.point.contactId
      && candidate.point.kind === original.kind && candidate.row.normalized === item.row.normalized);
    if (duplicate) {
      const preferences = [...duplicate.point.preferences], events: CrmContactPreference[] = [];
      let revision = duplicate.point.revision;
      for (const decision of combined(original, duplicate.point)) {
        const prior = preferences.find(item => item.channel === decision.channel && item.purpose === decision.purpose);
        // 未知不继承允许；明确拒绝优先。已在主点存在的证据保留，不为相同状态制造同意。
        if (decision.effectiveDecision === decision.targetDecision || decision.effectiveDecision === "allowed" || decision.retireTarget) continue;
        const event: CrmContactPreference = { channel: decision.channel, purpose: decision.purpose, decision: decision.effectiveDecision,
          scope: "relationship", source: `客户合并：${mergeId}`, observedAt: at, recordedBy: userId, recordedAt: at, revision: revision = increment(revision) };
        if (prior) preferences.splice(preferences.indexOf(prior), 1); preferences.push(event); events.push(event);
      }
      const retiredAt = duplicate.point.retiredAt ?? (original.retiredAt ? at : undefined);
      if (retiredAt !== duplicate.point.retiredAt && revision === duplicate.point.revision) revision = increment(revision);
      const current = CrmContactPointSchema.parse({ ...duplicate.point, preferences, ...(retiredAt ? { retiredAt } : {}), revision });
      if (revision !== duplicate.point.revision) {
        ensure(await tx.$executeRaw`UPDATE "crm_contact_points" SET active=${!current.retiredAt},revision=${current.revision},value=CAST(${JSON.stringify(current)} AS JSONB)
          WHERE "tenant_id"=${tenantId} AND "customer_id"=${target.id} AND id=${current.id} AND revision=${duplicate.point.revision}`);
        for (const event of events) ensure(await tx.$executeRaw`INSERT INTO "crm_contact_preference_events"
          ("tenant_id","point_id",revision,channel,purpose,decision,"evidence_scope",value)
          VALUES (${tenantId},${current.id},${event.revision},${event.channel},${event.purpose},${event.decision},${event.scope},CAST(${JSON.stringify(event)} AS JSONB))`);
        changes.push({ recordType: "contact-point", id: current.id, before: json(duplicate.row.value), after: current });
      }
      const retained = CrmContactPointSchema.parse({ ...original, retiredAt: original.retiredAt ?? at, revision: increment(original.revision), mergedIntoId: current.id, customerMerge: origin });
      ensure(await tx.$executeRaw`UPDATE "crm_contact_points" SET active=FALSE,revision=${retained.revision},value=CAST(${JSON.stringify(retained)} AS JSONB)
        WHERE "tenant_id"=${tenantId} AND "customer_id"=${source.id} AND id=${retained.id} AND revision=${original.revision}`);
      pointMappings.push({ sourcePointId: original.id, targetPointId: current.id });
      changes.push({ recordType: "contact-point", id: original.id, before: json(item.row.value), after: retained });
    } else {
      const current = CrmContactPointSchema.parse({ ...original, customerId: target.id, revision: increment(original.revision), customerMerge: origin });
      ensure(await tx.$executeRaw`UPDATE "crm_contact_points" SET "customer_id"=${target.id},revision=${current.revision},value=CAST(${JSON.stringify(current)} AS JSONB)
        WHERE "tenant_id"=${tenantId} AND "customer_id"=${source.id} AND id=${current.id} AND revision=${original.revision}`);
      changes.push({ recordType: "contact-point", id: original.id, before: json(item.row.value), after: current });
    }
  }
  const opportunities = await tx.$queryRaw<ValueRow[]>`SELECT id,revision,value,encode(sha256("convert_to"(CAST(value AS TEXT), 'UTF8')), 'hex') AS hash FROM "crm_opportunities"
    WHERE "tenant_id"=${tenantId} AND "customer_id"=${source.id} AND "owner_id"=${userId} ORDER BY id FOR UPDATE`;
  for (const row of opportunities) {
    match("opportunity", row); const original = CrmOpportunityRecordSchema.parse(json(row.value));
    if (original.customerId !== source.id || original.id !== row.id || original.ownerId !== userId || original.revision !== Number(row.revision))
      throw new CrmError("state_conflict", "商机与合并主关联不一致");
    const current = CrmOpportunityRecordSchema.parse({ ...original, customerId: target.id, revision: increment(original.revision), updatedAt: at, customerMerge: origin });
    ensure(await tx.$executeRaw`UPDATE "crm_opportunities" SET "customer_id"=${target.id},revision=${current.revision},value=CAST(${JSON.stringify(current)} AS JSONB),"migration_preview_fingerprint"=NULL
      WHERE "tenant_id"=${tenantId} AND "customer_id"=${source.id} AND id=${row.id} AND "owner_id"=${userId} AND revision=${original.revision}`);
    const stakeholderRows = await tx.$queryRaw<Array<{ relationKey: string; value: unknown }>>`SELECT "relation_key" AS "relationKey",value FROM "crm_opportunity_stakeholders"
      WHERE "tenant_id"=${tenantId} AND "opportunity_id"=${row.id} ORDER BY "relation_key" LIMIT 51 FOR UPDATE`;
    if (stakeholderRows.length > 50) throw new CrmError("state_conflict", "商机参与关系超过完整合并核定范围");
    for (const stakeholderRow of stakeholderRows) {
      const before = CrmOpportunityStakeholderSchema.parse(json(stakeholderRow.value));
      if (stakeholderRow.relationKey !== (before.contactId ? `contact:${before.contactId}` : "customer")) throw new CrmError("state_conflict", "商机参与关系与索引不一致");
      const after = CrmOpportunityStakeholderSchema.parse({ ...before, pointIds: [...new Set(before.pointIds.map(id => pointMappings.find(item => item.sourcePointId === id)?.targetPointId ?? id))] });
      if (requestFingerprint(before) !== requestFingerprint(after)) ensure(await tx.$executeRaw`UPDATE "crm_opportunity_stakeholders" SET value=CAST(${JSON.stringify(after)} AS JSONB)
        WHERE "tenant_id"=${tenantId} AND "opportunity_id"=${row.id} AND "relation_key"=${stakeholderRow.relationKey}`);
      // 参与关系快照留在商机恢复证据内，不改阶段事件或关闭快照。
      changes.push({ recordType: "opportunity", id: current.id, before: { stakeholder: before, relationKey: stakeholderRow.relationKey }, after: { stakeholder: after, relationKey: stakeholderRow.relationKey } });
    }
    changes.push({ recordType: "opportunity", id: current.id, before: json(row.value), after: current });
  }
  const activities = await tx.$queryRaw<ValueRow[]>`SELECT id,revision,value,encode(sha256("convert_to"(CAST(value AS TEXT), 'UTF8')), 'hex') AS hash FROM "crm_manual_activities"
    WHERE "tenant_id"=${tenantId} AND "object_type"='customer' AND "object_id"=${source.id} ORDER BY id FOR UPDATE`;
  for (const row of activities) {
    match("activity", row); const original = CrmManualActivitySchema.parse(json(row.value));
    if (original.id !== row.id || original.revision !== Number(row.revision) || original.scope.objectType !== "customer" || original.scope.objectId !== source.id)
      throw new CrmError("state_conflict", "手工活动与原合并引用不一致");
    const current = CrmManualActivitySchema.parse({ ...original, scope: { objectType: "customer", objectId: target.id }, revision: increment(original.revision), customerMerge: origin });
    ensure(await tx.$executeRaw`UPDATE "crm_manual_activities" SET "object_id"=${target.id},revision=${current.revision},value=CAST(${JSON.stringify(current)} AS JSONB)
      WHERE "tenant_id"=${tenantId} AND "object_type"='customer' AND "object_id"=${source.id} AND id=${row.id} AND revision=${original.revision}`);
    const version = CrmManualActivityVersionSchema.parse({ activity: current, action: "merged", actorId: userId, at, reason: preview.reason });
    ensure(await tx.$executeRaw`INSERT INTO "crm_manual_activity_versions" ("tenant_id","activity_id",revision,value) VALUES (${tenantId},${row.id},${current.revision},CAST(${JSON.stringify(version)} AS JSONB))`);
    changes.push({ recordType: "activity", id: current.id, before: json(row.value), after: current });
  }
  const tasks = await tx.$queryRaw<ValueRow[]>`SELECT id,revision,value,encode(sha256("convert_to"(CAST(value AS TEXT), 'UTF8')), 'hex') AS hash FROM "crm_customer_tasks"
    WHERE "tenant_id"=${tenantId} AND "customer_id"=${source.id} ORDER BY id FOR UPDATE`;
  for (const row of tasks) {
    match("customer-task", row); const original = CrmCustomerTaskSchema.parse(json(row.value));
    if (original.customerId !== source.id || original.id !== row.id || original.revision !== Number(row.revision) || original.assigneeId !== userId)
      throw new CrmError("state_conflict", "客户待办与合并范围不一致");
    const current = CrmCustomerTaskSchema.parse({ ...original, customerId: target.id, revision: increment(original.revision), updatedAt: at, customerMerge: origin,
      scheduleRevision: original.scheduleRevision ?? (original.state === "pending" ? original.revision : original.revision - 1),
      reminderParentId: original.reminderParentId ?? source.id });
    ensure(await tx.$executeRaw`UPDATE "crm_customer_tasks" SET "customer_id"=${target.id},revision=${current.revision},value=CAST(${JSON.stringify(current)} AS JSONB)
      WHERE "tenant_id"=${tenantId} AND "customer_id"=${source.id} AND id=${row.id} AND revision=${original.revision} AND "assignee_id"=${userId}`);
    const version = CrmCustomerTaskVersionSchema.parse({ task: current, action: "merged", actorId: userId, at, reason: preview.reason });
    ensure(await tx.$executeRaw`INSERT INTO "crm_customer_task_versions" ("tenant_id","task_id",revision,value) VALUES (${tenantId},${row.id},${current.revision},CAST(${JSON.stringify(version)} AS JSONB))`);
    changes.push({ recordType: "customer-task", id: current.id, before: json(row.value), after: current });
  }
  for (const opportunity of opportunities) {
    const rows = await tx.$queryRaw<ValueRow[]>`SELECT id,revision,value,encode(sha256("convert_to"(CAST(value AS TEXT), 'UTF8')), 'hex') AS hash FROM "crm_opportunity_tasks"
      WHERE "tenant_id"=${tenantId} AND "opportunity_id"=${opportunity.id} ORDER BY id FOR UPDATE`;
    for (const row of rows) {
      match("opportunity-task", row); const original = CrmOpportunityTaskSchema.parse(json(row.value));
      if (original.id !== row.id || original.customerId !== source.id || original.opportunityId !== opportunity.id || original.revision !== Number(row.revision) || original.assigneeId !== userId)
        throw new CrmError("state_conflict", "商机待办与合并范围不一致");
      const current = CrmOpportunityTaskSchema.parse({ ...original, customerId: target.id, revision: increment(original.revision), updatedAt: at, customerMerge: origin,
        ...(original.state !== "pending" ? { resolutionRevision: original.resolutionRevision ?? original.revision } : {}),
        scheduleRevision: original.scheduleRevision ?? (original.state === "pending" ? original.revision : original.revision - 1) });
      ensure(await tx.$executeRaw`UPDATE "crm_opportunity_tasks" SET revision=${current.revision},value=CAST(${JSON.stringify(current)} AS JSONB)
        WHERE "tenant_id"=${tenantId} AND "opportunity_id"=${opportunity.id} AND id=${row.id} AND revision=${original.revision}`);
      changes.push({ recordType: "opportunity-task", id: current.id, before: json(row.value), after: current });
    }
  }
  changes.push(...await commitCrmMergeMaintenanceDates(tx, { tenantId, userId, preview, command, mergeId, at }));
  ensure(await tx.$executeRaw`UPDATE "crm_customers" SET name=${mergedTarget.name},lifecycle=${mergedTarget.lifecycle},revision=${mergedTarget.revision},value=CAST(${JSON.stringify(mergedTarget)} AS JSONB)
    WHERE "tenant_id"=${tenantId} AND id=${target.id} AND "owner_id"=${userId} AND revision=${target.revision} AND archived=FALSE AND (value #> '{mergedIntoId}') IS NULL`);
  ensure(await tx.$executeRaw`UPDATE "crm_customers" SET revision=${mergedSource.revision},value=CAST(${JSON.stringify(mergedSource)} AS JSONB)
    WHERE "tenant_id"=${tenantId} AND id=${source.id} AND "owner_id"=${userId} AND revision=${source.revision} AND archived=FALSE AND (value #> '{mergedIntoId}') IS NULL`);
  const originalParty = parties.find(party => party.id === source.partyId)!;
  const mergedParty = CrmPartySchema.parse({ ...originalParty, revision: increment(originalParty.revision), updatedBy: userId, updatedAt: at, mergedIntoId: target.partyId, mergedAt: at });
  ensure(await tx.$executeRaw`UPDATE "crm_parties" SET value=CAST(${JSON.stringify(mergedParty)} AS JSONB) WHERE "tenant_id"=${tenantId} AND id=${source.partyId} AND (value #> '{mergedIntoId}') IS NULL`);
  const receipt = { operationId: command.operationId, previewId: preview.id, mergeId, sourceId: source.id, targetId: target.id,
    sourceRevision: mergedSource.revision, targetRevision: mergedTarget.revision, action: "merged" as const, at };
  const result = CrmStoredCustomerMergeResultSchema.parse({ tenantId, actorId: userId, fingerprint, receipt, preview, command, parties,
    source: mergedSource, target: mergedTarget, changes, pointMappings });
  const serialized = JSON.stringify(result);
  if (Buffer.byteLength(serialized, "utf8") > 20 * 1024 * 1024) throw new CrmError("state_conflict", "合并恢复证据超过20MB，未提交部分结果");
  ensure(await tx.$executeRaw`INSERT INTO "crm_customer_merge_results"
    ("tenant_id",id,"preview_id","operation_id","actor_id","source_id","target_id","source_party_id","target_party_id","source_revision","target_revision","created_at",fingerprint,value)
    VALUES (${tenantId},${mergeId},${preview.id},${command.operationId},${userId},${source.id},${target.id},${source.partyId},${target.partyId},
      ${receipt.sourceRevision},${receipt.targetRevision},(CAST(${new Date(at)} AS TIMESTAMPTZ) AT TIME ZONE 'UTC'),${fingerprint},CAST(${serialized} AS JSONB))`);
  for (const mapping of pointMappings) ensure(await tx.$executeRaw`INSERT INTO "crm_customer_merge_point_mappings" ("tenant_id","source_point_id","target_point_id","merge_id")
    VALUES (${tenantId},${mapping.sourcePointId},${mapping.targetPointId},${mergeId})`);
  return result;
}
