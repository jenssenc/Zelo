/** 只读本运单的交接、存储和签收原记录；办理动作仍由各自原详情负责。 */
import { useState } from "react";
import { useQuery, useQueryClient, type QueryKey } from "@tanstack/react-query";
import { Button, CoreList, DataTableText, ListSection, useCoreRequest, useCoreSession } from "@rental-os/platform-admin/core";
import { Tabs } from "@rental-os/platform-admin/ui";
import { ExceptionsPage, OperatorExceptionsQuery, type Delivery } from "../../src/exceptions/contracts";
import { HandoversPage, HandoversQuery, type Handover } from "../../src/handovers/contracts";
import type { StationStay } from "../../src/handovers/station-contracts";
import type { Waybill, WaybillRecord } from "../../src/waybills/contracts";
import { exceptionStates } from "../exceptions/shared";
import { states } from "../handovers/shared";
import { at, useWaybillsNavigation } from "./shared";

type ResultKind = "handover" | "stay" | "delivery";
type Paging = Pick<HandoversQuery, "offset" | "limit">;
type ResultRow = { kind: "handover"; value: Handover } | { kind: "stay"; value: StationStay } | { kind: "delivery"; value: Delivery };
const resultTabs: { key: ResultKind; label: string; permission: string }[] = [
  { key: "handover", label: "交接记录", permission: "handovers:read" }, { key: "stay", label: "本企业可见存储", permission: "handovers:read" },
  { key: "delivery", label: "签收结果", permission: "exceptions:read" }
];

export function readWaybillHandoverPage(input: unknown, bill: Waybill, enterpriseId: string, { offset, limit }: Pick<HandoversQuery, "offset" | "limit">) {
  const page = HandoversPage.parse(input), seen = new Set<string>();
  if (!Number.isSafeInteger(page.total) || page.rows.length !== Math.min(limit, Math.max(0, page.total - offset)))
    throw new Error("本运单交接分页结果不完整");
  const rows = page.rows.map(record => {
    if (record.kind !== "handover") throw new Error("原交接类型不符");
    const value = record.value;
    if (value.tenantId !== bill.tenantId || value.enterpriseId !== bill.enterpriseId
      || value.operatorEnterpriseId !== bill.operatorEnterpriseId || value.orderId !== bill.orderId || value.waybillId !== bill.id
      || value.reverseTransfer || value.state === "draft" && value.operatorEnterpriseId !== enterpriseId || seen.has(value.id))
      throw new Error("交接记录不属于本运单或结果重复");
    seen.add(value.id);
    return value;
  });
  return { rows, total: page.total };
}

export function readWaybillStayPage(input: unknown, bill: Waybill, enterpriseId: string, { offset, limit }: Paging) {
  const page = HandoversPage.parse(input), seen = new Set<string>();
  if (!Number.isSafeInteger(page.total) || page.rows.length !== Math.min(limit, Math.max(0, page.total - offset)))
    throw new Error("本运单存储分页结果不完整");
  const rows = page.rows.map(record => {
    if (record.kind !== "stay") throw new Error("原存储类型不符");
    const value = record.value;
    if (value.tenantId !== bill.tenantId || value.enterpriseId !== bill.enterpriseId || value.orderId !== bill.orderId || value.waybillId !== bill.id
      || value.reverseTransfer || (value.operatorEnterpriseId !== enterpriseId && (value.enterpriseId !== enterpriseId || value.state === "draft"))
      || seen.has(value.id)) throw new Error("存储记录不属于本运单或当前企业可读范围");
    seen.add(value.id);
    return value;
  });
  return { rows, total: page.total };
}

export function readWaybillDeliveryPage(input: unknown, bill: Waybill, { offset, limit }: Paging) {
  const page = ExceptionsPage.parse(input), seen = new Set<string>();
  if (!Number.isSafeInteger(page.total) || page.rows.length !== Math.min(limit, Math.max(0, page.total - offset)))
    throw new Error("本运单签收分页结果不完整");
  const rows = page.rows.map(record => {
    if (record.kind !== "delivery") throw new Error("原签收类型不符");
    const value = record.value;
    if (value.tenantId !== bill.tenantId || value.enterpriseId !== bill.enterpriseId || value.operatorEnterpriseId !== bill.operatorEnterpriseId
      || value.orderId !== bill.orderId || value.waybillId !== bill.id || seen.has(value.id)) throw new Error("签收记录不属于本运单或结果重复");
    seen.add(value.id);
    return value;
  });
  return { rows, total: page.total };
}

