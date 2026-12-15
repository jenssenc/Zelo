/** 箱货与轨迹模块入口；列表、办理和装拆共享公共后台结构，外部未接入明确显示。 */
import { useState, type ComponentType } from "react";
import { useQuery } from "@tanstack/react-query";
import { Box, Building2 } from "lucide-react";
import type { CoreAdminContribution } from "@rental-os/core-contracts";
import { AppliedListSearch, EnterpriseEntry, EnterprisePickerList, useMultimodalListState } from "../../transport-resources/shared";
import { Alert, Button, CorePage, DataTableText, useCoreRequest } from "@rental-os/platform-admin/core";
import dayjs from "dayjs";
import { DatePicker, ListFilterItem, Select, CardBadge, CardFacts, CardSection, Tabs, type ListCard } from "@rental-os/platform-admin/ui";
import { Button as NativeButton } from "@rental-os/platform-admin/native-ui";
import { ContainerQuery, ContainerPage, type ContainerRecord, type ContainerRecordKind } from "../../../src/handovers/containers/contracts";
import { destination, kinds, permit, states, useContainerNavigation } from "./shared";
import { useEnterpriseWorkAccess } from "../../directory-shared";
import { ContainerEditorPage } from "./editor";
import { ContainerDetailPage } from "./detail";
import { PackingPage } from "./packing";
import {
  CardDividerRow,
  CardMetaList,
  CardMetaRow,
  CardStack,
  columnRole,
  MultimodalList,
  RowAction,
  RowActions,
  shortAt,
  ShortCode,
  StatusPill,
  TabularText,
} from "../../list-ui";

function containerStateTone(state: string) {
  if (["active", "packed", "accepted", "confirmed"].includes(state)) return "success" as const;
  if (["draft", "offered", "in_use", "pending"].includes(state)) return "warning" as const;
  if (["retired", "revoked", "rejected", "unpacked"].includes(state)) return "neutral" as const;
  return "info" as const;
}

