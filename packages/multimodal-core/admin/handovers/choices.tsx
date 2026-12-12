/** 选择项只读取当前企业的原列表，不扩大整单、交出或接收范围。 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button, QueryState, Select, useCoreRequest } from "@rental-os/platform-admin/core";
import { HandoversPage, type HandoverRecord, type HandoverRecordKind } from "../../src/handovers/contracts";
import { kinds, recordTitle, states } from "./shared";
export function HandoverChoice({ enterpriseId, kind, orderId, waybillId, stationId, state, value, onChange, disabled, onSelected }: {
  enterpriseId: string; kind: HandoverRecordKind; orderId?: string; waybillId?: string; stationId?: string; state?: string;
  value?: string | null; onChange?: (value: string | null) => void; disabled?: boolean; onSelected?: (value: HandoverRecord) => void;
}) {
  const { request, queryKey } = useCoreRequest(), [offset, setOffset] = useState(0);
  const query = useQuery({ queryKey: [...queryKey, "handover-choice", enterpriseId, kind, orderId, waybillId, stationId, state, offset], enabled: Boolean(enterpriseId),
    queryFn: async ({ signal }) => HandoversPage.parse(await request(`/enterprises/${enterpriseId}/handovers`, { signal, params: { kind, orderId, waybillId, stationId, state, offset, limit: 20 } })) });
  const rows = query.error || query.isFetching ? [] : query.data?.rows ?? [], choices = rows.map(record => ({ value: record.value.id, label: `${recordTitle(record)} · ${states[record.value.state]} · ${record.value.id}` }));
  if (value && !choices.some(row => row.value === value)) choices.push({ value, label: `原关联 · ${value}` });
  return <><Select aria-label={`选择${kinds[kind]}`} value={value ?? undefined} options={choices} allowClear disabled={disabled || query.isFetching || Boolean(query.error)} onChange={next => {
    onChange?.(next ?? null); const selected = rows.find(row => row.value.id === next); if (selected) onSelected?.(selected);
  }} /><Button disabled={disabled || !offset || query.isFetching} onClick={() => setOffset(offset - 20)}>上一页</Button>
    <Button disabled={disabled || query.isFetching || offset + 20 >= (query.data?.total ?? 0)} onClick={() => setOffset(offset + 20)}>下一页</Button>
    <QueryState loading={query.isPending && Boolean(enterpriseId)} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>{null}</QueryState></>;
}
