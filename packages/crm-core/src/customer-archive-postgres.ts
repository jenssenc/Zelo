import { crmPlatformData } from "./platform-data-port";
/** 归档只有窄 UPDATE。客户父锁、全部依赖、原负责人资格、事件/收据/审计及末次复权同事务。 */
import { empty, sqltag as sql } from "@prisma/client/runtime/library";
import type { CoreHostSqlClient } from "@rental-os/core-host/postgres";
import type { PlatformCoreAccess, PlatformCoreTransaction } from "@rental-os/platform-core-host";
import type { AutomationIdentityReader } from "@rental-os/platform-server/automation";
import { hasEffectivePermission } from "@rental-os/platform-server/permission-match";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { CRM_CORE_ID, CrmError } from "./contracts";
import { CrmCustomerSchema } from "./customer-contracts";
import { CrmCustomerArchiveEventSchema } from "./customer-archive-contracts";
import { PostgresCrmRepository } from "./postgres";
import { PostgresCrmCustomerRepository } from "./customer-postgres";
import { lockCrmServiceMember } from "./collaboration-services";
import { requireCrmCustomerArchiveDependencies, type CrmPendingRecordUploads } from "./record-archive-dependencies";
import type { CrmCustomerArchiveExecution, CrmCustomerArchiveRequest, CrmCustomerArchiveUnit } from "./customer-archive-service";
import type { CrmCustomerAccess, CrmStoredCustomerReceipt } from "./customer-ports";

