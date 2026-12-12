/** 对象映射始终保留外部原号和本地原标识；退役不删历史或按名称自动重绑。 */
import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Alert, CorePage, Form, QueryState, UnsavedChangesGuard, useCoreForm, useCoreRequest, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { FormSection } from "@rental-os/platform-admin/ui";
import { Id } from "../../../src/enterprise-contracts";
import { CarrierDetail, CarrierMapping, RetireCarrierMapping, SaveCarrierMapping } from "../../../src/integrations/carriers/contracts";
import { noteField, numericField, textField } from "./fields";
import { CarrierFeedback, connectionPath, destination, permit, useCarrierNavigation, useCarrierOperation } from "./shared";
import { CarrierMappingSource } from "./sources";
import { CarrierSourceReference } from "../../../src/integrations/carrier-sources/contracts";
import { SupplierCommission } from "../../../src/transport-plans/projections";
type Values = Record<string, unknown>;
export function CarrierMappingPage() {
  const { params } = useCarrierNavigation(), { queryKey } = useCoreRequest(); return <Mapping key={JSON.stringify([queryKey, params])} enterpriseId={Id.parse(params.enterpriseId)} connectionId={Id.parse(params.connectionId)} id={params.mappingId === "new" ? "new" : Id.parse(params.mappingId)} />;
}
function Mapping({ enterpriseId, connectionId, id }: { enterpriseId: string; connectionId: string; id: string }) {
  const { request, queryKey } = useCoreRequest(), { can, navigate } = useCarrierNavigation(), queryClient = useQueryClient(), isNew = id === "new", [form] = Form.useForm<Values>(), initialized = useRef(false), [basis, setBasis] = useState<string>();
  const live = useRef(false); useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const sourceRead = useRef(false), [readingSource, setReadingSource] = useState(false);
  const operation = useCarrierOperation(enterpriseId, connectionId, id), mappingKey = [...queryKey, "carrier-mapping", enterpriseId, connectionId, id], query = useQuery({ queryKey: mappingKey, meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
    const detail = CarrierDetail.parse(await request(connectionPath(enterpriseId, connectionId), { signal }));
    const mapping = isNew ? undefined : CarrierMapping.parse(await request(`${connectionPath(enterpriseId, connectionId)}/mappings/${id}`, { signal }));
    if (detail.connection.id !== connectionId || detail.connection.enterpriseId !== enterpriseId || mapping && (mapping.id !== id || mapping.connectionId !== connectionId || mapping.enterpriseId !== enterpriseId)) throw new Error("原映射与当前页面不符"); return { detail, mapping };
  } });
  const data = query.error ? undefined : query.data, stamp = data ? `${data.detail.connection.revision}:${data.mapping?.revision ?? 0}` : undefined;
  const changed = Boolean(initialized.current && stamp !== basis), disabled = !can("carrier-integrations:manage") || !data || query.isFetching || data.detail.connection.state === "active" || data.mapping?.state === "retired"
    || changed || readingSource || operation.busy || operation.unknown || !operation.ready || Boolean(operation.receipt);
  const editor = useCoreForm({ form, permissions: permit("carrier-integrations:manage"), disabled, onSave: async (values: Values) => {
    if (!data || disabled || sourceRead.current) throw new Error("当前映射不可办理");
    const version = { operationId: crypto.randomUUID(), expectedRevision: data.mapping?.revision ?? 0, expectedConnectionRevision: data.detail.connection.revision, evidence: values.evidence };
    if (values.retire === true) return operation.execute(`${connectionPath(enterpriseId, connectionId)}/mappings/${id}/retire`, RetireCarrierMapping.parse(version));
    const all = { ...form.getFieldsValue(true), ...values };
    return operation.execute(`${connectionPath(enterpriseId, connectionId)}/mappings`, SaveCarrierMapping.parse({ ...version, ...(isNew ? {} : { id }), objectType: all.objectType, externalId: all.externalId, localId: all.localId, localRevision: all.localRevision }));
  } });
  const populate = (value: typeof data) => { form.resetFields(); if (value?.mapping) form.setFieldsValue({ objectType: value.mapping.objectType, externalId: value.mapping.externalId, localId: value.mapping.localId, localRevision: value.mapping.localRevision, evidence: value.mapping.evidence }); setBasis(value ? `${value.detail.connection.revision}:${value.mapping?.revision ?? 0}` : undefined); initialized.current = Boolean(value); editor.markClean(); };
  useEffect(() => { if (!initialized.current && data && !operation.unknown) populate(data); }, [data, operation.unknown]);
  const assertCurrentMapping = () => {
    const current = queryClient.getQueryState(mappingKey);
    if (!live.current || !can("carrier-integrations:read") || current?.status !== "success" || current.fetchStatus !== "idle"
      || current.data !== data || query.isPlaceholderData) throw new DOMException("原连接或映射读取已变化，请重新读取", "AbortError");
  };
  const readMappingSource = async () => {
    if (sourceRead.current) throw new Error("正在读取原对象");
    sourceRead.current = true; setReadingSource(true);
    try {
      assertCurrentMapping();
      const mapping = data?.mapping;
      if (!mapping || mapping.objectType === "commission" && !can("plans:read")) throw new Error("当前原对象不可读取");
      const result = mapping.objectType === "commission"
        ? await request(`/enterprises/${enterpriseId}/received-commissions/${mapping.localId}`).then(raw => {
          const value = SupplierCommission.parse(raw);
          if (value.id !== mapping.localId || value.arrangement !== "delegated" || !value.issuedAt || value.state === "draft"
            || value.supplierEnterpriseId !== enterpriseId || value.supplier?.linkedEnterpriseId !== enterpriseId) throw new Error("原委托不属于本企业当前受托关系");
          return { type: "commission" as const, id: value.id, revision: value.revision };
        })
        : CarrierSourceReference.parse(await request(`/enterprises/${enterpriseId}/carrier-source-choices/${mapping.objectType}/${mapping.localId}`));
      assertCurrentMapping();
      if (mapping.objectType === "commission" && !can("plans:read") || result.id !== mapping.localId || result.type !== mapping.objectType
        || form.getFieldValue("localId") !== mapping.localId) throw new Error("原对象与当前绑定不符");
      return result;
    } finally { sourceRead.current = false; if (live.current) setReadingSource(false); }
  };
  const actions: CoreAdminPageAction<Values>[] = [{ id: "back", kind: "navigate", label: "当前连接", slot: "navigation", to: destination("carrier-detail", { enterpriseId, connectionId }) }];
  if (operation.unknown) actions.push({ id: "original", kind: "command", label: "核对原办理", disabled: operation.busy, execute: async () => { const result = await operation.reconcile(); editor.markClean(); return result; } });
  else if (!operation.receipt) {
    actions.push({ id: "save", kind: "command", label: "保存对象映射", emphasis: "primary", permissions: permit("carrier-integrations:manage"), disabled, pending: editor.busy,
      confirmation: "确认原外部号和本地对象已对账，并保存此绑定？", execute: async () => editor.submit(await form.validateFields()) });
    if (!isNew) actions.push({ id: "retire", kind: "command", label: "退役对象映射", permissions: permit("carrier-integrations:manage"), disabled, pending: editor.busy,
      confirmation: "确认退役此映射？原绑定及历史操作会保留。", confirmTone: "danger", execute: async () => editor.submit({ ...await form.validateFields(), retire: true }) });
    if (data?.mapping?.objectType === "commission") actions.push({ id: "source-detail", kind: "command", label: "查看原受托委托", slot: "navigation",
      permissions: [...permit("carrier-integrations:read"), ...permit("plans:read")], disabled: !data || query.isFetching || changed || readingSource || editor.busy || editor.dirty || operation.busy || !operation.ready,
      execute: async () => {
        if (editor.dirty || editor.busy || operation.busy || !operation.ready) throw new Error("请先核清当前未保存办理");
        const result = await readMappingSource(); assertCurrentMapping();
        if (result.type !== "commission" || !can("plans:read")) throw new Error("当前原受托委托不可读取");
        navigate("transport-plans-received", { enterpriseId, recordId: result.id });
      } });
    if (data?.mapping && ["order", "project", "commission"].includes(data.mapping.objectType)) actions.push({ id: "source-version", kind: "command", label: "读取并采用原对象版本",
      permissions: permit("carrier-integrations:manage"), disabled: disabled || data.mapping.objectType === "commission" && !can("plans:read"), execute: async () => {
        if (disabled || !can("carrier-integrations:manage")) throw new Error("当前映射不可办理");
        const result = await readMappingSource(); assertCurrentMapping();
        if (!can("carrier-integrations:manage")) throw new Error("当前映射不可办理");
        form.setFieldValue("localRevision", result.revision); editor.formProps.onValuesChange?.({ localRevision: result.revision }, form.getFieldsValue(true));
      } });
    actions.push({ id: "reload", kind: "command", label: "重新读取原资料", disabled: readingSource || operation.busy || editor.busy || !operation.ready, confirmation: editor.dirty ? "清除本次未保存输入并重新读取？" : undefined,
      execute: async () => populate((await query.refetch({ throwOnError: true })).data) });
  }
  return <Form form={form} layout="vertical" disabled={disabled || editor.busy} onValuesChange={editor.formProps.onValuesChange}><UnsavedChangesGuard dirty={editor.dirty || operation.unknown} busy={readingSource || editor.busy || operation.busy} />
    <CorePage<Values> title={isNew ? "登记外部对象映射" : "核对原对象映射"} actions={actions} summary="准确对象、企业关系和原版本由领域服务核定；不按名称合并，不补造业务事实。">
      <CarrierFeedback operation={operation} error={editor.error} />{changed && <Alert type="warning" title="原连接或映射版本已变化" description="本次输入未提交，请重新读取原资料。" />}
      <QueryState loading={query.isPending || query.isFetching} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>{data && <>
        <Alert type="info" title={`${data.detail.connection.name} · 映射协议版本 ${data.detail.connection.mappingVersion}`} description={data.detail.connection.state === "active" ? "当前连接已启用；须先停用并核清原操作。" : data.mapping?.state === "retired" ? "此绑定已退役，原身份保持只读。" : "保存和退役均核原在途；不完整或未知时不能变更。"} />
        <FormSection title="准确的原对象"><CarrierMappingSource enterpriseId={enterpriseId} connectionId={connectionId} disabled={disabled} isNew={isNew}
          onReferenceChange={reference => editor.formProps.onValuesChange?.({ localId: reference?.id, localRevision: reference?.revision }, form.getFieldsValue(true))} />
          {!isNew && <p>原绑定：{data.mapping?.objectType} · {data.mapping?.localId} · 已核 v{data.mapping?.localRevision}</p>}
          {textField(["externalId"], "外部原对象号", 160, disabled || !isNew)}{numericField(["localRevision"], "已核原对象版本", true)}{noteField(["evidence"], "本次对账或退役依据", disabled)}</FormSection>
      </>}</QueryState>
    </CorePage></Form>;
}
