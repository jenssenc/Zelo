/** 原目录选择器沿当前Core会话、请求寿命与分页；只回填真实对象ID/修订，失败保留表单原输入。 */
import { useState } from "react";
import { LogisticsAnchorSelect } from "./logistics/shared";
import { useQuery } from "@tanstack/react-query";
import { Alert, Button, Form, QueryState, Select, useCoreRequest } from "@rental-os/platform-admin/core";
import { CarrierSourcePage, type CarrierSourceKind, type CarrierSourceReference } from "../../../src/integrations/carrier-sources/contracts";
type MappingReference = Pick<CarrierSourceReference, "id" | "revision">;

function useSources(enterpriseId: string, kind: CarrierSourceKind, offset: number) {
  const { request, queryKey } = useCoreRequest();
  return useQuery({ queryKey: [...queryKey, "carrier-source-choices", enterpriseId, kind, offset], meta: { liveRefresh: false },
    queryFn: async ({ signal }) => {
      const result = CarrierSourcePage.parse(await request(`/enterprises/${enterpriseId}/carrier-source-choices?kind=${kind}&offset=${offset}&limit=20`, { signal }));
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
