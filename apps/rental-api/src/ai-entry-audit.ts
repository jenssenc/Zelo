/** 原登记入口的最小观察审计。只在已绑定的同一 Guard 请求内，把当前
 * Auth/Tenant/Core 复权与原 OperationLog 追加放入短事务；不保存正文或执行业务。
 * 保存通知草稿的原收据审计仍归原业务事务，本接点不能替它证明保存或允许重发。 */
import type { Prisma } from "@prisma/client";
import { isDeepStrictEqual } from "node:util";
import { AI_CONTRACT_DRAFT_VERSION, AI_REGISTERED_ENTRY_ACTION_VERSION, AI_ENTRY_NOTIFICATION_DRAFT_VERSION,
  AI_REGISTERED_ENTRY_ACTION_HTTP, AI_ENTRY_NOTIFICATION_DRAFT_HTTP, type AiExecutionContext } from "@rental-os/shared";
import type { RentalApplication } from "@rental-os/rental-core/application";
import { resolveUserBusinessLocationScope } from "@rental-os/rental-core/business-location-scope";
import { assertRentalBusinessTenantAccessAfterLock, hasRentalBusinessTenantFence } from "@rental-os/rental-core/postgres-business-fence";
import { captureRentalInternalAuthority } from "@rental-os/rental-core/application-internal-authority";
import { getRequestIdentity } from "@rental-os/platform-server/request-identity";
import { matchableRequestPath } from "@rental-os/platform-server/request-path";
import { AiTaskRepositoryError } from "@rental-os/rental-legacy-ai-server/runtime/ai-task.repository";
import { recordEntryActionObservation, type EntryActionAuditEvent }
  from "@rental-os/rental-legacy-ai-server/runtime/scenes/entry-action.audit";

export type RentalEntryObservationAudit = (context: AiExecutionContext, event: EntryActionAuditEvent) => Promise<void>;
const routes: Readonly<Record<EntryActionAuditEvent["operation"], string>> = Object.freeze({
  issue: `/${AI_REGISTERED_ENTRY_ACTION_HTTP.operatorBasePath}/${AI_REGISTERED_ENTRY_ACTION_HTTP.issue}`,
  revalidate: `/${AI_REGISTERED_ENTRY_ACTION_HTTP.operatorBasePath}/${AI_REGISTERED_ENTRY_ACTION_HTTP.revalidate}`,
  fromOrder: `/${AI_REGISTERED_ENTRY_ACTION_HTTP.operatorBasePath}/${AI_REGISTERED_ENTRY_ACTION_HTTP.fromOrder}`,
  prepareNotificationDraft: `/${AI_ENTRY_NOTIFICATION_DRAFT_HTTP.basePath}/${AI_ENTRY_NOTIFICATION_DRAFT_HTTP.prepare}`,
  saveNotificationDraft: `/${AI_ENTRY_NOTIFICATION_DRAFT_HTTP.basePath}/${AI_ENTRY_NOTIFICATION_DRAFT_HTTP.save}`,
  readNotificationDraft: `/${AI_ENTRY_NOTIFICATION_DRAFT_HTTP.basePath}/${AI_ENTRY_NOTIFICATION_DRAFT_HTTP.read}`
});
const denied = () => new AiTaskRepositoryError("AI_ACCESS_DENIED");
const locationKey = (value: { mode: "all" | "selected"; locationIds: readonly string[] } | undefined) => value && {
  mode: value.mode, locationIds: [...value.locationIds].sort()
};

/** withinRequest restores the actual owning ALS stores captured after Guard;
 * it never enters a copied identity. check retains that request's live header,
 * route, session and authority checks before and after every awaited dependency. */
export function createRentalEntryObservationAudit(input: {
  database: { $transaction<T>(consume: (transaction: Prisma.TransactionClient) => Promise<T>,
    options: { isolationLevel: "ReadCommitted" }): Promise<T> };
  auth: Pick<RentalApplication["auth"], "lockRequestWorkspaceAccess">;
  request: { method: string; url: string };
  check(): void;
  withinRequest<T>(consume: () => Promise<T>): Promise<T>;
}): RentalEntryObservationAudit {
  return (context, event) => {
    const original = structuredClone(context), observation = structuredClone(event);
    return input.withinRequest(async () => {
      input.check();
      const identity = getRequestIdentity();
      if (!hasRentalBusinessTenantFence() || !captureRentalInternalAuthority()
        || identity?.audience !== "operator" || identity.isSaasAdmin !== false || identity.staffApi
        || !identity.tenantId || !identity.userId || !identity.workspaceId || !identity.accessSession?.sessionId
        || !Array.isArray(identity.permissions) || !identity.locationScope
        || original.contractVersion !== AI_CONTRACT_DRAFT_VERSION || original.audience !== "operator"
        || original.actor.kind !== "user" || original.actor.userId !== identity.userId
        || original.scope.kind !== "workspace" || original.scope.tenantId !== identity.tenantId
        || original.scope.workspaceId !== identity.workspaceId || !("access" in original)
        || original.access.dataScope !== identity.dataScope || original.access.organizationId !== identity.organizationId
        || !isDeepStrictEqual([...original.access.permissions].sort(), [...identity.permissions].sort())
        || !isDeepStrictEqual(locationKey(original.access.locationScope), locationKey(identity.locationScope))
        || observation.surface !== "tenant_admin" || observation.requestId !== original.requestId
        || observation.contractVersion !== (observation.operation.includes("Notification")
          ? AI_ENTRY_NOTIFICATION_DRAFT_VERSION : AI_REGISTERED_ENTRY_ACTION_VERSION)
        || input.request.method.toUpperCase() !== "POST" || !Object.hasOwn(routes, observation.operation)
        || matchableRequestPath(input.request.url) !== matchableRequestPath(routes[observation.operation])) throw denied();
      const tenantId = identity.tenantId, userId = identity.userId, workspaceId = identity.workspaceId;
      const expected = structuredClone({ permissions: [...identity.permissions].sort(), dataScope: identity.dataScope,
        organizationId: identity.organizationId, isPlatformAdmin: Boolean(identity.isPlatformAdmin),
        locationScope: locationKey(identity.locationScope) });
      await input.database.$transaction(async transaction => {
        input.check();
        // The original Auth lease owns Tenant before Core/metadata. The audit
        // shares that transaction and does not introduce another connection.
        const lease = await input.auth.lockRequestWorkspaceAccess(transaction);
        const current = async (user: typeof lease.user) => {
          input.check();
          const location = await resolveUserBusinessLocationScope(user, workspaceId,
            user.locationScope ?? { mode: "all", locationIds: [] }, transaction);
          input.check();
          if (!user.isActive || user.mustChangePassword || user.isSaasAdmin || user.id !== userId
            || user.tenantId !== tenantId || user.dataScope !== expected.dataScope
            || user.organizationId !== expected.organizationId || Boolean(user.isPlatformAdmin) !== expected.isPlatformAdmin
            || !isDeepStrictEqual([...user.permissions].sort(), expected.permissions)
            || !isDeepStrictEqual(locationKey(location), expected.locationScope)) throw denied();
          await assertRentalBusinessTenantAccessAfterLock(transaction, tenantId);
          input.check();
        };
        await current(lease.user);
        await recordEntryActionObservation(transaction, original, observation);
        input.check();
        await current(await lease.revalidate());
      }, { isolationLevel: "ReadCommitted" });
      input.check();
    });
  };
}
