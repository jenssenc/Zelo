/** 公开班期检索。原端口只接受节点标识，选项取自已公开班次。地名和班号只能按标题或编号搜索。 */
import { useState, type FormEvent } from "react";
import { Search } from "lucide-react";
import { Button } from "@/registry/components/button/button";
import { Input } from "@/registry/components/input/input";
import { SearchField } from "@/registry/components/search-field/search-field";
import { Select } from "@/registry/components/select/select";
import type { PublicPortalSchedule } from "@rental-os/multimodal-core/portal-contracts";
import type { PortalPublicHost } from "./public";
import { isoToLocalInput, localInputToIso } from "./shipping-time";

function nodeOptions(rows: PublicPortalSchedule[], end: "from" | "to", selected?: string) {
  const named = new Map(rows.map(row => [row[end].id, row[end].title]));
  if (selected && !named.has(selected)) named.set(selected, "原筛选节点");
  const titles = Array.from(named.values());
  return [{ value: "all", label: "不限" }, ...Array.from(named, ([value, title]) => ({ value,
    label: titles.indexOf(title) === titles.lastIndexOf(title) ? title : title + " · " + value.slice(-8) }))];
}

function searchTime(value: string, original?: string) {
  // 仅修改关键词或节点时保留原分享地址的秒数和时区。
  return value === isoToLocalInput(original) ? original : localInputToIso(value) || undefined;
}

export function ScheduleSearch({ host, rows }: { host: PortalPublicHost; rows: PublicPortalSchedule[] }) {
  const { location } = host;
  const [query, setQuery] = useState(location.search ?? "");
  const [from, setFrom] = useState(location.fromNodeId ?? "all");
  const [to, setTo] = useState(location.toNodeId ?? "all");
  const [after, setAfter] = useState(isoToLocalInput(location.fromTime));
  const [before, setBefore] = useState(isoToLocalInput(location.toTime));
  const fromTime = searchTime(after, location.fromTime), toTime = searchTime(before, location.toTime);
  const error = query.trim().length > 160 ? "班期标题或班号请控制在 160 字内。"
    : (after && !fromTime) || (before && !toTime) ? "请按设备时区核对出发时间。"
    : fromTime && toTime && Date.parse(fromTime) > Date.parse(toTime) ? "出发时间范围的结束不得早于开始。" : undefined;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!error) host.navigate({ ...location, offset: 0, search: query.trim() || undefined,
      fromNodeId: from === "all" ? undefined : from, toNodeId: to === "all" ? undefined : to, fromTime, toTime });
  };
  return <form className="mm-form-stack" onSubmit={submit}>
    <div className="mm-form-row">
      <div style={{ flex: "1.3 1 220px" }}><SearchField label="班期标题或班号" placeholder="输入标题、航班号、航次或班列号"
        value={query} onValueChange={setQuery} /></div>
      <div style={{ flex: "1 1 180px" }}><Select label="起运节点" value={from} options={nodeOptions(rows,"from",location.fromNodeId)} onValueChange={setFrom} /></div>
      <div style={{ flex: "1 1 180px" }}><Select label="到达节点" value={to} options={nodeOptions(rows,"to",location.toNodeId)} onValueChange={setTo} /></div>
    </div>
    <div className="mm-form-row">
      <div style={{ flex: "1 1 210px" }}><Input type="datetime-local" label="出发不早于" value={after} onChange={e => setAfter(e.target.value)} /></div>
      <div style={{ flex: "1 1 210px" }}><Input type="datetime-local" label="出发不晚于" value={before} onChange={e => setBefore(e.target.value)} /></div>
      <div className="mm-guide-actions">
        <Button type="submit" variant="primary" disabled={Boolean(error)}><Search size={14} /> 检索班期</Button>
        <Button type="button" variant="ghost" onClick={() => host.navigate({ section: "schedules" })}>重置</Button>
      </div>
    </div>
    <small>可选节点来自本页班期。找不到时可先按标题或班号检索。出发时间按设备时区（{Intl.DateTimeFormat().resolvedOptions().timeZone}）筛选。</small>
    {location.enterpriseId && <div className="mm-guide-actions"><span>仅看所选企业的公开班期</span>
      <Button type="button" size="sm" variant="ghost" onClick={() => host.navigate({ ...location, offset: 0, enterpriseId: undefined })}>查看全部企业</Button></div>}
    {error && <span role="alert">{error}</span>}
  </form>;
}
