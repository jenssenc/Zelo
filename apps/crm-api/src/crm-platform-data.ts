/** CRM 的平台事实与本地业务读取分别使用正式平台读口和原 Core 事务。
 * 固定 fact 不传 SQL 或执行函数；跨界组合复核版本、摘要和本地范围，不授业务权限。 */
import { ForbiddenException } from "@nestjs/common";
import { empty, join, Sql, sqltag as sql } from "@prisma/client/runtime/library";
import type { CoreHostSqlTransaction } from "@rental-os/core-host/postgres";
import { createPostgresCoreDeploymentAdmission } from "@rental-os/core-host/postgres-deployment-admission";
import type { CrmPlatformDataFactory } from "@rental-os/crm-core/platform-host";
import { assertPlatformFactObservation, PlatformBridgeError, PlatformFactRequestSchema, platformBridgeSha256,
  type PlatformFactBridge, type PlatformFactRequest } from "@rental-os/core-contracts/platform-bridge";

export interface CrmPlatformFactSource {
  targetVersion: string; bridge: PlatformFactBridge;
  /** 原平台管理绑定供部署/全局移除观察使用；普通读口仍核参数租户。 */
  tenantId?: string;
}
type Parameters = readonly unknown[];
type Rows = Array<Record<string, unknown>>;
const unavailable = () => new PlatformBridgeError("unavailable", "CRM平台事实来源不可用");
const conflict = () => new PlatformBridgeError("version_conflict", "CRM平台或本地事实在组合期间变化");
function count(p: Parameters, size: number): void { if (p.length !== size) throw new Error("CRM公共事实参数不完整"); }
function rows(value: unknown): Rows {
  if (!Array.isArray(value) || value.some(row => !row || typeof row !== "object" || Array.isArray(row))) throw unavailable();
  return value;
}
function identifier(value: unknown): string { if (typeof value !== "string" || !value) throw unavailable(); return value; }
function timestamp(value: unknown): Date {
  const actual = value instanceof Date ? value : typeof value === "string" ? new Date(value) : undefined;
  if (!actual || !Number.isFinite(actual.getTime())) throw unavailable(); return actual;
}
function restored<T>(value: unknown): T {
  return rows(value).map(original => {
    const row = { ...original };
    for (const key of ["createdAt", "updatedAt", "deletedAt", "scheduleCursor"])
      if (row[key] != null) row[key] = timestamp(row[key]);
    if (typeof row.revision === "string") {
      if (!/^\d+$/u.test(row.revision)) throw unavailable(); row.revision = BigInt(row.revision);
    }
    return row;
  }) as T;
}
// 旧窄端口仅这两处接受官方 Sql；只解码原闭集形状，不能传 SQL 到远程。
function executionCursor(value: unknown): { createdAt: string; id: string } | null {
  if (!(value instanceof Sql)) throw unavailable();
  if (!value.values.length && value.strings.length === 1 && value.strings[0] === "") return null;
  const expected = `AND (j."createdAt"<(CAST(? AS TIMESTAMPTZ) AT TIME ZONE 'UTC') OR (j."createdAt"=(CAST(? AS TIMESTAMPTZ) AT TIME ZONE 'UTC') AND e.id<?))`;
  if (value.values.length !== 3 || value.strings.join("?").replace(/\s+/gu, " ").trim() !== expected
    || !(value.values[0] instanceof Date) || !(value.values[1] instanceof Date)) throw unavailable();
  const first = timestamp(value.values[0]), second = timestamp(value.values[1]);
  if (first.getTime() !== second.getTime()) throw unavailable();
  return { createdAt: first.toISOString(), id: identifier(value.values[2]) };
}
function executionIds(value: unknown): string[] {
  if (!(value instanceof Sql) || !value.values.length || value.strings.length !== value.values.length + 1
    || value.strings[0] !== "" || value.strings.at(-1) !== "" || value.strings.slice(1, -1).some(part => part !== ",")) throw unavailable();
  return value.values.map(identifier);
}
const fieldIds = (value: unknown, field: string) => rows(value).map(row => identifier(row[field]));
function batches<T>(values: readonly T[], size = 256): T[][] {
  const result: T[][] = []; for (let offset = 0; offset < values.length; offset += size) result.push(values.slice(offset, offset + size));
  return result.length ? result : [[]];
}