const json = (value: unknown) => typeof value === "string" ? JSON.parse(value) : value;
export function createPostgresCrmCustomerArchiveExecution<Tx extends PlatformCoreTransaction>(input: {
  database: CoreHostSqlClient<Tx>; users: AutomationIdentityReader<Tx>; access: PlatformCoreAccess<Tx>;
  authorize(tx: Tx, request: CrmCustomerArchiveRequest): Promise<CrmCustomerAccess & { revalidate(): Promise<void> }>;
  audit(tx: Tx, receipt: CrmStoredCustomerReceipt): Promise<void>;
  pendingRecordUploads?: CrmPendingRecordUploads<Tx>;
}): CrmCustomerArchiveExecution {
  return { run: (request, work) => input.database.$transaction(async tx => {
    const lease = await input.authorize(tx, request), { tenantId, userId } = lease;
    if (tenantId !== request.principal.tenantId || userId !== request.principal.subjectId || !lease.customerArchivesAvailable)
      throw new CrmError("denied", "客户归档事务主体或数据版本不可用");
    await new PostgresCrmRepository(tx, tenantId, async () => { throw Error("Archive cannot change CRM settings"); }).lockSettings();
    const original = new PostgresCrmCustomerRepository(tx, tenantId, receipt => input.audit(tx, receipt));
    const owners = new Map<string, string>();
    const observed = new Set<string>();
    const owner = async (id: string) => {
      const current = await lockCrmServiceMember(tx, input.users, { tenantId, userId: id });
      if (!["own", "all"].includes(current.dataScope) || !["read", "update"].every(action => hasEffectivePermission(current.permissions, `crm:customer:${action}`)))
        throw new CrmError("denied", "原负责人缺少当前客户经营权限，不能取消归档");
      await input.access.requireMember(tx, current, CRM_CORE_ID);
      const [assignment] = await crmPlatformData(tx).readCrmMemberAssignment4<Array<{ revision: number | bigint }>>([tenantId, CRM_CORE_ID, id]);
      if (!assignment) throw new CrmError("denied", "原负责人已失去 CRM 成员分配");
      return requestFingerprint([current.id, current.isActive, current.mustChangePassword, current.dataScope, [...current.permissions].sort(), String(assignment.revision)]);
    };
    const unit: CrmCustomerArchiveUnit = {
      available: Boolean(input.pendingRecordUploads),
      async current(id) {
        const currentId = request.purpose === "original_receipt" ? await original.resolveId(id) : id;
        if (!currentId) throw new CrmError("not_found", "原归档结果的当前客户不可读");
        const wide = request.action === "history" ? lease.profileRead === "tenant" || lease.archiveTenant : lease.archiveTenant;
        const [row] = await tx.$queryRaw<Array<{ id: string; partyId: string; ownerId: string; kind: string; name: string; lifecycle: string; revision: number | bigint; archived: boolean | number | bigint; value: unknown }>>(sql`
          SELECT id,"party_id" AS "partyId","owner_id" AS "ownerId",kind,name,lifecycle,revision,archived,value FROM "crm_customers"
          WHERE "tenant_id"=${tenantId} AND id=${currentId} ${wide ? empty : sql`AND "owner_id"=${userId}`} FOR UPDATE`);
        if (!row) throw new CrmError("not_found", "客户不在当前归档管理范围");
        const value = CrmCustomerSchema.parse(json(row.value));
        if (value.tenantId !== tenantId || value.id !== row.id || value.partyId !== row.partyId || value.ownerId !== row.ownerId || value.kind !== row.kind || value.name !== row.name || value.lifecycle !== row.lifecycle
          || value.revision !== Number(row.revision) || value.archived !== Boolean(row.archived)) throw new CrmError("state_conflict", "客户归档索引与原关系不一致");
        if (value.mergedIntoId) throw new CrmError("state_conflict", "已并入标识不能归档或取消归档，请进入当前获权主客户");
        return value;
      },
      async dependencies(id, now) { await requireCrmCustomerArchiveDependencies(tx, tenantId, id, now, input.pendingRecordUploads, lease.outreachIntentsAvailable, lease.outreachDeliveryAvailable, lease.outreachRunsAvailable, lease.outreachRulesAvailable, lease.outreachPendingFeedbackAvailable); observed.add(id); },
      async qualifyOwner(id) { owners.set(id, await owner(id)); },
      async setArchived(previous, inputValue, inputEvent) {
        const next = CrmCustomerSchema.parse(inputValue), event = CrmCustomerArchiveEventSchema.parse(inputEvent);
        if (!["archive", "unarchive"].includes(request.action) || previous.tenantId !== tenantId || next.updatedBy !== userId
          || previous.mergedIntoId || next.mergedIntoId || !observed.has(previous.id) || previous.revision + 1 !== next.revision || previous.archived === next.archived
          || next.archived !== (request.action === "archive") || previous.ownerId !== userId && !lease.archiveTenant
          || !next.archived && !owners.has(previous.ownerId)
          || requestFingerprint({ ...next, archived: previous.archived, revision: previous.revision, updatedAt: previous.updatedAt, updatedBy: previous.updatedBy }) !== requestFingerprint(previous)
          || event.customerId !== previous.id || event.revision !== next.revision || event.ownerId !== previous.ownerId || event.actorId !== userId
          || event.at !== next.updatedAt || event.action !== (next.archived ? "archived" : "unarchived"))
          throw new CrmError("state_conflict", "归档不能改写客户业务字段、归属或原关系");
        const changed = await tx.$executeRaw`UPDATE "crm_customers" SET archived=${next.archived},revision=${next.revision},value=CAST(${JSON.stringify(next)} AS JSONB)
          WHERE "tenant_id"=${tenantId} AND id=${previous.id} AND "owner_id"=${previous.ownerId} AND archived=${previous.archived}
            AND revision=${previous.revision} AND (value #> '{mergedIntoId}') IS NULL`;
        if (changed !== 1) throw new CrmError("revision_conflict", "客户归档状态或归属在提交前变化");
        const written = await tx.$executeRaw`INSERT INTO "crm_customer_archive_events" ("tenant_id","customer_id",revision,"operation_id",value)
          VALUES (${tenantId},${next.id},${next.revision},${event.operationId},CAST(${JSON.stringify(event)} AS JSONB))`;
        if (written !== 1) throw new CrmError("state_conflict", "客户归档原事件未保存");
      },
      async history(id, before, limit) {
        const rows = await tx.$queryRaw<Array<{ revision: number | bigint; operationId: string; value: unknown }>>(sql`SELECT revision,"operation_id" AS "operationId",value
          FROM "crm_customer_archive_events" WHERE "tenant_id"=${tenantId} AND "customer_id"=${id}
          ${before ? sql`AND revision<${before}` : empty} ORDER BY revision DESC LIMIT ${limit}`);
        return rows.map(row => { const event = CrmCustomerArchiveEventSchema.parse(json(row.value));
          if (event.customerId !== id || event.revision !== Number(row.revision) || event.operationId !== row.operationId)
            throw new CrmError("state_conflict", "客户归档原事件不一致"); return event; });
      },
      original: id => original.receipt(id), save: receipt => original.saveReceipt(receipt)
    };
    const result = await work(unit);
    for (const [id, fingerprint] of owners) if (await owner(id) !== fingerprint) throw new CrmError("denied", "取消归档提交前原负责人资格变化");
    await lease.revalidate(); return result;
  }, { isolationLevel: "ReadCommitted", timeout: 30_000 }) };
}
