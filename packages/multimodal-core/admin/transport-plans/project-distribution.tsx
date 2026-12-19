/** 调度员按原货物行比较全程分批。趟次余量只供选取上限，采用方案不产生真实占用。 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Alert, Button, DataTableText, Input, Select, Table, useCoreRequest, useCoreSession } from "@rental-os/platform-admin/core";
import { FormSection } from "@rental-os/platform-admin/ui";
import { PlanFlow, PlanSegment } from "../../src/transport-plans/contracts";
import type { ProjectPlan } from "../../src/transport-plans/project-contracts";
import { batchOptions, distributeLine, distributionRows, splitAmount, splitLabel, type DistributionRow } from "../../src/transport-plans/project-allocation";
import { TripCapacityOptions, WaybillsPage, type Trip } from "../../src/waybills/contracts";
import { shortAt } from "../list-ui";
import { modeLabels } from "../transport-resources/shared";
import { planUnit } from "./shared";

type Draft = { flows: PlanFlow[]; flowContracts: Record<string, string> };
type Props = Draft & {
  enterpriseId: string; segments: PlanSegment[]; disabled: boolean; canReadTrips: boolean;
  original: Pick<ProjectPlan, "segments" | "flows" | "bindings" | "basePlanId">;
  contracts: { orderId: string; number: string; own: boolean; cargo: { lineId: string; title: string; unit: string }[] }[];
  apply(next: Draft): void;
};
const fits = (trip: Trip, leg: PlanSegment) => trip.state === "scheduled" && trip.assignment.mode === leg.mode
  && trip.from.id === leg.from.id && trip.from.version === leg.from.version && trip.to.id === leg.to.id && trip.to.version === leg.to.version
  && Date.parse(leg.departureFrom) <= Date.parse(trip.departureAt) && Date.parse(trip.departureAt) <= Date.parse(leg.departureUntil)
  && Date.parse(trip.arrivalAt) <= Date.parse(leg.arrivalUntil);

function TripLimit({ enterpriseId, row, choose, close }: { enterpriseId: string; row: DistributionRow;
  choose(value: string, basis: string): void; close(): void }) {
  const { request, queryKey } = useCoreRequest(), session = useCoreSession(), { segment, line } = row;
  const [term, setTerm] = useState(""), [search, setSearch] = useState(""), [offset, setOffset] = useState(0), [tripId, setTripId] = useState<string>();
  const prefix = `/enterprises/${enterpriseId}`;
  const trips = useQuery({ queryKey: [...queryKey, "plan-trip-limits", enterpriseId, segment.mode, search, offset],
    meta: { liveRefresh: false }, gcTime: 0, refetchOnWindowFocus: false, queryFn: async ({ signal }) => {
      const page = WaybillsPage.parse(await request(`${prefix}/transport-execution`, { signal,
        params: { kind: "trip", state: "scheduled", mode: segment.mode, search: search || undefined, offset, limit: 50 } }));
      if (!session.isCurrent("multimodal") || page.rows.some(r => r.kind !== "trip" || r.value.enterpriseId !== enterpriseId || r.value.tenantId !== session.data?.tenantId))
        throw new Error("企业趟次范围已变化");
      return page;
    } });
  const page = !trips.error && !trips.isFetching && !trips.isPlaceholderData ? trips.data : undefined;
  const matches = page?.rows.flatMap(r => r.kind === "trip" && fits(r.value, segment) ? [r.value] : []) ?? [];
  const trip = matches.find(item => item.id === tripId);
  const capacity = useQuery({ queryKey: [...queryKey, "plan-trip-capacity", enterpriseId, trip?.id, trip?.revision], enabled: !!trip,
    gcTime: 0, refetchOnWindowFocus: false, meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
      if (!trip) throw new Error("请选择原趟次");
      const result = TripCapacityOptions.parse(await request(`${prefix}/trips/${trip.id}/capacity-options`, { signal }));
      if (!session.isCurrent("multimodal") || result.tripId !== trip.id || result.revision !== trip.revision) throw new Error("趟次已变化");
      return result;
    } });
  const usable = trip && !capacity.isFetching && !capacity.error && !capacity.isPlaceholderData && capacity.data?.tripId === trip.id
    && capacity.data.revision === trip.revision ? capacity.data.rows : [];
  const dimensions = usable.flatMap(resource => resource.dimensions.filter(d => d.unit === line.unit).map(d => ({
    title: resource.title, key: resource.target.id, ...d, free: d.confirmed === null ? null : splitAmount(d.confirmed, false) - splitAmount(d.occupied, false)
  })));
  const unit = planUnit(line.unit);
  return <FormSection title={`${segment.title} · 本企业已排趟次`}>
    <Input aria-label="趟次号" placeholder="趟次号" maxLength={160} value={term} onChange={e => setTerm(e.target.value)} />
    <Button htmlType="button" onClick={() => { setTripId(undefined); setOffset(0); setSearch(term.trim()); }}>搜索趟次</Button>
    <Select aria-label="选择同区间趟次" placeholder="同区间、同时窗趟次" value={trip?.id} loading={trips.isFetching}
      options={matches.map(t => ({ value: t.id, label: `${t.number} · ${shortAt(t.departureAt)} 至 ${shortAt(t.arrivalAt)}` }))} onChange={setTripId} />
    {page && !matches.length && <span>本页没有匹配起讫站和时间的趟次</span>}
    {offset > 0 && <Button htmlType="button" onClick={() => { setTripId(undefined); setOffset(offset - 50); }}>上一页</Button>}
    {page && offset + 50 < page.total && <Button htmlType="button" onClick={() => { setTripId(undefined); setOffset(offset + 50); }}>下一页</Button>}
    {(trips.error || trip && capacity.error) && <Alert type="warning" title="未取得当前趟次余量，请重读原趟次" />}
    {trip && capacity.isFetching && <span>正在读取余量</span>}
    {trip && !capacity.isFetching && !capacity.error && !dimensions.length && <span>没有按{unit}计量的容量，请核实后填写</span>}
    {trip && dimensions.length > 0 && <Table rowKey="key" pagination={false} dataSource={dimensions} columns={[
      { title: "资源或班期", dataIndex: "title" }, { title: `确认量（${unit}）`, key: "confirmed", render: (_, r) => r.confirmed ?? "待核" },
      { title: "已占用", dataIndex: "occupied" }, { title: "本项可用", key: "free", render: (_, r) => r.free === null ? "待核" : r.free < 0n ? "已超量" : splitLabel(r.free) },
      { title: "操作", key: "use", render: (_, r) => <Button htmlType="button" disabled={!r.free || r.free <= 0n}
        onClick={() => { if (r.free && r.free > 0n) choose(splitLabel(r.free), `${trip.number} · ${r.title}`); }}>取作单批上限</Button> }
    ]} />}
    <Button htmlType="button" onClick={close}>收起趟次</Button>
  </FormSection>;
}

function quantities(values: string[], unit: string) {
  const groups = new Map<string, number>();
  for (const value of values) groups.set(value, (groups.get(value) ?? 0) + 1);
  return [...groups].map(([quantity, count]) => `${count} × ${quantity}`).join(" ＋ ") + ` ${unit}`;
}

export function ProjectDistribution(props: Props) {
  const [lineId, selectLine] = useState<string>();
  const lines = [...new Map(props.contracts.flatMap(c => c.cargo).map(line => [line.lineId, line])).values()];
  const selected = lines.find(l => l.lineId === lineId);
  return <FormSection title="全程分批方案">
    <Select aria-label="选择全程货物" placeholder="选择一行合同货物" allowClear value={selected?.lineId} disabled={props.disabled}
      options={lines.map(l => ({ label: `${l.title} · ${planUnit(l.unit)} · ${l.lineId.slice(0, 8)}`, value: l.lineId }))} onChange={selectLine} />
    {selected && <Comparison key={selected.lineId} {...props} lineId={selected.lineId} done={() => selectLine(undefined)} />}
  </FormSection>;
}

function Comparison(props: Props & { lineId: string; done(): void }) {
  const { flows, segments, flowContracts, original, lineId, contracts, canReadTrips, disabled, enterpriseId } = props;
  const [chosen, choose] = useState<string>(), [error, fail] = useState("");
  const [inputs, put] = useState<Record<string, { value: string; basis?: string; scope: string }>>({});
  let result: ReturnType<typeof distributionRows>;
  try {
    result = distributionRows(original, PlanSegment.array().min(1).max(100).parse(segments),
      { flows: PlanFlow.array().min(1).max(500).parse(flows), flowContracts }, lineId);
  } catch (cause) {
    return <Alert type="warning" title={cause instanceof Error && cause.name !== "ZodError" ? cause.message : "请先补齐运输段、批次、数量和来源"} />;
  }
  const unit = planUnit(result.rows[0].line.unit);
  const rows = result.rows.map(row => {
    const { segment, orderId, flow, line } = row, contract = contracts.find(c => c.orderId === orderId);
    const scope = JSON.stringify([orderId, segment.id, segment.departureFrom, segment.departureUntil, segment.arrivalUntil, line.unit, line.quantity]);
    const input = inputs[flow.id]?.scope === scope ? inputs[flow.id] : undefined;
    const set = (value: string, basis?: string) => {
      put(prev => ({ ...prev, [flow.id]: { value, basis, scope } })); fail("");
    };
    return { ...row, scope, contract, set, input, options: batchOptions(row, input?.value ?? "") };
  });
  const selected = rows.find(r => r.flow.id === chosen && r.contract?.own), ready = rows.every(r => r.options);
  const different = rows.some(r => r.options && r.options.full.some((q, i) => q !== r.options!.even[i]));
  const count = rows.reduce((sum, r) => sum + (r.options?.full.length ?? 0), 0);
  const limits = Object.fromEntries(rows.map(r => [r.flow.id, r.input?.value ?? ""]));
  const apply = (method: "full" | "even") => {
    if (!ready || disabled) return;
    try {
      props.apply(distributeLine(original, segments, { flows, flowContracts }, lineId, limits, method)); props.done();
    } catch (cause) { fail(cause instanceof Error ? cause.message : "请核对各段货量与来源"); }
  };
  return <>
    <span>首发 {result.quantity} {unit} · {segments.length} 段{ready ? ` · 共 ${count} 批，运力待配` : ""}</span>
    <Table rowKey={r => r.flow.id} pagination={false} dataSource={rows} columns={[
      { title: "承接合同与运输段", key: "scope", render: (_, r) => <DataTableText primary={r.contract?.number ?? "合同待核"}
        secondary={`${modeLabels[r.segment.mode]} · ${r.segment.title}`} /> },
      { title: "出发与到达截止", key: "window", render: (_, r) => <DataTableText primary={shortAt(r.segment.departureFrom)}
        secondary={`${shortAt(r.segment.arrivalUntil)} · ${r.marginMinutes === undefined ? "首段" : `转接 ${r.marginMinutes} 分钟`}`} /> },
      { title: "原批次与数量", key: "amount", render: (_, r) => <DataTableText primary={`${r.line.quantity} ${unit}`} secondary={r.flow.title} /> },
      { title: `单批上限（${unit}）`, key: "max", render: (_, r) => <>
        <Input inputMode="decimal" aria-label={`${r.flow.title} 单批上限`} placeholder="填写上限" value={r.input?.value ?? ""} maxLength={19}
          disabled={disabled} onChange={e => r.set(e.target.value)} />
        {canReadTrips && r.contract?.own && <Button htmlType="button" disabled={disabled} onClick={() => choose(r.flow.id)}>查趟次余量</Button>}
        {r.input?.basis && <span>{r.input.basis}</span>}
      </> },
      { title: "优先满载", key: "full", render: (_, r) => r.options ? quantities(r.options.full, unit) : r.input?.value ? "上限无效或超过 100 批" : "待补上限" },
      { title: "均衡分批", key: "even", render: (_, r) => r.options ? quantities(r.options.even, unit) : "—" }
    ]} />
    {selected && canReadTrips && !disabled && <TripLimit enterpriseId={enterpriseId} row={selected} key={selected.scope + selected.flow.id}
      choose={(value, basis) => { selected.set(value, basis); choose(undefined); }} close={() => choose(undefined)} />}
    {error && <Alert type="warning" title={error} />}
    {ready && count === rows.length ? <span>各段单批均可容纳，无需进一步分批</span> : <>
      <Button htmlType="button" disabled={disabled || !ready} onClick={() => apply("full")}>{different ? "采用优先满载" : "应用到草稿"}</Button>
      {different && <Button htmlType="button" disabled={disabled || !ready} onClick={() => apply("even")}>采用均衡分批</Button>}
    </>}
  </>;
}
