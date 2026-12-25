/** 服务身份管理沿原租户会话和登记操作目录；字段选择不授予Core业务权限。 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Archive, ArrowUpRight, BarChart3, KeyRound, Link2, Plus, ShieldCheck, Truck } from "lucide-react";
import type { ServiceIdentityCatalog } from "@rental-os/platform-contracts/service-identities";
import { ServiceIdentityDefinitionSchema, serviceOperationSource, type ServiceIdentityDefinition, type ServiceOperationScope } from "@rental-os/core-contracts/service-identities";
import { Alert, Button, ConfirmAction, DataTableStatus, DataTableText, EmptyScene, Form, FormSection, Input, SaveButton, Select, Table, Tooltip } from "../../components/ui";
import { QueryState } from "../../shell";
import { UnsavedChangesGuard } from "../../components/UnsavedChangesGuard";
import { useAdminRuntime } from "../../runtime";
import { useExternalIntegrationsApi, type ServiceRow } from "./client";
import { CommandError, EditorBack, ExpiryField, NumericField, OnceSecret, Pager, useExternalCommand, useExternalText } from "./shared";
import styles from "./ExternalIntegrations.module.css";

type ScopeInput = { operation: string; fields: string[]; mode: "tenant" | "selected"; ids?: string };
type ServiceForm = Omit<ServiceIdentityDefinition, "scopes"> & { scopes: ScopeInput[] };
const operationKey = (scope: Pick<ServiceOperationScope, "operation" | "version"> & ({ coreId: string } | { source: string })) =>
  `${"source" in scope ? `platform:${scope.source}` : `core:${scope.coreId}`}:${scope.operation}:${scope.version}`;
function ServiceEditor({ row, catalog, onSaved, onClose }: { row?: ServiceRow; catalog: ServiceIdentityCatalog;
  onSaved(secret?: { id: string; value: string }): Promise<void>; onClose(): void }) {
  const text = useExternalText(), api = useExternalIntegrationsApi(), runtime = useAdminRuntime(), command = useExternalCommand();
  const [form] = Form.useForm<ServiceForm>(), [dirty, setDirty] = useState(false);
  const operations = [...catalog.cores.flatMap(core => core.operations.map(op => ({ ...op, origin: { coreId: core.coreId }, label: `Core ${core.coreId}`,
    key: operationKey({ coreId: core.coreId, operation: op.id, version: op.version }) }))),
    ...catalog.platform.flatMap(source => source.operations.map(op => ({ ...op, origin: { kind: "platform" as const, source: source.source }, label: `${text("平台", "Platform")} ${source.source}`,
      key: operationKey({ source: source.source, operation: op.id, version: op.version }) })))];
  const defaults: ServiceForm = { name: row?.name ?? "", ownerUserId: row?.ownerUserId ?? runtime.getSession().user!.id,
    expiresAt: row?.expiresAt ?? new Date(Date.now() + 7 * 86400000).toISOString(), scopes: row?.scopes.map(scope => ({
      operation: operationKey(scope), fields: scope.fields, mode: scope.objects.mode,
      ids: scope.objects.mode === "selected" ? scope.objects.ids.join("\n") : "" })) ?? [{ operation: "", fields: [], mode: "selected" }] };
  const save = (values: ServiceForm) => command.run(async () => {
    const definition = ServiceIdentityDefinitionSchema.parse({ ...values, scopes: values.scopes.map(scope => {
      const op = operations.find(item => item.key === scope.operation);
      return { ...op?.origin, operation: op?.id, version: op?.version, fields: scope.fields ?? [],
        objects: scope.mode === "tenant" ? { mode: "tenant" } : { mode: "selected", ids: (scope.ids ?? "").split(/\r?\n/u).map(value => value.trim()).filter(Boolean) } };
    }) });
    return row ? await api.updateService(row, definition) : await api.createService(definition);
  }, async result => {
      setDirty(false); const issued = "credential" in result ? result.credential : undefined;
      await onSaved(issued ? { id: issued.id, value: issued.token } : undefined);
  });
  return <div className={styles.stack}><UnsavedChangesGuard dirty={dirty} busy={command.busy} />
    <CommandError value={command.error} /><Form name="external-service" form={form} layout="vertical" initialValues={defaults}
      disabled={command.locked} onValuesChange={() => setDirty(true)} onFinish={values => { void save(values).catch(() => undefined); }} scrollToFirstError>
      <div className={styles.grid}><Form.Item name="name" label={text("服务名称", "Service name")} rules={[{ required: true, max: 100 }]}><Input maxLength={100} /></Form.Item>
        <ExpiryField name="expiresAt" label={text("身份到期时间", "Identity expiry")} maxDays={90} />
        <Form.Item name="ownerUserId" label={text("负责人账号编号", "Owner account ID")} rules={[{ required: true }]}
          extra={text("默认本人；替换须填写同租户有效成员编号，并经当前Core授权核验。", "Defaults to your account. Another owner must be a current member authorized by the Core.")}><Input maxLength={191} /></Form.Item></div>
      <FormSection title={text("允许范围", "Allowed scope")} description={text("每次调用仍复核当前权益和对象权限。选择租户范围不会绕过字段ACL。", "Every call rechecks current entitlements and object access, including field permissions.")}>
        <Form.List name="scopes" rules={[{ validator: async (_, value) => { if (!value?.length || value.length > 32) throw new Error(text("请选择1至32项操作", "Select 1–32 operations")); } }]}>
          {(fields, { add, remove }, meta) => <>{fields.map(field => <section className={styles.scope} key={field.key}>
            <Form.Item name={[field.name, "operation"]} label={text("来源与操作", "Source and operation")} rules={[{ required: true }]}><Select
              options={operations.map(op => ({ value: op.key, label: `${op.label} · ${op.id} v${op.version}` }))}
              onChange={() => form.setFieldValue(["scopes", field.name, "fields"], [])} /></Form.Item>
            <Form.Item noStyle shouldUpdate>{() => <Form.Item name={[field.name, "fields"]} label={text("允许字段", "Allowed fields")}>
              <Select mode="multiple" options={(operations.find(op => op.key === form.getFieldValue(["scopes", field.name, "operation"]))?.fields ?? []).map(value => ({ value, label: value }))} /></Form.Item>}</Form.Item>
            <Form.Item name={[field.name, "mode"]} label={text("对象范围", "Object scope")}><Select options={[
              { value: "selected", label: text("指定对象", "Selected objects") }, { value: "tenant", label: text("当前租户受权对象", "Authorized tenant objects") }]} /></Form.Item>
            <Form.Item noStyle shouldUpdate>{() => form.getFieldValue(["scopes", field.name, "mode"]) === "selected" && <Form.Item name={[field.name, "ids"]}
              label={text("对象编号，每行一个", "Object IDs, one per line")} rules={[{ required: true }]} extra={text("最多100个，保存时由Core核定。", "At most 100, checked by the Core when saved.")}><Input.TextArea rows={3} /></Form.Item>}</Form.Item>
            <Button onClick={() => { remove(field.name); setDirty(true); }}>{text("移除此操作", "Remove operation")}</Button>
          </section>)}<Form.ErrorList errors={meta.errors} /><Button disabled={fields.length >= 32 || !operations.length}
            onClick={() => { add({ fields: [], mode: "selected" }); setDirty(true); }}>{text("添加操作", "Add operation")}</Button></>}
        </Form.List>
      </FormSection><div className={styles.actions}><SaveButton form={form} pending={command.busy} disabled={command.uncertain || !catalog.configured}
        label={text("保存身份", "Save identity")} onSave={save} /><EditorBack dirty={dirty} busy={command.busy} onClose={onClose} /></div>
    </Form></div>;
}

function ServiceCredentialEditor({ row, mode, onSaved, onClose }: { row: ServiceRow; mode: "rotate" | "restore";
  onSaved(secret: { id: string; value: string }): Promise<void>; onClose(): void }) {
  const text = useExternalText(), api = useExternalIntegrationsApi(), command = useExternalCommand(), [form] = Form.useForm<{ expiresAt: string; overlapSeconds: number }>();
  const [dirty, setDirty] = useState(false);
  const save = (values: { expiresAt: string; overlapSeconds: number }) => command.run(() => mode === "restore" ? api.restoreService(row, values.expiresAt)
    : api.rotateService(row, values.expiresAt, values.overlapSeconds), async result => {
      setDirty(false); await onSaved({ id: result.credential.id, value: result.credential.token });
    });
  return <div className={styles.stack}><UnsavedChangesGuard dirty={dirty} busy={command.busy} /><CommandError value={command.error} /><p>{row.name}</p>
    <Form name="external-service-credential" form={form} layout="vertical" disabled={command.locked}
      initialValues={{ expiresAt: mode === "restore" ? new Date(Date.now() + 7 * 86400000).toISOString() : row.expiresAt, overlapSeconds: 0 }}
      onValuesChange={() => setDirty(true)}
      onFinish={values => { void save(values).catch(() => undefined); }}>
      <ExpiryField name="expiresAt" label={text("新凭据到期时间", "New credential expiry")} maxDays={90}
        maxDate={mode === "rotate" ? row.expiresAt : undefined}
        maxDateMessage={text("新凭据到期时间不能晚于身份到期时间", "New credential expiry cannot exceed the identity expiry")} />
      {mode === "rotate" && <><p className={styles.note}>{text("不能晚于身份到期时间。旧凭据过渡最多600秒。", "Cannot exceed the identity expiry. Old credentials may overlap for up to 600 seconds.")}</p>
        <NumericField name="overlapSeconds" label={text("旧凭据过渡（秒）", "Old credential overlap (seconds)")} min={0} max={600} /></>}
      <div className={styles.actions}><SaveButton form={form} label={text(mode === "restore" ? "恢复并生成凭据" : "轮换凭据", mode === "restore" ? "Restore and issue credential" : "Rotate credential")}
        pending={command.busy} disabled={command.uncertain} onSave={save} /><EditorBack dirty={dirty} busy={command.busy} onClose={onClose} /></div>
    </Form></div>;
}
function serviceSymbol(row: ServiceRow) {
  if (row.status === "revoked") return { Icon: Link2, tone: "warning" as const };
  const probe = `${row.name} ${row.id}`.toLowerCase();
  if (/delivery|sync|transport|物流|运输/.test(probe)) return { Icon: Truck, tone: undefined };
  if (/report|stat|metric|日报|报表/.test(probe)) return { Icon: BarChart3, tone: "violet" as const };
  if (/archive|file|归档/.test(probe)) return { Icon: Archive, tone: "jade" as const };
  return { Icon: KeyRound, tone: row.status === "expired" ? ("warning" as const) : undefined };
}

export function ServiceIdentities({ onOpenApiDocs }: { onOpenApiDocs?: () => void } = {}) {
  const text = useExternalText(), runtime = useAdminRuntime(), api = useExternalIntegrationsApi(), command = useExternalCommand();
  const [cursors, setCursors] = useState<string[]>([]), [edit, setEdit] = useState<ServiceRow | "new">(), [credentials, setCredentials] = useState<{ row: ServiceRow; mode: "rotate" | "restore" }>();
  const [secret, setSecret] = useState<{ id: string; value: string }>();
  const epoch = runtime.currentSessionEpoch(), list = useQuery({ queryKey: ["external", epoch, "services", cursors.at(-1)],
    queryFn: ({ signal }) => api.services(signal, cursors.at(-1)), refetchOnWindowFocus: false, meta: { liveRefresh: false } });
  const catalog = useQuery({ queryKey: ["external", epoch, "service-catalog"], queryFn: ({ signal }) => api.serviceCatalog(signal), meta: { liveRefresh: false } });
  const refresh = () => list.refetch({ throwOnError: true });
  const saved = async (issued?: { id: string; value: string }) => { setEdit(undefined); setCredentials(undefined); setSecret(issued); await refresh(); };
  if (edit && catalog.data) return <ServiceEditor row={edit === "new" ? undefined : edit} catalog={catalog.data} onSaved={saved} onClose={() => setEdit(undefined)} />;
  if (credentials) return <ServiceCredentialEditor {...credentials} onSaved={saved} onClose={() => setCredentials(undefined)} />;
  const items = list.data?.items ?? [];
  const canCreate = Boolean(catalog.data?.configured && [...catalog.data.cores, ...catalog.data.platform].some(source => source.operations.length > 0));
  return <div className={styles.stack}><CommandError value={command.error} />{secret && <OnceSecret {...secret} onClose={() => setSecret(undefined)} />}
    <QueryState loading={list.isPending || catalog.isPending} error={list.error ?? catalog.error} onRetry={async () => { await refresh(); await catalog.refetch({ throwOnError: true }); }}>
      {catalog.data && !catalog.data.configured && <Alert type="warning" title={text("当前宿主未配置服务身份权益", "Service identity entitlement authority is unavailable")} />}
      <div className={styles.sectionBar}>
        <div className={styles.sectionTitle}>
          <h3>{text("服务身份", "Service identities")}</h3>
          <span>{text(`${items.length} 个服务`, `${items.length} services`)}</span>
        </div>
        <div className={styles.actions}>
          <Button type="primary" icon={<Plus size={15} />} disabled={!canCreate}
            onClick={() => { setSecret(undefined); setEdit("new"); }}>{text("新建服务身份", "New service identity")}</Button>
        </div>
      </div>
      <Table<ServiceRow> rowKey="id" dataSource={items} pagination={false}
        onRefresh={() => refresh()} refreshing={list.isFetching}
        locale={{ emptyText: <EmptyScene compact scene="empty" title={text("还没有服务身份", "No service identities")} description={text("可按最小范围创建服务身份并颁发独立凭据。", "Create a least-privilege service identity with scoped credentials.")} /> }}
        columns={[
          {
            title: text("服务名称", "Service"),
            render: (_, row) => {
              const { Icon, tone } = serviceSymbol(row);
              return <div className={styles.identityCell}>
                <span className="uxd-symbol" data-tone={tone} aria-hidden="true"><Icon size={16} /></span>
                <DataTableText primary={row.name} secondary={row.id} />
              </div>;
            }
          },
          {
            title: text("状态", "Status"),
            render: (_, row) => <DataTableStatus variant="soft" tone={row.status === "active" ? "success" : row.status === "expired" ? "warning" : "neutral"}>
              {text(row.status === "active" ? "有效" : row.status === "expired" ? "已到期" : "已撤销", row.status)}
            </DataTableStatus>
          },
          { title: text("到期时间", "Expires"), dataIndex: "expiresAt" },
          {
            title: text("允许操作", "Allowed operations"),
            render: (_, row) => <Tooltip title={row.scopes.map(scope => `${serviceOperationSource(scope)} · ${scope.operation} v${scope.version}`).join("\n")}>
              <span>{row.scopes.length} {text("项", "ops")}</span>
            </Tooltip>
          },
          {
            title: text("操作", "Actions"),
            render: (_, row) => <div className={styles.actions}>
              <Button type="link" style={{ paddingInline: 4 }} disabled={command.locked} onClick={() => { setSecret(undefined); setEdit(row); }}>{text("查看与编辑", "View and edit")}</Button>
              <Button type="link" style={{ paddingInline: 4 }} disabled={command.locked} onClick={() => { setSecret(undefined); setCredentials({ row, mode: row.status === "active" ? "rotate" : "restore" }); }}>{text(row.status === "active" ? "轮换" : "恢复", row.status === "active" ? "Rotate" : "Restore")}</Button>
              {row.status !== "revoked" && <ConfirmAction tone="danger" label={text("撤销", "Revoke")} disabled={command.locked}
                prompt={text(
                  `撤销服务身份“${row.name}”后，其 ${row.scopes.length} 项允许操作的凭据会立即失效，正在运行的外部同步或接口调用将中断。是否继续？`,
                  `Revoking "${row.name}" immediately invalidates credentials for its ${row.scopes.length} allowed operations and interrupts active external sync or API calls. Continue?`,
                )}
                onConfirm={() => command.run(() => api.revokeService(row), async () => { setSecret(undefined); await refresh(); })} />}
            </div>
          }
        ]} />
      {(cursors.length > 0 || Boolean(list.data?.nextCursor)) && <Pager next={list.data?.nextCursor} previous={cursors.length > 0} onPrevious={() => setCursors(value => value.slice(0, -1))}
        onNext={() => { if (list.data?.nextCursor) setCursors(value => [...value, list.data!.nextCursor!]); }} />}
      <section className={styles.policyCard} aria-label={text("服务身份按最小范围开放", "Least-privilege service identities")}>
        <div className={styles.policyCardHead}>
          <ShieldCheck size={16} aria-hidden="true" />
          <span>{text("服务身份按最小范围开放", "Service identities use least-privilege scope")}</span>
        </div>
        <p>{text("每次请求都要核对企业、负责人当前权限、业务对象和允许字段。服务凭据不能用于员工登录。", "Every request rechecks tenant, owner permissions, target objects and allowed fields. Service credentials cannot sign in as staff.")}</p>
      </section>
      {onOpenApiDocs && <div>
        <button type="button" className={styles.inlineLink} onClick={onOpenApiDocs}>
          <span>{text("查看接口文档", "View API documentation")}</span>
          <ArrowUpRight size={14} aria-hidden="true" />
        </button>
      </div>}
    </QueryState></div>;
}