function nativePlatformFacts(tx: CoreHostSqlTransaction) {
  return {
    // 原公共准入服务必须使用宿主的公共事实事务，Core 不把自身 Schema 的连接冒充公共读口。
    readCrmDeploymentAdmission: () => createPostgresCoreDeploymentAdmission(tx).readCurrent("crm"),
    async lockServiceMember(parameters: readonly unknown[]) {
        count(parameters, 2);
        const member = { tenantId: parameters[0], userId: parameters[1] };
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
        return true;
      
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
    readPlatformFact6<T>(parameters: readonly unknown[]): Promise<T> {
      if (parameters.length !== 2) throw new Error("CRM公共事实参数不完整");
      return tx.$queryRaw<T>(sql`SELECT state,revision,"operation_id" AS "operationId"
      FROM "platform_tenant_core_grants" WHERE "tenant_id"=${parameters[0]} AND "core_id"=${parameters[1]} FOR UPDATE`);
    },
    readPlatformFact8<T>(parameters: readonly unknown[]): Promise<T> {
      if (parameters.length !== 2) throw new Error("CRM公共事实参数不完整");
      return tx.$queryRaw<T>(sql`SELECT EXISTS(
    SELECT 1 FROM "automation_executions" e JOIN "AsyncJob" j ON j."tenantId"=e."tenantId" AND j.id=e.id
    JOIN "automation_events" source ON source."tenantId"=e."tenantId" AND source.id=e."eventId"
    WHERE e."tenantId"=${parameters[0]} AND j."jobType"='automation.execute' AND source."coreId"='crm' AND source."eventType"='customer.created'
      AND (source.envelope #>> '{object,objectId}') IN (${join(parameters[1] as string[])})
      AND j.status NOT IN ('success','failed','denied','cancelled','skipped')) AS pending`);
    },
    readCurrentCrmAssignment<T>(parameters: readonly unknown[]): Promise<T> {
      if (parameters.length !== 2) throw new Error("CRM公共事实参数不完整");
      return tx.$queryRaw<T>(sql`SELECT state, revision FROM "platform_member_core_assignments" WHERE "tenant_id"=${parameters[0]} AND "core_id"='crm' AND "user_id"=${parameters[1]} FOR SHARE`);
    },
    readCrmBindingVersion<T>(parameters: readonly unknown[]): Promise<T> {
      if (parameters.length !== 1) throw new Error("CRM公共事实参数不完整");
      return tx.$queryRaw<T>(sql`SELECT "data_version" AS "dataVersion" FROM "platform_core_bindings" WHERE "tenant_id"=${parameters[0]} AND "core_id"='crm' AND "container_type" IS NULL FOR SHARE`);
    },
    executionsPage<T>(p: readonly unknown[]): Promise<T> {
      count(p, 7); const rules = p[2] as string[];
      return tx.$queryRaw<T>(sql`SELECT e.id,j."createdAt",source.envelope #>> '{object,objectId}' AS "customerId"
        FROM "automation_executions" e JOIN "AsyncJob" j ON j."tenantId"=e."tenantId" AND j.id=e.id
        JOIN "automation_rule_versions" v ON v."tenantId"=e."tenantId" AND v."ruleId"=e."ruleId" AND v.version=e."ruleVersion"
        JOIN "automation_events" source ON source."tenantId"=e."tenantId" AND source.id=e."eventId"
        WHERE e."tenantId"=${p[0]} AND v."delegateUserId"=${p[1]}
          AND ${rules.length ? sql`e."ruleId" IN (${join(rules)})` : sql`FALSE`}
          AND source."coreId"='crm' AND source."eventType"='customer.created' AND source."eventVersion"=1 AND j."jobType"='automation.execute'
          ${p[3] == null ? empty : sql`AND j.status=${p[3]}`}
          ${p[4] == null ? empty : sql`AND (j."createdAt"<CAST(${p[4]} AS TIMESTAMP(3)) OR (j."createdAt"=CAST(${p[4]} AS TIMESTAMP(3)) AND e.id<${p[5]}))`}
        ORDER BY j."createdAt" DESC,e.id DESC LIMIT ${p[6]}`);
    },
    eventExecutionsPage<T>(p: readonly unknown[]): Promise<T> {
      count(p, 4); return tx.$queryRaw<T>(sql`SELECT id FROM "automation_executions" WHERE "tenantId"=${p[0]}
        AND "eventId"=${p[1]} AND id>${p[2]} ORDER BY id LIMIT ${p[3]}`);
    },
    shareMembers<T>(p: readonly unknown[]): Promise<T> {
      count(p, 3); const members = p[2] as string[];
      return tx.$queryRaw<T>(sql`SELECT user_id AS "memberId",revision FROM "platform_member_core_assignments"
        WHERE tenant_id=${p[1]} AND core_id=${p[0]} AND state='assigned'
          AND ${members.length ? sql`user_id IN (${join(members)})` : sql`FALSE`} ORDER BY user_id`);
    },
    outreachPending<T>(p: readonly unknown[]): Promise<T> {
      count(p, 2); const rules = p[1] as string[];
      return tx.$queryRaw<T>(sql`SELECT EXISTS(SELECT 1 FROM "automation_executions" e JOIN "AsyncJob" j
        ON j."tenantId"=e."tenantId" AND j.id=e.id AND j."jobType"='automation.execute'
        WHERE e."tenantId"=${p[0]} AND ${rules.length ? sql`e."ruleId" IN (${join(rules)})` : sql`FALSE`}
          AND j.status NOT IN ('success','failed','denied','cancelled','skipped')) AS pending`);
    },
    removalExecutions<T>(p: readonly unknown[]): Promise<T> {
      count(p, 3);
      return tx.$queryRaw<T>(sql`SELECT COUNT(*)::int AS total,COUNT(*) FILTER (WHERE e."dispatchedAt" IS NOT NULL)::int AS unresolved
        FROM "automation_executions" e JOIN "AsyncJob" j ON j."tenantId"=e."tenantId" AND j.id=e.id
        JOIN jsonb_to_recordset(CAST(${JSON.stringify(p[2])} AS JSONB)) AS r("tenantId" TEXT,"ruleId" TEXT)
          ON r."tenantId"=e."tenantId" AND r."ruleId"=e."ruleId"
        WHERE ${p[0] ? empty : sql`e."tenantId"=${p[1]} AND`} j."jobType"='automation.execute'
          AND j.status NOT IN ('success','failed','denied','cancelled','skipped')`);
    }
  };
}

type Fact = keyof ReturnType<typeof nativePlatformFacts>;
const specifications: Record<Fact, readonly [number, number]> = {
  readCrmDeploymentAdmission: [0, -1], lockServiceMember: [2, 0],
  readCrmMemberAssignment: [2, 0], readCrmMemberAssignment2: [3, 0], readPlatformFact: [2, 0],
  readAutomationRule: [2, 0], readAutomationEvent: [2, 0], readAutomationEvent2: [2, 0],
  readCollaborationSteps: [2, 0], readAutomationEvent3: [2, 0], readAvailableCrmMembers: [7, 1],
  readCrmMemberAssignment3: [3, 0], readCrmMemberAssignment4: [3, 0], readAvailableCrmMembers2: [5, 1],
  readCrmMemberAssignment5: [3, 0], lockTenant: [1, 0], readAvailableCrmMembers3: [4, 1],
  readAutomationRule2: [2, 0], readCrmMemberAssignment6: [3, 0], readPlatformFact6: [2, 0],
  readPlatformFact8: [2, 0], readCurrentCrmAssignment: [2, 0], readCrmBindingVersion: [1, 0],
  executionsPage: [7, 0], eventExecutionsPage: [4, 0], shareMembers: [3, 1], outreachPending: [2, 0], removalExecutions: [3, -1]
};

function validateParameters(fact: Fact, p: readonly unknown[]): void {
  const arrayIndex: Partial<Record<Fact, number>> = { executionsPage: 2, shareMembers: 2, outreachPending: 1, readPlatformFact8: 1 };
  const index = arrayIndex[fact];
  if (index !== undefined && (!Array.isArray(p[index]) || p[index].length > 4096
    || !p[index].every(value => typeof value === "string" && value.length > 0 && value.length <= 191))) throw unavailable();
  if (fact === "removalExecutions") {
    if (typeof p[0] !== "boolean" || p[0] === false && typeof p[1] !== "string" || !Array.isArray(p[2]) || p[2].length > 256) throw unavailable();
    const keys = new Set<string>();
    for (const value of p[2]) {
      if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).length !== 2
        || typeof value.tenantId !== "string" || !value.tenantId || typeof value.ruleId !== "string" || !value.ruleId
        || p[0] === false && value.tenantId !== p[1]) throw unavailable();
      const key = JSON.stringify([value.tenantId, value.ruleId]); if (keys.has(key)) throw unavailable(); keys.add(key);
    }
  }
  for (let i = 0; i < p.length; i++) if (p[i] !== null && typeof p[i] === "object"
    && i !== index && !(fact === "removalExecutions" && i === 2)) throw unavailable();
  const pageIndex: Partial<Record<Fact, number>> = { executionsPage: 6, eventExecutionsPage: 3, readAvailableCrmMembers: 6, readAvailableCrmMembers2: 4 };
  const limit = pageIndex[fact];
  if (limit !== undefined && (typeof p[limit] !== "number" || !Number.isSafeInteger(p[limit]) || Number(p[limit]) < 1 || Number(p[limit]) > 1001)) throw unavailable();
  const coreIndex: Partial<Record<Fact, number>> = { readCrmMemberAssignment2: 1, readCrmMemberAssignment3: 1,
    readCrmMemberAssignment4: 1, readCrmMemberAssignment5: 1, readCrmMemberAssignment6: 1, readPlatformFact: 1,
    readPlatformFact6: 1, readAvailableCrmMembers: 0, readAvailableCrmMembers2: 0, readAvailableCrmMembers3: 0, shareMembers: 0 };
  const core = coreIndex[fact]; if (core !== undefined && p[core] !== "crm") throw unavailable();
}

