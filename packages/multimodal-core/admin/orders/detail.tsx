/** 询价、审核、签署和独立服务动作共用原详情布局；确认、错误、加载、未保存保护和原结果恢复沿公共组件。 */
import { TransportAgentReference, useEnterpriseWorkAccess } from "../directory-shared";
import { useState } from "react";
import { ProjectPlansOverview } from "../../src/transport-plans/project-contracts";
import { WaybillsPage, type Waybill } from "../../src/waybills/contracts";
import { modeLabels, useMultimodalListState } from "../transport-resources/shared";
import { transportUnit, waybillStates } from "../waybills/shared";
import { ListFilterItem, SearchField, Segmented } from "@rental-os/platform-admin/ui";
import { useQuery } from "@tanstack/react-query";
import { DataTableText, Alert, Button, CorePage, Form, Input, ListSection, QueryState, Select, UnsavedChangesGuard, useCoreForm, useCoreRequest, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { RecordDetailLayout, type DataTableStatusTone } from "@rental-os/platform-admin/ui";
import { OrderDocumentSchema, OrderRecordKind, OrdersPage, ReceiveInquiry, RegisterSignature, ReviewQuote, SubmitQuote, SubmitServiceDelivery } from "../../src/orders/contracts";
import { ConfirmTrunkFormation, TrunkFormationPreview } from "../../src/orders/trunk-formation-contracts";
import { ReleaseTrunkFailure, TrunkFailureChoices } from "../../src/orders/trunk-failure-contracts";
import { columnRole, MultimodalList, RowActions, RowAction, StatusPill, ShortCode, shortAt } from "../list-ui";
import { OrderAcceptanceFacts } from "./acceptance";
import { orderStatus, readInquiry, InquiryFacts, OrderChoice, OrderFacts, OrderOperationFeedback, dateField, destination, noteField, options, permit, quantityField, textField, useOrderOperation, useOrdersNavigation } from "./shared";

const orderTone = (state: string): DataTableStatusTone => {
  if (["accepted", "approved", "customer_confirmed", "active"].includes(state)) return "success";
  if (["under_review", "submitted", "invited", "partially_accepted", "open", "paused"].includes(state)) return "warning";
  if (["rejected", "cancelled", "disputed", "expired", "withdrawn"].includes(state)) return "error";
  if (["assigned", "received", "split"].includes(state)) return "info";
  return "neutral";
};

type Values = Record<string, unknown>;
const detailTitles: Record<string, string> = { inquiry: "询价详情", quote: "销售报价详情", order: "合同详情", delivery: "服务回执详情" };
const listTitles: Record<string, string> = { inquiry: "企业询价", quote: "销售报价", order: "合同订单", delivery: "服务回执" };
export function OrderDetailPage() {
  const { params } = useOrdersNavigation(); return <OrderDetail key={`${params.enterpriseId}:${params.kind}:${params.recordId}`} />;
}
// 同一批货会跨段出现多次。这里仅列当前获权合同的逐单实配，不将各段重量累加成订单完成量。
function ContractWaybills({ enterpriseId, orderId, projectId, locked }: { enterpriseId: string; orderId: string; projectId?: string; locked: boolean }) {
  const { request, queryKey } = useCoreRequest(), { navigate, can } = useOrdersNavigation();
  const [filters, update] = useMultimodalListState([...queryKey, enterpriseId, orderId], "contract-waybills",
    { mode: undefined as string | undefined, state: undefined as string | undefined, search: "", offset: 0, limit: 10 });
  const [term, setTerm] = useState(filters.search ?? "");
  const search = (raw: string) => {
    const value = raw.trim().slice(0, 160); setTerm(value); update({ ...filters, search: value, offset: 0 });
  };
  const key = [...queryKey, "contract-waybills", enterpriseId, orderId, filters];
  const bills = useQuery({ queryKey: key, meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
    const page = WaybillsPage.parse(await request(`/enterprises/${enterpriseId}/transport-execution`,
      { params: { kind: "waybill", orderId, ...filters, search: filters.search || undefined }, signal }));
    const rows = page.rows.map(row => {
      if (row.kind !== "waybill" || row.value.orderId !== orderId || row.value.enterpriseId !== enterpriseId
        || filters.mode && row.value.mode !== filters.mode || filters.state && row.value.state !== filters.state)
        throw new Error("运单与当前合同、方式或状态不符");
      return row.value;
    });
    return { rows, total: page.total };
  } });
  const readPlan = !!projectId && can("plans:read");
  const plan = useQuery({ queryKey: [...queryKey, "contract-segments", enterpriseId, projectId, orderId],
    enabled: readPlan, meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
      const page = ProjectPlansOverview.parse(await request(`/enterprises/${enterpriseId}/transport-projects/${projectId}/plans`, { signal }));
      if (page.projectId !== projectId || !page.contracts.some(contract => contract.orderId === orderId && contract.own))
        throw new Error("当前合同不在获权计划内");
      return page;
    } });
  const overview = readPlan && plan.isSuccess && !plan.isPlaceholderData ? plan.data : undefined;
  const segment = (bill: Waybill) => {
    const original = overview?.plans.find(p => p.id === bill.planId && p.version === bill.projectExecution?.planVersion
      && p.bindings.some(b => b.orderId === orderId && b.flowIds.includes(bill.flowId)));
    const match = original?.flows.find(flow => flow.id === bill.flowId && flow.segmentId === bill.segmentId);
    return match && original?.segments.find(s => s.id === match.segmentId && s.mode === bill.mode)?.title;
  };
  const title = overview ? (overview.mode === "SINGLE_LEAD" ? "主承运合同运单" : "本方直签合同运单") : "合同运单";
  return <MultimodalList<Waybill> title={title} query={bills} queryKey={key} rowKey="id" caption="合同运单"
      pagination={{ offset: filters.offset, limit: filters.limit, onChange: (offset, limit) => update({ ...filters, offset, limit }) }}
      controls={<>
        <SearchField label="查询合同运单" placeholder="运单号、合同号或承运原单号" value={term}
          onValueChange={value => { setTerm(value); if (!value) search(""); }} onSearch={search} />
        <Segmented aria-label="合同运单运输方式" value={filters.mode ?? "all"} options={options({ all: "全部", ...modeLabels })}
          onChange={mode => update({ ...filters, mode: mode === "all" ? undefined : String(mode), offset: 0 })} />
        <ListFilterItem label="装运状态" active={Boolean(filters.state)}>
          <Select aria-label="合同运单装运状态" placeholder="全部状态" allowClear value={filters.state}
            options={["draft", "planned", "loaded", "departed", "arrived", "handover", "completed", "cancelled"].map(value => ({ value, label: waybillStates[value] }))}
            onChange={state => update({ ...filters, state, offset: 0 })} />
        </ListFilterItem>
        {(term || filters.search || filters.state || filters.mode) && <Button data-list-filter-reset="" onClick={() => {
          setTerm(""); update({ offset: 0, limit: filters.limit, mode: undefined, state: undefined, search: "" });
        }}>清除筛选</Button>}
      </>}
      columns={[
        { title: "运单号 / 方式", key: "number", ...columnRole.primary(176), render: (_, row) =>
          <DataTableText primary={row.number} secondary={modeLabels[row.mode]} /> },
        { title: "运输段 / 流向编号", key: "flow", ...columnRole.text(194), render: (_, row) =>
          <DataTableText primary={segment(row) ?? <ShortCode value={row.segmentId} />} secondary={<ShortCode value={row.flowId} />} /> },
        { title: "货物 / 本单数量", key: "cargo", ...columnRole.text(189), render: (_, row) =>
          row.cargo.map(line => line.title + " " + line.quantity + " " + transportUnit(line.unit)).join("、") },
        { title: "装运状态", key: "state", ...columnRole.status(122), render: (_, row) =>
          <StatusPill tone={row.state === "completed" ? "success" : row.state === "departed" || row.state === "arrived" ? "info" : "neutral"}>{waybillStates[row.state] ?? row.state}</StatusPill> },
        { title: "实际发运 / 到达", key: "actual", ...columnRole.dateTime(), render: (_, row) =>
          <DataTableText primary={shortAt(row.departedAt, "未发运")} secondary={shortAt(row.arrivedAt, "未到达")} /> },
        { title: "操作", ...columnRole.actions(), render: (_, row) => <RowActions>
          {row.tripId && row.operatorEnterpriseId === enterpriseId && <RowAction disabled={locked || bills.isFetching}
            onClick={() => navigate("waybills-linked-trip", { enterpriseId, sourceWaybillId: row.id, recordId: row.tripId! })}>查看趟次</RowAction>}
          <RowAction disabled={locked || bills.isFetching}
          onClick={() => navigate("waybills-detail", { enterpriseId, kind: "waybill", recordId: row.id })}>查看运单</RowAction></RowActions> }
      ]} />;
}

