/** Rental 的 Core 会话权限投影。公共读取器继续持有原会话、租户 Core 授权及成员分配查询。
 * 本适配只把原租户/经营空间权限交给 Rental 的精确权限映射，不改变管理身份或 Guard 的业务范围。
 */
import { ForbiddenException, UnauthorizedException } from "@nestjs/common";
import type { CoreSessionContext } from "@rental-os/core-contracts";
import type { CoreDeployedCatalogue } from "@rental-os/core-host";
import type { CoreHostSqlClient, CoreHostSqlTransaction } from "@rental-os/core-host/mysql";
import { composePlatformCoreSessionReader, type PlatformCorePrincipalObservation,
  type PlatformCoreSessionPermissionProjection } from "@rental-os/platform-core-host";
import type { SystemUserRow } from "@rental-os/platform-contracts";
import { getRequestIdentity } from "@rental-os/platform-server/request-identity";
import type { RentalMysqlAuthenticationRepository } from "./mysql-auth-source";
import { RentalWorkspaceUnavailableError } from "./mysql-workspace-principal";
import { RENTAL_CORE_ID } from "./core-identity";
import { rentalCorePermissionCodes } from "./permissions";

export type RentalCoreSessionTransaction = Parameters<RentalMysqlAuthenticationRepository["lockWorkspaceSessionUser"]>[0]
  & CoreHostSqlTransaction;
export interface RentalCoreSessionDependencies<Tx extends RentalCoreSessionTransaction> {
  database: CoreHostSqlClient<Tx>;
  principalObservation?: PlatformCorePrincipalObservation<Tx>;
  authSource: Pick<RentalMysqlAuthenticationRepository,
    "findUserById" | "lockMemberSessionUser" | "readWorkspaceSessionUser">;
  catalogue: CoreDeployedCatalogue;
}

function currentSession() {
  const identity = getRequestIdentity(), evidence = identity?.accessSession;
  if (!identity?.tenantId || !identity.userId || identity.audience !== "operator" || !evidence?.sessionId
    || !Number.isSafeInteger(evidence.expiresAt) || evidence.expiresAt <= Date.now() / 1000) {
    throw new UnauthorizedException("Rental Core 目录缺少当前 operator 签名会话依据");
  }
  // 公共 Guard 可以仅保留签名 wid；存在两份空间依据时必须一致，不能借 null 或另一个空间降级权限来源。
  if (identity.workspaceId !== undefined && evidence.workspaceId !== undefined
    && identity.workspaceId !== evidence.workspaceId) {
    throw new ForbiddenException("Rental Core 目录的原会话空间依据不一致");
  }
  const workspaceId = evidence.workspaceId ?? identity.workspaceId;
  if (workspaceId !== undefined && (typeof workspaceId !== "string" || !workspaceId.trim())) {
    throw new ForbiddenException("Rental Core 目录缺少有效的原经营空间");
  }
  return Object.freeze({ tenantId: identity.tenantId, userId: identity.userId, audience: "operator" as const,
    sessionId: evidence.sessionId, expiresAt: evidence.expiresAt, workspaceId,
    signedWorkspaceId: evidence.workspaceId, requestWorkspaceId: identity.workspaceId });
}

function assertSession(expected: ReturnType<typeof currentSession>) {
  const current = currentSession();
  if (current.tenantId !== expected.tenantId || current.userId !== expected.userId
    || current.sessionId !== expected.sessionId || current.expiresAt !== expected.expiresAt
    || current.signedWorkspaceId !== expected.signedWorkspaceId
    || current.requestWorkspaceId !== expected.requestWorkspaceId) {
    throw new UnauthorizedException("Rental Core 目录读取期间原会话或经营空间已变化");
  }
}

/** Core 菜单和工作能力共用原空间权限。只记本事务已持有的锁，不跨事务缓存身份或权限。
 * 公共调用方须先持有原主体锁，再投影空间权限，最后读取 Core 授权/成员分配。
 */
export function createRentalCorePermissionProjection<Tx extends RentalCoreSessionTransaction>(
  authSource: RentalCoreSessionDependencies<Tx>["authSource"]
): PlatformCoreSessionPermissionProjection<Tx> {
  if ((["findUserById", "lockMemberSessionUser", "readWorkspaceSessionUser"] as const).some(method =>
    typeof authSource?.[method] !== "function")) throw new Error("Rental Core 权限投影缺少原认证空间权威");
  const observations = new WeakMap<Tx, { session: ReturnType<typeof currentSession>; workspaceLocked: boolean }>();
  return {
    coreId: RENTAL_CORE_ID,
    async project(transaction, tenantUser) {
      if (!transaction || "$transaction" in transaction)
        throw new UnauthorizedException("Rental Core 目录必须复用原主体与同一身份事务");
      let observation = observations.get(transaction);
      if (!observation) {
        observation = { session: currentSession(), workspaceLocked: false };
        observations.set(transaction, observation);
      }
      const expected = observation.session;
      assertSession(expected);
      const assertUser = (user: SystemUserRow): SystemUserRow => {
        if (user.id !== expected.userId || user.tenantId !== expected.tenantId || !user.isActive || user.mustChangePassword)
          throw new ForbiddenException("Rental Core 目录的原账号已失效或不属于当前租户");
        return user;
      };
      assertUser(tenantUser);
      let workspaceUser: SystemUserRow | undefined;
      if (expected.workspaceId) {
        const binding = { tenantId: expected.tenantId, userId: expected.userId, workspaceId: expected.workspaceId,
          sessionId: expected.sessionId, audience: expected.audience };
        // 原空间仓储补持成员及空间角色共享锁；后续复验重读原会话，不重新解析默认空间。
        try {
          workspaceUser = assertUser(observation.workspaceLocked
            ? await authSource.readWorkspaceSessionUser(transaction, binding)
            : (await authSource.lockMemberSessionUser(transaction,
              { ...binding, projection: "workspace", allowInvalidWorkspace: false }, "shared", "shared")).user);
          observation.workspaceLocked = true;
        } catch (error) {
          // 仅原仓储已复验会话/账号后的空间不可用可降为空权限；其他错误继续拒绝。
          if (!(error instanceof RentalWorkspaceUnavailableError)) throw error;
        }
      }
      assertSession(expected);
      return rentalCorePermissionCodes({ audience: expected.audience, tenantUser, workspaceUser,
        workspaceId: expected.workspaceId });
    }
  };
}

/** 公共读取器保留原 users 和精确权限；空间不可用不扩大到租户管理权限。 */
export function composeRentalCoreSessionReader<Tx extends RentalCoreSessionTransaction>(
  input: RentalCoreSessionDependencies<Tx>
): () => Promise<CoreSessionContext> {
  if (typeof input?.database?.$transaction !== "function" || !input.catalogue)
    throw new Error("Rental Core 会话装配缺少原数据库或部署目录");
  const read = composePlatformCoreSessionReader<Tx>({ database: input.database, users: input.authSource,
    catalogue: input.catalogue, principalObservation: input.principalObservation,
    permissionProjection: createRentalCorePermissionProjection<Tx>(input.authSource) });
  return async () => {
    const expected = currentSession(), result = await read();
    assertSession(expected);
    return result;
  };
}
