/** 票据模块入口与列表贡献；原宿主提供权限、主题和文件服务，不创建独立外壳或HTTP客户端。 */
import { useFinanceObserver } from "../directory-shared";
import { useState, type ComponentType } from "react";
import { useQuery } from "@tanstack/react-query";
import type { CoreAdminContribution } from "@rental-os/core-contracts";
import { AppliedListSearch, EnterprisePickerList, useMultimodalListState } from "../transport-resources/shared";
import { EnterpriseBusinessEntry } from "../enterprise-workspace";
import { Alert, CorePage, DataTableText, Select, useCoreRequest, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { DataTableMoney, Tabs } from "@rental-os/platform-admin/ui";
import { Button as NativeButton } from "@rental-os/platform-admin/native-ui";
import { columnRole, MultimodalList, RowAction, RowActions, shortAt, ShortCode, StatusPill, TabularText } from "../list-ui";
import { InvoiceId, InvoiceBookPage, InvoiceObservationPage, InvoiceRequestPage, type InvoiceBook, type InvoiceObservation, type InvoiceRequest } from "../../src/invoices/contracts";
import { InvoiceFormPage, invoiceAction } from "./form";
import { InvoiceDetailPage, InvoiceQuotaPanel } from "./detail";
import { InvoiceBasisLaunch, InvoiceBasisPage } from "./basis";
import { ExternalInvoiceImportPanel } from "./external-import";
import { invoiceRedCorrectionTaskAction } from "./red-correction-tasks";
import { destination, invoicePath, InvoiceStatus, permit, useInvoiceNavigation, type InvoiceAdminFiles } from "./shared";
export type { InvoiceAdminFiles } from "./shared";
function InvoiceHome({ files }: { files?: InvoiceAdminFiles }) {
  const { navigate } = useInvoiceNavigation();
  return <EnterpriseBusinessEntry pageId="invoices-enterprise" render={id => <InvoiceWorkspace direct={id} files={files} />}>
    <CorePage><EnterprisePickerList
    actions={row => <RowActions><RowAction onClick={() => navigate("invoices-enterprise", { enterpriseId: row.id })}>查看票据</RowAction></RowActions>}
    cardActions={(row, afterClose) => <NativeButton variant="secondary" size="sm" onClick={() => afterClose(() => navigate("invoices-enterprise", { enterpriseId: row.id }))}>查看票据</NativeButton>}
    /></CorePage>
  </EnterpriseBusinessEntry>;
}
function InvoiceWorkspace({ files, direct }: { files?: InvoiceAdminFiles; direct?: string }) {
  const { request, queryKey } = useCoreRequest(), { params, navigate } = useInvoiceNavigation(), enterpriseId = direct ?? params.enterpriseId;
  const [tab, setTab] = useMultimodalListState([...queryKey, enterpriseId], "invoice-tab", "requests");
  const [filters, setFilters] = useMultimodalListState([...queryKey, enterpriseId, tab], "filters", {
    offset: 0, limit: 20, search: "", direction: undefined as string | undefined
  });
  const { offset, limit, search, direction } = filters;
  const [refs, setRefs] = useMultimodalListState([...queryKey, enterpriseId, tab], "invoice-references", { counterpartyId: "", chargeId: "" });
  const [invalid, setInvalid] = useState<Partial<typeof refs>>({});
  function filterBy(field: keyof typeof refs, input: string) {
    const id = input.trim();
    if (id && !InvoiceId.safeParse(id).success) {
      setInvalid(previous => ({ ...previous, [field]: id }));
      return;
    }
    setInvalid(previous => ({ ...previous, [field]: undefined }));
    setRefs({ ...refs, [field]: id });
    setFilters({ ...filters, offset: 0 });
  }
  const key = [...queryKey, "invoice-workspace", enterpriseId, tab, offset, limit, search, direction, refs];
  const query = useQuery<{ rows: Array<InvoiceRequest | InvoiceBook | InvoiceObservation>; total: number }>({ queryKey: key, meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
    const result = await request(invoicePath(enterpriseId, tab), { params: { offset, limit, search,
      ...(refs.counterpartyId ? { counterpartyId: refs.counterpartyId } : {}), ...(refs.chargeId ? { chargeId: refs.chargeId } : {}), ...(tab === "books" && direction ? { direction } : {}) }, signal });
    return tab === "requests" ? InvoiceRequestPage.parse(result) : tab === "observations" ? InvoiceObservationPage.parse(result) : InvoiceBookPage.parse(result);
  } });
  const observer = useFinanceObserver();
  const actions: CoreAdminPageAction<unknown>[] = [...(direct ? [] : [{ id: "back", kind: "navigate" as const, label: "选择企业", slot: "navigation" as const, to: destination("invoices") }]),
    { id: "prepare", kind: "navigate", label: "准备开票／红冲", emphasis: "primary", permissions: permit("invoices:prepare"), to: invoiceAction(enterpriseId, "request") },
    { id: "register", kind: "navigate", label: "登记真实外部票", permissions: permit("invoices:register"), to: invoiceAction(enterpriseId, "register") },
    invoiceRedCorrectionTaskAction(enterpriseId)];
  return <CorePage actions={observer ? actions.filter(item => ["back","refresh","source-funds","adjusted-receipt"].includes(item.id)) : actions} view={<Tabs className="uxd-section-tabs" activeKey={tab} items={[{ key: "requests", label: "开票与红冲申请" }, { key: "books", label: "销项及来票账簿" }, { key: "observations", label: "同号待核差异" }]} onChange={value => { setInvalid({}); setTab(value); }} />}>
    {(invalid.chargeId || invalid.counterpartyId) && <Alert type="warning" title={`请填写完整的${[invalid.counterpartyId && "往来方", invalid.chargeId && "费用"].filter(Boolean).join("、")}编号，该条件仍按上次有效值查询`} />}
    <MultimodalList<InvoiceRequest | InvoiceBook | InvoiceObservation> key={tab} query={query} queryKey={key} rowKey="id"
      caption={tab === "requests" ? "开票与红冲申请" : tab === "books" ? "销项及来票账簿" : "同号待核差异"}
      pagination={{ offset, limit, onChange: (next, size) => setFilters({ ...filters, offset: next, limit: size }) }}
      controls={<><AppliedListSearch key={tab} label="搜索票据记录" placeholder="原记录编号" value={search} onApply={value => setFilters({ ...filters, search: value, offset: 0 })} />
        <AppliedListSearch label="按往来方编号筛选" placeholder="完整往来方编号" value={invalid.counterpartyId ?? refs.counterpartyId} onApply={v => filterBy("counterpartyId", v)} />
        <AppliedListSearch label="按费用编号筛选" placeholder="完整费用编号" value={invalid.chargeId ?? refs.chargeId} onApply={v => filterBy("chargeId", v)} />
        {tab === "books" && <Select value={direction} allowClear placeholder="全部账簿方向" aria-label="票据账簿方向" options={[{ value: "outgoing", label: "本企业销项" }, { value: "incoming", label: "供应商来票" }]} onChange={value => setFilters({ ...filters, direction: value, offset: 0 })} />}</>}
      columns={[
        { title: tab === "requests" ? "申请编号" : tab === "books" ? "账簿编号" : "待核发票号码", key: "title", ...columnRole.code(162),
          render: (_, row) => "registration" in row ? <DataTableText primary={row.registration.identityNumber} secondary={<ShortCode value={row.id} />} /> : <ShortCode value={row.id} /> },
        { title: tab === "books" ? "账簿方向" : "票色", key: "kind", ...columnRole.compact(104), render: (_, row) => {
          if ("direction" in row) return row.direction === "outgoing" ? "本企业销项" : "供应商来票";
          const blue = ("registration" in row ? row.registration : row).colour === "blue";
          return <StatusPill tone={blue ? "info" : "warning"}>{blue ? "蓝字开票" : "红字冲红"}</StatusPill>;
        } },
        { title: tab === "books" ? "往来方编号" : "销售方", key: "seller", ...columnRole.text(182), render: (_, row) => "direction" in row
          ? <ShortCode value={row.counterpartyId} /> : ("registration" in row ? row.registration : row).header.seller.legalName },
        { title: tab === "books" ? "关联申请" : "购买方", key: "buyer", ...columnRole.text(182), render: (_, row) => "direction" in row
          ? <ShortCode value={row.requestId} empty="未关联" /> : ("registration" in row ? row.registration : row).header.buyer.legalName },
        { title: tab === "books" ? "关联费用" : "票种", key: "basis", ...columnRole.compact(120), render: (_, row) => "direction" in row
          ? row.affectedChargeIds.length + " 笔" : ({ digital_special: "数电专票", digital_ordinary: "数电普票", other_legal: "其他合法票种" })[("registration" in row ? row.registration : row).header.invoiceType] },
        { title: tab === "books" ? "差异项" : "税额（元）", key: "tax", ...columnRole.money(112), render: (_, row) => "direction" in row
          ? row.differences.length + " 项" : <DataTableMoney formatted={("registration" in row ? row.registration : row).amounts.tax} /> },
        { title: tab === "books" ? "原票据编号" : tab === "requests" ? "申请含税额（元）" : "待核含税额（元）", key: "amount", ...(tab === "books" ? columnRole.code(152) : columnRole.money(144)),
          render: (_, row) => "direction" in row ? <ShortCode value={row.documentId} /> : <DataTableMoney formatted={("registration" in row ? row.registration : row).amounts.gross} /> },
        { title: tab === "books" ? "有效匹配" : tab === "requests" ? "开票渠道" : "票面开具时间", key: "origin", ...columnRole.text(152), render: (_, row) => "direction" in row
          ? <ShortCode value={row.activeMatchId} empty="未关联" /> : "registration" in row ? shortAt(row.registration.issuedAt) : row.header.channel },
        { title: "状态", dataIndex: "state", ...columnRole.status(128), render: value => <InvoiceStatus state={value} /> },
        { title: "登记时间", dataIndex: "createdAt", ...columnRole.dateTime(148), render: value => <TabularText>{shortAt(value)}</TabularText> },
        { title: "操作", ...columnRole.actions(96), render: (_, row) => <RowActions><RowAction onClick={() => navigate("invoice-detail", { enterpriseId, kind: tab, recordId: row.id })}>{observer ? "查看详情" : "查看办理"}</RowAction></RowActions> }]} />
    <InvoiceQuotaPanel enterpriseId={enterpriseId} />
    {!observer && <InvoiceBasisLaunch enterpriseId={enterpriseId} />}
    {!observer && tab === "books" && <ExternalInvoiceImportPanel enterpriseId={enterpriseId} files={files} />}
  </CorePage>;
}
export function invoicePages(files?: InvoiceAdminFiles): CoreAdminContribution<ComponentType>["pages"] {
  return [
    { id: "invoices", path: "/invoices", title: "票据管理", menu: { order: 6 }, permissions: permit("invoices:read"), component: () => <InvoiceHome files={files} /> },
    { id: "invoices-enterprise", path: "/enterprises/:enterpriseId/invoices", title: "票据工作台", parent: "invoices", permissions: permit("invoices:read"), component: () => <InvoiceWorkspace files={files} /> },
    { id: "invoice-detail", path: "/enterprises/:enterpriseId/invoices/view/:kind/:recordId", title: "票据详情", parent: "invoices-enterprise", permissions: permit("invoices:read"), component: () => <InvoiceDetailPage files={files} /> },
    { id: "invoice-basis", path: "/enterprises/:enterpriseId/invoices/verified-basis/:recordId", title: "人工核实开票依据", parent: "invoices-enterprise", permissions: permit("invoices:read"), component: InvoiceBasisPage },
    { id: "invoice-form", path: "/enterprises/:enterpriseId/invoices/handle/:action/:recordId", title: "票据办理", parent: "invoices-enterprise", permissions: permit("invoices:read"), component: () => <InvoiceFormPage files={files} /> }
  ];
}
