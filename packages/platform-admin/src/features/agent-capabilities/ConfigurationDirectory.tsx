/** 已有配置按租户原记录分页；不依赖当前Core目录，撤下版本仍能进入查看和停用。 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import type { CoreAiConfigurationSummary } from "@rental-os/core-contracts/ai";
import { useAdminRuntime, useAdminSession } from "../../runtime";
import { useLocale } from "../../app/locale";
import { QueryState } from "../../shell";
import { Button, DataTableText, ListSection, Table } from "../../components/ui";
import { capabilityLocation, useAgentCapabilitiesApi } from "./client";
import styles from "./AgentCapabilities.module.css";

export function ConfigurationDirectory({ names }: { names: ReadonlyMap<string, string> }) {
  const api = useAgentCapabilitiesApi(), runtime = useAdminRuntime(), { tenant, user } = useAdminSession();
  const navigate = useNavigate(), { locale } = useLocale();
  const text = (zh: string, en: string) => locale === "en-US" ? en : zh;
  const [cursors, setCursors] = useState<string[]>([]), after = cursors.at(-1);
  const query = useQuery({ queryKey: ["agent-capability-configurations", runtime.currentSessionEpoch(), tenant?.tenantId, user?.id, after],
    queryFn: ({ signal }) => api.list(after, signal), meta: { liveRefresh: false }, refetchOnWindowFocus: false,
    refetchOnMount: "always" });
  const next = query.data?.nextCursor;
  return <QueryState loading={query.isPending} error={query.error} transitionKey={after ?? "first"} onRetry={() => query.refetch()}>
    <ListSection>
      <Table<CoreAiConfigurationSummary> rowKey={row => JSON.stringify([row.coreId, row.presetId, row.templateVersion])}
        dataSource={query.data?.configurations ?? []} pagination={false} onRefresh={() => query.refetch()} refreshing={query.isFetching}
        columns={[
          { title: text("业务应用", "Business application"), key: "core", render: (_, row) =>
            <DataTableText primary={names.get(row.coreId) ?? row.coreId} secondary={names.has(row.coreId) ? row.coreId : undefined} /> },
          { title: text("工作能力", "Capability"), dataIndex: "presetId" },
          { title: text("模板版本", "Template version"), dataIndex: "templateVersion" },
          { title: text("状态", "Status"), key: "state", render: (_, row) => row.enabled ? text("已启用", "Enabled") : text("已停用", "Disabled") },
          { title: text("修订", "Revision"), dataIndex: "revision" },
          { title: text("操作", "Actions"), key: "actions", render: (_, row) =>
            <Button type="link" onClick={() => navigate(capabilityLocation(row))}>{text("查看配置", "View configuration")}</Button> },
        ]} locale={{ emptyText: text("暂无已有配置，可从标准模板添加工作能力。", "No existing configurations. Add a capability from Standard templates.") }} />
      <div className={styles.actions}>
        <Button disabled={!cursors.length || query.isFetching} onClick={() => setCursors([])}>{text("返回首页", "First page")}</Button>
        <Button disabled={!cursors.length || query.isFetching} onClick={() => setCursors(value => value.slice(0, -1))}>{text("上一页", "Previous")}</Button>
        <span className={styles.note} aria-live="polite">{text(`第 ${cursors.length + 1} 页`, `Page ${cursors.length + 1}`)}</span>
        <Button disabled={!next || next === after || query.isFetching || query.isError} onClick={() => {
          if (next && next !== after && !query.isFetching && !query.isError) setCursors(value => value.at(-1) === next ? value : [...value, next]);
        }}>{text("下一页", "Next")}</Button>
      </div>
    </ListSection>
  </QueryState>;
}
