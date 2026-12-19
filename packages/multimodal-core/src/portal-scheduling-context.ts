/** 定时发布参加原Core事务和当前Portal授权；保持原仓储、审计、消息flush与末次复权，不创建事务或主体。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { SystemUserRow } from "@rental-os/platform-contracts";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { assertAutomationTransaction, type AutomationIdentityReader, type AutomationIdentityTransaction } from "@rental-os/platform-server/automation";
import { MultimodalError } from "./contracts";
import { createPostgresMultimodalRepository, createPostgresMultimodalExecution, lockMultimodalTenant, type MultimodalSqlTransaction } from "./postgres";
import type { MultimodalAccess } from "./service";
import type { PortalContext } from "./portal/ports";
import type { ScheduledPublishingPurpose } from "./portal/scheduled-publishing/ports";

export function createPortalSchedulingContext<Native extends MultimodalSqlTransaction & AutomationIdentityTransaction>(input: {
  identities: AutomationIdentityReader<Native>;
  accessForUser(native: Native, user: SystemUserRow, purpose: "business" | "original_receipt",
    audience: "operator", permission: "portal:read" | "portal:publish"): Promise<MultimodalAccess & { principal: CorePrincipal }>;
  original: Pick<Parameters<typeof createPostgresMultimodalExecution<Native>>[1], "audit" | "event" | "publishingEvent">;
}) {
  return async function withContextIn<T>(native: Native, user: SystemUserRow, purpose: ScheduledPublishingPurpose,
    work: (context: PortalContext) => Promise<T>): Promise<T> {
    assertAutomationTransaction(native);
    if (!["prepare", "execute", "read_original_result"].includes(purpose)) throw new MultimodalError("denied", "定时发布阶段不符");
    const actor = { tenantId: user.tenantId, userId: user.id }, writable = purpose === "execute";
    const permission = purpose === "read_original_result" ? "portal:read" : "portal:publish";
    const currentAccess = async () => {
      const currentUser = await input.identities.findUserByIdInPostgresTransaction(actor.userId, native);
      if (!currentUser || currentUser.id !== actor.userId || currentUser.tenantId !== actor.tenantId
        || user.id !== actor.userId || user.tenantId !== actor.tenantId) throw new MultimodalError("denied", "原发布者账号或租户已变化");
      const access = await input.accessForUser(native, currentUser,
        purpose === "read_original_result" ? "original_receipt" : "business", "operator", permission);
      if (access.tenantId !== actor.tenantId || access.userId !== actor.userId || access.principal.audience !== "operator"
        || access.principal.tenantId !== actor.tenantId || access.principal.subjectId !== actor.userId
        || !access.portalPermissions.includes("portal:read") || !access.portalPermissions.includes(permission)
        || purpose !== "read_original_result" && access.dataScope !== "all")
        throw new MultimodalError("denied", "发布者当前Portal范围不可用");
      return access;
    };
    const access = await currentAccess(), principal = access.principal, fingerprint = requestFingerprint(access);
    await lockMultimodalTenant(native, actor.tenantId, writable);
    const store = createPostgresMultimodalRepository(native, actor.tenantId, writable, {
      audit: receipt => input.original.audit(native, receipt),
      append: event => {
        if (!input.original.event) throw new MultimodalError("state_conflict", "原内容消息参加者未装配");
        return input.original.event(native, event);
      },
      appendPublishing: event => {
        if (!input.original.publishingEvent) throw new MultimodalError("state_conflict", "原发布事件参加者未装配");
        return input.original.publishingEvent(native, event);
      }
    });
    const context: PortalContext = { store, access, principal };
    const assertContext = () => {
      if (context.store !== store || context.access !== access || context.principal !== principal || access.principal !== principal
        || requestFingerprint(access) !== fingerprint) throw new MultimodalError("denied", "原Portal上下文在办理期间变化");
      assertAutomationTransaction(native);
    };
    try {
      assertContext(); const result = await work(context); assertContext();
      if (writable) await store.flushCommunications();
      assertContext();
      if (requestFingerprint(await currentAccess()) !== fingerprint) throw new MultimodalError("denied", "发布提交前当前Core范围已变化");
      return result;
    } finally { assertContext(); }
  };
}
