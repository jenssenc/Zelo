/** 企业更正只带入原对象及其精确版本。候选随当前业务范围读取，保存及提交由服务端重新核验。 */
import type { z } from "zod";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useCoreRequest, useCoreSession } from "@rental-os/platform-admin/core";
import { Alert, Button, Input, Pagination, QueryState, RecordFacts, Select } from "@rental-os/platform-admin/ui";
import { PeriodPage, ReportPage, ReportReference, ReportSourceDetail, sameReportReference, type SupervisionCaseDetail } from "../../src/reporting/contracts";
import { assertReportSnapshotScope, reportReferenceKey, reportSnapshotReferences } from "../../src/reporting/receipts";
import { reportPath, reportTime, sourceNames, useReportingNavigation } from "./shared";

type Detail = z.infer<typeof SupervisionCaseDetail>;
type Source = "history" | "periods" | "reports" | "manual";
type Choice = { label: string; reference: ReportReference };
type PickerProps = { detail: Detail; disabled: boolean; value?: ReportReference; onChange?: (next?: ReportReference) => void };

type SourceProps = Pick<PickerProps, "detail" | "disabled"> & { choose: (reference: ReportReference) => void };

function describe(reference: ReportReference) {
  return [sourceNames[reference.kind], reference.id, "版本 " + reference.version].join(" · ");
}

function historyChoices(detail: Detail) {
  const entries = new Map<string, Choice>();
  const add = (reference: ReportReference, source: string) => {
    if (reference.enterpriseId === detail.record.enterpriseId && reference.kind !== "performance")
      entries.set(reportReferenceKey(reference), { label: source + " · " + describe(reference), reference });
  };
  for (const event of detail.events) {
    if (event.kind === "replied") for (const ref of event.corrections) add(ref, "第 " + event.caseRevision + " 版答复");
  }
  add(detail.record.reference, "签发原件");
  return [...entries.values()];
}

function ReferenceSelect({ choices, disabled, choose }: { choices: Choice[]; disabled: boolean; choose: (ref: ReportReference) => void }) {
  if (!choices.length) return <Alert type="info" title="当前范围暂无可引用的记录" />;
  return <Select aria-label="更正记录" placeholder="选择更正记录" disabled={disabled} showSearch={{ optionFilterProp: "label" }}
    options={choices.map(item => ({ value: reportReferenceKey(item.reference), label: item.label }))}
    onChange={key => {
      const row = choices.find(item => reportReferenceKey(item.reference) === key);
      if (row) choose(row.reference);
    }} />;
}

function Records({ source, detail, disabled, choose }: SourceProps & { source: "periods" | "reports" }) {
  const { enterpriseId, tenantId, id } = detail.record;
  const { request, queryKey } = useCoreRequest(), session = useCoreSession();
  const [current, setCurrent] = useState(1), [reportId, setReportId] = useState<string>();
  const limit = 10;
  const query = useQuery({ queryKey: [...queryKey, "reply-material", enterpriseId, id, source, current], gcTime: 0,
    meta: { liveRefresh: false }, refetchOnMount: "always", retry: false, queryFn: async ({ signal }) => {
      const params = { offset: (current - 1) * limit, limit, ...(source === "periods" && { state: "confirmed" }) };
      const result = await request(reportPath(enterpriseId, source), { params, signal });
      if (!session.isCurrent("multimodal") || session.data?.tenantId !== tenantId) throw new Error("请重新核实当前企业身份");
      if (source === "periods") {
        const { rows, total } = PeriodPage.parse(result);
        if (rows.some(row => row.tenantId !== tenantId || row.enterpriseId !== enterpriseId || row.state !== "confirmed" || !row.confirmedAt))
          throw new Error("期间资料与责任企业或确认状态不一致");
        const choices: Choice[] = rows.map(row => ({
          reference: { enterpriseId, kind: "period", id: row.id, version: String(row.revision) },
          label: [row.replacesId ? "替代 " + row.replacesId.slice(0, 8) : "原期间", reportTime(row.from, row.timeZone) + " 至 " + reportTime(row.until, row.timeZone) + "（不含）",
            row.accountingBasis, row.currency, row.id.slice(0, 8), "版本 " + row.revision].join(" · ")
        }));
        return { total, choices };
      }
      const { rows, total } = ReportPage.parse(result);
      for (const snapshot of rows) assertReportSnapshotScope(snapshot, tenantId, enterpriseId);
      return { total, reports: rows };
    } });
  const page = query.isSuccess && query.isFetchedAfterMount && !query.isPlaceholderData && query.fetchStatus === "idle" ? query.data : undefined;
  const report = page?.reports?.find(item => item.id === reportId);
  const choices = report ? reportSnapshotReferences(report).filter(ref => ref.kind !== "performance").map(reference => ({ reference, label: describe(reference) })) : page?.choices;
  return <QueryState loading={query.isPending || query.isFetching} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>
    {page?.reports?.length === 0 && <Alert type="info" title="本页暂无已保存的周期报告" />}
    {!!page?.reports?.length && <Select aria-label="原周期报告" placeholder="选择已保存的周期报告" disabled={disabled} value={report?.id} onChange={setReportId}
      options={page.reports.map(row => ({ value: row.id, label: [row.title, reportTime(row.query.cutoff, row.query.timeZone), row.id.slice(0, 8)].join(" · ") }))} />}
    {choices && <ReferenceSelect choices={choices} choose={choose} disabled={disabled} />}
    {page && (current > 1 || page.total > limit) && <Pagination current={current} total={page.total} pageSize={limit} showSizeChanger={false}
      disabled={disabled} onChange={next => { setReportId(undefined); setCurrent(next); }} />}
  </QueryState>;
}

