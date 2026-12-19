/** 草稿保存不启用连接；切换主办保留准确原版本、水位与双方责任，未知只读原收据。 */
import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Alert, CorePage, Form, QueryState, UnsavedChangesGuard, useCoreForm, useCoreRequest, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { FormSection } from "@rental-os/platform-admin/ui";
import { Id } from "../../../src/enterprise-contracts";
import { CarrierCatalog, CarrierDefinition, CarrierDetail, SaveCarrierConnection } from "../../../src/integrations/carriers/contracts";
import { ConnectionFields, dateField, noteField, textField } from "./fields";
import { CarrierFeedback, connectionPath, destination, permit, useCarrierNavigation, useCarrierOperation } from "./shared";
type Values = Record<string, unknown>;
export function CarrierEditorPage() {
  const { params } = useCarrierNavigation(), { queryKey } = useCoreRequest();
  return <Editor key={JSON.stringify([queryKey, params])} enterpriseId={Id.parse(params.enterpriseId)} id={params.connectionId === "new" ? "new" : Id.parse(params.connectionId)} />;
}
function Editor({ enterpriseId, id }: { enterpriseId: string; id: string }) {
  const { request, queryKey } = useCoreRequest(), { can } = useCarrierNavigation(), isNew = id === "new", [form] = Form.useForm<Values>(), initialized = useRef(false), [basis, setBasis] = useState<number>();
  const operation = useCarrierOperation(enterpriseId, isNew ? undefined : id), query = useQuery({ queryKey: [...queryKey, "carrier-edit", enterpriseId, id], enabled: !isNew, meta: { liveRefresh: false },
    queryFn: async ({ signal }) => { const result = CarrierDetail.parse(await request(connectionPath(enterpriseId, id), { signal })); if (result.connection.id !== id || result.connection.enterpriseId !== enterpriseId) throw new Error("原连接与页面不符"); return result; } });
  const catalog = useQuery({ queryKey: [...queryKey, "carrier-catalog", enterpriseId], meta: { liveRefresh: false }, queryFn: async ({ signal }) => CarrierCatalog.parse(await request(`/enterprises/${enterpriseId}/carrier-catalog`, { signal })) });
  const previous = query.error ? undefined : query.data, changed = Boolean(previous && initialized.current && basis !== previous.connection.revision);
  const disabled = !can("carrier-integrations:manage") || !isNew && (!previous || query.isFetching || previous.connection.state === "active") || !catalog.data || catalog.isFetching || Boolean(catalog.error)
    || changed || operation.busy || operation.unknown || !operation.ready || Boolean(operation.receipt);
  const editor = useCoreForm({ form, permissions: permit("carrier-integrations:manage"), disabled, onSave: async (values: Values) => {
    if (disabled) throw new Error("当前连接不可保存"); const current = { ...form.getFieldsValue(true), ...values };
    const fields = Object.fromEntries(Object.keys(CarrierDefinition.shape).map(key => [key, current[key]]));
    for (const key of ["serviceIdentityId", "target", "credentialReference", "callbackPolicy", "historyFrom"]) fields[key] ??= null;
    const proof = current.switchProof as Record<string, unknown> | null | undefined;
    const body = SaveCarrierConnection.parse({ ...fields, schemaVersion: "carrier-business-v1", operationId: crypto.randomUUID(), ...(isNew ? {} : { id }), expectedRevision: previous?.connection.revision ?? 0,
      switchProof: proof && Object.values(proof).some(Boolean) ? proof : null });
    return operation.execute(connectionPath(enterpriseId), body);
  } });
  const populate = (data?: CarrierDetail) => {
    const values = data ? Object.fromEntries(Object.keys(CarrierDefinition.shape).map(key => [key, data.connection[key as keyof typeof data.connection]])) : {
      environment: "test", direction: "inbound", mappingVersion: 1, capabilities: [], authorities: [], scope: { mode: "selected", customers: [], projects: [], contracts: [] },
      timeoutSeconds: 30, perMinute: 60, serviceIdentityId: null, target: null, credentialReference: null, callbackPolicy: null, historyFrom: null
    };
    form.resetFields(); form.setFieldsValue({ ...values, switchProof: null }); setBasis(data?.connection.revision); initialized.current = true; editor.markClean();
  };
  useEffect(() => { if (!initialized.current && (isNew || previous) && !operation.unknown) populate(previous); }, [isNew, previous, operation.unknown]);
  const actions: CoreAdminPageAction<Values>[] = [{ id: "back", kind: "navigate", label: "企业连接", slot: "navigation", to: destination("carrier-enterprise", { enterpriseId }) }];
  if (operation.unknown) actions.push({ id: "reconcile", kind: "command", label: "核对原办理", disabled: operation.busy, execute: async () => { const result = await operation.reconcile(); editor.markClean(); return result; } });
  else if (!operation.receipt) {
    actions.push({ id: "save", kind: "command", label: "保存连接草稿", emphasis: "primary", permissions: permit("carrier-integrations:manage"), disabled, pending: editor.busy,
      confirmation: "确认保存此连接草稿及责任依据？保存后仍须单独核验启用。", execute: async () => editor.submit(await form.validateFields()) });
    if (!isNew) actions.push({ id: "reload", kind: "command", label: "重新读取当前资料", disabled: operation.busy || editor.busy || !operation.ready,
      confirmation: editor.dirty ? "清除尚未保存的输入，并重新读取当前连接？" : undefined, execute: async () => { const result = await query.refetch({ throwOnError: true }); await catalog.refetch({ throwOnError: true }); populate(result.data); } });
  }
  return <Form form={form} layout="vertical" disabled={disabled || editor.busy} onValuesChange={editor.formProps.onValuesChange}><UnsavedChangesGuard dirty={editor.dirty || operation.unknown} busy={editor.busy || operation.busy} />
    <CorePage<Values> title={isNew ? "新建承运商连接" : "修订承运商连接"} actions={actions} summary="保存业务范围、静态引用和责任；未接通能力可保留草稿，不能对外办理。">
      <CarrierFeedback operation={operation} error={editor.error} />
      {changed && <Alert type="warning" title="连接版本已变化" description="本次输入未提交；请重新读取当前资料后办理。" />}
      {previous?.connection.state === "active" && <Alert type="info" title="当前连接已启用" description="先回详情停用并核清原操作，再修订连接或主办权威。" />}
      <QueryState loading={!isNew && (query.isPending || query.isFetching) || catalog.isPending || catalog.isFetching} error={query.error || catalog.error} onRetry={async () => { if (!isNew) await query.refetch({ throwOnError: true }); await catalog.refetch({ throwOnError: true }); }}>
        {catalog.data && !catalog.error && !catalog.isFetching && (isNew || previous) && <><ConnectionFields enterpriseId={enterpriseId} catalog={catalog.data} disabled={disabled || editor.busy} />
          {previous?.connection.enabledAt && <FormSection title="主办或目标切换依据" description="目标、授权范围、映射版本或责任人变化前，须核清原在途和未知操作。普通文字修订无需填此项。">
            <Alert type={previous.switching.complete && !previous.switching.pending.length ? "info" : "warning"} title={previous.switching.complete ? `当前原水位：${previous.switching.watermark ?? "未取得"}` : "当前在途列表尚不完整"} description={`待核原操作 ${previous.switching.pending.length} 项；完整证据由原作业及领域回读。`} />
            {textField(["switchProof", "watermark"], "已核对准确水位", 160, disabled, false)}{dateField(["switchProof", "reconciledAt"], "实际对账时间", disabled, false)}{noteField(["switchProof", "responsibilityEvidence"], "双方责任及新授权依据", disabled, false)}
          </FormSection>}</>}
      </QueryState>
    </CorePage></Form>;
}
