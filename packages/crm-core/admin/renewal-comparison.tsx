/** 在原任务内选取另一份本人交办。只按服务端核过的两个版本对照，不发起新的分析或待办。 */
import { useLayoutEffect, useRef, useState } from "react";
import { bindAiTaskMetadataWindow, isAiTaskMetadataPage } from "@rental-os/platform-contracts";
import { CRM_RENEWAL_SCENE, CrmRenewalComparisonSchema, matchesCrmRenewalComparison,
  type CrmRenewalComparison, type CrmRenewalTaskRecord } from "@rental-os/crm-core/contracts";
import { ORIGINAL_TASK_DETAIL_READ_WINDOW_MS, useCoreRequest, useLocale, useOriginalTaskReadExpiry } from "@rental-os/platform-admin/core";
import { ActionButton, Alert, Button, ListFilterBar, ListSection, RecordDisclosure, Select, Table } from "@rental-os/platform-admin/ui";
import { renewalQuantity, renewalRoleNames } from "./renewal-review";
import { RenewalModel } from "./renewal-plan";

type Sample = CrmRenewalComparison["original"];
type Page = ReturnType<typeof bindAiTaskMetadataWindow>;
type Labels = {
  status(value: Sample["status"]): string;
  decision(value: NonNullable<Sample["approval"]>): string;
};

export function RenewalComparison({ task, current, ...labels }: Labels & { task: CrmRenewalTaskRecord; current(): boolean }) {
  const { request } = useCoreRequest(), { locale } = useLocale();
  const text = (zh: string, en: string) => locale === "en-US" ? en : zh;
  const [page, setPage] = useState<Page>();
  const [choice, select] = useState<string>();
  const [result, setResult] = useState<{ data: CrmRenewalComparison; until: number }>();
  const [busy, setBusy] = useState(false), [error, setError] = useState<string>();
  const flight = useRef<AbortController | undefined>(undefined);
  const close = () => {
    flight.current?.abort(); flight.current = undefined;
    setBusy(false); setError(undefined); setPage(undefined); select(undefined); setResult(undefined);
  };
  useLayoutEffect(() => () => flight.current?.abort(), []);
  const until = Math.min(result?.until ?? Infinity, page?.next?.until ?? Infinity, ...(page?.records.map(row => row.until) ?? []));
  useOriginalTaskReadExpiry(until, close);
  const available = () => current() && performance.now() < until;
  const read = async (work: (signal: AbortSignal, started: number) => Promise<void>, message: string) => {
    if (!available() || flight.current) throw Error("AI_SCOPE_CHANGED");
    const controller = new AbortController();
    flight.current = controller; setBusy(true); setResult(undefined); setError(undefined);
    try { await work(controller.signal, performance.now()); }
    catch (error) {
      if (!controller.signal.aborted && current()) { setPage(undefined); select(undefined); setError(message); }
      throw error;
    } finally {
      if (flight.current === controller) { flight.current = undefined; setBusy(false); }
    }
  };
  const load = (cursor?: string) => read(async (signal, started) => {
    const filter = { sceneCode: CRM_RENEWAL_SCENE.code, limit: 10, ...(cursor && { cursor }) };
    const list = await request("/agent/renewals/query", { method: "post", data: { filter }, signal });
    if (signal.aborted || !available() || !isAiTaskMetadataPage(list, filter) || !list.readValidity
      || list.nextCursor === cursor || list.items.some(row => row.sceneVersion !== CRM_RENEWAL_SCENE.version)) throw Error("AI_SCOPE_CHANGED");
    const nextPage = bindAiTaskMetadataWindow(list, started, ORIGINAL_TASK_DETAIL_READ_WINDOW_MS);
    if (nextPage.records.some(row => row.until <= performance.now())) throw Error("AI_SCOPE_CHANGED");
    select(undefined); setPage(nextPage);
  }, text("暂时无法读取本人交办记录。", "Your assignments are unavailable."));
  const compare = () => read(async (signal, started) => {
    const peer = page?.records.find(row => row.task.taskId === choice)?.task;
    if (!peer || peer.taskId === task.taskId) throw Error("AI_SCOPE_CHANGED");
    const query = { revision: task.revision, otherTaskId: peer.taskId, otherRevision: peer.revision };
    const data = CrmRenewalComparisonSchema.parse(await request("/agent/renewals/" + encodeURIComponent(task.taskId) + "/comparison",
      { method: "post", data: query, signal }));
    const deadline = started + Math.min(ORIGINAL_TASK_DETAIL_READ_WINDOW_MS, Date.parse(data.visibleUntil) - Date.parse(data.checkedAt));
    if (signal.aborted || !available() || !matchesCrmRenewalComparison(task.taskId, query, data) || deadline <= performance.now()
      || data.original.mode !== task.mode || data.original.status !== task.status || data.other.status !== peer.status) throw Error("AI_SCOPE_CHANGED");
    setResult({ data, until: deadline });
  }, text("请核对两份任务的版本与读取权限，选择相同目标、依据、模型和预算下的另一种办理方式。",
    "Check access and revisions. Choose the other mode with the same goal, sources, model and budget."));
  const options = available() ? page?.records.filter(row => row.task.taskId !== task.taskId).map(({ task: item }) => ({
    value: item.taskId, label: new Date(item.createdAt).toLocaleString(locale) + " · " + labels.status(item.status) + " · " + item.taskId,
  })) : undefined;
  if (!options) return <>
    {error && <Alert type="warning" title={error} />}
    <ActionButton variant="secondary" disabled={busy} label={text("对照单助手与多助手", "Compare assistant modes")} onAction={() => load()} />
  </>;
  const prompt = task.mode === "single" ? text("选择多助手交办", "Choose a multi-assistant task")
    : text("选择单助手交办", "Choose a single-assistant task");
  return <ListSection title={text("单助手与多助手对照", "Assistant mode comparison")}>
    <ListFilterBar>
      <Select<string> aria-label={prompt} placeholder={prompt} disabled={busy} options={options} value={choice}
        onChange={id => { select(id); setResult(undefined); }} />
      <ActionButton disabled={busy || !choice} label={text("核对两份原任务", "Compare tasks")} onAction={compare} />
      <Button disabled={busy} onClick={() => load()}>{text("首页", "First page")}</Button>
      {page?.next && <Button disabled={busy} onClick={() => load(page.next?.cursor)}>{text("下一页", "Next page")}</Button>}
      <Button onClick={close}>{text("收起", "Close")}</Button>
    </ListFilterBar>
    {!options.length && <p role="status">{text("本页没有其他交办。", "No other assignments on this page.")}</p>}
    {result && <Comparison data={result.data} {...labels} />}
  </ListSection>;
}

