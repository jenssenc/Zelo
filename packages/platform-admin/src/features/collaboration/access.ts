import type { AuthUser } from "@rental-os/platform-contracts";
import { SERVICE_IDENTITIES_PERMISSION } from "@rental-os/platform-contracts/service-identities";

export const COLLABORATION_PAGE_PATH = "/settings/collaboration";
export function canManageCollaboration(user?: AuthUser) {
  const permissions = user?.tenantMembership?.permissions ?? user?.permissions ?? [];
  return Boolean(user && !user.isSaasAdmin && (permissions.includes("*") || permissions.includes(SERVICE_IDENTITIES_PERMISSION)));
}
