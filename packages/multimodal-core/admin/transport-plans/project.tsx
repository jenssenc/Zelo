/** 普通项目工作台共用CorePage/Form及原操作恢复；逐合同确认，首接只能选择共同计划原源头。 */
import { ShortCode } from "../list-ui";
import { TransportAgentReference, useEnterpriseWorkAccess } from "../directory-shared";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Alert, Button, CoreList, CorePage, Form, ListSection, QueryState, Select, Table, UnsavedChangesGuard, useCoreForm, useCoreRequest, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { RecordFacts } from "@rental-os/platform-admin/ui";
import { ConfirmProjectPlan, ProjectCargoView, ProjectPlanPreparation, ProjectPlansOverview, ProjectPlansReceiptLookup, ProjectPlansReceiptSchema, ReceiveProjectCargo, SaveProjectPlan } from "../../src/transport-plans/project-contracts";
import { ProjectBatchFields } from "./project-batches";
import { RestructureProjectCargo, ReserveProjectCargo } from "../../src/transport-plans/project-contracts";
import { EndCargoReservation, PlansPage, type PlanRecord } from "../../src/transport-plans/contracts";
import { useMultimodalOriginalOperation, transportOperationFailure } from "../transport-resources/operation";
import { at, dateField, destination, noteField, permit, planStates, quantityField, textField, usePlansNavigation } from "./shared";
import { compare, decimal, exact } from "../../src/billing/decimal";
type Values = Record<string, unknown>;
function ProjectCommissions({ enterpriseId, projectId, contracts, manage }: { manage: boolean; enterpriseId: string; projectId: string; contracts: { orderId: string; number: string; cargo: { quantity: string }[] }[] }) {
  const { request, queryKey } = useCoreRequest(), { can, navigate } = usePlansNavigation(), [selected, select] = useState<string>(), [offset, setOffset] = useState(0), [limit, setLimit] = useState(20);
  const orderId = contracts.find(value => value.orderId === selected)?.orderId ?? contracts[0]?.orderId,
    canPrepare = contracts.find(value => value.orderId === orderId)?.cargo.some(line => compare(decimal(line.quantity), exact(0n)) > 0),
    key = [...queryKey, "project-commissions", enterpriseId, projectId, orderId, offset, limit];
  const query = useQuery({ meta: { liveRefresh: false }, queryKey: key, enabled: Boolean(orderId), queryFn: async ({ signal }) => {
    const page = PlansPage.parse(await request(`/enterprises/${enterpriseId}/transport-plans`, { signal, params: { kind: "commission", orderId, offset, limit } }));
    if (page.rows.some(value => value.kind !== "commission" || value.value.enterpriseId !== enterpriseId || value.value.orderId !== orderId || value.value.projectScope?.projectId !== projectId)) throw new Error("原项目委托范围不符"); return page;
  } });
  if (!contracts.length) return null;
  return <ListSection title="本企业合同的分段委托"><Select aria-label="办理委托的本企业合同" value={orderId} options={contracts.map(value => ({ value: value.orderId, label: value.number }))}
    onChange={value => { select(value); setOffset(0); }} />{manage && <Button disabled={!orderId || !canPrepare || !can("plans:manage")} onClick={() => orderId && canPrepare && navigate("transport-plans-commission-edit", { enterpriseId, orderId, recordId: "new", mode: "new" })}>准备本方委托</Button>}
    {!canPrepare && <Alert type="info" title="本合同有效待运义务已解除" description="继续读取原委托及取消结果；新增委托沿重订后的合同和已确认后继计划办理。" />}
    <CoreList<PlanRecord> query={query} queryKey={key} rowKey={value => value.value.id} pagination={{ offset, limit, onChange: (next, size) => { setOffset(next); setLimit(size); } }} columns={[
      { title: "运输段", key: "segment", render: (_, value) => value.kind === "commission" ? value.value.segment.title : "" },
      { title: "状态", key: "state", render: (_, value) => planStates[value.value.state] },
      { title: "办理", key: "action", render: (_, value) => <Button onClick={() => navigate("transport-plans-detail", { enterpriseId, kind: "commission", recordId: value.value.id })}>读取原委托</Button> }
    ]} /></ListSection>;
}
import { planUnit as unitName } from "./shared";
function ProjectDirectExecutions({ enterpriseId, overview }: { enterpriseId: string; overview: ReturnType<typeof ProjectPlansOverview.parse> }) {
  const { can, navigate } = usePlansNavigation(), plan = overview.plans.find(value => value.state === "confirmed" && value.contractBasisCurrent);
  const rows = plan ? overview.contracts.filter(value => value.own).flatMap(contract => {
    const binding = plan.bindings.find(value => value.orderId === contract.orderId), segments = new Set(plan.flows.filter(flow => binding?.flowIds.includes(flow.id)).map(flow => flow.segmentId));
    return plan.segments.filter(segment => segments.has(segment.id)).map(segment => ({ id: `${contract.orderId}:${segment.id}`, orderId: contract.orderId, number: contract.number, segment }));
  }) : [];
  if (!rows.length) return null;
  return <ListSection title="本方合同直接执行"><Table rowKey="id" dataSource={rows} pagination={false} columns={[
    { title: "合同", dataIndex: "number" }, { title: "本方承接段", key: "segment", render: (_, value) => value.segment.title },
    { title: "办理", key: "actions", render: (_, value) => <Button disabled={!can("waybills:manage") || !can("waybills:read")} onClick={() => navigate("waybills-project-edit", {
      enterpriseId, orderId: value.orderId, planId: plan!.id, segmentId: value.segment.id
    })}>准备本段运单</Button> }
  ]} /></ListSection>;
}
export function ProjectPlansPage({ projectId: supplied }: { projectId?: string }) {
  const { params } = usePlansNavigation(), projectId = supplied ?? params.projectId;
  return <ProjectWorkspace key={`${params.enterpriseId}:${projectId}`} enterpriseId={params.enterpriseId} projectId={projectId} />;
}
function projectCargoChoices(plan: ReturnType<typeof ProjectPlansOverview.parse>["plans"][number] | undefined, orderId: unknown, originOnly: boolean, segmentId?: unknown) {
  const binding = plan?.state === "confirmed" && plan.contractBasisCurrent ? plan.bindings.find(value => value.orderId === orderId) : undefined;
  const flows = plan?.flows.filter(value => binding?.flowIds.includes(value.id) && (!originOnly || Boolean(value.originLines?.length))) ?? [];
  return { segments: plan?.segments.filter(value => flows.some(flow => flow.segmentId === value.id)) ?? [],
    originLines: flows.filter(value => value.segmentId === segmentId).flatMap(value => value.originLines ?? []) };
}