function Comparison({ data, status, decision }: Labels & { data: CrmRenewalComparison }) {
  const { locale } = useLocale(), en = locale === "en-US";
  const text = (zh: string, english: string) => en ? english : zh;
  const unknown = text("待核实", "Unverified");
  const duration = (ms: number | null) => ms === null ? "—" : (ms / 1000).toLocaleString(locale) + text(" 秒", " s");
  const fields = { title: text("内容", "Title"), dueAt: text("截止", "Deadline"), remindAt: text("提醒", "Reminder") };
  const samples = data.original.mode === "single" ? [data.original, data.other] : [data.other, data.original];
  const mode = (sample: Sample) => sample.mode === "single" ? text("单助手", "Single assistant") : text("多助手", "Multiple assistants");
  const delivery = (sample: Sample) => {
    if (sample.manualSaved) return text("人工接管", "Human takeover");
    if (sample.outcome === "unknown") return unknown;
    if (sample.analysis && sample.outcome === "recorded" && sample.approval === "approved")
      return text("方案与获批待办均已核实", "Proposal and approved follow-up verified");
    if (sample.outcome === "recorded") return text("仅核实待办", "Follow-up verified only");
    return sample.analysis ? text("仅核实方案", "Proposal verified only") : text("尚无已核实交付", "No verified delivery yet");
  };
  type Metric = { name: string; value(sample: Sample): string };
  const metrics: Metric[] = [
    { name: text("原任务", "Task"), value: item => item.taskId },
    { name: text("登记时间", "Registered"), value: item => new Date(item.createdAt).toLocaleString(locale) },
    { name: text("运行状态", "Run"), value: item => status(item.status) },
    { name: text("交付核验", "Verified delivery"), value: delivery },
    { name: text("岗位进度", "Roles"), value: item => item.roles.map(row => renewalRoleNames[row.role][en ? 1 : 0]
      + (row.generation === 2 ? text("（补充）", " (second check)") : "")
      + " · " + (row.status ? status(row.status) : text("未派发", "Not dispatched"))).join(" / ") },
    { name: text("审批", "Approval"), value: item => item.approval ? decision(item.approval) : "—" },
    { name: text("待办收据", "Follow-up receipt"), value: item => item.outcome === "recorded"
      ? item.manualSaved ? text("人工创建", "Created manually") : text("批准后创建", "Created after approval")
      : item.outcome === "unknown" ? unknown : text("尚未确认", "Unconfirmed") },
    { name: text("登记至首次运行", "Time to first run"), value: item => duration(item.firstStartMs) },
    { name: text("提审至决定", "Time to decision"), value: item => duration(item.approvalWaitMs) },
    { name: text("登记至主运行结束", "Time to end of lead run"), value: item => duration(item.elapsedMs) },
    { name: text("累计执行时间", "Active time"), value: item => duration(item.activeMs) },
    { name: text("模型消耗", "Model usage"), value: item => item.modelUsage ? renewalQuantity(item.modelUsage.consumed, locale) : unknown },
    { name: text("模型结算金额", "Settled model charge"), value: item => {
      const paid = item.modelUsage?.consumed;
      if (!paid || item.settlement !== "settled") return unknown;
      return paid.unit === "money" ? renewalQuantity(paid, locale) : text("原账未记录金额", "No amount recorded");
    } },
    { name: text("已结算输入 / 输出", "Settled input / output"), value: item => {
      const usage = item.modelUsage?.reportedUsage;
      return usage ? usage.inputTokens.toLocaleString(locale) + " / " + usage.outputTokens.toLocaleString(locale) + " tokens" : "—";
    } },
    { name: text("用量结算", "Accounting"), value: item => item.settlement === "settled" ? text("已核清", "Settled") : unknown },
    { name: text("保存草稿次数", "Draft saves"), value: item => item.analysis?.savedVersions?.toLocaleString(locale) ?? "—" },
    { name: text("人工修改量", "Manual edits"), value: item => {
      const edits = item.analysis?.editHistory, latest = item.analysis?.savedVersions;
      if (!edits || !latest) return "—";
      if (latest === 1) return text("仅保存首版", "First draft only");
      const range = "v" + edits.fromRevision + "–v" + latest;
      return en ? range + " · " + edits.editedVersions + " revisions, " + edits.fieldChanges + " field changes"
        : range + " · " + edits.editedVersions + " 版有改动，累计 " + edits.fieldChanges + " 处";
    } },
    { name: text("最近两版变更", "Latest draft changes"), value: item => {
      const changed = item.analysis?.changedFields;
      return changed ? changed.map(key => fields[key]).join(" / ") || text("无变更", "No changes") : "—";
    } },
  ];
  return <>
    {data.sources && <p>{text("共同依据", "Shared sources")} · {data.sources.orderCount}{text(" 条已选订单", " selected orders")}
      {data.sources.mappingCoverage === "partial" && text("（仅部分关联可见）", " (partial coverage)")} · {data.sources.knowledgeCount
        ? data.sources.knowledgeCount + text(" 个知识片段", " knowledge excerpts") : text("未选知识", "No knowledge selected")}</p>}
    <Table<Metric> rowKey="name" pagination={false} dataSource={metrics} scroll={{ x: "max-content" }} columns={[
      { title: text("核对项", "Measure"), dataIndex: "name" },
      ...samples.map(item => ({ key: item.taskId, title: mode(item), render: (_: unknown, metric: Metric) => metric.value(item) })),
    ]} />
    <p>{text("仅对照这两次交办。人工修改量按相邻草稿逐字段统计，最多核对最近 100 对草稿。横线表示资料不足或阶段未完成。实际费用请核对供应商账单。",
      "Only these two assignments are shown. Edits count field changes across up to 100 consecutive draft pairs. A dash means missing evidence or an unfinished stage. Check the provider invoice for actual charges.")}</p>
    {samples.map(item => item.analysis && <RecordDisclosure key={item.taskId} title={mode(item) + text("方案", " proposal")}
      description={item.analysis.resultId}>
      <RenewalModel observation={item.analysis.actualModel} />
      <div className="crm-renewal-recommendation">{item.analysis.recommendation}</div>
    </RecordDisclosure>)}
  </>;
}
