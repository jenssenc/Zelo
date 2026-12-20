/** 只读本企业执行委托的原接收记录；确认实收和下段运单办理仍从原详情进入。 */
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button, CoreList, DataTableText, ListSection, useCoreRequest, useCoreSession } from "@rental-os/platform-admin/core";
import { Tabs } from "@rental-os/platform-admin/ui";
import { HandoversPage, type HandoverRecord } from "../../src/handovers/contracts";
import { handoverCommission, type HandoverExecutionReference } from "../../src/handovers/execution-contracts";
import type { Commission } from "../../src/transport-plans/contracts";
import { states } from "../handovers/shared";
import { at, usePlansNavigation } from "./shared";

const kinds = ["handover", "pickup_handover", "stay"] as const;
type ReceivingKind = typeof kinds[number];
const labels: Record<ReceivingKind, string> = { handover: "双边交接", pickup_handover: "节点交接", stay: "接收存储" };
type CommissionSource = Pick<Commission, "id" | "version" | "revision" | "tenantId" | "enterpriseId" | "arrangement" | "supplierEnterpriseId"
  | "orderId" | "planId" | "state" | "issuedAt" | "respondedAt">;
type ReceivingRecord = Extract<HandoverRecord, { kind: ReceivingKind }>;
type Paging = { offset: number; limit: number };

export function isCommissionReceivingExecutor(commission: CommissionSource, enterpriseId: string) {
  return commission.state === "accepted" && Boolean(commission.issuedAt && commission.respondedAt)
    && (commission.arrangement === "self" ? commission.enterpriseId === enterpriseId && commission.supplierEnterpriseId === null
      : commission.supplierEnterpriseId === enterpriseId);
}

function referenceMatches(reference: HandoverExecutionReference, commission: CommissionSource) {
  const original = handoverCommission(reference);
  return original?.id === commission.id && original.version === commission.version
    && reference.orderId === commission.orderId && reference.planId === commission.planId;
}

function receivingRelation(record: ReceivingRecord, commission: CommissionSource, enterpriseId: string) {
  if (record.kind === "pickup_handover") return record.value.receiverEnterpriseId === enterpriseId
    && record.value.orderId === commission.orderId && referenceMatches(record.value.receiverExecution, commission);
  const value = record.value, transfer = value.projectTransfer ?? value.reverseTransfer;
  const receiver = record.kind === "handover" ? record.value.receiverEnterpriseId : value.operatorEnterpriseId;
  if (receiver !== enterpriseId || value.receiverCommissionId !== commission.id || value.projectTransfer && value.reverseTransfer) return false;
  // 跨合同交接的记录头属于上段；接收合同取原接收引用。
  return transfer ? transfer.receiverEnterpriseId === enterpriseId && referenceMatches(transfer.receiver, commission) : value.orderId === commission.orderId;
}

export function readCommissionReceivingPage(input: unknown, commission: CommissionSource, enterpriseId: string, kind: ReceivingKind, { offset, limit }: Paging) {
  const page = HandoversPage.parse(input), seen = new Set<string>();
  if (!Number.isSafeInteger(page.total) || page.rows.length !== Math.min(limit, Math.max(0, page.total - offset)))
    throw new Error("本委托接收分页结果不完整");
  const rows = page.rows.map(record => {
    if (record.kind !== "handover" && record.kind !== "pickup_handover" && record.kind !== "stay") throw new Error("接收记录类型不符");
    const value = record.value;
    if (record.kind !== kind || value.tenantId !== commission.tenantId || seen.has(value.id)
      || value.state === "draft" && value.operatorEnterpriseId !== enterpriseId || !receivingRelation(record, commission, enterpriseId))
      throw new Error("接收记录不属于本企业的本份原委托或结果重复");
    seen.add(value.id);
    return { id: value.id, kind: record.kind, title: record.kind === "stay" ? record.value.locationCode : labels[record.kind],
      state: value.state, receivedAt: value.receivedAt };
  });
  return { rows, total: page.total };
}

type ReceivingRow = ReturnType<typeof readCommissionReceivingPage>["rows"][number];

export function CommissionReceiving({ enterpriseId, commission, navigationDisabled }: {
  enterpriseId: string; commission: CommissionSource; navigationDisabled: boolean;
}) {
  const { request, queryKey } = useCoreRequest(), session = useCoreSession(), { can, navigate } = usePlansNavigation(), client = useQueryClient();
  const [kind, setKind] = useState<ReceivingKind>("handover"), [pages, setPages] = useState<Partial<Record<ReceivingKind, Paging>>>({});
  const { offset, limit } = pages[kind] ?? { offset: 0, limit: 20 };
  const canRead = () => isCommissionReceivingExecutor(commission, enterpriseId)
    && session.data?.tenantId === commission.tenantId && session.isCurrent("multimodal") && can("plans:read") && can("handovers:read");
  const readable = canRead();
  const key = [...queryKey, "commission-receiving", commission.tenantId, enterpriseId, commission.id, commission.orderId, commission.version, commission.revision, kind, offset, limit];
  const query = useQuery({ queryKey: key, enabled: readable, staleTime: 0, refetchOnMount: "always", retry: false, meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
    if (!canRead()) throw new Error("当前没有本委托接收记录读取权限");
    const page = await request(`/enterprises/${encodeURIComponent(enterpriseId)}/handovers`, {
      signal, params: { kind, receiverCommissionId: commission.id, orderId: commission.orderId, offset, limit }
    });
    if (!canRead()) throw new Error("本委托接收记录读取权限已变化");
    return readCommissionReceivingPage(page, commission, enterpriseId, kind, { offset, limit });
  } });
  if (!readable) return null;
  const data = query.isSuccess && query.fetchStatus === "idle" && !query.isPlaceholderData ? query.data : undefined;
  const disabled = navigationDisabled || !data;
  const open = (row: ReceivingRow) => {
    const latest = client.getQueryState(key);
    if (disabled || latest?.status !== "success" || latest.fetchStatus !== "idle" || latest.data !== data || !canRead()) return;
    navigate("handovers-detail", { enterpriseId, kind: row.kind, recordId: row.id });
  };
  return <ListSection title="本委托接收记录">
    <Tabs className="uxd-section-tabs" activeKey={kind} items={kinds.map(key => ({ key, label: labels[key] }))}
      onChange={key => { const next = kinds.find(value => value === key); if (next) setKind(next); }} />
    <CoreList<ReceivingRow> queryKey={key} rowKey="id" query={{ data, error: query.error, isPending: !data && !query.error,
      isFetching: query.isFetching, refetch: query.refetch }} pagination={{ offset, limit,
      onChange: (nextOffset, nextLimit) => setPages(previous => ({ ...previous, [kind]: { offset: nextOffset, limit: nextLimit } })) }} columns={[
      { title: "原记录", key: "record", render: (_, row) => <DataTableText primary={row.title} secondary={row.id} /> },
      { title: "当前状态", key: "state", render: (_, row) => states[row.state] },
      { title: "原实收时间", key: "receivedAt", render: (_, row) => at(row.receivedAt) },
      { title: "操作", key: "actions", render: (_, row) => <Button disabled={disabled} onClick={() => open(row)}>查看办理</Button> }
    ]} />
  </ListSection>;
}