function Home() {
  const { can, navigate } = useContainerNavigation();
  return <EnterpriseEntry pageId="containers-enterprise" render={id => <Enterprise direct={id} />}>
    <CorePage>{can("enterprise:read") ? <EnterprisePickerList
    actions={row => <RowAction onClick={() => navigate("containers-enterprise", { enterpriseId: row.id })}>查看箱货与轨迹</RowAction>}
    cardActions={(row, afterClose) => (
      <NativeButton variant="secondary" size="sm" onClick={() => afterClose(() => navigate("containers-enterprise", { enterpriseId: row.id }))}>查看箱货与轨迹</NativeButton>
    )}
  /> : <Alert type="info" title="缺少企业目录读取权限" />}</CorePage>
  </EnterpriseEntry>;
}
function EnterpriseContainers() {
  const { params } = useContainerNavigation(); return <Enterprise key={params.enterpriseId} />;
}
function Enterprise({ direct }: { direct?: string } = {}) {
  const { params, navigate } = useContainerNavigation(), enterpriseId = direct ?? params.enterpriseId, { request, queryKey } = useCoreRequest();
  const [kind, setKind] = useMultimodalListState<ContainerRecordKind>([...queryKey, enterpriseId], "container-tab", "container");
  const [filters, setFilters] = useMultimodalListState([...queryKey, enterpriseId, kind], "container-filters", {
    offset: 0, limit: 20, containerId: "", orderId: "", search: "", state: "", targetKind: "", targetId: "", quality: "", occurredFrom: "", occurredUntil: ""
  });
  const [reset, setReset] = useState(0);
  const [error, setError] = useState<"containerId" | "orderId" | "targetId">();
  const { state, targetKind, targetId, quality, occurredFrom, occurredUntil } = filters;
  const stateChoices = { container: ["draft","active","retired"], grant: ["offered","accepted","rejected","revoked"],
    tracking: ["recorded","corrected"], binding: ["packed","unpacked"], seal: [] }[kind];
  const { offset, limit, containerId, orderId, search = "" } = filters;
  const hint = {container:"箱号、箱主、箱型或登记体系",grant:"接收企业编号或授权编号",binding:"箱号、箱型或封志号",
    seal:"原封志或新封志",tracking:"提供方或原事件号"}[kind];
  const { allowed, active } = useEnterpriseWorkAccess(enterpriseId, "dispatch");
  const apply = (field: "containerId" | "orderId", raw: string) => {
    const value = field === "orderId" ? raw.trim().replace(/^MM-/i, "") : raw.trim();
    if (value && !ContainerQuery.shape[field].safeParse(value).success) {
      setError(field);
      return;
    }
    setError(undefined);
    setFilters({ ...filters, [field]: value, offset: 0 });
  };
  const key = [...queryKey, "container-records", enterpriseId, kind, filters];
  const query = useQuery({ queryKey: key, meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
    // 当前预览安装版没有业务关键词参数。仅在整份已授权结果可一次取全时本地筛选。
    const local = Boolean(search || state || (kind === "tracking" && (targetKind || targetId || quality || occurredFrom)));
    const page = ContainerPage.parse(await request(`/enterprises/${enterpriseId}/containers/records`, { signal,
      params: {kind, offset: local ? 0 : offset, limit: local ? 100 : limit, containerId: kind === "tracking" ? (targetKind === "container" && targetId || undefined) : containerId || undefined, orderId: orderId || undefined} }));
    if (!local) return page;
    if (page.total !== page.rows.length) throw new Error("结果超过 100 条，请先用完整箱档案编号或订单编号缩小范围");
    const rows = page.rows.filter(row => {
      if (state && (!("state" in row.value) || row.value.state !== state)) return false;
      if (row.kind === "tracking" && (targetKind && row.value.target.kind !== targetKind || targetId && row.value.target.id !== targetId
        || quality && row.value.quality !== quality || occurredFrom && Date.parse(row.value.occurredAt) < Date.parse(occurredFrom)
        || occurredUntil && Date.parse(row.value.occurredAt) >= Date.parse(occurredUntil))) return false;
      if (!search) return true;
      const fields = row.kind === "container" ? [row.value.identifier,row.value.registry,row.value.ownerLegalName,row.value.containerType]
        : row.kind === "grant" ? [row.value.receiverEnterpriseId,row.value.id]
        : row.kind === "binding" ? [row.value.identifier,row.value.containerType,row.value.sealAtPacking,row.value.sealAtUnpacking]
        : row.kind === "seal" ? [row.value.previousSeal,row.value.seal] : [row.value.provider,row.value.originalEventId];
      return fields.some(value=>value?.toLowerCase().includes(search.toLowerCase()));
    });
    return {rows:rows.slice(offset,offset+limit),total:rows.length};
  } });

  const containerCardView: ListCard<ContainerRecord> & { defaultView: "list" } = {
    defaultView: "list",
    kind: kind === "container" ? "asset" : "catalog",
    title: row => row.kind === "container" || row.kind === "binding" ? row.value.identifier : row.kind === "tracking" ? row.value.provider : row.value.containerId.slice(0, 8) + "…",
    subtitle: row => row.kind === "container" ? `${row.value.containerType} · v${row.value.revision}` : kinds[row.kind],
    status: row => <>
      {"state" in row.value ? <StatusPill tone={containerStateTone(row.value.state)}>{states[row.value.state] ?? row.value.state}</StatusPill> : <StatusPill tone="info">已登记</StatusPill>}
      {row.kind === "container" && <CardBadge>{row.value.containerType}</CardBadge>}
    </>,
    body: row => row.kind === "container" ? (
      <CardStack>
        <CardMetaList>
          <CardMetaRow icon={Building2}>箱主：{row.value.ownerLegalName}</CardMetaRow>
          <CardMetaRow icon={Box} muted>箱型：{row.value.containerType}</CardMetaRow>
        </CardMetaList>
        <CardDividerRow label="更新时间" value={shortAt(row.value.updatedAt)} />
      </CardStack>
    ) : row.kind === "binding" ? (
      <CardStack>
        <CardMetaList>
          <CardMetaRow icon={Box}>关联订单：{row.value.orderId.slice(0, 8)}…{row.value.orderId.slice(-4)}</CardMetaRow>
        </CardMetaList>
        <CardDividerRow label="装箱时间" value={shortAt(row.value.packedAt)} />
      </CardStack>
    ) : row.kind === "grant" ? (
      <CardStack>
        <CardMetaList>
          <CardMetaRow icon={Building2}>接收企业：{row.value.receiverEnterpriseId.slice(0, 8)}…{row.value.receiverEnterpriseId.slice(-4)}</CardMetaRow>
        </CardMetaList>
        <CardDividerRow label="有效期至" value={shortAt(row.value.until)} />
      </CardStack>
    ) : row.kind === "seal" ? (
      <CardStack>
        <CardMetaList>
          <CardMetaRow icon={Box}>新封志：{row.value.seal ?? "已拆封"}</CardMetaRow>
        </CardMetaList>
        <CardDividerRow label="更新时间" value={shortAt(row.value.updatedAt)} />
      </CardStack>
    ) : (
      <CardStack>
        <CardMetaList>
          <CardMetaRow icon={Box}>事件：{row.value.originalEventId}</CardMetaRow>
        </CardMetaList>
        <CardDividerRow label="发生时间" value={shortAt(row.value.occurredAt)} />
      </CardStack>
    ),
    details: row => (
      <CardSection title={kinds[row.kind]}>
        <CardFacts items={[
          { label: "记录编号", value: row.value.id },
          ...(row.kind === "container" ? [
            { label: "箱号", value: row.value.identifier },
            { label: "箱型", value: row.value.containerType },
            { label: "箱主企业", value: row.value.ownerLegalName },
          ] : []),
          ...(row.kind === "binding" ? [
            { label: "箱号", value: row.value.identifier },
            { label: "关联订单", value: row.value.orderId },
            { label: "装箱时间", value: shortAt(row.value.packedAt) },
          ] : []),
          ...(row.kind === "grant" ? [
            { label: "接收企业", value: row.value.receiverEnterpriseId },
            { label: "授权期限", value: `${shortAt(row.value.from)} 至 ${shortAt(row.value.until)}` },
          ] : []),
          ...(row.kind === "seal" ? [
            { label: "原封志", value: row.value.previousSeal ?? "无" },
            { label: "新封志", value: row.value.seal ?? "已拆封" },
          ] : []),
          ...(row.kind === "tracking" ? [
            { label: "轨迹来源", value: row.value.provider },
            { label: "发生时间", value: shortAt(row.value.occurredAt) },
          ] : []),
          { label: "更新时间", value: shortAt(row.value.updatedAt) },
        ]} />
      </CardSection>
    ),
    actions: (row, afterClose) => (
      <NativeButton variant="secondary" size="sm" disabled={query.isFetching || Boolean(query.error)} onClick={() => afterClose(() => navigate("containers-detail", { enterpriseId, kind: row.kind, recordId: row.value.id }))}>详情</NativeButton>
    ),
  };

  return <CorePage title={kinds[kind]} actions={[
    ...(direct ? [] : [{ id: "back", kind: "navigate" as const, label: "选择企业", slot: "navigation" as const, to: destination("containers") }]),
    ...(allowed && active && kind === "container" ? [{ id: "create", kind: "navigate" as const, label: "登记箱档案", emphasis: "primary" as const, permissions: permit("handovers:manage"), to: destination("containers-edit", { enterpriseId, recordId: "new", mode: "container" }) }] : []),
    ...(allowed && active && kind === "binding" ? [{ id: "pack", kind: "navigate" as const, label: "办理装箱", emphasis: "primary" as const, permissions: permit("handovers:manage"), to: destination("containers-pack", { enterpriseId }) }] : []),
    ...(allowed && kind === "tracking" ? [{ id: "tracking", kind: "navigate" as const, label: "登记来源轨迹", emphasis: "primary" as const, permissions: permit("handovers:manage"), to: destination("containers-edit", { enterpriseId, recordId: "new", mode: "tracking" }) }] : [])
  ]} view={<Tabs activeKey={kind} items={Object.entries(kinds).map(([key, label]) => ({ key, label }))} onChange={next => { setKind(next as ContainerRecordKind); setError(undefined); }} />}>
    {error && <Alert type="warning" title={error === "targetId" ? "请输入完整的定位对象编号" : error === "containerId" ? "请输入完整的箱档案编号" : "请输入完整的合同编号"} />}
    <MultimodalList<ContainerRecord> key={kind} caption={kinds[kind]} cardView={containerCardView} controls={<>
      <AppliedListSearch key={"keyword-"+kind+reset} label={hint} placeholder={hint} maxLength={100} value={search}
        onApply={value => { setError(undefined); setFilters({ ...filters, search:value, offset:0 }); }} />
      {stateChoices.length > 0 && <ListFilterItem label="记录状态" width="select" priority active={!!state}>
        <Select aria-label="记录状态" allowClear value={state || undefined} placeholder="全部状态"
          options={stateChoices.map(value => ({ value, label: states[value] }))}
          onChange={value => setFilters({ ...filters, state: value || "", offset: 0 })} />
      </ListFilterItem>}
      {kind === "tracking" && <ListFilterItem label="定位对象" width="select" active={!!targetKind}>
        <Select aria-label="定位对象" allowClear value={targetKind || undefined} placeholder="全部对象"
          options={[{ value:"container", label:"集装箱" },{ value:"resource", label:"运输资源" },{ value:"trip", label:"趟次" }]}
          onChange={value => { setError(undefined); setFilters({ ...filters, targetKind: value || "", targetId: "", offset: 0 }); }} />
      </ListFilterItem>}
      {kind === "tracking" && <AppliedListSearch key={"target-" + targetKind + reset} label="定位对象编号" placeholder="箱档案、运输资源或趟次编号"
        value={targetId || ""} onEdit={() => { if (error === "targetId") setError(undefined); }}
        onApply={value => {
          if (value && !ContainerQuery.shape.containerId.safeParse(value).success) return setError("targetId");
          setError(undefined); setFilters({ ...filters, targetId: value, offset: 0 });
        }} />}
      {kind === "tracking" && <ListFilterItem label="轨迹质量" width="select" active={!!quality}>
        <Select aria-label="轨迹质量" allowClear value={quality || undefined} placeholder="全部质量"
          options={[{value:"reported",label:"已上报"},{value:"verified",label:"已核实"},{value:"suspect",label:"存疑"},{value:"invalid",label:"无效"}]}
          onChange={value => setFilters({ ...filters, quality: value || "", offset: 0 })} />
      </ListFilterItem>}
      {kind === "tracking" && <ListFilterItem label="发生日期" width="dateRange" active={!!occurredFrom}>
        <DatePicker.RangePicker placeholder={["发生开始日期","发生截止日期"]}
          value={occurredFrom && occurredUntil ? [dayjs(occurredFrom),dayjs(occurredUntil).subtract(1,"day")] : null}
          onChange={dates => setFilters({ ...filters, offset: 0, occurredFrom: dates?.[0]?.startOf("day").toISOString() ?? "",
            occurredUntil: dates?.[1]?.startOf("day").add(1,"day").toISOString() ?? "" })} />
      </ListFilterItem>}
      {kind !== "tracking" && <AppliedListSearch key={kind+reset} label="箱档案编号" placeholder="完整箱档案编号" value={containerId} onEdit={() => { if (error === "containerId") setError(undefined); }} onApply={value => apply("containerId", value)} />}
      {kind === "binding" && <AppliedListSearch key={"order-"+reset} label="合同编号" placeholder="完整合同编号" value={orderId} onEdit={() => { if (error === "orderId") setError(undefined); }} onApply={value => apply("orderId", value)} />}
      {/* 一次写入完整条件，避免逐个清除时后一个回调带回前一个旧值。 */}
      {!!(error || search || containerId || orderId || state || targetKind || targetId || quality || occurredFrom || occurredUntil) &&
        <Button type="text" data-list-filter-reset onClick={() => {
          setError(undefined); setReset(previous => previous + 1);
          setFilters({ offset: 0, limit, containerId: "", orderId: "", search: "", state: "", targetKind: "", targetId: "",
            quality: "", occurredFrom: "", occurredUntil: "" });
        }}>清除筛选</Button>}
    </>} query={query} queryKey={key} rowKey={row => row.value.id} pagination={{ offset, limit, onChange: (next, size) => setFilters({ ...filters, offset: next, limit: size }) }} columns={[
      { title: kind === "tracking" ? "轨迹来源" : "箱号 / 档案", key: "object", ...columnRole.primary(200), render: (_, row) => <DataTableText
        primary={row.kind === "container" || row.kind === "binding" ? row.value.identifier : row.kind === "tracking" ? row.value.provider : <ShortCode value={row.value.containerId} />}
        secondary={row.kind === "tracking" ? row.value.originalEventId : row.kind === "container" ? <ShortCode value={row.value.id} /> : row.kind === "binding" ? <ShortCode value={row.value.containerId} /> : undefined} /> },
      { title: ({ container: "箱型", grant: "接收企业", binding: "关联订单", seal: "原封志", tracking: "定位对象" })[kind], key: "source", ...(kind === "container" || kind === "seal" ? columnRole.compact(108) : columnRole.code(148)),
        render: (_, row) => row.kind === "container" ? row.value.containerType : row.kind === "grant" ? <ShortCode value={row.value.receiverEnterpriseId} />
          : row.kind === "binding" ? <ShortCode value={row.value.orderId} /> : row.kind === "seal" ? row.value.previousSeal ?? "无" : <ShortCode value={row.value.target.id} /> },
      { title: ({ container: "箱主", grant: "授权期限", binding: "装箱时间", seal: "新封志", tracking: "发生时间" })[kind], key: "business", ...(kind === "container" ? columnRole.text(176) : kind === "seal" ? columnRole.compact(112) : columnRole.dateTime(156)),
        render: (_, row) => row.kind === "container" ? row.value.ownerLegalName : row.kind === "grant" ? <DataTableText primary={shortAt(row.value.from)} secondary={shortAt(row.value.until)} />
          : row.kind === "binding" ? <TabularText>{shortAt(row.value.packedAt)}</TabularText> : row.kind === "seal" ? row.value.seal ?? "已拆封" : <TabularText>{shortAt(row.value.occurredAt)}</TabularText> },
      { title: ({ container: "额定载重 / 容积", grant: "发起 / 决定", binding: "货项 / 装箱封志", seal: "变更时间", tracking: "来源与质量" })[kind],
        key: "capacity", ...columnRole.text(156), render: (_, row) => {
          if (row.kind === "container") return <DataTableText primary={row.value.maximumWeightTonnes + " 吨"} secondary={row.value.maximumVolumeM3 + " 立方米"} />;
          if (row.kind === "grant") return <DataTableText primary={shortAt(row.value.offeredAt)} secondary={shortAt(row.value.decidedAt, "未决定")} />;
          if (row.kind === "binding") return <DataTableText primary={row.value.cargo.length + " 项货物"} secondary={row.value.sealAtPacking ?? "无封志"} />;
          if (row.kind === "seal") return shortAt(row.value.occurredAt);
          return <DataTableText primary={row.value.sourceMethod === "manual" ? "人工登记" : "单证导入"} secondary={({ reported: "已上报", verified: "已核实", suspect: "存疑", invalid: "无效" })[row.value.quality]} />;
        } },
      { title: ({ container: "可用期间", grant: "授权编号", binding: "拆箱时间", seal: "关联装箱", tracking: "接收时间" })[kind],
        key: "trace", ...columnRole.dateTime(146), render: (_, row) => {
          if (row.kind === "container") return <DataTableText primary={shortAt(row.value.availableFrom)} secondary={shortAt(row.value.availableUntil)} />;
          if (row.kind === "grant") return <ShortCode value={row.value.id} />;
          if (row.kind === "binding") return shortAt(row.value.unpackedAt, "未拆箱");
          if (row.kind === "seal") return row.value.bindingIds.length + " 笔";
          return shortAt(row.value.receivedAt);
        } },
      { title: ({ container: "管理依据 / 标箱", grant: "本方角色", binding: "箱型 / 拆箱封志", seal: "变更类型", tracking: "定位类型 / 事件" })[kind],
        key: "context", ...columnRole.text(142), render: (_, row) => {
          if (row.kind === "container") return <DataTableText primary={row.value.controlBasis === "owned" ? "自有" : "合同使用"} secondary={row.value.teu + " TEU"} />;
          if (row.kind === "grant") return row.value.receiverEnterpriseId === enterpriseId ? "接收授权" : "发出授权";
          if (row.kind === "binding") return <DataTableText primary={row.value.containerType} secondary={row.value.unpackedAt ? row.value.sealAtUnpacking ?? "拆箱时无封志" : "未拆箱"} />;
          if (row.kind === "seal") return row.value.seal ? row.value.previousSeal ? "换封" : "施封" : "拆封";
          return <DataTableText primary={({container:"集装箱",resource:"运输资源",trip:"趟次"})[row.value.target.kind]}
            secondary={({position:"位置上报",station_event:"场站事件",manual:"人工记录"})[row.value.kind]} />;
        } },
      { title: "状态", key: "state", ...columnRole.status(104), render: (_, row) => "state" in row.value ? <StatusPill tone={containerStateTone(row.value.state)}>{states[row.value.state] ?? row.value.state}</StatusPill> : <StatusPill tone="info">已登记</StatusPill> },
      { title: "更新时间", key: "updatedAt", ...columnRole.dateTime(148), render: (_, row) => <TabularText>{shortAt(row.value.updatedAt)}</TabularText> },
      { title: "操作", ...columnRole.actions(82), render: (_, row) => <RowActions><RowAction disabled={query.isFetching || Boolean(query.error)} onClick={() => navigate("containers-detail", { enterpriseId, kind: row.kind, recordId: row.value.id })}>详情</RowAction></RowActions> },
    ]} /></CorePage>;
}
export function containersPages(): CoreAdminContribution<ComponentType>["pages"] {
  return [
    { id: "containers", path: "/containers", title: "箱货与轨迹", menu: { order: 8 }, permissions: permit("handovers:read"), component: Home },
    { id: "containers-enterprise", path: "/containers/enterprises/:enterpriseId", title: "企业箱货", parent: "containers", permissions: permit("handovers:read"), component: EnterpriseContainers },
    { id: "containers-detail", path: "/containers/enterprises/:enterpriseId/records/:kind/:recordId", title: "箱货办理", parent: "containers", permissions: permit("handovers:read"), component: ContainerDetailPage },
    { id: "containers-edit", path: "/containers/enterprises/:enterpriseId/edit/:mode/:recordId", title: "登记箱与来源轨迹", parent: "containers", permissions: permit("handovers:manage"), component: ContainerEditorPage },
    { id: "containers-pack", path: "/containers/enterprises/:enterpriseId/pack", title: "办理装箱", parent: "containers", permissions: permit("handovers:manage"), component: PackingPage }
  ];
}