export function WaybillHandoverResults({ bill, enterpriseId, sourceKey, navigationDisabled }: {
  bill: Waybill; enterpriseId: string; sourceKey: QueryKey; navigationDisabled: boolean;
}) {
  const { request, queryKey } = useCoreRequest(), session = useCoreSession(), { can, navigate } = useWaybillsNavigation();
  const client = useQueryClient(), [selected, setKind] = useState<ResultKind>("handover"), [pages, setPages] = useState<Partial<Record<ResultKind, Paging>>>({});
  const tabs = resultTabs.filter(tab => can(tab.permission)), active = tabs.find(tab => tab.key === selected) ?? tabs[0], kind = active?.key ?? selected;
  const { offset, limit } = pages[kind] ?? { offset: 0, limit: 20 };
  const canRead = () => Boolean(active && can(active.permission)) && session.data?.tenantId === bill.tenantId && session.isCurrent("multimodal")
    && (enterpriseId === bill.operatorEnterpriseId || enterpriseId === bill.enterpriseId) && can("waybills:read");
  const readable = canRead();
  const key = [...queryKey, "waybill-handovers", bill.tenantId, enterpriseId, bill.id, bill.orderId, bill.revision, kind, offset, limit];
  const query = useQuery({ queryKey: key, enabled: readable, staleTime: 0, refetchOnMount: "always", retry: false, meta: { liveRefresh: false }, queryFn: async ({ signal }): Promise<{ rows: ResultRow[]; total: number }> => {
    if (!canRead()) throw new Error("当前没有本运单原记录读取权限");
    const scope = { kind, orderId: bill.orderId, waybillId: bill.id, offset, limit };
    if (kind === "delivery") {
      const params = OperatorExceptionsQuery.parse(scope);
      const page = await request(`/enterprises/${encodeURIComponent(enterpriseId)}/transport-exceptions`, { signal, params });
      if (!canRead()) throw new Error("本运单签收的读取权限已变化");
      const result = readWaybillDeliveryPage(page, bill, params);
      return { total: result.total, rows: result.rows.map(value => ({ kind, value })) };
    }
    const params = HandoversQuery.parse(scope);
    const page = await request(`/enterprises/${encodeURIComponent(enterpriseId)}/handovers`, { signal, params });
    if (!canRead()) throw new Error("本运单交接与存储的读取权限已变化");
    if (kind === "stay") {
      const result = readWaybillStayPage(page, bill, enterpriseId, params);
      return { total: result.total, rows: result.rows.map(value => ({ kind, value })) };
    }
    const result = readWaybillHandoverPage(page, bill, enterpriseId, params);
    return { total: result.total, rows: result.rows.map(value => ({ kind, value })) };
  } });
  if (!readable) return null;
  const page = query.isSuccess && query.fetchStatus === "idle" && !query.isPlaceholderData ? query.data : undefined;
  function openOriginal(row: ResultRow) {
    const latest = client.getQueryState(key), source = client.getQueryState<WaybillRecord>(sourceKey);
    if (navigationDisabled || row.kind !== kind || !page || latest?.status !== "success" || latest.fetchStatus !== "idle" || latest.data !== page
      || source?.status !== "success" || source.fetchStatus !== "idle" || source.data?.value !== bill || !canRead()) return;
    navigate(row.kind === "delivery" ? "exceptions-detail" : "handovers-detail", { enterpriseId, kind: row.kind, recordId: row.value.id });
  }
  return <ListSection title="本运单交接与签收">
    {tabs.length > 1 && <Tabs className="uxd-section-tabs" activeKey={kind} items={tabs.map(({ key, label }) => ({ key, label }))}
      onChange={next => { const target = tabs.find(tab => tab.key === next); if (target) setKind(target.key); }} />}
    <CoreList<ResultRow> query={{ data: page, error: query.error, isPending: !page && !query.error,
      isFetching: query.isFetching, refetch: query.refetch }} queryKey={key} rowKey={row => row.value.id}
      pagination={{ offset, limit, onChange: (next, size) => setPages(previous => ({ ...previous, [kind]: { offset: next, limit: size } })) }} columns={[
        { title: kind === "handover" ? "接收方" : kind === "stay" ? "存储位置与原号" : "交付批次与原号", key: "record",
          render: (_, row) => row.kind === "handover" ? <DataTableText primary={row.value.receiverLegalName} secondary={at(row.value.occurredAt)} />
            : <DataTableText primary={row.kind === "stay" ? row.value.locationCode : at(row.value.occurredAt)} secondary={row.value.id} /> },
        { title: "状态", key: "state", render: (_, row) => (row.kind === "delivery" ? exceptionStates : states)[row.value.state] },
        { title: kind === "delivery" ? "签收时间" : "实收时间", key: "receivedAt", render: (_, row) => {
          const time = row.kind === "delivery" ? (row.value.state === "confirmed" ? row.value.signature?.signedAt : undefined) : row.value.receivedAt;
          return time ? at(time) : "—";
        } },
        { title: "操作", key: "actions", render: (_, row) => <Button disabled={navigationDisabled || !page}
          onClick={() => openOriginal(row)}>{row.kind === "handover" ? "查看交接" : row.kind === "stay" ? "查看存储" : "查看签收"}</Button> },
      ]} />
  </ListSection>;
}
