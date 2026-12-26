/** 核对当前原计划和补跑边界。生成、领取和送达分别沿原作业及收件记录认定。 */
import { useQuery } from "@tanstack/react-query";
import { QueryState, useCoreRequest } from "@rental-os/platform-admin/core";
import { ListSection, RecordFacts } from "@rental-os/platform-admin/ui";
import { ReportScheduleCheck, type ReportSubscription } from "../../../src/communications/publishing/contracts";
import { at } from "./shared";

const scheduleStatus: Record<ReportScheduleCheck["status"], string> = {
  draft: "草稿待确认",
  paused: "本人订阅已暂停",
  permission_required: "当前缺少报告生成或订阅管理权限",
  not_connected: "周期作业或报告服务尚未接入",
  rule_unverified: "原周期规则与确认版本尚未核实",
  rule_disabled: "原周期规则已停用",
  tenant_paused: "租户已暂停自动化作业",
  no_next_time: "原规则未返回下次计划时间",
  scheduled: "已核对当前计划"
};

export function ReportScheduleStatus({ subscription }: { subscription: Pick<ReportSubscription, "id" | "revision" | "state"> }) {
  const { queryKey, request } = useCoreRequest();
  const { id, revision, state } = subscription;
  const check = useQuery({ queryKey: [...queryKey, "report-schedule-check", id, revision], gcTime: 0,
    refetchOnMount: "always", meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
      const result = ReportScheduleCheck.parse(await request(`/report-subscription-controls/${id}/schedule`, { params: { currentRevision: revision }, signal }));
      const expectedState = result.status === "draft" || result.status === "paused" ? result.status : "active";
      if (result.id !== id || result.currentRevision !== revision || state !== expectedState)
        throw new Error("计划与当前订阅版本不符，请刷新订阅");
      return result;
    } });
  const data = check.isSuccess && !check.isFetching && !check.isPlaceholderData ? check.data : undefined;
  return <ListSection title="当前生成条件">
    <QueryState loading={!data && !check.error} error={check.error} onRetry={() => check.refetch({ throwOnError: true })}>
      {data && <RecordFacts items={[
        { key: "check", label: "计划状态", value: scheduleStatus[data.status] },
        { key: "checked", label: "核对时间", value: at(data.checkedAt) },
        ...(data.status === "scheduled" ? [{ key: "next", label: "下次计划（上海时间）", value: at(data.nextScheduledFor) }] : [])
      ]} />}
    </QueryState>
  </ListSection>;
}

export function ReportSubscriptionPlan({ period, job }: { period: ReportSubscription["criteria"]["period"]; job?: ReportSubscription["job"] }) {
  const time = period === "daily" ? "每日 08:00" : period === "weekly" ? "每周一 08:00" : "每月 1 日 08:00";
  return <RecordFacts items={[
    { key: "time", label: "计划时间", value: `${time} · Asia/Shanghai` },
    { key: "period", label: "报告期间", value: "上一完整期间，以原计划时间作为数据截止" },
    { key: "catch-up", label: "漏期处理", value: "原作业只补 168 小时内最近一次，不自动补齐所有漏期。" },
    { key: "activation", label: "生效条件", value: "草稿不生成或投递；须另行确认，确认及运行须有原周期作业和当前本人及企业报告授权。" },
    ...(job ? [{ key: "original-plan", label: "原周期计划", value: `${job.ruleId} · 发布版本 ${job.revision}` }] : [])
  ]} />;
}
