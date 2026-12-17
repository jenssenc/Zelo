/** 原目录选择器沿当前Core会话、请求寿命与分页；只回填真实对象ID/修订，失败保留表单原输入。 */
import { useRef, useState } from "react";
import { confirmedLogisticsRead, LogisticsAnchorSelect } from "./logistics/shared";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Alert, Button, Form, QueryState, Select, useCoreRequest } from "@rental-os/platform-admin/core";
import { CarrierSourcePage, type CarrierSourceKind, type CarrierSourceReference } from "../../../src/integrations/carrier-sources/contracts";
import { CarrierScope } from "../../../src/integrations/carriers/contracts";
import { SupplierCommissionPage } from "../../../src/transport-plans/projections";
import { useCarrierNavigation } from "./shared";
type MappingReference = Pick<CarrierSourceReference, "id" | "revision">;

function useSources(enterpriseId: string, kind: CarrierSourceKind, offset: number) {
  const { request, queryKey } = useCoreRequest();
  return useQuery({ queryKey: [...queryKey, "carrier-source-choices", enterpriseId, kind, offset], meta: { liveRefresh: false },
    queryFn: async ({ signal }) => {
      const result = CarrierSourcePage.parse(await request(`/enterprises/${enterpriseId}/carrier-source-choices`, { signal, params: { kind, offset, limit: 20 } }));
      if (result.enterpriseId !== enterpriseId || result.rows.some(row => row.type !== kind)) throw new Error("原选择目录与当前企业不符"); return result;
    } });
}
function SourceSelect({ enterpriseId, kind, value, onChange, multiple = false, disabled, onReference }: {
  enterpriseId: string; kind: CarrierSourceKind; value?: string | string[]; onChange?: (value: string | string[] | undefined) => void;
  multiple?: boolean; disabled: boolean; onReference?: (value: CarrierSourceReference) => void;
}) {
  const [offset, setOffset] = useState(0), query = useSources(enterpriseId, kind, offset), data = query.error ? undefined : query.data;
  const choices = (data?.rows ?? []).map(row => ({ value: row.id, label: `${row.title} · v${row.revision}${row.mode ? ` · ${row.mode}` : ""}` }));
  for (const id of Array.isArray(value) ? value : value ? [value] : []) if (!choices.some(row => row.value === id)) choices.push({ value: id, label: `${id}（原引用，保存时复核）` });
  return <><Select aria-label="选择原对象" mode={multiple ? "multiple" : undefined} value={value} allowClear disabled={disabled || query.isFetching || Boolean(query.error)}
    options={choices} onChange={next => {
      const row = typeof next === "string" ? data?.rows.find(item => item.id === next) : undefined;
      if (typeof next === "string" && !row) throw new Error("原选择目录已变化，请重新读取");
      onChange?.(next); if (row) onReference?.(row);
    }} />
    <QueryState loading={query.isPending || query.isFetching} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>{data && <>
      <p>原目录共 {data.total} 项 · 当前第 {Math.floor(offset / 20) + 1} 页</p>
      <Button disabled={disabled || query.isFetching || offset === 0} onClick={() => setOffset(value => Math.max(0, value - 20))}>上一页</Button>
      <Button disabled={disabled || query.isFetching || offset + data.rows.length >= data.total} onClick={() => setOffset(value => value + 20)}>下一页</Button>
    </>}</QueryState></>;
}
export function CarrierScopeSelect(props: { enterpriseId: string; kind: CarrierSourceKind; value?: string[]; onChange?: (value: string[]) => void; disabled: boolean }) {
  const { queryKey } = useCoreRequest();
  return <SourceSelect key={JSON.stringify([queryKey, props.enterpriseId, props.kind])} {...props} multiple onChange={value => props.onChange?.(Array.isArray(value) ? value : [])} />;
}
type ContractScopeProps = { enterpriseId: string; value?: string[]; onChange?: (value: string[]) => void; disabled: boolean };
/** 受托方从原委托取得合同号；只设置连接范围，保存时仍由原领域核委托及当前授权。 */
export function CarrierContractScopeSelect(props: ContractScopeProps) {
  const { queryKey } = useCoreRequest(); return <ContractScopeSelect key={JSON.stringify([queryKey, props.enterpriseId])} {...props} />;
}
function ContractScopeSelect({ enterpriseId, value = [], onChange, disabled }: ContractScopeProps) {
  const { request, queryKey } = useCoreRequest(), { can } = useCarrierNavigation(), queryClient = useQueryClient();
  const [side, setSide] = useState<"owner" | "supplier">(() => can("carrier-integrations:read") && can("orders:read") ? "owner" : "supplier"), [offset, setOffset] = useState(0);
  const canRead = () => side === "owner" ? can("carrier-integrations:read") && can("orders:read") : can("plans:read"), allowed = canRead();
  const key = [...queryKey, "carrier-contract-scope", enterpriseId, side, offset], basis = (nextSide: typeof side, nextOffset: number) => JSON.stringify([queryKey, enterpriseId, nextSide, nextOffset, disabled]);
  const live = useRef(""); live.current = basis(side, offset);
  const query = useQuery({ queryKey: key, enabled: allowed, retry: false, meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
    if (!canRead()) throw new Error("当前合同来源读取权限不足");
    if (side === "owner") {
      const page = CarrierSourcePage.parse(await request(`/enterprises/${enterpriseId}/carrier-source-choices`, { signal, params: { kind: "order", offset, limit: 20 } }));
      if (!canRead() || page.enterpriseId !== enterpriseId || page.rows.some(row => row.type !== "order")) throw new Error("本方合同目录或当前读权已变化");
      return { total: page.total, sourceCount: page.rows.length, choices: page.rows.map(row => ({ value: row.id, label: `${row.title} · v${row.revision}`, disabled: false })) };
    }
    const page = SupplierCommissionPage.parse(await request(`/enterprises/${enterpriseId}/received-commissions`, { signal, params: { kind: "commission", offset, limit: 20 } }));
    if (!canRead() || page.rows.some(row => row.supplierEnterpriseId !== enterpriseId)) throw new Error("原受托目录不属于当前企业或读取权限已变化");
    const contracts = new Map<string, { value: string; label: string; disabled: boolean }>();
    for (const row of page.rows) {
      const available = row.arrangement === "delegated" && Boolean(row.issuedAt) && row.state !== "draft" && row.supplier?.linkedEnterpriseId === enterpriseId;
      // 多份原委托可以指向同一合同；此处只合并选择项，原分页总数仍按委托计算。
      const previous = contracts.get(row.orderId);
      if (!previous || previous.disabled && available) contracts.set(row.orderId, { value: row.orderId,
        label: `${row.segment.title} · 合同 ${row.orderId}${available ? "" : "（受托关联待核）"}`, disabled: !available });
    }
    return { total: page.total, sourceCount: page.rows.length, choices: [...contracts.values()] };
  } });
  const data = allowed ? confirmedLogisticsRead(query) : undefined, choices = [...(data?.choices ?? [])];
  for (const id of value) if (!choices.some(row => row.value === id)) choices.push({ value: id, label: `${id}（原引用，保存时复核）`, disabled: true });
  const pageTo = (nextOffset: number) => { live.current = basis(side, nextOffset); setOffset(nextOffset); };
  return <><Select aria-label="合同范围来源" value={side} disabled={disabled} options={[{ value: "owner", label: "本方销售合同" }, { value: "supplier", label: "本企业受托合同" }]}
    onChange={next => { if (next !== "owner" && next !== "supplier") throw new Error("未知合同来源"); live.current = basis(next, 0); setSide(next); setOffset(0); }} />
    {!allowed && <Alert type="info" title="当前合同来源读取权限不足" description={side === "owner" ? "本方目录需要承运连接读取和原合同读取权限，可按实际岗位切换到本企业受托合同。" : "受托目录需要本企业原计划读取权限。"} />}
    <Select aria-label="选择原合同范围" mode="multiple" maxCount={100} value={value} allowClear disabled={disabled || !data || query.isFetching}
      options={choices} onChange={next => {
        const latest = queryClient.getQueryState(key);
        if (disabled || !canRead() || !data || live.current !== basis(side, offset) || latest?.status !== "success" || latest.fetchStatus !== "idle" || latest.data !== data)
          throw new Error("原合同来源或读取权限已变化，请重新读取");
        if (next !== undefined && !Array.isArray(next)) throw new Error("原合同范围格式不符");
        const selected = CarrierScope.shape.contracts.parse(next ?? []), known = new Set([...value, ...data.choices.filter(row => !row.disabled).map(row => row.value)]);
        if (selected.some(id => !known.has(id))) throw new Error("所选原合同未在当前来源核定");
        onChange?.([...new Set(selected)]);
      }} />
    {allowed && <QueryState loading={query.isPending || query.isFetching} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>{data && <>
      <p>{side === "owner" ? `原销售合同共 ${data.total} 项` : `原受托委托共 ${data.total} 份，本页合并为 ${data.choices.length} 项原合同`} · 当前第 {Math.floor(offset / 20) + 1} 页</p>
      <Button disabled={disabled || query.isFetching || offset === 0} onClick={() => pageTo(Math.max(0, offset - 20))}>上一页</Button>
      <Button disabled={disabled || query.isFetching || offset + data.sourceCount >= data.total} onClick={() => pageTo(offset + 20)}>下一页</Button>
    </>}</QueryState>}
  </>;
}
export function CarrierMappingSource({ enterpriseId, connectionId, disabled, isNew, onReferenceChange }: { enterpriseId: string; connectionId: string; disabled: boolean; isNew: boolean; onReferenceChange?: (value: MappingReference | undefined) => void }) {
  const form = Form.useFormInstance(), kind = Form.useWatch("objectType", form), { queryKey } = useCoreRequest();
  return <><Form.Item name="objectType" label="原对象类型" rules={[{ required: true }]}><Select disabled={disabled || !isNew} options={[{ value: "order", label: "本方合同" }, { value: "project", label: "本方合同关联项目" }, { value: "commission", label: "本企业真实受托委托" }]}
    onChange={() => { form.setFieldsValue({ localId: undefined, localRevision: undefined }); }} /></Form.Item>
    {kind === "commission" ? <Form.Item name="localId" label="准确的原受托委托" rules={[{ required: true }]}><CommissionMappingSource enterpriseId={enterpriseId} connectionId={connectionId} disabled={disabled || !isNew} onReferenceChange={onReferenceChange} /></Form.Item> : kind === "order" || kind === "project" ? <Form.Item name="localId" label="准确的本地原对象" rules={[{ required: true }]}>
      <SourceSelect key={JSON.stringify([queryKey, enterpriseId, kind])} enterpriseId={enterpriseId} kind={kind} disabled={disabled || !isNew}
        onReference={row => { form.setFieldValue("localRevision", row.revision); onReferenceChange?.(row); }} />
    </Form.Item> : <Alert type="info" title="先选择本方合同或项目" description="其他原对象的映射来源尚未接通，既有绑定保持原输入。" />}
  </>;
}

/** 只采用原获权委托目录的准确修订，不将销售方合同权限借给受托企业。 */
function CommissionMappingSource({ enterpriseId, connectionId, disabled, value, onChange, onReferenceChange }: { enterpriseId: string; connectionId: string; disabled: boolean; value?: string; onChange?: (value: string | undefined) => void; onReferenceChange?: (value: MappingReference | undefined) => void }) {
  const form = Form.useFormInstance(), revision = Form.useWatch("localRevision", form), { queryKey } = useCoreRequest();
  return <LogisticsAnchorSelect key={JSON.stringify([queryKey, enterpriseId, connectionId])} enterpriseId={enterpriseId} connectionId={connectionId} kind="commission" disabled={disabled}
    value={value && revision ? { kind: "commission", id: value, revision } : undefined} onChange={anchor => {
      if (anchor && anchor.kind !== "commission") throw new Error("原选择不是本企业受托委托");
      onChange?.(anchor?.id); form.setFieldValue("localRevision", anchor?.revision); onReferenceChange?.(anchor);
    }} />;
}
