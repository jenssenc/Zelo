/** 只读本企业实际执行的本份委托运单；装载、发运和到达继续由原运单及趟次办理。 */
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button, CoreList, DataTableText, ListSection, useCoreRequest, useCoreSession } from "@rental-os/platform-admin/core";
import type { Commission } from "../../src/transport-plans/contracts";
import { WaybillsPage, WaybillsQuery, type Waybill } from "../../src/waybills/contracts";
import { waybillStates } from "../waybills/shared";
import { usePlansNavigation } from "./shared";

type CommissionSource = Pick<Commission, "id" | "tenantId" | "enterpriseId" | "supplierEnterpriseId" | "orderId" | "revision" | "state" | "respondedAt">;

export function readCommissionWaybillPage(input: unknown, commission: CommissionSource, enterpriseId: string, offset: number, limit: number) {
  const page = WaybillsPage.parse(input), seen = new Set<string>();
  if (!Number.isSafeInteger(page.total) || page.rows.length !== Math.min(limit, Math.max(0, page.total - offset)))
    throw new Error("本委托运单分页结果不完整");
  const rows = page.rows.map(record => {
    if (record.kind !== "waybill" || record.value.tenantId !== commission.tenantId || record.value.enterpriseId !== commission.enterpriseId
      || record.value.operatorEnterpriseId !== enterpriseId || record.value.orderId !== commission.orderId || record.value.commissionId !== commission.id
      || record.value.state === "deleted" || seen.has(record.value.id)) throw new Error("原运单不属于本企业的本份委托或结果重复");
    seen.add(record.value.id);
    return record.value;
  });
  return { rows, total: page.total };
}

export function CommissionWaybills({ enterpriseId, commission, navigationDisabled }: {
  enterpriseId: string; commission: CommissionSource; navigationDisabled: boolean;
}) {
  const { request, queryKey } = useCoreRequest(), session = useCoreSession(), { can, navigate } = usePlansNavigation();
  const client = useQueryClient(), [offset, setOffset] = useState(0), [limit, setLimit] = useState(20);
  const canRead = () => commission.state === "accepted" && Boolean(commission.respondedAt)
    && (commission.supplierEnterpriseId ?? commission.enterpriseId) === enterpriseId && session.data?.tenantId === commission.tenantId
    && session.isCurrent("multimodal") && can("plans:read") && can("waybills:read");
  const readable = canRead();
  const key = [...queryKey, "commission-waybills", commission.tenantId, enterpriseId, commission.id, commission.orderId, commission.revision, offset, limit];
  const query = useQuery({ queryKey: key, enabled: readable, refetchOnMount: "always", retry: false, meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
    const params = WaybillsQuery.parse({ kind: "waybill", commissionId: commission.id, orderId: commission.orderId, offset, limit });
    if (!canRead()) throw new Error("当前没有本委托运单读取权限");
    const page = await request(`/enterprises/${encodeURIComponent(enterpriseId)}/transport-execution`, { signal, params });
    if (!canRead()) throw new Error("本委托运单读取权限已变化");
    return readCommissionWaybillPage(page, commission, enterpriseId, offset, limit);
  } });
  if (!readable) return null;
  // CoreList owns out-of-range recovery. Only a fresh successful page may supply rows or a total.
  const data = query.isSuccess && query.fetchStatus === "idle" && !query.isPlaceholderData ? query.data : undefined;
  const actionsDisabled = navigationDisabled || !data;
  function openOriginal(value: Waybill, kind: "waybill" | "trip") {
    const recordId = kind === "trip" ? value.tripId : value.id, latest = client.getQueryState(key);
    if (!recordId || actionsDisabled || latest?.status !== "success" || latest.fetchStatus !== "idle" || latest.data !== data
      || !canRead()) return;
    navigate("waybills-detail", { enterpriseId, kind, recordId });
  }
  return <ListSection title="本委托已建立运单"><CoreList<Waybill> query={{ data, error: query.error, isPending: !data && !query.error,
    isFetching: query.isFetching, refetch: query.refetch }} queryKey={key} rowKey="id"
    pagination={{ offset, limit, onChange: (next, size) => { setOffset(next); setLimit(size); } }} columns={[
      { title: "运单", key: "number", render: (_, value) => <DataTableText primary={value.number} /> },
      { title: "实际状态", key: "state", render: (_, value) => waybillStates[value.state] },
      { title: "原趟次", key: "trip", render: (_, value) => value.tripId
        ? <Button size="small" type="text" disabled={actionsDisabled} onClick={() => openOriginal(value, "trip")}>
          {value.state === "loaded" && can("waybills:execute") ? "发运办理" : value.state === "departed" && can("waybills:execute") ? "到达办理" : "查看趟次"}
        </Button> : "未关联" },
      { title: "操作", key: "actions", render: (_, value) => <Button disabled={actionsDisabled} onClick={() => openOriginal(value, "waybill")}>
        {value.state === "planned" && can("waybills:execute") ? "装载办理" : "查看运单"}
      </Button> }
    ]} /></ListSection>;
}
