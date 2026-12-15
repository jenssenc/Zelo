/** 箱货页面复用公共请求、缓存、表单与原操作恢复，不自行建立授权或会话。 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Alert, Button, QueryState, Select, useCoreRequest } from "@rental-os/platform-admin/core";
import { ContainerAvailabilityPage, ContainerReceiptLookup, ContainerReceiptSchema } from "../../../src/handovers/containers/contracts";
import { useMultimodalOriginalOperation, transportOperationFailure } from "../../transport-resources/operation";
export { at, destination, options, permit, useTransportNavigation as useContainerNavigation } from "../../transport-resources/shared";
export { dateField, noteField, quantityField, numericField, textField, ReferenceSelect } from "../../transport-resources/fields";
export const kinds = { container: "箱档案", grant: "箱使用授权", binding: "装拆箱", seal: "封志", tracking: "来源轨迹" };
export const states: Record<string, string> = { draft: "草稿", active: "已启用", retired: "已退役", offered: "待接受", accepted: "已接受", rejected: "已拒绝", revoked: "已撤回", packed: "已装箱", unpacked: "已拆箱", recorded: "已登记", corrected: "已更正" };
export function useContainerOperation(recordId?: string, enterpriseId?: string) {
  return useMultimodalOriginalOperation({ module: "containers", receipt: ContainerReceiptSchema.parse, lookup: ContainerReceiptLookup.parse,
    identity: receipt => ({ id: receipt.records.find(value => value.id === recordId)?.id ?? receipt.records[0].id, tenantId: receipt.tenantId, enterpriseId: receipt.enterpriseId }) }, recordId, enterpriseId);
}
export function ContainerFeedback({ operation, error }: { operation: ReturnType<typeof useContainerOperation>; error?: unknown }) {
  return <>{operation.receipt && <Alert type="success" title="办理已记录" description={`原操作 ${operation.receipt.operationId} 已保存。`} />}
    {operation.unknown && <Alert type="warning" title="原结果待核" description={`保留原操作号 ${operation.operationId}，核清前不能重新提交。`} />}
    {!operation.unknown && Boolean(error || operation.failure) && <Alert type="error" title="本次办理未保存" description={transportOperationFailure(error || operation.failure)} />}</>;
}
export function ContainerChoice({ enterpriseId, value, onChange, disabled }: { enterpriseId: string; value?: { id: string; revision: number } | null;
  onChange?: (value: { id: string; revision: number } | null) => void; disabled?: boolean }) {
  const { request, queryKey } = useCoreRequest(), [offset, setOffset] = useState(0), query = useQuery({ queryKey: [...queryKey, "available-containers", enterpriseId, offset], meta: { liveRefresh: false },
    queryFn: async ({ signal }) => ContainerAvailabilityPage.parse(await request(`/enterprises/${enterpriseId}/containers/available`, { signal, params: { offset, limit: 20 } })) });
  const choices = (query.error ? [] : query.data?.rows ?? []).map(row => ({ value: `${row.id}:${row.revision}`, label: `${row.registry} ${row.identifier} · ${row.containerType} · ${row.empty ? "空箱" : "在箱货物"}` }));
  const key = value ? `${value.id}:${value.revision}` : undefined;
  if (key && !choices.some(choice => choice.value === key)) choices.push({ value: key, label: "原已选箱版本" });
  return <><Select aria-label="可用原箱" value={key} options={choices} disabled={disabled || query.isFetching || query.isPlaceholderData || Boolean(query.error)} allowClear onChange={next => {
    if (!next) { onChange?.(null); return; } const [id, revision] = next.split(":"); onChange?.({ id, revision: Number(revision) });
  }} />{(offset > 0 || (query.data?.total ?? 0) > 20) && <><Button disabled={disabled || !offset || query.isFetching} onClick={() => setOffset(offset - 20)}>上一页箱</Button>
    <Button disabled={disabled || query.isFetching || offset + 20 >= (query.data?.total ?? 0)} onClick={() => setOffset(offset + 20)}>下一页箱</Button></>}
    <QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>{null}</QueryState></>;
}