function ProjectWorkspace({ enterpriseId, projectId }: { enterpriseId: string; projectId: string }) {
  const { request, queryKey } = useCoreRequest(), { can, params, navigate } = usePlansNavigation(), [form] = Form.useForm<Values>(), [selectedAction, setAction] = useState<"prepare" | "confirm" | "receive" | "reserve" | "release" | "restructure">(), [preparing, setPreparing] = useState(false);
  const operation = useMultimodalOriginalOperation({ module: "project-plans", receipt: ProjectPlansReceiptSchema.parse, lookup: ProjectPlansReceiptLookup.parse,
    identity: receipt => ({ id: receipt.projectId, tenantId: receipt.tenantId, enterpriseId: receipt.enterpriseId }) }, projectId, enterpriseId);
  const prefix = `/enterprises/${enterpriseId}`, query = useQuery({ queryKey: [...queryKey, "project-plans", enterpriseId, projectId], meta: { liveRefresh: false },
    queryFn: async ({ signal }) => {
      const page = ProjectPlansOverview.parse(await request(`${prefix}/transport-projects/${projectId}/plans`, { signal }));
      if (page.projectId !== projectId) throw new Error("项目计划与原项目不一致");
      return page;
    } });
  const ledger = useQuery({ meta: { liveRefresh: false }, queryKey: [...queryKey, "project-cargo", enterpriseId, projectId], queryFn: async ({ signal }) => {
    const page = ProjectCargoView.parse(await request(`${prefix}/transport-projects/${projectId}/cargo`, { signal }));
    const scope = page.visibility === "coordination" ? page.ledger : page;
    if (scope.projectId !== projectId || scope.positions.some(row => row.projectId !== projectId)
      || scope.reservations.some(row => row.projectId !== projectId)) throw new Error("项目货物账范围不符");
    return page;
  } });
  const prepared = useQuery({ queryKey: [...queryKey, "project-plan-preparation", enterpriseId, projectId], enabled: preparing, meta: { liveRefresh: false },
    queryFn: async ({ signal }) => ProjectPlanPreparation.parse(await request(`${prefix}/transport-projects/${projectId}/plan-preparation`, { signal })) });
  const data = query.data, own = data?.contracts.filter(value => value.own) ?? [], activeOwn = own.filter(value => value.cargo.some(line => compare(decimal(line.quantity), exact(0n)) > 0)),
    draft = data?.plans.find(value => value.state === "draft"), latest = data?.plans.find(value => value.state === "confirmed"), confirmed = latest?.contractBasisCurrent ? latest : undefined;
  const cargo = ledger.data?.visibility === "coordination" ? ledger.data.ledger : null, positions = cargo?.positions ?? (ledger.data?.visibility === "contract" ? ledger.data.positions : []),
    reservations = cargo?.reservations ?? (ledger.data?.visibility === "contract" ? ledger.data.reservations : []);
  const inStock = positions.filter(item => compare(decimal(item.quantity), exact(0n)) > 0);
  const nodeStock = inStock.filter(item => item.location.kind === "node" && item.custodianEnterpriseId === enterpriseId
    && own.some(contract => contract.orderId === item.contractId));
  // 仅共同协调视图持有项目总账。合同视图不能据缺少总账推定全部首接完毕。
  const remaining = (line: { lineId: string; unit: string }) => !cargo || cargo.balances.some(balance =>
    balance.lineId === line.lineId && balance.unit === line.unit && compare(decimal(balance.unreceived), exact(0n)) > 0);
  const receiveContracts = own.filter(contract => contract.cargo.some(line => remaining(line) && compare(decimal(line.quantity), exact(0n)) > 0));
  const workplace = useEnterpriseWorkAccess(enterpriseId, "dispatch");
  const canDispatch = workplace.allowed && workplace.active && !query.error && !query.isFetching && data?.projectId === projectId;
  const canManage = canDispatch && can("plans:manage");
  const actionOptions = [
        ...(data?.visibility === "coordination" && !data.plans.length ? [{ value: "prepare", label: "按合同准备共同计划" }] : []),
        ...(draft ? [{ value: "confirm", label: "确认本方合同计划" }] : []),
        ...(confirmed && receiveContracts.length ? [{ value: "receive", label: "登记原始首接" }] : []),
        ...(confirmed && nodeStock.length ? [{ value: "reserve", label: "预留本合同货物" }] : []),
        ...(activeOwn.length && nodeStock.length ? [{ value: "restructure", label: "整理本合同节点批次" }] : []),
        ...(reservations.some(value => value.state === "reserved" && value.executorEnterpriseId === enterpriseId && !value.waybillId) ? [{ value: "release", label: "释放未交运单的预留" }] : [])
      ].filter(option => option.value === "confirm" ? canDispatch && can("plans:confirm") : option.value === "release" ? workplace.allowed && can("plans:manage") : canManage);
  const action = actionOptions.some(option => option.value === selectedAction) ? selectedAction : undefined;
  const eligible = action === "receive" ? receiveContracts : own.filter(contract => nodeStock.some(item => item.contractId === contract.orderId));
  const selectedOrder = Form.useWatch("orderId", form), selectedSegment = Form.useWatch("segmentId", form), selectedCargo = activeOwn.find(value => value.orderId === selectedOrder)?.cargo ?? [];
  const cargoChoices = projectCargoChoices(confirmed, selectedOrder, action === "receive", selectedSegment);
  const disabled = !workplace.allowed || !data || data.projectId !== projectId || Boolean(query.error) || query.isFetching || operation.busy || operation.unknown || !operation.ready || Boolean(operation.receipt) || action === "restructure" && (!ledger.data || Boolean(ledger.error) || ledger.isFetching), permission = action === "confirm" ? "plans:confirm" : "plans:manage";
  const editor = useCoreForm({ form, permissions: permit(permission), disabled, onSave: async values => {
    if (disabled || !action) throw new Error("请选择可办理的项目事项"); const evidence = values.evidence, operationId = crypto.randomUUID();
    if (action === "prepare") {
      if (!prepared.data || prepared.isFetching || prepared.error) throw new Error("原共同计划准备资料待核");
      const { title: _title, contractLabels: _labels, ...input } = prepared.data;
      return operation.execute(`${prefix}/project-plans`, SaveProjectPlan.parse({ ...input, operationId, evidence }));
    }
    if (action === "confirm") {
      if (!draft) throw new Error("没有当前共同计划草稿");
      return operation.execute(`${prefix}/project-plans/${draft.id}/confirm`, ConfirmProjectPlan.parse({ operationId, expectedRevision: draft.revision, orderIds: values.orderIds, evidence }));
    }
    if (action === "release") {
      const reservation = reservations.find(value => value.id === values.reservationId);
      if (!reservation || reservation.executorEnterpriseId !== enterpriseId || reservation.state !== "reserved" || reservation.waybillId) throw new Error("请选择本企业尚未交运单的原预留");
      return operation.execute(`${prefix}/project-cargo/reservations/${reservation.id}/release`, EndCargoReservation.parse({ operationId, expectedRevision: reservation.revision, evidence }));
    }
    if (action === "restructure") {
      const contract = activeOwn.find(value => value.orderId === values.orderId);
      if (!contract || !ledger.data || ledger.error || ledger.isFetching) throw new Error("请重新读取本合同当前货物账");
      const sources = (values.sources as Array<{ positionId: string; quantity: string }> | undefined)?.map(source => {
        const position = positions.find(value => value.id === source.positionId && value.contractId === contract.orderId && value.custodianEnterpriseId === enterpriseId && value.location.kind === "node");
        if (!position) throw new Error("请选择本企业本合同的节点货物");
        return { positionId: position.id, expectedRevision: position.revision, quantity: source.quantity };
      });
      return operation.execute(`${prefix}/project-cargo/restructure`, RestructureProjectCargo.parse({ operationId, projectId, orderId: contract.orderId, sources, targets: values.targets, evidence }));
    }
    const contract = activeOwn.find(value => value.orderId === values.orderId), choices = projectCargoChoices(confirmed, values.orderId, action === "receive", values.segmentId),
      segment = choices.segments.find(value => value.id === values.segmentId);
    if (!contract || !confirmed || !segment) throw new Error("请选择本方合同和已确认计划的真实起点");
    if (action === "reserve") {
      const position = positions.find(value => value.id === values.positionId);
      if (!position || position.contractId !== contract.orderId || position.custodianEnterpriseId !== enterpriseId) throw new Error("请选择本合同当前保管的货物位置");
      return operation.execute(`${prefix}/project-cargo/reserve`, ReserveProjectCargo.parse({ operationId, projectId, planId: confirmed.id, orderId: contract.orderId,
        segmentId: segment.id, positionId: position.id, expectedRevision: position.revision, quantity: values.quantity, evidence }));
    }
    const line = (values.line as string)?.split("|");
    if (!line || !choices.originLines.some(value => value.lineId === line[0] && value.unit === line[1])
      || !contract.cargo.some(value => value.lineId === line[0] && value.unit === line[1])) throw new Error("请选择本合同实际源头批次的原货物行");
    return operation.execute(`${prefix}/project-cargo/receive`, ReceiveProjectCargo.parse({ operationId, projectId, orderId: contract.orderId,
      expectedOrderRevision: contract.orderRevision, planId: confirmed.id, node: segment.from, cargo: { lineId: line?.[0], unit: line?.[1], quantity: values.quantity },
      batchTitle: values.batchTitle, receivedAt: values.receivedAt, measurement: { gross: values.gross || null, tare: values.tare || null, net: values.net || null,
        weightUnit: values.weightUnit, volumeM3: values.volumeM3 || null, measuredAt: values.measuredAt, source: values.source, externalReference: values.externalReference, evidence }, evidence }));
  } });
  const actions: CoreAdminPageAction<Values>[] = [params.sourceWaybillId
      ? { id: "back", kind: "navigate", label: "返回原运单", slot: "navigation", permissions: permit("waybills:read"),
        to: destination("waybills-detail", { enterpriseId, kind: "waybill", recordId: params.sourceWaybillId }) }
      : { id: "back", kind: "navigate", label: "企业运输", slot: "navigation", to: destination("transport-plans-enterprise", { enterpriseId }) }];
  if (canManage && data?.visibility === "coordination") actions.push({ id: "edit", kind: "navigate", label: draft ? "编辑共同计划" : latest ? "准备后继计划" : "编辑首版共同计划", permissions: permit("plans:manage"),
    to: destination("transport-project-plan-edit", { enterpriseId, projectId, recordId: draft?.id ?? latest?.id ?? "new", mode: draft ? "edit" : "new" }) });
  if (operation.unknown) actions.push({ id: "recover", kind: "command", label: "读取原办理结果", execute: async () => { const value = await operation.reconcile(); editor.markClean(); return value; } });
  else if (operation.receipt) actions.push({ id: "next", kind: "command", label: "重新读取并继续", execute: async () => { await query.refetch({ throwOnError: true }); await ledger.refetch({ throwOnError: true }); operation.prepareNext(); form.resetFields(); editor.markClean(); } });
  else if (action) actions.push({ id: "execute", kind: "command", label: ({ prepare: "保存共同计划草稿", confirm: "确认本方合同范围", receive: "登记项目真实首接", reserve: "预留本合同货物", release: "释放原预留", restructure: "保存项目批次拆合" })[action],
    permissions: permit(permission), disabled: disabled || !can(permission), pending: editor.busy, emphasis: "primary", confirmation: "确认按所示合同、版本和真实依据办理？",
    execute: async () => { const result = await editor.submit(await form.validateFields()); editor.markClean(); return result; } });
  return <Form form={form} layout="vertical" {...editor.formProps}><UnsavedChangesGuard dirty={editor.dirty || operation.unknown} busy={editor.busy || operation.busy} />
    <CorePage<Values> title="项目共同计划与货物" actions={actions}>
      <QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>{data && <>
        <RecordFacts items={[{ key: "mode", label: "模式", value: data.mode === "SINGLE_LEAD" ? "单主承运" : "多直接合同" }, { key: "scope", label: "当前范围", value: data.visibility === "coordination" ? "共同协调" : "本方合同" }]} />
        <ListSection title="合同服务范围"><Table rowKey="orderId" dataSource={data.contracts} pagination={false} columns={[
          { title: "合同", dataIndex: "number" }, { title: "承接范围", dataIndex: "scopeTitle" },
          { title: "当前有效合同量", key: "cargo", render: (_, value) => value.cargo.map(line => `${line.title} ${line.quantity} ${unitName(line.unit)}`).join("；") },
          { title: "合同与进度", key: "source", render: (_, value) => value.own && can("orders:read") ? <>
            {canDispatch && !query.isPlaceholderData && <TransportAgentReference compact kind="record" id={value.orderId}
              revision={value.orderRevision} label={"运输合同 · " + value.number} skills={["freight-plan"]}
              facts={[{ label: "模式", value: data.mode === "SINGLE_LEAD" ? "单主承运" : "多直接合同" },
                { label: "当前范围", value: data.visibility === "coordination" ? "共同协调" : "本方合同" }]} />}
            <Button disabled={editor.dirty || operation.busy || operation.unknown} onClick={() => navigate("orders-detail", { enterpriseId, kind: "order", recordId: value.orderId })}>查看合同运单</Button></> : "—" },
          { title: "办理主体", key: "own", render: (_, value) => value.own ? "本企业" : "由原企业确认" }
        ]} /></ListSection>
        <ProjectCommissions enterpriseId={enterpriseId} projectId={projectId} contracts={own} manage={canManage && Boolean(confirmed)} />
        {canDispatch && can("waybills:read") && can("waybills:manage") && <ProjectDirectExecutions enterpriseId={enterpriseId} overview={data} />}
        {latest && !latest.contractBasisCurrent && <Alert type="warning" title="原合同量或版本已调整，须确认后继共同计划" description="原计划及执行记录保留；当前不按旧合同依据新增首接或分派。" />}
        <ListSection title="共同计划"><Table rowKey="id" dataSource={data.plans} pagination={false} columns={[
          { title: "版本", dataIndex: "version" }, { title: "状态", key: "state", render: (_, value) => ({ draft: "待逐方确认", confirmed: "已确认", superseded: "历史版本" })[value.state] },
          { title: "当前获权运输段", key: "segments", render: (_, value) => value.segments.map(segment => `${segment.title} · ${at(segment.arrivalUntil)}`).join("；") },
          { title: "已确认合同", key: "approvals", render: (_, value) => value.approvals.map(approval => data.contracts.find(contract => contract.orderId === approval.orderId)?.number ?? "原合同").join("；") || "尚未确认" }
        ]} /></ListSection>
      </>}</QueryState>
      <QueryState loading={ledger.isPending} error={ledger.error} onRetry={() => ledger.refetch({ throwOnError: true })}>
        {cargo && <ListSection title="项目货量"><Table rowKey="lineId" dataSource={cargo.balances} pagination={false} columns={[
          { title: "单位", key: "unit", render: (_, value) => unitName(value.unit) }, { title: "项目量", dataIndex: "contracted" }, { title: "首接", dataIndex: "received" }, { title: "未接", dataIndex: "unreceived" },
          { title: "在库", dataIndex: "atNodes" }, { title: "保管中", dataIndex: "inCustody" }, { title: "最终交付", dataIndex: "delivered" }, { title: "冻结", dataIndex: "frozen" }
        ]} /></ListSection>}
        <ListSection title="当前可见货物位置"><Table rowKey="id" dataSource={inStock} pagination={false} columns={[
          { title: "数量", key: "quantity", render: (_, value) => `${value.quantity} ${unitName(value.unit)}` }, { title: "状态", key: "location", render: (_, value) => value.location.kind === "waybill" ? ({ loaded: "已装载", in_transit: "运输中", arrived: "已到达" })[value.location.phase]
            : ({ node: "节点在库", delivered: "已交付", returned: "已退回", lost: "已确认损失" } as Record<string, string>)[value.location.kind] ?? "其他位置" },
          { title: "实物批次", key: "batch", render: (_, value) => <ShortCode value={value.batchId} /> },
          { title: "运单", key: "bill", render: (_, value) => {
            const location = value.location;
            if (location.kind !== "waybill" || !can("waybills:read") || !own.some(contract => contract.orderId === value.contractId)) return "—";
            return <Button disabled={editor.dirty || operation.busy || operation.unknown || query.isFetching || ledger.isFetching}
              onClick={() => navigate("waybills-detail", { enterpriseId, kind:"waybill", recordId:location.waybillId })}>查看运单</Button>;
          } },
          { title: "保管合同", key: "contract", render: (_, value) => data?.contracts.find(contract => contract.orderId === value.contractId)?.number ?? "原合同" }
        ]} /></ListSection>
      </QueryState>
      {operation.receipt && <Alert type="success" title="原办理结果已保存" />}{operation.unknown && <Alert type="warning" title="原结果待核，不能重发" />}
      {Boolean(operation.failure || editor.error) && <Alert type="error" title="办理未完成" description={transportOperationFailure(operation.failure || editor.error)} />}
      {actionOptions.length > 0 && <ListSection title="本次办理"><Select value={action} disabled={disabled || editor.dirty} options={actionOptions} placeholder="选择办理事项" aria-label="办理事项" onChange={value => { setAction(value as typeof selectedAction); setPreparing(value === "prepare"); form.resetFields(); editor.markClean(); }} />
        {action === "prepare" && <><Button disabled={disabled} onClick={() => setPreparing(true)}>读取原合同计划建议</Button><QueryState loading={preparing && prepared.isPending} error={prepared.error} onRetry={() => prepared.refetch({ throwOnError: true })}>{prepared.data && <Table rowKey="id" dataSource={prepared.data.segments} pagination={false} columns={[
          { title: "运输段", dataIndex: "title" }, { title: "出发", dataIndex: "departureFrom" }, { title: "到达", dataIndex: "arrivalUntil" }
        ]} />}</QueryState></>}
        {action === "confirm" && <Form.Item name="orderIds" label="本次确认的本企业合同" rules={[{ required: true }]}><Select mode="multiple" disabled={disabled} options={activeOwn.filter(value => draft?.bindings.some(binding => binding.orderId === value.orderId) && !draft.approvals.some(approval => approval.orderId === value.orderId)).map(value => ({ value: value.orderId, label: `${value.number} · ${value.scopeTitle}` }))} /></Form.Item>}
        {(action === "receive" || action === "reserve") && <>
          <Form.Item name="orderId" label="本方办理合同" rules={[{ required: true }]}><Select disabled={disabled} onChange={() => form.setFieldsValue({ segmentId: undefined, line: undefined, positionId: undefined, quantity: undefined })} options={activeOwn.filter(value => eligible.includes(value) && confirmed?.bindings.some(binding => binding.orderId === value.orderId)).map(value => ({ value: value.orderId, label: `${value.number} · ${value.scopeTitle}` }))} /></Form.Item>
          <Form.Item name="segmentId" label={action === "receive" ? "本合同原始首接段" : "本合同出库运输段"} rules={[{ required: true }]}><Select disabled={disabled || !selectedOrder} options={cargoChoices.segments.map(value => ({ value: value.id, label: value.title }))}
            onChange={() => form.setFieldsValue({ line: undefined, positionId: undefined, quantity: undefined })} /></Form.Item>
          {action === "receive" && selectedOrder && !cargoChoices.segments.length && <Alert type="info" title="本合同没有可读取的原始首接批次" description="中段货物沿原双边交接实收；原计划源头信息缺失时先重新读取共同计划。" />}
        </>}
        {action === "restructure" && <>
          <Form.Item name="orderId" label="本方保管合同" rules={[{ required: true }]}><Select disabled={disabled} options={activeOwn.filter(value => nodeStock.some(item => item.contractId === value.orderId)).map(value => ({ value: value.orderId, label: `${value.number} · ${value.scopeTitle}` }))}
            onChange={() => form.setFieldsValue({ sources: [], targets: [] })} /></Form.Item>
          <ProjectBatchFields disabled={disabled || !selectedOrder} lines={selectedCargo} positions={positions.filter(value => value.contractId === selectedOrder && value.custodianEnterpriseId === enterpriseId && value.location.kind === "node" && compare(decimal(value.quantity), exact(0n)) > 0)} />
        </>}
        {action === "reserve" && <><Form.Item name="positionId" label="本合同已实收节点位置" rules={[{ required: true }]}><Select disabled={disabled} options={nodeStock.filter(value => {
            const segment = confirmed?.segments.find(row => row.id === selectedSegment);
            return value.contractId === selectedOrder && value.location.kind === "node" && segment
              && value.location.node.id === segment.from.id && value.location.node.version === segment.from.version;
          }).map(value => ({ value: value.id, label: `${selectedCargo.find(line => line.lineId === value.lineId)?.title ?? "本合同货物"} · ${value.quantity} ${unitName(value.unit)}` }))} /></Form.Item>{quantityField(["quantity"], "本次预留量", disabled)}</>}
        {action === "release" && <Form.Item name="reservationId" label="本次释放的原预留" rules={[{ required: true }]}><Select disabled={disabled} options={reservations.filter(value => value.executorEnterpriseId === enterpriseId && value.state === "reserved" && !value.waybillId).map(value => ({ value: value.id, label: `${data?.contracts.find(contract => contract.orderId === value.contractId)?.number ?? "本方合同"} · ${value.quantity} ${unitName(value.unit)}` }))} /></Form.Item>}
        {action === "receive" && <>
          <Form.Item name="line" label="货物行／单位" rules={[{ required: true }]}><Select disabled={disabled || !selectedSegment} options={selectedCargo.filter(value => remaining(value) && cargoChoices.originLines.some(line => line.lineId === value.lineId && line.unit === value.unit)).map(value => ({ value: `${value.lineId}|${value.unit}`, label: `${value.quantity} ${unitName(value.unit)} · 本合同货物` }))} /></Form.Item>
          {textField(["batchTitle"], "实收批次名称", 160, disabled)}{quantityField(["quantity"], "本次实收量", disabled)}{dateField(["receivedAt"], "实际接收时间", disabled)}
          {quantityField(["gross"], "毛重（可留空）", disabled)}{quantityField(["tare"], "皮重（可留空）", disabled)}{quantityField(["net"], "净重（重量货物必填）", disabled)}
          <Form.Item name="weightUnit" label="原计量重量单位" rules={[{ required: true }]}><Select disabled={disabled} options={[{ value: "tonne", label: "吨" }, { value: "kg", label: "千克" }]} /></Form.Item>
          {dateField(["measuredAt"], "实际计量时间", disabled)}{textField(["source"], "计量来源", 160, disabled)}{textField(["externalReference"], "原计量凭证号", 160, disabled)}
        </>}
        {action && noteField(["evidence"], "办理依据", disabled)}
      </ListSection>}
    </CorePage></Form>;
}
