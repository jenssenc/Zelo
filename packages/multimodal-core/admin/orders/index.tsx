/** 模块级询价、报价、合同和平台分派入口；宿主负责菜单装配，本模块不创建外壳或HTTP客户端。 */
import { useState, type ComponentType } from "react";
import { useQuery } from "@tanstack/react-query";
import { Building2, MapPin, Package } from "lucide-react";
import { z } from "zod";
import type { CoreAdminContribution } from "@rental-os/core-contracts";
import { Alert, Button, CorePage, DataTableText, Form, ListSection, QueryState, Select, Table, UnsavedChangesGuard, useCoreForm, useCoreRequest, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { CardBadge, CardFacts, CardSection, DataTableMoney, ListFilterItem, SearchField, Tabs, type ListCard } from "@rental-os/platform-admin/ui";
import { Button as NativeButton } from "@rental-os/platform-admin/native-ui";
import type { ColumnType } from "antd/es/table";
import { AssignInquiry, PoolShareSchema, OrderDocumentSchema, OrdersPage, type OrderDocument } from "../../src/orders/contracts";
import { OrderQuoteEditorPage } from "./editor";
import { OrderDetailPage } from "./detail";
import { demandUnit, gateLabels, signatureSummary, orderStatus, OrderChoice, OrderFacts, OrderOperationFeedback, destination, kindLabels, noteField, permit, stateLabels, useOrderOperation, useOrdersNavigation } from "./shared";
import { modeLabels, EnterpriseEntry, EnterprisePickerList, useMultimodalListState } from "../transport-resources/shared";
import {
  CardDividerRow,
  CardMetaList,
  CardMetaRow,
  CardPriceBoard,
  CardStack,
  columnRole,
  MultimodalList,
  RowAction,
  RowActions,
  shortAt,
  ShortCode,
  StatusPill,
  TabularText,
} from "../list-ui";

function contractMode(order: Extract<OrderDocument, { kind: "order" }>["value"]) {
  if (order.projectScope) return order.projectScope.mode === "MULTI_DIRECT" ? "多直接合同" : "单主承运";
  return order.kind === "service" ? "不适用" : "未记录模式";
}

const businessLists = { inquiry: "企业询价", quote: "销售报价", order: "合同订单", delivery: "服务回执" } as const;
type BusinessList = keyof typeof businessLists;
const listStates: Record<BusinessList | "demand", readonly string[]> = {
  demand: ["submitted", "assigned", "partially_accepted"], inquiry: ["invited", "withdrawn"],
  quote: ["draft", "under_review", "approved", "accepted", "rejected", "expired", "superseded"],
  order: ["received", "customer_confirmed", "cancelled"], delivery: ["submitted", "accepted", "disputed"],
};
const listAction = { inquiry: "查看询价", quote: "查看报价", order: "查看合同", delivery: "查看回执" } as const;
const identifier = z.string().uuid();

function orderStateTone(state: string) {
  if (["accepted", "approved", "customer_confirmed"].includes(state)) return "success" as const;
  if (["submitted", "assigned", "partially_accepted", "invited", "under_review", "received", "draft"].includes(state)) return "warning" as const;
  if (["rejected", "cancelled", "disputed", "expired"].includes(state)) return "error" as const;
  return "neutral" as const;
}

function demandMeta(record: Extract<OrderDocument, { kind: "demand" }>) {
  const { payload } = record.value;
  const lines = payload.kind === "transport" ? payload.cargo : payload.services;
  const first = lines[0];
  const title = `${first?.title ?? kindLabels.demand}${lines.length > 1 ? `等 ${lines.length} 项` : ""}`;
  const route = payload.kind === "transport" ? `${payload.origin.region} → ${payload.destination.region}` : payload.contact.region;
  const quantity = lines.map(line => line.quantity + " " + demandUnit(line.unit)).join("、");
  const typeLabel = payload.kind === "transport" ? "运输需求" : "独立服务";
  return { title, route, quantity, typeLabel };
}

function quoteAmount(record: Extract<OrderDocument, { kind: "quote" }>): string | undefined {
  return record.value.benefitReservation?.snapshot.discounted.gross ?? record.value.calculation?.totals?.gross;
}

function OrdersHome() {
  const { can, navigate } = useOrdersNavigation();
  return <EnterpriseEntry pageId="orders-enterprise" render={id => <OrdersList direct={id} />}>
    <CorePage>{can("enterprise:read") ? <EnterprisePickerList
    actions={row => <RowAction onClick={() => navigate("orders-enterprise", { enterpriseId: row.id, kind: "inquiry" })}>查看企业业务</RowAction>}
    cardActions={(row, afterClose) => (
      <NativeButton variant="secondary" size="sm" onClick={() => afterClose(() => navigate("orders-enterprise", { enterpriseId: row.id, kind: "inquiry" }))}>查看企业业务</NativeButton>
    )}
  /> : <Alert type="info" title="缺少企业目录读取权限" />}</CorePage>
  </EnterpriseEntry>;
}
function OrdersList({ pool = false, direct }: { pool?: boolean; direct?: string }) {
  const { params, navigate, can } = useOrdersNavigation(), { request, queryKey } = useCoreRequest();
  const [localKind, setLocalKind] = useMultimodalListState<BusinessList>([...queryKey, direct], "own-orders", "inquiry");
  const kind = pool ? "demand" : direct ? localKind : (Object.keys(businessLists) as BusinessList[]).find(value => value === params.kind);
  const enterpriseId = pool ? undefined : direct ?? params.enterpriseId;
  const [filters, setFilters] = useMultimodalListState([...queryKey, enterpriseId, kind], "orders-list", { offset: 0, limit: 20, state: undefined as string | undefined, reference: "", searchBy: "demandId" as "demandId" | "shareId" });
  const scope = JSON.stringify([queryKey, enterpriseId, kind]);
  const [draft, setDraft] = useState<{ scope: string; value: string; invalid: boolean }>();
  const text = draft?.scope === scope ? draft.value : filters.reference;
  const inputError = draft?.scope === scope && draft.invalid;
  const setInputError = (invalid: boolean) => setDraft(invalid ? { scope, value: text, invalid } : undefined);
  const { offset, limit, state, reference } = filters;
  const demandReference = kind !== "order" && kind !== "delivery";
  const byShare = kind === "inquiry" && filters.searchBy === "shareId";
  const referenceLabel = byShare ? "需求份额编号" : demandReference ? "原需求单号" : "合同编号";
  const applySearch = (value: string) => {
    const input = value.trim(), clean = demandReference ? input : input.replace(/^MM-/iu, "");
    if (input && !identifier.safeParse(clean).success) { setInputError(true); return; }
    setInputError(false); setFilters({ ...filters, reference: clean, offset: 0 });
  };
  const key = [...queryKey, "orders-list", pool, enterpriseId, kind, filters];
  const query = useQuery({ queryKey: key, meta: { liveRefresh: false }, enabled: Boolean(kind && (pool || enterpriseId)),
    queryFn: async ({ signal }) => OrdersPage.parse(await request(pool ? "/inquiry-pool" : `/enterprises/${enterpriseId}/orders`, {
      signal, params: { kind, offset, limit, state, ...(reference ? byShare ? { shareId: reference } : demandReference ? { demandId: reference } : { orderId: reference } : {}) },
    })) });
  if (!kind) return <CorePage><Alert type="warning" title="没有这个订单视图" description="请从「询价与合同」重新选择物流企业和业务类型。" /></CorePage>;

  const summaries = new Map(query.data?.inquirySummaries?.map(item => [item.inquiryId, item]));
  const summaryOf = (record: OrderDocument) => {
    if (record.kind !== "inquiry" || record.value.state !== "invited") return undefined;
    const item = summaries.get(record.value.id);
    return item && item.enterpriseId === enterpriseId && item.enterpriseId === record.value.enterpriseId
      && item.demandId === record.value.demandId && item.shareId === record.value.shareId ? item : undefined;
  };
  const inquiryMeta = (record: Extract<OrderDocument, { kind: "inquiry" }>) => {
    const item = summaryOf(record);
    if (item) {
      const window = item.serviceWindow, time = item.serviceTime;
      const label = item.lines.map(line => line.title + " " + line.quantity + " " + demandUnit(line.unit)).join("、");
      const mode = window ? [window.mode === "MULTI_DIRECT" ? "分段直签" : "单主承运",
        window.modes.map(value => modeLabels[value]).join(" / ")].filter(Boolean).join(" · ") : "";
      return { label, service: window?.title ?? (time ? "独立服务" : item.shareState === "open" ? "范围待核" : "原份额已关闭"),
        mode, from: window?.fromAt ?? time?.serviceFrom, until: window?.untilAt ?? time?.serviceUntil };
    }
    return { label: record.value.state === "withdrawn" ? "询价已撤回" : "原资料待核",
      service: "", mode: "", from: undefined, until: undefined };
  };
  const openRecord = (record: OrderDocument) => pool
    ? navigate("orders-pool-detail", { recordId: record.value.id })
    : navigate("orders-detail", { enterpriseId: enterpriseId!, kind: record.kind, recordId: record.value.id });

  const cardView: ListCard<OrderDocument> & { defaultView: "list" } = {
    defaultView: "list",
    kind: kind === "quote" ? "pricing" : "catalog",
    title: record => {
      if (record.kind === "demand") return demandMeta(record).title;
      if (record.kind === "quote") return record.value.lines[0]?.title || "销售报价";
      if (record.kind === "order") return record.value.internalNumber;
      if (record.kind === "inquiry") return inquiryMeta(record).label;
      if (record.kind === "delivery") return record.value.providedBy;
      return record.value.id;
    },
    subtitle: record => {
      if (record.kind === "demand") return demandMeta(record).typeLabel;
      if (record.kind === "quote") return `第 ${record.value.version} 版`;
      if (record.kind === "order") return record.value.kind === "transport" ? "运输合同" : "独立服务合同";
      if (record.kind === "inquiry") return `需求 ${record.value.demandId.slice(0, 8)}…`;
      if (record.kind === "delivery") return `合同 ${record.value.orderId.slice(0, 8)}…`;
      return kindLabels[record.kind];
    },
    status: record => <>
      <StatusPill tone={orderStateTone(record.value.state)}>{orderStatus(record)}</StatusPill>
      {record.kind === "demand" && <CardBadge>{demandMeta(record).typeLabel}</CardBadge>}
      {record.kind === "order" && <CardBadge>{contractMode(record.value)}</CardBadge>}
    </>,
    body: record => {
      if (record.kind === "demand") {
        const info = demandMeta(record);
        return <CardStack>
          <CardMetaList>
            <CardMetaRow icon={MapPin}>{info.route}</CardMetaRow>
            <CardMetaRow icon={Package} muted>主货量 / 规模：{info.quantity}</CardMetaRow>
          </CardMetaList>
          <CardDividerRow label="更新时间" value={shortAt(record.value.updatedAt)} />
        </CardStack>;
      }
      if (record.kind === "quote") {
        const gross = quoteAmount(record);
        return <CardStack>
          <CardPriceBoard label="报价含税总额" value={gross ? `¥${gross}` : "待核价"} unit={gross ? "CNY" : undefined} muted={!gross} />
          <CardMetaList>
            <CardMetaRow icon={Building2}>{record.value.customer.legalName}</CardMetaRow>
          </CardMetaList>
          <CardDividerRow label="更新时间" value={shortAt(record.value.updatedAt)} />
        </CardStack>;
      }
      if (record.kind === "order") {
        return <CardStack>
          <CardMetaList>
            <CardMetaRow icon={Building2}>{record.value.acceptedQuote?.customer.legalName ?? "未关联客户名称"}</CardMetaRow>
            <CardMetaRow icon={Package} muted>{record.value.kind === "transport" ? "运输合同" : "独立服务合同"}</CardMetaRow>
          </CardMetaList>
          <CardDividerRow label="更新时间" value={shortAt(record.value.updatedAt)} />
        </CardStack>;
      }
      if (record.kind === "inquiry") {
        const meta = inquiryMeta(record);
        return <CardStack>
          <CardMetaList>
            {meta.service && <CardMetaRow icon={MapPin}>{meta.service} {meta.mode}</CardMetaRow>}
            {meta.from && meta.until && <CardMetaRow icon={MapPin}>{shortAt(meta.from)} 至 {shortAt(meta.until)}</CardMetaRow>}
            <CardMetaRow icon={Building2}>{record.value.customerPartyId ? "客户已关联" : "客户待关联"}</CardMetaRow>
            <CardMetaRow icon={Package}>原需求：{record.value.demandId.slice(0, 8)}…{record.value.demandId.slice(-4)}</CardMetaRow>
          </CardMetaList>
          <CardDividerRow label="更新时间" value={shortAt(record.value.updatedAt)} />
        </CardStack>;
      }
      if (record.kind === "delivery") {
        return <CardStack>
          <CardMetaList>
            <CardMetaRow icon={Building2}>{record.value.providedBy}</CardMetaRow>
            <CardMetaRow icon={Package} muted>关联合同：{record.value.orderId.slice(0, 8)}…{record.value.orderId.slice(-4)}</CardMetaRow>
          </CardMetaList>
          <CardDividerRow label="更新时间" value={shortAt(record.value.updatedAt)} />
        </CardStack>;
      }
      return <CardStack>
        <CardDividerRow label="更新时间" value={shortAt(record.value.updatedAt)} />
      </CardStack>;
    },
    details: record => (
      <CardSection title={kind === "demand" ? "需求详情摘要" : businessLists[kind]}>
        <CardFacts items={[
          { label: "编号", value: "internalNumber" in record.value ? record.value.internalNumber : record.value.id },
          { label: "业务状态", value: orderStatus(record) },
          ...(record.kind === "demand" ? [
            { label: "业务类型", value: demandMeta(record).typeLabel },
            { label: "起讫区域", value: demandMeta(record).route },
            { label: "主货量 / 规模", value: demandMeta(record).quantity },
          ] : []),
          ...(record.kind === "quote" ? [
            { label: "客户主体", value: record.value.customer.legalName },
            { label: "报价版本", value: `第 ${record.value.version} 版` },
            { label: "含税金额", value: quoteAmount(record) ? `CNY ${quoteAmount(record)}` : "待核价" },
          ] : []),
          ...(record.kind === "order" ? [
            { label: "客户主体", value: record.value.acceptedQuote?.customer.legalName ?? "未提供" },
            { label: "销售企业", value: record.value.acceptedQuote?.seller.legalName ?? (record.value.state === "received" ? "尚未成交" : "待核实") },
            { label: "签署情况", value: signatureSummary(record.value) },
            { label: "合同条件", value: record.value.gateProjection ? gateLabels[record.value.gateProjection.contract] : "尚未核对" },
            { label: "发运条件", value: record.value.gateProjection ? gateLabels[record.value.gateProjection.dispatch] : "尚未核对" },
            { label: "合同类型", value: record.value.kind === "transport" ? "运输合同" : "独立服务合同" },
          ] : []),
          ...(record.kind === "inquiry" ? [
            { label: "原需求单号", value: record.value.demandId },
          ] : []),
          ...(record.kind === "delivery" ? [
            { label: "服务提供方", value: record.value.providedBy },
            { label: "关联合同", value: record.value.orderId },
          ] : []),
          { label: "更新时间", value: shortAt(record.value.updatedAt) },
        ]} />
      </CardSection>
    ),
    actions: (record, afterClose) => (
      <NativeButton variant="secondary" size="sm" onClick={() => afterClose(() => openRecord(record))}>
        {kind === "demand" ? (record.value.state === "submitted" ? "查看并分派" : "查看分派") : listAction[kind]}
      </NativeButton>
    ),
  };

  const actionCol: ColumnType<OrderDocument> = {
    title: "操作",
    ...columnRole.actions(108),
    render: (_, record) => <RowActions><RowAction onClick={() => openRecord(record)}>
      {kind === "demand" ? (record.value.state === "submitted" ? "查看并分派" : "查看分派") : listAction[kind]}
    </RowAction></RowActions>,
  };

  const columns: ColumnType<OrderDocument>[] = kind === "demand" ? [
    { title: "货物或服务", key: "name", ...columnRole.primary(210), render: (_, record) => record.kind === "demand" && <DataTableText primary={demandMeta(record).title} secondary={<ShortCode value={record.value.id} />} /> },
    { title: "业务类型", key: "type", ...columnRole.compact(96), render: (_, record) => record.kind === "demand" ? demandMeta(record).typeLabel : "—" },
    { title: "起讫区域", key: "route", ...columnRole.text(180), render: (_, record) => record.kind === "demand" ? demandMeta(record).route : "—" },
    { title: "货量 / 规模", key: "quantity", ...columnRole.compact(116), render: (_, record) => record.kind === "demand" ? <TabularText>{demandMeta(record).quantity}</TabularText> : "—" },
    { title: "运输偏好", key: "modes", ...columnRole.text(116), render: (_, r) => r.kind === "demand" && r.value.payload.kind === "transport"
      ? r.value.payload.preferredModes.map(mode => modeLabels[mode]).join("、") || "不限方式" : "—" },
    { title: "备货 / 服务时段", key: "window", ...columnRole.dateTime(148), render: (_, r) => {
      if (r.kind !== "demand") return "—";
      const p = r.value.payload;
      return <DataTableText primary={shortAt(p.kind === "transport" ? p.readyFrom : p.serviceFrom)} secondary={"至 " + shortAt(p.kind === "transport" ? p.readyUntil : p.serviceUntil)} />;
    } },
    { title: "要求到达", key: "arrival", ...columnRole.dateTime(144), render: (_, r) => r.kind === "demand" && r.value.payload.kind === "transport" ? shortAt(r.value.payload.requestedArrivalAt) : "—" },
    { title: "特殊要求", key: "handling", ...columnRole.text(140), render: (_, r) => {
      if (r.kind !== "demand" || r.value.payload.kind !== "transport") return "—";
      const { cargo } = r.value.payload;
      const flags = (["dangerousGoods", "coldChain", "oversize"] as const).map((field, i) => {
        const label = ["危险品", "冷链", "超限"][i];
        return cargo.some(line => line[field] === "yes") ? label : cargo.some(line => line[field] === "unknown") ? label + "待核" : "";
      });
      return [...flags, cargo.some(line => line.specialRequirements) ? "另有要求" : ""].filter(Boolean).join("、") || "无";
    } },
    { title: "提交时间", key: "submitted", ...columnRole.dateTime(140), render: (_, r) => r.kind === "demand" ? shortAt(r.value.submittedAt, "未提交") : "—" },
    { title: "状态", key: "state", ...columnRole.status(108), render: (_, record) => <StatusPill tone={orderStateTone(record.value.state)}>{orderStatus(record)}</StatusPill> },
    { title: "更新时间", key: "updatedAt", ...columnRole.dateTime(148), render: (_, record) => <TabularText>{shortAt(record.value.updatedAt)}</TabularText> },
    actionCol,
  ] : kind === "quote" ? [
    { title: "报价内容", key: "name", ...columnRole.primary(200), render: (_, record) => record.kind === "quote" && <DataTableText primary={record.value.lines[0]?.title || "销售报价"} secondary={<ShortCode value={record.value.id} />} /> },
    { title: "客户主体", key: "customer", ...columnRole.text(180), render: (_, record) => record.kind === "quote" ? record.value.customer.legalName : "—" },
    { title: "版本", key: "version", ...columnRole.compact(72), render: (_, record) => record.kind === "quote" ? <TabularText>v{record.value.version}</TabularText> : "—" },
    { title: "含税金额", key: "gross", ...columnRole.money(132), render: (_, record) => record.kind === "quote" ? (quoteAmount(record) ? <DataTableMoney formatted={`CNY ${quoteAmount(record)}`} /> : "待核价") : "—" },
    { title: "原需求单号", key: "source", ...columnRole.code(142), render: (_, r) => r.kind === "quote" && <ShortCode value={r.value.demandId} /> },
    { title: "费用项", key: "lines", ...columnRole.compact(80), render: (_, r) => r.kind === "quote" && r.value.lines.length },
    { title: "报价有效期至", key: "valid", ...columnRole.dateTime(148), render: (_, r) => r.kind === "quote" && shortAt(r.value.validUntil) },
    { title: "承诺到达", key: "arrival", ...columnRole.dateTime(144), render: (_, r) => r.kind === "quote" && shortAt(r.value.promisedArrivalAt, "未约定") },
    { title: "状态", key: "state", ...columnRole.status(108), render: (_, record) => <StatusPill tone={orderStateTone(record.value.state)}>{orderStatus(record)}</StatusPill> },
    { title: "更新时间", key: "updatedAt", ...columnRole.dateTime(148), render: (_, record) => <TabularText>{shortAt(record.value.updatedAt)}</TabularText> },
    actionCol,
  ] : kind === "order" ? [
    { title: "合同编号", key: "number", ...columnRole.code(166), render: (_, record) => record.kind === "order" ?
      <ShortCode value={record.value.internalNumber} /> : "—" },
    { title: "状态", key: "state", ...columnRole.status(108), render: (_, record) => <StatusPill tone={orderStateTone(record.value.state)}>{orderStatus(record)}</StatusPill> },
    { title: "销售企业", key: "seller", ...columnRole.text(180), render: (_, r) => r.kind === "order" &&
      (r.value.acceptedQuote?.seller.legalName ?? (r.value.state === "received" ? "尚未成交" : "待核实")) },
    { title: "客户主体", key: "customer", ...columnRole.primary(200), render: (_, record) => record.kind === "order" ? <DataTableText primary={record.value.acceptedQuote?.customer.legalName ?? <ShortCode value={record.value.customerId} />} /> : "—" },
    { title: "业务类型", key: "type", ...columnRole.compact(104), render: (_, record) => record.kind === "order" ? (record.value.kind === "transport" ? "运输合同" : "独立服务") : "—" },
    { title: "签约模式", key: "mode", ...columnRole.compact(104), render: (_, record) => record.kind === "order" ? contractMode(record.value) : "—" },
    { title: "承接内容", key: "cargo", ...columnRole.text(184), render: (_, r) => {
      if (r.kind !== "order") return "—";
      const p = r.value.payload, lines = p.kind === "transport" ? p.cargo : p.services;
      return r.value.allocations.map(item => (lines.find(line => line.lineId === item.lineId)?.title ?? "未命名") + " " + item.quantity + " " + demandUnit(item.unit)).join("、");
    } },
    { title: "服务区域", key: "route", ...columnRole.text(174), render: (_, r) => r.kind === "order" && (r.value.payload.kind === "transport" ? r.value.payload.origin.region + " → " + r.value.payload.destination.region : r.value.payload.contact.region) },
    { title: "成交含税额", key: "accepted", ...columnRole.money(128), render: (_, r) => {
      if (r.kind !== "order" || !r.value.acceptedQuote) return "—";
      const amount = quoteAmount({ kind: "quote", value: r.value.acceptedQuote });
      return amount ? <DataTableMoney formatted={"CNY " + amount} /> : "待核价";
    } },
    { title: "签署情况", key: "sign", ...columnRole.text(138), render: (_, r) => r.kind === "order" && signatureSummary(r.value) },
    { title: "合同 / 发运条件", key: "gates", ...columnRole.text(150), render: (_, r) => r.kind === "order" &&
      (r.value.gateProjection ? <DataTableText primary={gateLabels[r.value.gateProjection.contract]}
        secondary={gateLabels[r.value.gateProjection.dispatch]} /> : "尚未核对") },
    { title: "成交时间", key: "time", ...columnRole.dateTime(144), render: (_, r) => r.kind === "order" && shortAt(r.value.acceptedAt, r.value.state === "received" ? "未成交" : "待核实") },
    { title: "更新时间", key: "updatedAt", ...columnRole.dateTime(148), render: (_, record) => <TabularText>{shortAt(record.value.updatedAt)}</TabularText> },
    actionCol,
  ] : kind === "inquiry" ? [
    { title: "货物或服务 / 询价编号", key: "name", ...columnRole.primary(250), render: (_, record) => record.kind === "inquiry" &&
      <DataTableText primary={inquiryMeta(record).label} secondary={<ShortCode value={record.value.id} />} /> },
    { title: "承运范围 / 方式", key: "range", ...columnRole.text(230), render: (_, record) => {
      if (record.kind !== "inquiry") return "—";
      const meta = inquiryMeta(record);
      return meta.service ? <DataTableText primary={meta.service} secondary={meta.mode || undefined} /> : "—";
    } },
    { title: "约定服务时段", key: "period", ...columnRole.dateTime(160), render: (_, record) => {
      if (record.kind !== "inquiry") return "—";
      const { from, until } = inquiryMeta(record);
      return from && until ? <DataTableText primary={shortAt(from)} secondary={"至 " + shortAt(until)} /> : "—";
    } },
    { title: "客户档案", key: "customerRef", ...columnRole.code(144), render: (_, r) => r.kind === "inquiry" && <ShortCode value={r.value.customerPartyId} empty="待关联" /> },
    { title: "需求份额", key: "share", ...columnRole.code(144), render: (_, r) => r.kind === "inquiry" && <ShortCode value={r.value.shareId} /> },
    { title: "询价时间", key: "created", ...columnRole.dateTime(144), render: (_, r) => shortAt(r.value.createdAt) },
    { title: "原需求单号", key: "demandId", ...columnRole.code(152), render: (_, record) => record.kind === "inquiry" && <ShortCode value={record.value.demandId} /> },
    { title: "状态", key: "state", ...columnRole.status(108), render: (_, record) => <StatusPill tone={orderStateTone(record.value.state)}>{orderStatus(record)}</StatusPill> },
    { title: "更新时间", key: "updatedAt", ...columnRole.dateTime(148), render: (_, record) => <TabularText>{shortAt(record.value.updatedAt)}</TabularText> },
    actionCol,
  ] : [
    { title: "服务提供方", key: "name", ...columnRole.primary(200), render: (_, record) => record.kind === "delivery" && <DataTableText primary={record.value.providedBy} secondary={<ShortCode value={record.value.id} />} /> },
    { title: "关联合同", key: "orderId", ...columnRole.code(152), render: (_, record) => record.kind === "delivery" && <ShortCode value={record.value.orderId} /> },
    { title: "履约时间", key: "performed", ...columnRole.dateTime(144), render: (_, r) => r.kind === "delivery" && shortAt(r.value.performedAt) },
    { title: "履约数量", key: "quantity", ...columnRole.text(124), render: (_, r) => r.kind === "delivery" && r.value.lines.map(x => x.quantity + " " + demandUnit(x.unit)).join("、") },
    { title: "外部回执", key: "reference", ...columnRole.text(140), render: (_, r) => r.kind === "delivery" && (r.value.externalReference ?? "—") },
    { title: "确认时间", key: "confirmed", ...columnRole.dateTime(144), render: (_, r) => r.kind === "delivery" && shortAt(r.value.confirmedAt) },
    { title: "状态", key: "state", ...columnRole.status(108), render: (_, record) => <StatusPill tone={orderStateTone(record.value.state)}>{orderStatus(record)}</StatusPill> },
    { title: "更新时间", key: "updatedAt", ...columnRole.dateTime(148), render: (_, record) => <TabularText>{shortAt(record.value.updatedAt)}</TabularText> },
    actionCol,
  ];

  return <CorePage title={kind === "demand" ? "待受理需求" : businessLists[kind]} actions={pool || direct || !can("platform-operations:read") ? []
    : [{ id: "back", kind: "navigate", label: "返回企业选择", slot: "navigation", to: destination("orders") }]}
    view={!pool && <Tabs className="uxd-section-tabs" activeKey={kind} onChange={next => direct ? setLocalKind(next as BusinessList) : navigate("orders-enterprise", { enterpriseId: enterpriseId!, kind: next })}
      items={Object.entries(businessLists).map(([key, label]) => ({ key, label }))} />}>
    {inputError && <Alert type="warning" title={`请填写完整的${referenceLabel}`} description="可从原业务详情复制编号。已应用的查询条件不变。" />}
    <MultimodalList<OrderDocument> key={kind} query={query} queryKey={key} rowKey={record => record.value.id}
      caption={kind === "demand" ? "待受理需求" : businessLists[kind]} cardView={cardView}
      pagination={{ offset, limit, onChange: (next, size) => setFilters({ ...filters, offset: next, limit: size }) }}
      controls={<>{kind === "inquiry" && <ListFilterItem label="编号类型" active={byShare}><Select aria-label="查询编号类型" value={byShare ? "shareId" : "demandId"}
        options={[{ value: "demandId", label: "原需求单号" }, { value: "shareId", label: "需求份额编号" }]}
        onChange={next => { setDraft(undefined); setFilters({ ...filters, offset: 0, reference: "", searchBy: next === "shareId" ? "shareId" : "demandId" }); }} /></ListFilterItem>}
        <SearchField label={`按${referenceLabel}查询`} placeholder={`输入完整${referenceLabel}`} value={text}
        onValueChange={value => { setDraft({ scope, value, invalid: false }); if (!value) applySearch(""); }} onSearch={applySearch} />
        <ListFilterItem label="业务状态" active={Boolean(state)}><Select aria-label="业务状态" allowClear placeholder="全部状态" value={state}
          options={listStates[kind].map(value => ({ value, label: value === "invited" ? "有效邀请" : value === "submitted" ? (kind === "delivery" ? "待客户确认" : "待分派") : stateLabels[value] ?? value }))}
          onChange={next => setFilters({ ...filters, state: next, offset: 0 })} /></ListFilterItem>
        {text.trim() !== reference && <Button onClick={() => applySearch(text)}>查询</Button>}
        {(reference || text || state || byShare) && <Button data-list-filter-reset="" onClick={() => {
          setDraft(undefined); setFilters({ offset: 0, limit, state: undefined, reference: "", searchBy: "demandId" });
        }}>清除筛选</Button>}</>}
      columns={columns} />
  </CorePage>;
}
function PoolAccess({ detail = false }: { detail?: boolean }) {
  const { can, params } = useOrdersNavigation();
  if (!can("platform-operations:read") || !can("inquiries:assign")) return <CorePage>
    <Alert type="info" title="待受理需求仅向获权的平台分派人员开放" />
  </CorePage>;
  return detail ? <PoolDetailPage key={params.recordId} /> : <OrdersList pool />;
}
function shareLabel(share: z.infer<typeof PoolShareSchema>) {
  const window = share.serviceWindow;
  const quantity = share.allocations.map(line => `${line.quantity} ${demandUnit(line.unit)}`).join("、");
  const scope = window ? (window.mode === "MULTI_DIRECT" ? "分段直签" : "单主承运") + " · " + window.title
    : share.projectScope ? "范围 " + share.projectScope.scopeId.slice(0, 8) : "需求份额";
  const count = share.invitedEnterpriseIds?.length;
  return [scope, quantity, share.id.slice(0, 8), ...(count === undefined ? [] : [count ? "范围内已询价 " + count + " 家" : "范围内暂无询价"])].join(" · ");
}
function PoolDetailPage() {
  const { params } = useOrdersNavigation(), { recordId } = params, { request, queryKey } = useCoreRequest(), [form] = Form.useForm<Record<string, unknown>>();
  const [selected, setSelected] = useState<string>(), operation = useOrderOperation(undefined, null);
  const query = useQuery({ meta: { liveRefresh: false }, queryKey: [...queryKey, "pool-demand", recordId], queryFn: async ({ signal }) => OrderDocumentSchema.parse(await request(`/inquiry-pool/${recordId}`, { signal })) });
  const shares = useQuery({ meta: { liveRefresh: false }, queryKey: [...queryKey, "pool-shares", recordId], queryFn: async ({ signal }) => z.array(PoolShareSchema).parse(await request(`/inquiry-pool/${recordId}/shares`, { signal })) });
  const unavailable = !query.data || !shares.data || Boolean(query.error || shares.error) || query.isFetching || shares.isFetching || operation.unknown || operation.busy || !operation.ready || Boolean(operation.receipt);
  const editor = useCoreForm({ form, permissions: permit("inquiries:assign"), disabled: unavailable, onSave: async values => {
    const share = shares.data?.find(value => value.id === selected && value.demandId === recordId && value.state === "open"); if (!share || unavailable) throw new Error("请选择当前待成交份额");
    const command = AssignInquiry.parse({ ...values, operationId: crypto.randomUUID(), expectedRevision: share.revision });
    if (command.enterpriseIds.some(id => share.invitedEnterpriseIds?.includes(id))) throw new Error("所选企业已收到该份额的询价，请核对原分派");
    return operation.execute(`/inquiry-shares/${share.id}/assign`, command);
  } });
  const rows = query.data?.kind === "demand" && query.data.value.id === recordId && !query.error && !shares.error
    && !query.isPlaceholderData && !shares.isPlaceholderData
    ? shares.data?.filter(value => value.demandId === recordId && value.state !== "split") ?? [] : [];
  const openShares = rows.filter(value => value.state === "open");
  const chosen = openShares.find(share => share.id === selected);
  const selectShare = (id: string) => {
    if (id !== selected) { if (selected) form.resetFields(); setSelected(id); }
  };
  const actions: CoreAdminPageAction<Record<string, unknown>>[] = [{ id: "back", kind: "navigate", label: "返回待受理需求", slot: "navigation", to: destination("orders-pool") }];
  if (selected && editor.dirty && !unavailable) actions.push({ id: "clear-selection", kind: "command",
    label: "清空分派表单", permissions: permit("inquiries:assign"), confirmation: "放弃尚未提交的候选企业和确认依据，重新选择份额？",
    execute: async () => { form.resetFields(); setSelected(undefined); editor.markClean(); } });
  if (operation.unknown) actions.push({ id: "reconcile", kind: "command", label: "核对原分派", execute: async () => { const result = await operation.reconcile(); editor.markClean(); return result; } });
  else if (operation.receipt) actions.push({ id: "reload", kind: "command", label: "读取当前份额", execute: async () => { await Promise.all([query.refetch({ throwOnError: true }), shares.refetch({ throwOnError: true })]); operation.prepareNext(); setSelected(undefined); form.resetFields(); editor.markClean(); } });
  else if (openShares.length) actions.push({ id: "assign", kind: "command", label: "分派询价", emphasis: "primary", disabled: unavailable || !chosen, pending: editor.busy, permissions: permit("inquiries:assign"),
    confirmation: chosen ? "确认向所选企业分派询价？" + shareLabel(chosen) : "请先选择需求份额", execute: async () => { const result = await editor.submit(await form.validateFields()); editor.markClean(); return result; } });
  return <Form form={form} layout="vertical" {...editor.formProps}><UnsavedChangesGuard dirty={editor.dirty || operation.unknown} busy={editor.busy || operation.busy} />
    <CorePage title="分派客户询价" actions={actions}><OrderOperationFeedback operation={operation} error={editor.error} />
      <QueryState loading={query.isPending || shares.isPending} error={query.error || shares.error} onRetry={async () => { await query.refetch({ throwOnError: true }); await shares.refetch({ throwOnError: true }); }}>{query.data && <OrderFacts document={query.data} />}</QueryState>
      {rows.length > 0 && <ListSection title="各份额询价进度">
        <Table rowKey="id" dataSource={rows} pagination={false} scroll={{ x: 850 }} columns={[
          { title: "承运范围", key: "scope", ...columnRole.primary(230), render: (_, row) =>
            <DataTableText primary={row.serviceWindow?.title ?? (row.projectScope ? "范围 " + row.projectScope.scopeId.slice(0, 8) : "原需求")}
              secondary={"份额 " + row.id.slice(0, 8)} /> },
          { title: "约定时段", key: "window", ...columnRole.dateTime(165), render: (_, row) => row.serviceWindow
            ? <DataTableText primary={shortAt(row.serviceWindow.fromAt)} secondary={"至 " + shortAt(row.serviceWindow.untilAt)} /> : "—" },
          { title: "本段货量", key: "quantity", ...columnRole.compact(125), render: (_, row) =>
            <TabularText>{row.allocations.map(line => line.quantity + " " + demandUnit(line.unit)).join("、")}</TabularText> },
          { title: "范围内已询价", key: "invited", ...columnRole.compact(120), render: (_, row) =>
            row.invitedEnterpriseIds ? row.invitedEnterpriseIds.length + " 家" : "—" },
          { title: "成交状态", key: "state", ...columnRole.status(100), render: (_, row) =>
            <StatusPill tone={row.state === "accepted" ? "success" : "neutral"}>{row.state === "accepted" ? "已成交" : row.state === "open" ? "待成交" : "已撤回"}</StatusPill> },
          { title: "操作", ...columnRole.actions(110), render: (_, row) => row.state === "open"
            ? <Button disabled={unavailable || chosen?.id === row.id || Boolean(selected && editor.dirty)} onClick={() => selectShare(row.id)}>
              {chosen?.id === row.id ? "已选中" : "选择份额"}</Button> : "—" }
        ]} />
      </ListSection>}
      {!shares.isPending && !shares.error && !query.isPending && !query.error && !openShares.length && <Alert type="info" title="当前没有可分派的需求份额" />}
      {openShares.length > 0 && <ListSection title="分派询价"><Select aria-label="需求份额" placeholder="选择需求份额" value={chosen?.id} disabled={unavailable || Boolean(selected && editor.dirty)} onChange={selectShare} options={openShares.map(value => ({ value: value.id, label: shareLabel(value) }))} />
        {chosen?.serviceWindow && <TabularText>约定服务时间　{shortAt(chosen.serviceWindow.fromAt)} 至 {shortAt(chosen.serviceWindow.untilAt)}</TabularText>}
        <Form.Item name="enterpriseIds" label="候选询价企业" rules={[{ required: true }]}><OrderChoice kind="enterprise" multiple invited={chosen?.invitedEnterpriseIds} disabled={unavailable || !chosen} /></Form.Item>{noteField(["evidence"], "询价对象确认依据", unavailable || !chosen)}
      </ListSection>}
    </CorePage>
  </Form>;
}
export function ordersPages(): CoreAdminContribution<ComponentType>["pages"] {
  return [
    { id: "orders", path: "/orders", title: "询价与合同", menu: { order: 4 }, permissions: permit("orders:read"), component: OrdersHome },
    { id: "orders-enterprise", path: "/orders/enterprises/:enterpriseId/:kind", title: "企业询价与合同", parent: "orders", permissions: permit("orders:read"), component: OrdersList },
    { id: "orders-quote-inquiry", path: "/orders/enterprises/:enterpriseId/quotes/:sourceQuoteId/inquiry/:recordId", title: "报价关联询价", parent: "orders", permissions: permit("orders:read"), component: OrderDetailPage },
    { id: "orders-detail", path: "/orders/enterprises/:enterpriseId/:kind/:recordId", title: "询价与合同办理", parent: "orders", permissions: permit("orders:read"), component: OrderDetailPage },
    { id: "orders-quote-edit", path: "/orders/quote/:enterpriseId/:inquiryId/:quoteId/:mode", title: "编辑报价", parent: "orders", permissions: [...permit("orders:read"), ...permit("orders:manage")], component: OrderQuoteEditorPage },
    { id: "orders-pool", path: "/inquiry-pool", title: "待受理需求", menu: { order: 5 }, permissions: [...permit("inquiries:assign"), ...permit("platform-operations:read")], component: PoolAccess },
    { id: "orders-pool-detail", path: "/inquiry-pool/:recordId", title: "分派询价", parent: "orders-pool", permissions: [...permit("inquiries:assign"), ...permit("platform-operations:read")], component: () => <PoolAccess detail /> }
  ];
}