// 尚未进入周期报告的运输或账票沿原下钻接口核对。输入内容只有核实后才能装入草稿。
function OriginalRecord({ detail, disabled, choose }: SourceProps) {
  const { request, queryKey } = useCoreRequest(), session = useCoreSession();
  const { enterpriseId, tenantId } = detail.record;
  const [kind, setKind] = useState<ReportReference["kind"]>(), [id, setId] = useState(""), [version, setVersion] = useState("");
  const reference = ReportReference.safeParse({ enterpriseId, kind, id: id.trim(), version: version.trim() }).data;
  const original = useQuery({ queryKey: [...queryKey, "check-reply-record", detail.record.id, reference], enabled: false, gcTime: 0, retry: false,
    queryFn: async ({ signal }) => {
      if (!reference) throw new Error("请填写完整原记录");
      const result = ReportSourceDetail.parse(await request(reportPath(enterpriseId, "reference"), { method: "post", data: reference, signal, retryAuthentication: false }));
      if (!session.isCurrent("multimodal") || session.data?.tenantId !== tenantId || result.tenantId !== tenantId || result.enterpriseId !== enterpriseId
        || !sameReportReference(result.reference, reference)) throw new Error("原记录与本次选择不一致");
      return result.reference;
    } });
  const locked = disabled || original.fetchStatus !== "idle";
  return <>
    <Select disabled={locked} aria-label="原记录类型" placeholder="选择原记录类型" value={kind}
      options={ReportReference.shape.kind.options.filter(value => value !== "performance" && value !== "period").map(value => ({ value, label: sourceNames[value] }))}
      onChange={value => { setKind(value); setId(""); setVersion(""); }} />
    <Input disabled={locked} aria-label="原记录编号" placeholder="原记录编号" value={id} maxLength={191} onChange={event => setId(event.target.value)} />
    <Input disabled={locked} aria-label="原记录版本" placeholder="原记录版本" value={version} maxLength={191} onChange={event => setVersion(event.target.value)} />
    <Button disabled={locked || !reference} onClick={async () => {
      const result = await original.refetch();
      if (result.isSuccess && result.fetchStatus === "idle" && session.isCurrent("multimodal")) choose(result.data);
    }}>核对并关联原件</Button>
    {original.isError && <Alert type="warning" title="未核实本企业原记录，请检查编号、版本及当前权限" />}
  </>;
}

export function ReplyCorrection({ detail, disabled, value, onChange }: PickerProps) {
  const { can } = useReportingNavigation();
  const periods = can("settlements:read") || can("reporting:period");
  const [source, setSource] = useState<Source>(() => {
    if (detail.events.some(event => event.corrections.length)) return "history";
    return periods && detail.record.reference.kind === "period" ? "periods" : "reports";
  });
  if (value) return <>
    <RecordFacts items={[{ key: "id", label: sourceNames[value.kind], value: value.id }, { key: "revision", label: "原版本", value: value.version }]} />
    {value.kind === "performance" && <Alert type="warning" title="请移除企业内部绩效后再提交" />}
    <Button disabled={disabled} onClick={() => onChange?.(undefined)}>重新选择</Button>
  </>;
  const choose = (next: ReportReference) => onChange?.(next);
  return <>
    <Select aria-label="更正依据来源" disabled={disabled} value={source} onChange={setSource} options={[
      { value: "history", label: "原事项及往次答复" }, ...(periods ? [{ value: "periods", label: "已确认期间" }] : []),
      { value: "reports", label: "周期报告明细" }, { value: "manual", label: "按原记录编号核对" }
    ]} />
    {source === "history" && <ReferenceSelect choices={historyChoices(detail)} choose={choose} disabled={disabled} />}
    {(source === "periods" || source === "reports") && <Records key={source} source={source} detail={detail} disabled={disabled} choose={choose} />}
    {source === "manual" && <OriginalRecord detail={detail} disabled={disabled} choose={choose} />}
  </>;
}
