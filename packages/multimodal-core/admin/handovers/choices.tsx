/** 选择项只读取当前企业的原列表，不扩大整单、交出或接收范围。 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button, QueryState, Select, useCoreRequest } from "@rental-os/platform-admin/core";
import { HandoversPage, type HandoverRecord, type HandoverRecordKind } from "../../src/handovers/contracts";
import { handoverStatus, kinds, recordTitle } from "./shared";
export function HandoverChoice({ enterpriseId, kind, orderId, waybillId, stationId, state, value, onChange, disabled, onSelected, predecessor }: {
  enterpriseId: string; kind: HandoverRecordKind; orderId?: string; waybillId?: string; stationId?: string; state?: string;
  predecessor?: { stayId?: string; currentId: string };
  value?: string | null; onChange?: (value: string | null) => void; disabled?: boolean; onSelected?: (value: HandoverRecord) => void;
}) {
  const { request, queryKey } = useCoreRequest(), stayId = predecessor?.stayId;
  const scope = [...queryKey, "handover-choice", enterpriseId, kind, orderId, waybillId, stationId, state, stayId];
  const [page, setPage] = useState<{ key: string; offset: number }>();
  const key = JSON.stringify(scope), offset = page?.key === key ? page.offset : 0;
  const enabled = !!enterpriseId && (!predecessor || !!(stayId && stationId && orderId));
  const query = useQuery({ queryKey: [...scope, offset], enabled, meta: { liveRefresh: false },
    queryFn: async ({ signal }) => HandoversPage.parse(await request(`/enterprises/${enterpriseId}/handovers`, { signal, params: { kind, orderId, waybillId, stationId, stayId, state, offset, limit: 20 } })) });
  const rows = !enabled || query.error || query.isPlaceholderData ? [] : (query.data?.rows ?? []).filter(record => !predecessor || record.kind === "task"
    && record.value.stayId === stayId && record.value.operatorEnterpriseId === enterpriseId && record.value.state !== "cancelled" && record.value.id !== predecessor.currentId);
  const choices = rows.map(record => ({ value: record.value.id, label: `${recordTitle(record)} · ${handoverStatus(record, enterpriseId)} · ${record.value.id}` }));
  const locked = disabled || !enabled || query.isFetching || query.isPlaceholderData;
  if (value && !choices.some(row => row.value === value)) choices.push({ value, label: `原关联 · ${value}` });
  return <><Select aria-label={`选择${kinds[kind]}`} value={value ?? undefined} options={choices} allowClear disabled={locked || Boolean(query.error)} onChange={next => {
    onChange?.(next ?? null); const selected = rows.find(row => row.value.id === next); if (selected) onSelected?.(selected);
  }} />{(offset > 0 || (query.data?.total ?? 0) > 20) && <><Button disabled={locked || !offset} onClick={() => setPage({ key, offset: offset - 20 })}>上一页</Button>
    <Button disabled={locked || offset + 20 >= (query.data?.total ?? 0)} onClick={() => setPage({ key, offset: offset + 20 })}>下一页</Button></>}
    <QueryState loading={query.isPending && enabled} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>{null}</QueryState></>;
}
