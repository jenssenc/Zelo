/** 运营与企业沿原工单查看已释放材料和办理经过。迟报的事件按发生时间展示，复核结论沿原修订读取。 */
import { ListSection, RecordDisclosure, RecordFacts, Steps } from "@rental-os/platform-admin/ui";
import type { SupportCase, SupportEntry } from "../../src/communications/contracts";
import type { GovernanceReview, GovernanceSupportView } from "../../src/communications/governance-contracts";
import { labels, recordFacts, recordTitle, stateLabel } from "../reporting/operations-records";
import { at } from "./shared";

export const entryNames = { reply: "答复", assignment: "发起转交", assignment_accepted: "确认接手", assignment_rejected: "退回转交",
  resolution: "处理结果", follow_up: "电话回访", closure: "关闭", reopen: "重新开启", recalculation_requested: "重算通知", suggestion_decision: "采纳决定" };

function changedFields(original: GovernanceSupportView["sources"][number], current: GovernanceReview["sources"][number]) {
  if (original.id !== current.id || original.dataset !== current.dataset || original.enterpriseId !== current.enterpriseId) return [];
  const before = new Map(recordFacts(original).map(field => [field.key, field]));
  const changed = recordFacts(current).flatMap(field => {
    const previous = before.get(field.key);
    if (!previous || previous.value === field.value) return [];
    return [field.label + "从“" + previous.value + "”变为“" + field.value + "”"];
  });
  if (original.state !== current.state) changed.unshift("状态从“" + stateLabel(original.dataset, original.state) + "”变为“" + stateLabel(current.dataset, current.state) + "”");
  return changed.map(text => labels[original.dataset] + " " + original.id.slice(-8) + " · " + text);
}

export function GovernanceProgress({ value, material, review, entries }: {
  value: SupportCase; material: GovernanceSupportView; review?: GovernanceReview; entries: SupportEntry[];
}) {
  const lastReview = [...entries].reverse().find(entry => entry.governanceReview && (entry.kind === "closure" || entry.kind === "reopen"));
  const changes = review?.sources.flatMap((current, index) => material.sources[index] ? changedFields(material.sources[index], current) : []);
  const next = value.pendingAssignment ? "等待目标责任人接手" : value.state === "closed" ? "已复核关闭"
    : value.state === "resolved" ? "等待运营复核" : value.enterpriseId ? "企业办理" : "运营跟进";
  const objects = material.sources.map(source => recordTitle(source) + " · " + source.id.slice(-8));
  return <ListSection title="问题与责任">
    <RecordFacts items={[
      { key: "description", label: "差异说明", value: value.description, wide: true },
      { key: "objects", label: "关联业务", value: objects.join("、"), wide: true },
      ...(changes?.length ? [{ key: "changes", label: "可见字段变化", value: changes.join("；"), wide: true }] : []),
      { key: "next", label: "办理进度", value: next }, { key: "severity", label: "风险", value: value.severity === "serious" ? "严重" : "普通" },
      { key: "scope", label: "责任范围", value: value.enterpriseId ?? "公共运营" },
      { key: "owner", label: "当前责任人", value: value.assignedUserId ?? "未指定" },
      { key: "due", label: "响应期限", value: value.dueAt ? at(value.dueAt) : "未限定" },
      { key: "reviewed", label: value.state === "closed" ? "复核完成时间" : "最近复核", value: lastReview ? at(lastReview.recordedAt) : "暂无记录" },
      { key: "result", label: "企业处理结果", value: value.resolution ?? "尚未提交", wide: true },
      ...(lastReview ? [{ key: "opinion", label: "最近复核意见", value: lastReview.text, wide: true }] : [])
    ]} />
  </ListSection>;
}

export function GovernanceTimeline({ entries }: { entries: SupportEntry[] }) {
  const ordered = [...entries].sort((a, b) => Date.parse(b.occurredAt) - Date.parse(a.occurredAt) || b.revision - a.revision);
  return <ListSection title="办理经过">
    <Steps orientation="vertical" items={ordered.map(entry => {
      const title = entry.kind === "closure" ? "复核关闭" : entry.kind === "reopen" ? "复核退回或重开" : entryNames[entry.kind];
      return { key: entry.id, status: "finish", title: title + " · " + at(entry.occurredAt),
        description: <RecordDisclosure title={entry.text} description={"第 " + entry.revision + " 版 · " + entry.actorId + (entry.visibility === "internal" ? " · 仅内部可见" : " · 双方可见")}>
          <RecordFacts items={[
            { key: "text", label: "办理说明", value: entry.text, wide: true }, { key: "evidence", label: "依据", value: entry.evidence, wide: true },
            { key: "recorded", label: "登记时间", value: at(entry.recordedAt) },
            ...(entry.phoneOutcome ? [{ key: "phone", label: "回访结果", value: entry.phoneOutcome === "reached" ? "已接通" : "未接通" }] : []),
            ...(entry.attachments.length ? [{ key: "files", label: "原附件", value: entry.attachments.join("、"), wide: true }] : []),
            ...(entry.governanceReview?.sources ?? []).map(row => ({ key: [row.enterpriseId, row.dataset, row.id].join(":"),
              label: labels[row.dataset], value: row.id + " · " + (row.revision ?? row.sourceVersion ?? "未提供修订"), wide: true }))
          ]} />
        </RecordDisclosure> };
    })} />
  </ListSection>;
}