function OrderDetail() {
  const { params, can, navigate } = useOrdersNavigation(), { enterpriseId, sourceQuoteId, recordId } = params, kind = sourceQuoteId ? "inquiry" : params.kind, { request, queryKey } = useCoreRequest();
  const [form] = Form.useForm<Values>(), [action, setAction] = useState<string>(), operation = useOrderOperation(recordId, enterpriseId);
  const query = useQuery({ queryKey: [...queryKey, "orders-detail", enterpriseId, kind, recordId], meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
    OrderRecordKind.parse(kind); const document = OrderDocumentSchema.parse(await request(`/enterprises/${enterpriseId}/orders/${kind}/${recordId}`, { signal }));
    if (document.kind !== kind || document.value.id !== recordId || !("enterpriseId" in document.value) || document.value.enterpriseId !== enterpriseId) throw new Error("原对象归属不符"); return document;
  } });
  const document = query.error || query.isPlaceholderData ? undefined : query.data;
  const inquiryId = document?.kind === "inquiry" ? document.value.id : document?.kind === "quote" ? document.value.inquiryId : undefined;
  const inquiry = useQuery({ meta: { liveRefresh: false }, queryKey: [...queryKey, "orders-inquiry", enterpriseId, inquiryId], enabled: Boolean(inquiryId),
    queryFn: async ({ signal }) => {
      if (!inquiryId) throw new Error("缺少原询价");
      return readInquiry(await request(`/enterprises/${enterpriseId}/inquiries/${inquiryId}`, { signal }), enterpriseId, inquiryId);
    } });
  const quoteSource = inquiry.error || inquiry.isPlaceholderData ? undefined : inquiry.data;
  const currentInquiry = document?.kind === "inquiry" && !query.isFetching && !inquiry.isFetching && quoteSource?.inquiry.revision === document.value.revision
    && quoteSource.inquiry.id === document.value.id && quoteSource.inquiry.customerPartyId === document.value.customerPartyId
    && quoteSource.share.id === document.value.shareId && quoteSource.share.demandId === document.value.demandId;
  const liveInvitation = quoteSource?.share.state === "open" && quoteSource.inquiry.state === "invited";
  const rangeReady = Boolean(quoteSource && (!quoteSource.share.projectScope || quoteSource.range));
  const canReceive = currentInquiry && liveInvitation && rangeReady && !quoteSource.inquiry.customerPartyId;
  const needsQuoteHistory = Boolean(document?.kind === "quote" || document?.kind === "inquiry" && document.value.customerPartyId);
  const quotes = useQuery({ meta: { liveRefresh: false }, queryKey: [...queryKey, "orders-quote-history", enterpriseId, inquiryId, quoteSource?.share.id],
    enabled: needsQuoteHistory && Boolean(quoteSource), staleTime: 0, queryFn: async ({ signal }) => {
      const source = quoteSource!;
      const result = OrdersPage.parse(await request(`/enterprises/${enterpriseId}/orders`, {
        signal, params: { kind: "quote", shareId: source.share.id, demandId: source.inquiry.demandId, offset: 0, limit: 100 },
      }));
      if (result.total !== result.rows.length) throw new Error("未能读取完整报价历史，请从销售报价列表查询");
      const rows = result.rows.flatMap(row => row.kind === "quote" && row.value.inquiryId === inquiryId ? [row.value] : []);
      if (rows.length !== result.rows.length || rows.some(row => row.enterpriseId !== enterpriseId || row.shareId !== source.share.id))
        throw new Error("报价与当前询价不符");
      return { current: rows.reduce<typeof rows[number] | undefined>((latest, row) => !latest || row.version > latest.version ? row : latest, undefined) };
    } });
  const latest = quotes.error || quotes.isFetching || quotes.isPlaceholderData ? undefined : quotes.data?.current;
  const canPrepareQuote = Boolean(liveInvitation && rangeReady && !inquiry.isFetching
    && quotes.isSuccess && !quotes.isFetching && !quotes.isPlaceholderData);
  const value = document?.value, permission = action === "approve" || action === "reject" ? "orders:review" : "orders:manage";
  const formation = useQuery({ queryKey: [...queryKey, "orders-trunk-preview", enterpriseId, recordId],
    enabled: document?.kind === "order" && document.value.state === "customer_confirmed" && Boolean(document.value.acceptedQuote?.terms.trunkFormation), meta: { liveRefresh: false },
    queryFn: async ({ signal }) => TrunkFormationPreview.parse(await request(`/enterprises/${enterpriseId}/orders/${recordId}/planning/trunk-formation-preview`, { signal })) });
  const failures = useQuery({ queryKey: [...queryKey, "orders-trunk-failures", enterpriseId, recordId],
    enabled: action === "trunk_failure_release" && can("orders:read") && can("waybills:read"), meta: { liveRefresh: false },
    queryFn: async ({ signal }) => {
      const result = TrunkFailureChoices.parse(await request(`/enterprises/${enterpriseId}/orders/${recordId}/planning/trunk-failure-choices`, { signal }));
      if (result.orderId !== recordId) throw new Error("失败依据不属于当前合同"); return result;
    } });
  const { allowed, active } = useEnterpriseWorkAccess(enterpriseId, "orders");
  const unavailable = !document || Boolean(query.error) || query.isFetching || operation.unknown || !operation.ready || operation.busy || Boolean(operation.receipt);
  const editor = useCoreForm({ form, permissions: permit(permission), disabled: !allowed || unavailable || !action, onSave: async values => {
    if (!allowed || !document || !action || !available[action] || unavailable) throw new Error("请选择当前可办理动作");
    const base = { operationId: crypto.randomUUID(), expectedRevision: document.value.revision, evidence: values.evidence };
    if (action === "receive" && canReceive && allowed && active) return operation.execute(`/enterprises/${enterpriseId}/inquiries/${recordId}/receive`, ReceiveInquiry.parse({ ...base, customerId: values.customerId }));
    if (action === "submit") return operation.execute(`/enterprises/${enterpriseId}/quotes/${recordId}/submit`, SubmitQuote.parse({ ...base, couponIds: values.couponIds ?? [] }));
    if (action === "approve" || action === "reject") return operation.execute(`/enterprises/${enterpriseId}/quotes/${recordId}/review`, ReviewQuote.parse({ ...base, decision: action === "approve" ? "approve" : "reject" }));
    if (action === "signature") return operation.execute(`/orders/${recordId}/signatures`, RegisterSignature.parse({ ...base, party: values.party, signedBy: values.signedBy, signedAt: values.signedAt, method: values.method }));
    if (action === "trunk_formation") {
      if (!formation.data?.canConfirm || formation.error || formation.isFetching || formation.data.orderRevision !== document.value.revision) throw new Error("请重新核对原成团条件及合同版本");
      return operation.execute(`/enterprises/${enterpriseId}/orders/${recordId}/trunk-formation`, ConfirmTrunkFormation.parse(base));
    }
    if (action === "trunk_failure_release") {
      const source = failures.data?.rows.find(value => value.failure.operationId === values.failureOperationId);
      if (document.kind !== "order" || !can("waybills:manage") || !source || failures.error || failures.isFetching
        || failures.data?.orderRevision !== document.value.revision) throw new Error("请重新读取当前合同和原失败依据");
      return operation.execute(`/enterprises/${enterpriseId}/orders/${recordId}/trunk-failure-release`, ReleaseTrunkFailure.parse({ ...base, failure: source.failure }));
    }
    if (action === "delivery" && document.kind === "order" && document.value.payload.kind === "service") {
      const lines = (values.lines as Array<{ lineId: string; quantity: string }>).map(line => ({ ...line, unit: document.value.allocations.find(value => value.lineId === line.lineId)?.unit }));
      return operation.execute(`/enterprises/${enterpriseId}/service-orders/${recordId}/deliveries`, SubmitServiceDelivery.parse({ ...base, lines, performedAt: values.performedAt,
        providedBy: values.providedBy, externalReference: values.externalReference || null }));
    }
    throw new Error("动作与原对象不符");
  } });
  const available: Record<string, string> = {};
  if (allowed && can("orders:manage")) {
    if (active && canReceive) available.receive = "关联原客户并受理询价";
    if (active && document?.kind === "quote" && document.value.state === "draft") available.submit = "提交报价审核";
    if (document?.kind === "order" && document.value.state === "customer_confirmed") {
      if (document.value.signatures.length < 2) available.signature = "登记真实合同签署";
      if (document.value.kind === "service") available.delivery = "提交独立服务回执";
      if (!document.value.trunkFormation && document.value.acceptedQuote?.terms.trunkFormation && formation.data?.canConfirm
        && !formation.error && !formation.isFetching && formation.data.orderRevision === document.value.revision) available.trunk_formation = "确认原干线合同成团";
      if (document.value.acceptedQuote?.terms.trunkFormation && !document.value.contractAdjustments?.length && can("waybills:manage") && can("waybills:read"))
        available.trunk_failure_release = "按原干线失败条件解除";
    }
  }
  if (allowed && can("orders:review") && document?.kind === "quote" && document.value.state === "under_review") { if (active) available.approve = "审核通过并发给客户"; available.reject = "退回报价"; }
  const title = detailTitles[kind] ?? "业务详情";
  const back = sourceQuoteId ? destination("orders-detail", { enterpriseId, kind: "quote", recordId: sourceQuoteId })
    : destination("orders-enterprise", { enterpriseId, kind });
  const actions: CoreAdminPageAction<Values>[] = [{ id: "back", kind: "navigate", label: sourceQuoteId ? "返回原报价" : `返回${listTitles[kind] ?? "业务列表"}`,
    slot: "navigation", to: back }];
  if (currentInquiry && quoteSource?.receivedOrder && !query.isFetching && !operation.unknown && !operation.busy)
    actions.push({ id: "received-order", kind: "navigate", label: quoteSource.receivedOrder.state === "customer_confirmed" ? "查看已成交合同" : "查看受理单",
      permissions: permit("orders:read"), disabled: editor.dirty || editor.busy,
      to: destination("orders-detail", { enterpriseId, kind: "order", recordId: quoteSource.receivedOrder.id }) });
  if (document?.kind === "quote" && !query.error && !query.isFetching) actions.push({
    id: "source", kind: "navigate", label: "查看原询价", permissions: permit("orders:read"), disabled: editor.dirty || editor.busy || operation.unknown,
    to: destination("orders-quote-inquiry", { enterpriseId, sourceQuoteId: recordId, recordId: document.value.inquiryId })
  });
  // 整券返还后，当前券可能已用于另一份报价。只从本单保留的原占用进入。
  const reservation = document?.kind === "order" || document?.kind === "quote" ? document.value.benefitReservation : null;
  if (reservation && reservation.enterpriseId === enterpriseId && query.fetchStatus === "idle" && can("benefits:read")
    && (kind === "order" ? reservation.orderId === recordId : reservation.quoteId === recordId)) {
    actions.push({ id: "benefit-history", kind: "navigate", label: "优惠分摊与返还", permissions: permit("benefits:read"),
      disabled: editor.busy || editor.dirty || operation.unknown || operation.busy,
      to: destination("benefits-reservation", { enterpriseId, recordId: reservation.id }) });
  }
  if (document?.kind === "order" && document.value.kind === "transport" && !query.error) {
    const disabled = query.isFetching || editor.busy || editor.dirty || operation.unknown || operation.busy;
    if (can("settlements:read")) actions.push({ id: "contract-closeout", kind: "navigate", label: "结单核对", permissions: permit("settlements:read"), disabled,
      to: destination("settlement-closeout-business", { enterpriseId, businessKind: "transport", businessId: document.value.id }) });
  }
  if (operation.unknown) actions.push({ id: "reconcile", kind: "command", label: "核对原办理", pending: operation.busy, execute: async () => { const result = await operation.reconcile(); editor.markClean(); return result; } });
  else if (operation.receipt) actions.push({ id: "reload", kind: "command", label: "读取当前版本继续办理", execute: async () => { await query.refetch({ throwOnError: true }); if (kind === "inquiry") await inquiry.refetch({ throwOnError: true }); if (formation.data && operation.receipt?.action !== "release_trunk_failure") await formation.refetch({ throwOnError: true }); operation.prepareNext(); form.resetFields(); setAction(undefined); editor.markClean(); } });
  else {
    if (document?.kind === "order" && document.value.kind === "transport" && document.value.state === "customer_confirmed") {
      if (can("plans:read")) actions.push({ id: "transport", kind: "navigate", label: "运输计划与货物", permissions: permit("plans:read"),
        disabled: unavailable || editor.busy || editor.dirty, to: document.value.projectScope
          ? destination("transport-project-plans", { enterpriseId, projectId: document.value.projectScope.projectId })
          : destination("transport-plans-order", { enterpriseId, orderId: document.value.id }) });
      if (can("exceptions:read")) actions.push({ id: "transport-exceptions", kind: "navigate", label: "签收与异常", permissions: permit("exceptions:read"),
        disabled: unavailable || editor.busy || editor.dirty, to: destination("exceptions-order", { enterpriseId, orderId: document.value.id, side: "owner" }) });
    }
    if (allowed && active && document?.kind === "quote" && latest?.id === recordId && canPrepareQuote && document.value.state !== "accepted") {
      const draft = document.value.state === "draft";
      actions.push({ id: "edit", kind: "navigate", label: draft ? "编辑报价" : "创建替代报价版本", permissions: permit("orders:manage"),
        disabled: unavailable || editor.dirty, to: destination("orders-quote-edit", { enterpriseId, inquiryId: document.value.inquiryId, quoteId: recordId, mode: draft ? "edit" : "successor" }) });
    }
    if (document?.kind === "inquiry" && latest && latest.id !== sourceQuoteId) actions.push({ id: "current-quote", kind: "navigate", label: "查看当前报价",
      to: destination("orders-detail", { enterpriseId, kind: "quote", recordId: latest.id }) });
    if (allowed && active && currentInquiry && document?.kind === "inquiry" && document.value.customerPartyId && !latest && canPrepareQuote) actions.push({ id: "quote", kind: "navigate",
      label: "创建报价", emphasis: "primary", permissions: permit("orders:manage"), disabled: unavailable || editor.dirty,
      to: destination("orders-quote-edit", { enterpriseId, inquiryId: recordId, quoteId: "new", mode: "new" }) });
    if (action && available[action]) actions.push({ id: "execute", kind: "command", label: available[action], emphasis: "primary", pending: editor.busy || operation.busy, disabled: unavailable,
      permissions: permit(permission), confirmation: `确认${available[action]}？请核对原对象、版本和真实办理依据。`, execute: async () => { const result = await editor.submit(await form.validateFields()); editor.markClean(); return result; } });
  }
  const disabled = unavailable || editor.busy;
  return <Form form={form} layout="vertical" {...editor.formProps}><UnsavedChangesGuard dirty={editor.dirty || operation.unknown} busy={editor.busy || operation.busy} />
    <RecordDetailLayout title={title} status={value && <StatusPill tone={orderTone(value.state)}>{document && orderStatus(document)}</StatusPill>} onBack={() => navigate(back.pageId, back.params)}
      header={<CorePage<Values> title={title} actions={actions}>{null}</CorePage>}>
      <OrderOperationFeedback operation={operation} error={editor.error} />
      {document?.kind === "order" && document.value.kind === "transport" && can("waybills:read") &&
        <ContractWaybills key={document.value.id} enterpriseId={enterpriseId} orderId={document.value.id} projectId={document.value.projectScope?.projectId} locked={editor.dirty || editor.busy || operation.unknown} />}
      <QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>
        {allowed && active && !query.isFetching && document?.kind === "order" && document.value.kind === "transport"
          && document.value.id === recordId && document.value.enterpriseId === enterpriseId &&
          <TransportAgentReference kind="record" id={document.value.id} revision={document.value.revision}
            label={"运输合同 · " + document.value.internalNumber} skills={["freight-plan"]}
            facts={[{ label: "状态", value: orderStatus(document) }]} />}
        {document && <OrderFacts document={document} />}</QueryState>
      {document?.kind === "order" && document.value.kind === "transport" && <OrderAcceptanceFacts order={document.value} enterpriseId={enterpriseId}
        canRead={can("orders:read")} disabled={unavailable || editor.busy || editor.dirty} />}
      {document?.kind === "order" && document.value.state === "customer_confirmed" && document.value.acceptedQuote?.terms.trunkFormation &&
        <QueryState loading={formation.isPending} error={formation.error} onRetry={() => formation.refetch({ throwOnError: true })}>{formation.data &&
          <Alert type={formation.data.status === "formed" ? "info" : "warning"} title={formation.data.status === "formed" ? "原干线合同已成团" : "待干线成团核对"}
            description={`${formation.data.reasons.join("；")}。成团确认不代表配载、节点接收或发运完成。`} />}</QueryState>}
      {kind === "inquiry" && <QueryState loading={inquiry.isPending} error={inquiry.error} onRetry={() => inquiry.refetch({ throwOnError: true })}>
        {currentInquiry && quoteSource && <>
          {allowed && active && can("orders:manage") && liveInvitation && rangeReady && quoteSource.payload.kind === "transport"
            && !unavailable && !action && !editor.dirty && !editor.busy &&
            <TransportAgentReference kind="record" id={quoteSource.inquiry.id} revision={quoteSource.inquiry.revision}
              skills={["freight-inquiry"]} label={"运输询价 · " + quoteSource.inquiry.id.slice(0, 8)} facts={[
                { label: "需求份额", value: quoteSource.share.id.slice(0, 8) },
                { label: "货物行数", value: String(quoteSource.payload.cargo.length) },
              ...(quoteSource.range ? [{ label: "承运模式", value: quoteSource.range.mode === "SINGLE_LEAD" ? "单主承运" : "分段直签" }] : []),
              ]} />}
          <InquiryFacts source={quoteSource} />
        </>}
      </QueryState>}
      {needsQuoteHistory && kind !== "inquiry" && <QueryState loading={inquiry.isPending} error={inquiry.error}
        onRetry={() => inquiry.refetch({ throwOnError: true })}>{null}</QueryState>}
      {needsQuoteHistory && quoteSource && <QueryState loading={quotes.isPending} error={quotes.error}
        onRetry={() => quotes.refetch({ throwOnError: true })}>{null}</QueryState>}
      {!operation.receipt && Object.keys(available).length > 0 && <ListSection title="本次办理">
        <Select aria-label="选择办理动作" placeholder="请选择本次办理动作" value={action} options={options(available)} disabled={disabled} onChange={next => { setAction(next); form.resetFields(); editor.markClean(); }} />
        {action && <>{noteField(["evidence"], "办理依据", disabled)}
          {action === "trunk_failure_release" && <QueryState loading={failures.isPending} error={failures.error} onRetry={() => failures.refetch({ throwOnError: true })}>
            <Alert type="warning" title="沿原条件解除未发运合同" description="已首接散货须全部实际交还并核原货主收回凭据；装卸、外委和未决订舱须另行核清。独立合同保留，预付款另核原路退款结果。" />
            {failures.data && <><Form.Item name="failureOperationId" label="原干线失败依据" rules={[{ required: true }]}>
              <Select disabled={disabled || failures.isFetching || failures.data.orderRevision !== value?.revision} options={failures.data.rows.map(row => ({ value: row.failure.operationId,
                label: `${row.reason === "carrier_rejected" ? "承运方拒绝" : "外部订舱拒绝"} · ${row.occurredAt}` }))} />
            </Form.Item><p>{failures.data.reasons.join("；")}</p></>}
          </QueryState>}
          {action === "receive" && <Form.Item name="customerId" label="本企业原客户档案" rules={[{ required: true }]}><OrderChoice kind="customer" enterpriseId={enterpriseId} disabled={disabled} /></Form.Item>}
          {action === "submit" && document?.kind === "quote" && <Form.Item name="couponIds" label="采用客户原优惠券" extra="不用优惠可留空；提交审核时在原事务核对并占用。"><OrderChoice kind="coupon" multiple enterpriseId={enterpriseId}
            customerId={document.value.customerId} userId={document.value.customerUserId} disabled={disabled} /></Form.Item>}
          {action === "signature" && <><Form.Item name="party" label="签署方" rules={[{ required: true }]}><Select disabled={disabled} options={options({ customer: "客户", enterprise: "签约企业" })} /></Form.Item>
            {textField(["signedBy"], "真实签署人", 160, disabled)}{dateField(["signedAt"], "真实签署时间", disabled)}
            <Form.Item name="method" label="凭证方式" rules={[{ required: true }]}><Select disabled={disabled} options={options({ paper: "纸签凭证", external_electronic: "外部系统真实签署凭证" })} /></Form.Item>
            <Alert type="info" title="电子签章接口未接入" description="此动作仅登记已有真实签署依据，不自动完成电子签署。" /></>}
          {action === "delivery" && document?.kind === "order" && document.value.payload.kind === "service" && <>{dateField(["performedAt"], "实际服务完成时间", disabled)}
            {textField(["providedBy"], "实际服务提供人", 160, disabled)}{textField(["externalReference"], "外部完成凭证号", 160, disabled, false)}
            <Form.List name="lines">{(fields, { add, remove }) => <>{fields.map(field => <ListSection key={field.key} title={`服务完成量 ${field.name + 1}`}>
              <Form.Item name={[field.name, "lineId"]} label="合同服务" rules={[{ required: true }]}><Select disabled={disabled} options={document.value.payload.kind === "service" ? document.value.payload.services.map(line => ({ value: line.lineId, label: `${line.title} · ${line.unit}` })) : []} /></Form.Item>
              {quantityField([field.name, "quantity"], "本次完成量", disabled)}<Button disabled={disabled} onClick={() => remove(field.name)}>移除此行</Button>
            </ListSection>)}<Button disabled={disabled || fields.length >= 100} onClick={() => add({ lineId: undefined, quantity: null })}>添加完成服务</Button></>}</Form.List></>}
        </>}
      </ListSection>}
    </RecordDetailLayout>
  </Form>;
}
