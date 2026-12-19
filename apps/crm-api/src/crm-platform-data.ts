/** CRM 宿主的公共事实适配。沿原 Auth 数据、成员分配和自动化/协作原账锁定事实，不授 CRM 业务权限。
 * 所有 SQL 固定且参数化；Core 只消费端口。独立分池/远程复权须由宿主替换此工厂。 */
import { ForbiddenException } from "@nestjs/common";
import { empty, join, sqltag as sql } from "@prisma/client/runtime/library";
import type { CoreHostSqlTransaction } from "@rental-os/core-host/postgres";
import { createPostgresCoreDeploymentAdmission } from "@rental-os/core-host/postgres-deployment-admission";
import type { CrmPlatformDataFactory } from "@rental-os/crm-core/platform-host";
export function createCrmPlatformData<Tx extends CoreHostSqlTransaction>(): CrmPlatformDataFactory<Tx> {
  return tx => ({
    // 原公共准入服务必须使用宿主的公共事实事务，Core 不把自身 Schema 的连接冒充公共读口。
    readCrmDeploymentAdmission: () => createPostgresCoreDeploymentAdmission(tx).readCurrent("crm"),
    async lockServiceMember(member, readUser) {
        if (!tx || "$transaction" in tx) throw new ForbiddenException("服务读取必须在原事务内");
        const tenants = await tx.$queryRaw<Array<{ status: string }>>`SELECT status::text AS status FROM "Tenant" WHERE id=${member.tenantId} FOR UPDATE`;
        const users = await tx.$queryRaw<Array<{ roleId: string | null }>>`SELECT "roleId" FROM "User" WHERE "tenantId"=${member.tenantId} AND id=${member.userId} FOR UPDATE`;
        if (tenants.length !== 1 || tenants[0].status.toLowerCase() !== "active" || users.length !== 1) throw new ForbiddenException("服务负责人租户或账号不可用");
        const memberships = await tx.$queryRaw<Array<{ roleId: string }>>`SELECT "roleId" FROM "UserRole" WHERE "userId"=${member.userId} ORDER BY "roleId" FOR UPDATE`;
        const roles = new Set(memberships.map(row => row.roleId)); if (users[0].roleId) roles.add(users[0].roleId);
        for (const roleId of [...roles].sort()) {
          const current = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM "Role" WHERE "tenantId"=${member.tenantId} AND id=${roleId} FOR UPDATE`;
          if (current.length !== 1) throw new ForbiddenException("服务负责人角色已不可用");
          const permissions = await tx.$queryRaw<Array<{ permissionId: string }>>`SELECT "permissionId" FROM "RolePermission" WHERE "roleId"=${roleId} ORDER BY "permissionId" FOR UPDATE`;
          for (const row of permissions) await tx.$queryRaw`SELECT id FROM "Permission" WHERE id=${row.permissionId} FOR UPDATE`;
        }
        const user = await readUser(member.userId);
        if (!user || user.id !== member.userId || user.tenantId !== member.tenantId || !user.isActive || user.isSaasAdmin || user.mustChangePassword)
          throw new ForbiddenException("服务负责人当前身份不可用");
        return user;
      
    },
    readCrmMemberAssignment<T>(parameters: readonly unknown[]): Promise<T> {
      if (parameters.length !== 2) throw new Error("CRM公共事实参数不完整");
      return tx.$queryRaw<T>(sql`SELECT state,revision,operation_id AS "operationId" FROM "platform_member_core_assignments" WHERE "tenant_id"=${parameters[0]} AND "core_id"='crm' AND "user_id"=${parameters[1]} FOR UPDATE`);
    },
    readCrmMemberAssignment2<T>(parameters: readonly unknown[]): Promise<T> {
      if (parameters.length !== 3) throw new Error("CRM公共事实参数不完整");
      return tx.$queryRaw<T>(sql`
      SELECT state,revision,"operation_id" AS "operationId" FROM "platform_member_core_assignments"
      WHERE "tenant_id"=${parameters[0]} AND "core_id"=${parameters[1]} AND "user_id"=${parameters[2]} FOR UPDATE`);
    },
    readPlatformFact<T>(parameters: readonly unknown[]): Promise<T> {
      if (parameters.length !== 2) throw new Error("CRM公共事实参数不完整");
      return tx.$queryRaw<T>(sql`
        SELECT state,revision,"operation_id" AS "operationId" FROM "platform_tenant_core_grants"
        WHERE "tenant_id"=${parameters[0]} AND "core_id"=${parameters[1]} FOR UPDATE`);
    },
    readPlatformFact2<T>(parameters: readonly unknown[]): Promise<T> {
      if (parameters.length !== 9) throw new Error("CRM公共事实参数不完整");
      return tx.$queryRaw<T>(sql`SELECT e.id FROM "automation_executions" e
        JOIN "AsyncJob" j ON j."tenantId"=e."tenantId" AND j.id=e.id
        JOIN "crm_first_followup_rules" r ON r."tenant_id"=e."tenantId" AND r."rule_id"=e."ruleId"
        JOIN "automation_rule_versions" v ON v."tenantId"=e."tenantId" AND v."ruleId"=e."ruleId" AND v.version=e."ruleVersion"
        JOIN "automation_events" source ON source."tenantId"=e."tenantId" AND source.id=e."eventId"
        JOIN "crm_customers" c ON c."tenant_id"=e."tenantId"
          AND c.id=(source.envelope #>> '{object,objectId}')
        WHERE e."tenantId"=${parameters[0]} AND r."owner_id"=${parameters[1]} AND v."delegateUserId"=${parameters[2]}
          AND c."owner_id"=${parameters[3]} AND (c.value #> '{mergedIntoId}') IS NULL
          AND source."coreId"='crm' AND source."eventType"='customer.created' AND source."eventVersion"=1 AND j."jobType"='automation.execute'
          ${(parameters[4] ? empty : sql`AND c.archived=FALSE`)} ${(parameters[5] ? sql`AND j.status=${parameters[6]}` : empty)} ${parameters[7]}
        ORDER BY j."createdAt" DESC,e.id DESC LIMIT ${parameters[8]}`);
    },
    readAutomationRule<T>(parameters: readonly unknown[]): Promise<T> {
      if (parameters.length !== 2) throw new Error("CRM公共事实参数不完整");
      return tx.$queryRaw<T>(sql`SELECT "updatedAt" FROM "automation_rules"
          WHERE "tenantId"=${parameters[0]} AND id=${parameters[1]}`);
    },
    readAutomationEvent<T>(parameters: readonly unknown[]): Promise<T> {
      if (parameters.length !== 2) throw new Error("CRM公共事实参数不完整");
      return tx.$queryRaw<T>(sql`
      SELECT envelope,fingerprint,"receiptReference" FROM "automation_events" WHERE "tenantId"=${parameters[0]} AND id=${parameters[1]}`);
    },
    readPlatformFact3<T>(parameters: readonly unknown[]): Promise<T> {
      if (parameters.length !== 2) throw new Error("CRM公共事实参数不完整");
      return tx.$queryRaw<T>(sql`SELECT o."operation_id" AS id FROM "crm_automation_execution_operations" o
        JOIN "automation_executions" e ON e."tenantId"=o."tenant_id" AND e.id=o."execution_id"
        WHERE o."tenant_id"=${parameters[0]} AND e."eventId"=${parameters[1]} LIMIT 1`);
    },
    readAutomationEvent2<T>(parameters: readonly unknown[]): Promise<T> {
      if (parameters.length !== 2) throw new Error("CRM公共事实参数不完整");
      return tx.$queryRaw<T>(sql`SELECT envelope FROM "automation_events" WHERE "tenantId"=${parameters[0]} AND id=${parameters[1]}`);
    },
    readCollaborationSteps<T>(parameters: readonly unknown[]): Promise<T> {
      if (parameters.length !== 2) throw new Error("CRM公共事实参数不完整");
      return tx.$queryRaw<T>(sql`SELECT "runId" FROM "collaboration_steps"
          WHERE "tenantId"=${parameters[0]} AND "automationExecutionId"=${parameters[1]}`);
    },
    readAutomationEvent3<T>(parameters: readonly unknown[]): Promise<T> {
      if (parameters.length !== 2) throw new Error("CRM公共事实参数不完整");
      return tx.$queryRaw<T>(sql`
        SELECT fingerprint,"receiptReference" FROM "automation_events" WHERE "tenantId"=${parameters[0]} AND id=${parameters[1]}`);
    },
    readAvailableCrmMembers<T>(parameters: readonly unknown[]): Promise<T> {
      if (parameters.length !== 7) throw new Error("CRM公共事实参数不完整");
      return tx.$queryRaw<T>(sql`
          SELECT u.id FROM "User" u INNER JOIN "platform_member_core_assignments" m
            ON m."tenant_id"=u."tenantId" AND m."user_id"=u.id AND m."core_id"=${parameters[0]} AND m.state='assigned'
          WHERE u."tenantId"=${parameters[1]} AND u.id>${parameters[2]} AND u.id<>${parameters[3]} AND u.id<>${parameters[4]}
            AND u."isActive"=TRUE AND u."isSaasAdmin"=FALSE AND u."mustChangePassword"=FALSE
            AND strpos(u."displayName", ${parameters[5]})>0 ORDER BY u.id LIMIT ${parameters[6]}`);
    },
    readPlatformFact4<T>(parameters: readonly unknown[]): Promise<T> {
      if (parameters.length !== 7) throw new Error("CRM公共事实参数不完整");
      return tx.$queryRaw<T>(sql`
          SELECT share."member_id" AS "memberId",share."owner_id" AS "ownerId",share."assignment_revision" AS "assignmentRevision",
            share.enabled,share.revision,m.revision AS "memberRevision"
          FROM "crm_customer_shares" share LEFT JOIN "platform_member_core_assignments" m
            ON m."tenant_id"=share."tenant_id" AND m."user_id"=share."member_id" AND m."core_id"=${parameters[0]} AND m.state='assigned'
          WHERE share."tenant_id"=${parameters[1]} AND share."customer_id"=${parameters[2]} AND share."member_id">${parameters[3]}
            AND (CAST(${parameters[4]} AS TEXT) IS NULL OR share."member_id"=${parameters[5]})
          ORDER BY share."member_id" LIMIT ${parameters[6]}`);
    },
    readCrmMemberAssignment3<T>(parameters: readonly unknown[]): Promise<T> {
      if (parameters.length !== 3) throw new Error("CRM公共事实参数不完整");
      return tx.$queryRaw<T>(sql`
            SELECT revision FROM "platform_member_core_assignments"
            WHERE "tenant_id"=${parameters[0]} AND "core_id"=${parameters[1]} AND "user_id"=${parameters[2]} AND state='assigned' FOR UPDATE`);
    },
    readCrmMemberAssignment4<T>(parameters: readonly unknown[]): Promise<T> {
      if (parameters.length !== 3) throw new Error("CRM公共事实参数不完整");
      return tx.$queryRaw<T>(sql`SELECT revision FROM "platform_member_core_assignments"
        WHERE "tenant_id"=${parameters[0]} AND "core_id"=${parameters[1]} AND "user_id"=${parameters[2]} AND state='assigned' FOR UPDATE`);
    },
    readAvailableCrmMembers2<T>(parameters: readonly unknown[]): Promise<T> {
      if (parameters.length !== 5) throw new Error("CRM公共事实参数不完整");
      return tx.$queryRaw<T>(sql`SELECT u.id FROM "User" u
          JOIN "platform_member_core_assignments" m ON m."tenant_id"=u."tenantId" AND m."user_id"=u.id AND m."core_id"=${parameters[0]} AND m.state='assigned'
          WHERE u."tenantId"=${parameters[1]} AND u."isActive"=TRUE AND u."mustChangePassword"=FALSE AND u."isSaasAdmin"=FALSE
            AND u.id>${parameters[2]} AND strpos(u."displayName", ${parameters[3]})>0 ORDER BY u.id LIMIT ${parameters[4]}`);
    },
    readCrmMemberAssignment5<T>(parameters: readonly unknown[]): Promise<T> {
      if (parameters.length !== 3) throw new Error("CRM公共事实参数不完整");
      return tx.$queryRaw<T>(sql`SELECT state FROM "platform_member_core_assignments"
          WHERE "tenant_id"=${parameters[0]} AND "core_id"=${parameters[1]} AND "user_id"=${parameters[2]} FOR UPDATE`);
    },
    lockTenant<T>(parameters: readonly unknown[]): Promise<T> {
      if (parameters.length !== 1) throw new Error("CRM公共事实参数不完整");
      return tx.$queryRaw<T>(sql`SELECT id FROM "Tenant" WHERE id=${parameters[0]} FOR UPDATE`);
    },
    readAvailableCrmMembers3<T>(parameters: readonly unknown[]): Promise<T> {
      if (parameters.length !== 4) throw new Error("CRM公共事实参数不完整");
      return tx.$queryRaw<T>(sql`SELECT u.id FROM "User" u
            JOIN "platform_member_core_assignments" m ON m."tenant_id"=u."tenantId" AND m."user_id"=u.id AND m."core_id"=${parameters[0]} AND m.state='assigned'
            WHERE u."tenantId"=${parameters[1]} AND u."isActive"=TRUE AND u."mustChangePassword"=FALSE AND u."isSaasAdmin"=FALSE
              AND u.id>${parameters[2]} AND strpos(u."displayName", ${parameters[3]})>0 ORDER BY u.id LIMIT 100`);
    },
    readAutomationRule2<T>(parameters: readonly unknown[]): Promise<T> {
      if (parameters.length !== 2) throw new Error("CRM公共事实参数不完整");
      return tx.$queryRaw<T>(sql`SELECT * FROM "automation_rules" WHERE "tenantId"=${parameters[0]} AND id=${parameters[1]} FOR UPDATE`);
    },
    readCrmMemberAssignment6<T>(parameters: readonly unknown[]): Promise<T> {
      if (parameters.length !== 3) throw new Error("CRM公共事实参数不完整");
      return tx.$queryRaw<T>(sql`SELECT state,revision,"operation_id" AS "operationId"
      FROM "platform_member_core_assignments" WHERE "tenant_id"=${parameters[0]} AND "core_id"=${parameters[1]} AND "user_id"=${parameters[2]} FOR UPDATE`);
    },
    readPlatformFact5<T>(parameters: readonly unknown[]): Promise<T> {
      if (parameters.length !== 13) throw new Error("CRM公共事实参数不完整");
      return tx.$queryRaw<T>(sql`SELECT EXISTS(SELECT 1 FROM "crm_outreach_intents" i
    ${(parameters[0] ? sql`LEFT JOIN "crm_outreach_deliveries" d ON d."tenant_id"=i."tenant_id" AND d."intent_id"=i.id` : empty)}
    WHERE i."tenant_id"=${parameters[1]} AND i."customer_id"=${parameters[2]} AND
      ${(parameters[3] ? sql`(i.state='pending_approval' OR i.state='approved' AND (d."intent_id" IS NULL OR d.state NOT IN ('accepted','not_accepted')))` : sql`i.state IN ('pending_approval','approved')`)})
    ${(parameters[4] ? sql`OR EXISTS(SELECT 1 FROM "crm_outreach_runs" WHERE "tenant_id"=${parameters[5]} AND "customer_id"=${parameters[6]}
      AND state IN ('running','waiting_approval','paused','requires_review'))` : empty)}
    ${(parameters[7] ? sql`OR EXISTS(SELECT 1 FROM "crm_outreach_rule_requests" r
      LEFT JOIN "automation_executions" e ON r."tenant_id"=e."tenantId" AND r."rule_id"=e."ruleId"
      LEFT JOIN "AsyncJob" j ON j."tenantId"=e."tenantId" AND j.id=e.id AND j."jobType"='automation.execute'
      WHERE r."tenant_id"=${parameters[8]} AND r."customer_id"=${parameters[9]}
        AND (r.enabled=TRUE OR j.status NOT IN ('success','failed','denied','cancelled','skipped')))` : empty)} ${(parameters[10] ? sql`OR EXISTS(SELECT 1 FROM "crm_outreach_feedback_pending" WHERE "tenant_id"=${parameters[11]} AND "customer_id"=${parameters[12]} AND state='pending')` : empty)} AS pending`);
    },
    readPlatformFact6<T>(parameters: readonly unknown[]): Promise<T> {
      if (parameters.length !== 2) throw new Error("CRM公共事实参数不完整");
      return tx.$queryRaw<T>(sql`SELECT state,revision,"operation_id" AS "operationId"
      FROM "platform_tenant_core_grants" WHERE "tenant_id"=${parameters[0]} AND "core_id"=${parameters[1]} FOR UPDATE`);
    },
    readPlatformFact7<T>(parameters: readonly unknown[]): Promise<T> {
      if (parameters.length !== 2) throw new Error("CRM公共事实参数不完整");
      return tx.$queryRaw<T>(sql`SELECT COUNT(*)::int AS total,
    COUNT(*) FILTER (WHERE e."dispatchedAt" IS NOT NULL)::int AS unresolved FROM "automation_executions" e
    JOIN "AsyncJob" j ON j."tenantId"=e."tenantId" AND j.id=e.id
    WHERE ${(parameters[0] ? empty : sql`e."tenantId"=${parameters[1]} AND`)} j."jobType"='automation.execute'
      AND (EXISTS(SELECT 1 FROM "crm_first_followup_rules" r WHERE r."tenant_id"=e."tenantId" AND r."rule_id"=e."ruleId")
        OR EXISTS(SELECT 1 FROM "crm_outreach_rule_requests" r WHERE r."tenant_id"=e."tenantId" AND r."rule_id"=e."ruleId")
        OR EXISTS(SELECT 1 FROM "crm_customer_segment_versions" r WHERE r."tenant_id"=e."tenantId" AND r."rule_id"=e."ruleId")
        OR EXISTS(SELECT 1 FROM "crm_maintenance_recipe_versions" r WHERE r."tenant_id"=e."tenantId" AND r."rule_id"=e."ruleId"))
      AND j.status NOT IN ('success','failed','denied','cancelled','skipped')`);
    },
    readPlatformFact8<T>(parameters: readonly unknown[]): Promise<T> {
      if (parameters.length !== 2) throw new Error("CRM公共事实参数不完整");
      return tx.$queryRaw<T>(sql`SELECT EXISTS(
    SELECT 1 FROM "automation_executions" e JOIN "AsyncJob" j ON j."tenantId"=e."tenantId" AND j.id=e.id
    JOIN "automation_events" source ON source."tenantId"=e."tenantId" AND source.id=e."eventId"
    WHERE e."tenantId"=${parameters[0]} AND j."jobType"='automation.execute' AND source."coreId"='crm' AND source."eventType"='customer.created'
      AND (source.envelope #>> '{object,objectId}') IN (${parameters[1]})
      AND j.status NOT IN ('success','failed','denied','cancelled','skipped')) AS pending`);
    },
    readCurrentCrmAssignment<T>(parameters: readonly unknown[]): Promise<T> {
      if (parameters.length !== 2) throw new Error("CRM公共事实参数不完整");
      return tx.$queryRaw<T>(sql`SELECT state, revision FROM "platform_member_core_assignments" WHERE "tenant_id"=${parameters[0]} AND "core_id"='crm' AND "user_id"=${parameters[1]} FOR SHARE`);
    },
    readCrmBindingVersion<T>(parameters: readonly unknown[]): Promise<T> {
      if (parameters.length !== 1) throw new Error("CRM公共事实参数不完整");
      return tx.$queryRaw<T>(sql`SELECT "data_version" AS "dataVersion" FROM "platform_core_bindings" WHERE "tenant_id"=${parameters[0]} AND "core_id"='crm' AND "container_type" IS NULL FOR SHARE`);
    }
  });
}
