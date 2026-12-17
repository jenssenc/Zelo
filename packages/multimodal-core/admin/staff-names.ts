/** 企业管理员核对在岗成员身份。公共账号状态不代替岗位、Core 分配或工单办理权限。 */
import { useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { corePageKey } from "@rental-os/core-contracts";
import { useCorePageHost, useCoreRequest, useCoreSession } from "@rental-os/platform-admin/core";
import { StaffNames } from "../src/employee-applications/contracts";

type Member = { userId: string; revision: number; active?: boolean };
const status = { active: "正常", disabled: "已停用", reset_required: "待改密" };
export function useStaffNames(enterpriseId: string, enabled: boolean, version: number) {
  const host = useCorePageHost(), session = useCoreSession(), { request, queryKey } = useCoreRequest();
  const page = host.pages.get(corePageKey("multimodal", "staff-requests"));
  const allowed = Boolean(enabled && page && session.isCurrent("multimodal")
    && host.canAccess("multimodal", page.definition.permissions)
    && host.canAccess("multimodal", [{ resource: "members", action: "manage" }]));
  const current = useRef(allowed);
  current.current = allowed;
  const query = useQuery({
    queryKey: [...queryKey, "staff-names", enterpriseId, version], enabled: allowed,
    gcTime: 0, refetchOnMount: "always", retry: false, meta: { liveRefresh: false },
    queryFn: async ({ signal }) => {
      const value = StaffNames.parse(await request("/enterprises/" + enterpriseId + "/staff-names", { signal }));
      if (!current.current || !session.isCurrent("multimodal") || value.tenantId !== session.data?.tenantId
        || value.enterpriseId !== enterpriseId || new Set(value.rows.map(r => r.userId)).size !== value.rows.length)
        throw new Error("人员范围已变化，请重新读取");
      return value;
    }
  });
  const rows = allowed && query.isSuccess && !query.isFetching && !query.isPlaceholderData && query.isFetchedAfterMount
    ? query.data.rows : [];
  const byId = new Map(rows.map(row => [row.userId, row]));
  return {
    failed: allowed && query.isError,
    lookup(member: Member) {
      const row = byId.get(member.userId);
      if (member.active === false || row?.revision !== member.revision) return undefined;
      return { name: row.name, state: status[row.status], enabled: row.status === "active" };
    }
  };
}
