import type { AuthUser } from "@rental-os/platform-contracts";
import { PLATFORM_AUTOMATION_PERMISSION } from "@rental-os/platform-contracts/automation";

export const AUTOMATION_PAGE_PATH = "/settings/automation";
export function canManageAutomation(user?: AuthUser): boolean {
  const permissions = user?.tenantMembership?.permissions ?? user?.permissions ?? [];
  return Boolean(user && !user.isSaasAdmin && (permissions.includes("*") || permissions.includes(PLATFORM_AUTOMATION_PERMISSION)));
}
