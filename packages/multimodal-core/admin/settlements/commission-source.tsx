/** 采购方从原已接受委托选费用行；实际费用准备仍沿父表单和原服务。 */
import { useLayoutEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Alert, Button, Form, QueryState, Select, useCoreRequest, useCoreSession } from "@rental-os/platform-admin/core";
import { RecordFacts } from "@rental-os/platform-admin/ui";
import { SettlementId, type FeeSourceReference } from "../../src/settlements/contracts";
import { commissionFeeSelection, commissionFeeSelectionPage } from "./commission-selection";
import { useSettlementNavigation } from "./shared";

export { commissionFeeSelection } from "./commission-selection";

interface Props { enterpriseId: string; disabled: boolean; fixedSource?: boolean; onReady(source: FeeSourceReference | undefined): void; onChange(): void }
export function CommissionFeeSourceFields(props: Props) {
  const { queryKey } = useCoreRequest();
  return <CommissionFeeSourcePicker key={JSON.stringify([queryKey, props.enterpriseId])} {...props} />;
}
function CommissionFeeSourcePicker({ enterpriseId, disabled, fixedSource, onReady, onChange }: Props) {
  const form = Form.useFormInstance(), kind = Form.useWatch(["source", "kind"], form),
    commissionId = Form.useWatch(["source", "id"], form), lineId = Form.useWatch(["source", "lineId"], form);
  const { request, queryKey } = useCoreRequest(), session = useCoreSession(), { can } = useSettlementNavigation(), [offset, setOffset] = useState(0);
  const tenantId = session.data?.tenantId, allowed = can("plans:read") && Boolean(tenantId) && (kind === undefined || kind === "commission");
  const sessionReady = allowed && session.isCurrent("multimodal") && !session.isPlaceholderData && session.fetchStatus === "idle";
  const validId = SettlementId.safeParse(commissionId).success;
  const prefix = `/enterprises/${encodeURIComponent(enterpriseId)}/transport-plans`;
  const page = useQuery({ queryKey: [...queryKey, "finance-commission-selection", tenantId, enterpriseId, offset], enabled: sessionReady && !fixedSource, meta: { liveRefresh: false },
    queryFn: async ({ signal }) => {
      if (!tenantId) throw new Error("当前租户身份尚未就绪");
      return commissionFeeSelectionPage(await request(prefix, { params: { kind: "commission", state: "accepted", offset, limit: 20 }, signal }), { tenantId, enterpriseId });
    } });
  const original = useQuery({ queryKey: [...queryKey, "finance-commission-fees", tenantId, enterpriseId, commissionId], enabled: sessionReady && validId,
    refetchOnMount: "always", meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
      if (!tenantId) throw new Error("当前租户身份尚未就绪");
      return commissionFeeSelection(await request(`${prefix}/commission/${encodeURIComponent(commissionId)}`, { signal }), { tenantId, enterpriseId, commissionId });
    } });
  const pageReady = !fixedSource && sessionReady && page.isSuccess && !page.isPlaceholderData && page.fetchStatus === "idle";
  const detail = sessionReady && validId && original.isSuccess && !original.isPlaceholderData && original.fetchStatus === "idle" ? original.data : undefined;
  const listed = pageReady ? page.data?.options.find(option => option.value === commissionId) : undefined;
  const changed = !!(listed && detail && listed.revision !== detail.commission.revision);
  const ready = (fixedSource || pageReady) && !!detail && !changed && !listed?.disabled;
  const selected = ready ? detail?.lines.find(line => line.source.lineId === lineId) : undefined;
  const source = selected?.source;
  // 在界面可再次办理前撤销旧准备引用；父表单仍持有实际保存权限。
  useLayoutEffect(() => { onReady(source); return () => onReady(undefined); }, [source, onReady]);
  const choices = [...(pageReady ? page.data?.options ?? [] : [])];
  if (validId && !choices.some(row => row.value === commissionId)) choices.push({ value: commissionId, revision: detail?.commission.revision ?? 0,
    label: ready ? detail!.commission.supplier!.legalName : `已选原委托 · ${commissionId} · 待核`, disabled: !ready });
  const changeSource = () => { form.setFieldValue(["source", "lineId"], undefined); onReady(undefined); onChange(); };
  return <>
    <Form.Item name={["source", "id"]} label="已接受采购委托" rules={[{ required: true }]}><Select showSearch optionFilterProp="label" disabled={disabled || !pageReady} options={choices}
      onChange={changeSource} /></Form.Item>
    {!fixedSource && <><Button disabled={disabled || !sessionReady || !offset || page.isFetching} onClick={() => setOffset(offset - 20)}>上一页委托</Button>
    <Button disabled={disabled || !sessionReady || page.isFetching || offset + 20 >= (page.data?.total ?? 0)} onClick={() => setOffset(offset + 20)}>下一页委托</Button>
    {!allowed ? <Alert type="info" title="需要当前企业的计划读取权限才能选择采购委托" />
      : <QueryState loading={!sessionReady || page.isPending || page.isFetching} error={page.error}
        onRetry={async () => { onReady(undefined); await page.refetch({ throwOnError: true }); if (validId) await original.refetch({ throwOnError: true }); }}>{null}</QueryState>}
    {pageReady && !page.data?.options.length && <Alert type="info" title="本页没有已接受的外委" description="可翻页查找，或先完成原委托的双方接受。" />}</>}
    <Form.Item name={["source", "lineId"]} label="原采购费用行" rules={[{ required: true }]}><Select disabled={disabled || fixedSource || !ready || !detail?.lines.length}
      options={(ready ? detail?.lines ?? [] : []).map(line => ({ value: line.source.lineId, label: `${line.title} · CNY ${line.amounts.gross} · 期限 ${line.dueAt}` }))}
      onChange={() => { onReady(undefined); onChange(); }} /></Form.Item>
    {allowed && validId && <QueryState loading={!sessionReady || original.isPending || original.isFetching}
      error={original.error ?? (changed ? new Error("原委托已有新修订，请重新读取") : undefined)}
      onRetry={() => { onReady(undefined); return original.refetch({ throwOnError: true }); }}>{null}</QueryState>}
    {detail?.pending && !changed && <Alert type="info" title="原采购费用行待核" description={detail.pending} />}
    {fixedSource && ready && !detail?.pending && !selected && <Alert type="warning" title="原委托已找不到该收费行，请返回结单重新核对" />}
    {selected && <RecordFacts items={[{ key: "supplier", label: "原供应商", value: detail!.commission.supplier!.legalName },
      { key: "net", label: "原采购净额", value: `CNY ${selected.amounts.net}` }, { key: "tax", label: "原采购税额", value: `CNY ${selected.amounts.tax}` },
      { key: "gross", label: "原采购价税合计", value: `CNY ${selected.amounts.gross}` }, { key: "dueAt", label: "本行结算期限", value: selected.dueAt }]} />}
  </>;
}
