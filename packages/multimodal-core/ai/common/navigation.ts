/** 固定人工入口仅是定位，页面仍核自身权限。未知原任务办理页不猜URL。 */
import type { z } from "zod";
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { CommonManualEntry, PartyResolveInput, PermissionChangeInput } from "./contracts";
type Entry = z.infer<typeof CommonManualEntry>;
export const originalTaskEntry = (principal: CorePrincipal): Entry => ({ kind: "original_task_entry",
  audience: principal.audience === "client" ? "client" : "operator", reason: "use_original_registered_business_entry" });
export function partyManualEntry(principal: CorePrincipal, input: PartyResolveInput): Entry {
  if (principal.audience === "client") return { kind: "not_connected", reason: "client_directory_not_bound" };
  return { kind: "core_page", audience: "operator", coreId: "multimodal", pageId: input.kind === "enterprise" ? "enterprises" : input.kind === "customer" ? "customers" : "carriers",
    params: input.kind === "enterprise" ? {} : { enterpriseId: input.enterpriseId } };
}
export function permissionManualEntry(input: PermissionChangeInput): Entry {
  return { kind: "core_page", audience: "operator", coreId: "multimodal", pageId: input.scope === "enterprise_member" ? "members" : "customer-members",
    params: { enterpriseId: input.enterpriseId, ...(input.scope === "customer_member" ? { subjectId: input.customerId } : {}) } };
}