/** 供正式平台 Bridge 注册；处理器只有固定公共 SQL，原 Auth/签名绑定负责实际授权。 */
export function createCrmPlatformFactHandlers(native: CoreHostSqlTransaction): Record<string, (request: PlatformFactRequest) => Promise<unknown>> {
  const port = nativePlatformFacts(native);
  return Object.fromEntries((Object.keys(specifications) as Fact[]).map(fact => [`crm.${fact}`, async (value: PlatformFactRequest) => {
    const request = PlatformFactRequestSchema.parse(value), p = request.parameters, [size, tenantIndex] = specifications[fact];
    if (request.coreId !== "crm" || request.fact !== `crm.${fact}` || p.length !== size
      || tenantIndex >= 0 && p[tenantIndex] !== request.tenantId) throw unavailable();
    if (fact === "removalExecutions" && (p[0] === true ? request.tenantId !== "tenant_platform" : p[1] !== request.tenantId)) throw unavailable();
    validateParameters(fact, p);
    return Reflect.apply(port[fact], port, [p]);
  }]));
}

/** 默认来源参加原 L1 Native；显式工厂缺源绝不回落 Core 库查询平台。 */
export function createCrmPlatformData<Tx extends CoreHostSqlTransaction>(
  factory?: (coreTx: Tx) => CrmPlatformFactSource | undefined
): CrmPlatformDataFactory<Tx> {
  return tx => {
    const selected = factory?.(tx), native = nativePlatformFacts(tx);
    const source = selected && Object.freeze({ targetVersion: selected.targetVersion, bridge: selected.bridge, tenantId: selected.tenantId });
    const requireSource = () => {
      if (factory && (!source || !source.targetVersion || !source.bridge
        || typeof source.bridge.read !== "function" || typeof source.bridge.revalidate !== "function")) throw unavailable();
    };
    const local = async <T>(read: () => Promise<T>) => {
      const value = await read(), digest = factory ? platformBridgeSha256(value) : undefined;
      return { value, async revalidate() { if (digest && digest !== platformBridgeSha256(await read())) throw conflict(); } };
    };
    const platform = async <T>(fact: Fact, p: Parameters) => {
      requireSource();
      if (!source) return { value: await Reflect.apply(native[fact], native, [p]) as T, revalidate: async () => {} };
      const tenantIndex = specifications[fact][1];
      const tenantId = tenantIndex >= 0 ? identifier(p[tenantIndex])
        : fact === "removalExecutions" && p[0] === false ? identifier(p[1]) : identifier(source.tenantId);
      if (source.tenantId && source.tenantId !== tenantId) throw unavailable();
      const request = PlatformFactRequestSchema.parse({ tenantId, coreId: "crm", targetVersion: source.targetVersion, fact: `crm.${fact}`,
        parameters: p.map(value => value instanceof Date ? value.toISOString() : value === undefined ? null : value) });
      const observation = assertPlatformFactObservation(request, await source.bridge.read<T>(request));
      return { value: observation.value, revalidate: () => source.bridge.revalidate(request, observation) };
    };
    const simple = <T>(fact: Fact, p: Parameters): Promise<T> => {
      count(p, specifications[fact][0]); requireSource();
      return platform<T>(fact, p).then(async observed => { await observed.revalidate();
        return source && fact !== "readCrmDeploymentAdmission" ? restored<T>(observed.value) : observed.value; });
    };
    const port = Object.fromEntries((Object.keys(specifications) as Fact[]).map(fact => [fact, (p: Parameters = []) => simple(fact, p)])) as ReturnType<typeof nativePlatformFacts>;
    return { ...port,
      async lockServiceMember(member, readUser) {
        if (!tx || "$transaction" in tx) throw new ForbiddenException("服务读取必须在原事务内");
        const observed = await platform<boolean>("lockServiceMember", [member.tenantId, member.userId]);
        if (observed.value !== true) throw unavailable();
        const user = await readUser(member.userId);
        if (!user || user.id !== member.userId || user.tenantId !== member.tenantId || !user.isActive || user.isSaasAdmin || user.mustChangePassword)
          throw new ForbiddenException("服务负责人当前身份不可用");
        await observed.revalidate(); return user;
      },
      async readPlatformFact2<T>(p: Parameters): Promise<T> {
        count(p, 9); requireSource();
        const limit = Number(p[8]); if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1001) throw unavailable();
        let before = executionCursor(p[7]);
        const ruleRead = () => tx.$queryRaw<Rows>(sql`SELECT rule_id AS "ruleId" FROM "crm_first_followup_rules"
          WHERE tenant_id=${p[0]} AND owner_id=${p[1]} ORDER BY rule_id`);
        const rules = await local(ruleRead), ruleIds = fieldIds(rules.value, "ruleId");
        const checks: Array<() => Promise<void>> = [rules.revalidate], result: Array<{ id: string }> = [], seen = new Set<string>();
        // 平台候选先按原游标排序；本地过滤后继续扫描，不能用一页候选代替一页可见结果。
        while (result.length < limit) {
          const observed = await platform<Rows>("executionsPage", [p[0], p[2], ruleIds, p[5] ? p[6] : null, before?.createdAt ?? null, before?.id ?? null, limit]);
          const candidates = rows(observed.value); if (candidates.length > limit) throw unavailable();
          const objectIds = candidates.flatMap(row => row.customerId === null ? [] : [identifier(row.customerId)]);
          const customerRead = () => tx.$queryRaw<Rows>(sql`SELECT id FROM "crm_customers" WHERE tenant_id=${p[0]} AND owner_id=${p[3]}
            AND (value #> '{mergedIntoId}') IS NULL ${p[4] ? empty : sql`AND archived=FALSE`}
            AND ${objectIds.length ? sql`id IN (${join(objectIds)})` : sql`FALSE`} ORDER BY id`);
          const customers = await local(customerRead), eligible = new Set(fieldIds(customers.value, "id"));
          checks.push(customers.revalidate, observed.revalidate);
          for (const row of candidates) {
            const id = identifier(row.id); if (seen.has(id)) throw conflict(); seen.add(id);
            if (typeof row.customerId === "string" && eligible.has(row.customerId) && result.length < limit) result.push({ id });
          }
          if (candidates.length < limit || result.length === limit) break;
          const last = candidates.at(-1)!; before = { createdAt: timestamp(last.createdAt).toISOString(), id: identifier(last.id) };
        }
        for (const check of checks) await check(); return result as T;
      },
      async readPlatformFact3<T>(p: Parameters): Promise<T> {
        count(p, 2); requireSource();
        const checks: Array<() => Promise<void>> = []; let after = "", result: Rows = [];
        for (;;) {
          const observed = await platform<Rows>("eventExecutionsPage", [p[0], p[1], after, 256]);
          const executions = fieldIds(observed.value, "id"); if (executions.length > 256) throw unavailable();
          const read = () => tx.$queryRaw<Rows>(sql`SELECT operation_id AS id FROM "crm_automation_execution_operations" WHERE tenant_id=${p[0]}
            AND ${executions.length ? sql`execution_id IN (${join(executions)})` : sql`FALSE`} ORDER BY operation_id LIMIT 1`);
          const localRows = await local(read); checks.push(localRows.revalidate, observed.revalidate); result = rows(localRows.value);
          if (result.length || executions.length < 256) break;
          if (after === executions.at(-1)) throw conflict(); after = executions.at(-1)!;
        }
        for (const check of checks) await check(); return result as T;
      },
      async readPlatformFact4<T>(p: Parameters): Promise<T> {
        count(p, 7); requireSource();
        const read = () => tx.$queryRaw<Rows>(sql`SELECT member_id AS "memberId",owner_id AS "ownerId",assignment_revision AS "assignmentRevision",enabled,revision
          FROM "crm_customer_shares" WHERE tenant_id=${p[1]} AND customer_id=${p[2]} AND member_id>${p[3]}
            AND (CAST(${p[4]} AS TEXT) IS NULL OR member_id=${p[5]}) ORDER BY member_id LIMIT ${p[6]}`);
        const shares = await local(read), members = fieldIds(shares.value, "memberId");
        const observed = await platform<Rows>("shareMembers", [p[0], p[1], members]), assignments = new Map<string, unknown>();
        for (const row of source ? restored<Rows>(observed.value) : rows(observed.value)) {
          const id = identifier(row.memberId); if (!members.includes(id) || assignments.has(id)) throw unavailable(); assignments.set(id, row.revision);
        }
        const result = rows(shares.value).map(row => ({ ...row, memberRevision: assignments.get(String(row.memberId)) ?? null }));
        await shares.revalidate(); await observed.revalidate(); return result as T;
      },
      async readPlatformFact5<T>(p: Parameters): Promise<T> {
        count(p, 13); requireSource();
        const read = () => tx.$queryRaw<Rows>(sql`SELECT EXISTS(SELECT 1 FROM "crm_outreach_intents" i
          ${p[0] ? sql`LEFT JOIN "crm_outreach_deliveries" d ON d.tenant_id=i.tenant_id AND d.intent_id=i.id` : empty}
          WHERE i.tenant_id=${p[1]} AND i.customer_id=${p[2]} AND ${p[3]
            ? sql`(i.state='pending_approval' OR i.state='approved' AND (d.intent_id IS NULL OR d.state NOT IN ('accepted','not_accepted')))`
            : sql`i.state IN ('pending_approval','approved')`})
          ${p[4] ? sql`OR EXISTS(SELECT 1 FROM "crm_outreach_runs" WHERE tenant_id=${p[5]} AND customer_id=${p[6]} AND state IN ('running','waiting_approval','paused','requires_review'))` : empty}
          ${p[10] ? sql`OR EXISTS(SELECT 1 FROM "crm_outreach_feedback_pending" WHERE tenant_id=${p[11]} AND customer_id=${p[12]} AND state='pending')` : empty} AS pending`);
        const localPending = await local(read), pendingRows = rows(localPending.value);
        if (pendingRows.length !== 1 || ![true, false, 0, 1, 0n, 1n].includes(pendingRows[0].pending as boolean)) throw unavailable();
        let pending = [true, 1, 1n].includes(pendingRows[0].pending as boolean); const checks = [localPending.revalidate];
        if (p[7]) {
          const readRules = () => tx.$queryRaw<Rows>(sql`SELECT rule_id AS "ruleId",enabled FROM "crm_outreach_rule_requests"
            WHERE tenant_id=${p[8]} AND customer_id=${p[9]} ORDER BY rule_id,enabled`);
          const rules = await local(readRules); checks.push(rules.revalidate);
          if (rows(rules.value).some(row => row.enabled === true || row.enabled === 1 || row.enabled === 1n)) pending = true;
          for (const ruleIds of batches(fieldIds(rules.value, "ruleId"))) {
            const observed = await platform<Rows>("outreachPending", [p[8], ruleIds]), result = rows(observed.value);
            if (result.length !== 1 || typeof result[0].pending !== "boolean") throw unavailable();
            pending = result[0].pending || pending; checks.push(observed.revalidate);
          }
        }
        for (const check of checks) await check(); return [{ pending }] as T;
      },
      async readPlatformFact7<T>(p: Parameters): Promise<T> {
        count(p, 2); requireSource();
        const read = () => tx.$queryRaw<Rows>(sql`SELECT tenant_id AS "tenantId",rule_id AS "ruleId" FROM (
          SELECT tenant_id,rule_id FROM "crm_first_followup_rules" UNION SELECT tenant_id,rule_id FROM "crm_outreach_rule_requests"
          UNION SELECT tenant_id,rule_id FROM "crm_customer_segment_versions" UNION SELECT tenant_id,rule_id FROM "crm_maintenance_recipe_versions") r
          ${p[0] ? empty : sql`WHERE tenant_id=${p[1]}`} ORDER BY tenant_id,rule_id`);
        const rules = await local(read), pairs = rows(rules.value).map(row => ({ tenantId: identifier(row.tenantId), ruleId: identifier(row.ruleId) }));
        const checks = [rules.revalidate]; let total = 0, unresolved = 0;
        for (const batch of batches(pairs)) {
          const observed = await platform<Rows>("removalExecutions", [Boolean(p[0]), p[1] ?? null, batch]), result = rows(observed.value);
          if (result.length !== 1 || [result[0].total, result[0].unresolved].some(value => typeof value !== "number" && typeof value !== "bigint"
            && !(typeof value === "string" && /^\d+$/u.test(value)))) throw unavailable();
          const currentTotal = Number(result[0]?.total), currentUnresolved = Number(result[0]?.unresolved);
          if (result.length !== 1 || !Number.isSafeInteger(currentTotal) || currentTotal < 0 || !Number.isSafeInteger(currentUnresolved)
            || currentUnresolved < 0 || currentUnresolved > currentTotal) throw unavailable();
          total += currentTotal; unresolved += currentUnresolved; checks.push(observed.revalidate);
        }
        if (total > 2147483647) throw unavailable();
        for (const check of checks) await check(); return [{ total, unresolved }] as T;
      },
      readPlatformFact8<T>(p: Parameters): Promise<T> {
        count(p, 2); return simple("readPlatformFact8", [p[0], executionIds(p[1])]);
      }
    };
  };
}
