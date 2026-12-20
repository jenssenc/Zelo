/** 已有配置按租户原记录分页；不依赖当前Core目录，撤下版本仍能进入查看和停用。 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { BookOpen, FileCheck2, FileText, History, MessageSquareText, Plus, Sparkles } from "lucide-react";
import type { CoreAiConfigurationSummary } from "@rental-os/core-contracts/ai";
import { useAdminRuntime, useAdminSession } from "../../runtime";
import { useLocale } from "../../app/locale";
import { QueryState } from "../../shell";
import { Button, DataTableStatus, DataTableText, EmptyScene, ListSection, Table } from "../../components/ui";
import { capabilityLocation, useAgentCapabilitiesApi } from "./client";
import styles from "./AgentCapabilities.module.css";

function CapabilityIcon({ presetId, enabled }: { presetId: string; enabled: boolean }) {
  if (!enabled) {
    return <span className="uxd-symbol" data-tone="neutral" aria-hidden="true"><FileCheck2 size={16} /></span>;
  }
  const probe = presetId.toLowerCase();
  const [Icon, tone] = /meeting|minutes|chat|summary|纪要|对话/.test(probe) ? [MessageSquareText, "violet"] as const
    : /check|audit|verify|review|校对|核对/.test(probe) ? [FileCheck2, "success"] as const
      : /qa|knowledge|doc|问答|知识/.test(probe) ? [BookOpen, "jade"] as const
        : /brief|report|简报/.test(probe) ? [FileText, undefined] as const
          : [Sparkles, undefined] as const;
  return <span className="uxd-symbol" data-tone={tone} aria-hidden="true"><Icon size={16} /></span>;
}

export function ConfigurationDirectory({ names, onOpenTemplates }: {
  names: ReadonlyMap<string, string>;
  onOpenTemplates?: () => void;
}) {
  const api = useAgentCapabilitiesApi(), runtime = useAdminRuntime(), { tenant, user } = useAdminSession();
  const navigate = useNavigate(), { locale } = useLocale();
  const text = (zh: string, en: string) => locale === "en-US" ? en : zh;
  const [cursors, setCursors] = useState<string[]>([]), after = cursors.at(-1);
  const query = useQuery({ queryKey: ["agent-capability-configurations", runtime.currentSessionEpoch(), tenant?.tenantId, user?.id, after],
    queryFn: ({ signal }) => api.list(after, signal), meta: { liveRefresh: false }, refetchOnWindowFocus: false,
    refetchOnMount: "always" });
  const rows = query.data?.configurations ?? [];
  const next = query.data?.nextCursor;
  return <QueryState loading={query.isPending} error={query.error} transitionKey={after ?? "first"} onRetry={() => query.refetch()}>
    <ListSection
      title={<span className={styles.titleRow}>
        <span>{text("已有配置", "Existing configurations")}</span>
        <small>{text(`当前企业 · 本页 ${rows.length} 项`, `Current tenant · ${rows.length} on this page`)}</small>
      </span>}
      extra={onOpenTemplates ? <Button type="primary" icon={<Plus size={15} />} onClick={onOpenTemplates}>{text("从标准模板配置", "Configure from templates")}</Button> : undefined}
    >
      <Table<CoreAiConfigurationSummary> rowKey={row => JSON.stringify([row.coreId, row.presetId, row.templateVersion])}
        dataSource={rows} pagination={false} onRefresh={() => query.refetch()} refreshing={query.isFetching}
        columns={[
          {
            title: text("工作能力", "Capability"),
            key: "preset",
            render: (_, row) => <div className={styles.identity}>
              <CapabilityIcon presetId={row.presetId} enabled={row.enabled} />
              <DataTableText primary={row.presetId} />
            </div>
          },
          {
            title: text("业务应用", "Business application"),
            key: "core",
            render: (_, row) => <DataTableText primary={names.get(row.coreId) ?? row.coreId} secondary={names.has(row.coreId) ? row.coreId : undefined} />
          },
          { title: text("模板版本", "Template version"), dataIndex: "templateVersion", render: value => `v${value}` },
          {
            title: text("状态", "Status"),
            key: "state",
            render: (_, row) => <DataTableStatus variant="soft" tone={row.enabled ? "success" : "neutral"}>
              {row.enabled ? text("已启用", "Enabled") : text("已停用", "Disabled")}
            </DataTableStatus>
          },
          { title: text("修订", "Revision"), dataIndex: "revision" },
          {
            title: text("操作", "Actions"),
            key: "actions",
            render: (_, row) => <Button type="link" style={{ paddingInline: 0 }} onClick={() => navigate(capabilityLocation(row))}>{text("查看配置", "View configuration")}</Button>
          },
        ]}
        locale={{ emptyText: <EmptyScene compact scene="empty" title={text("暂无已有配置", "No existing configurations")}
          description={text("可从标准模板添加工作能力，并按角色与业务应用范围启用。", "Add a capability from Standard templates and scope it to authorized members.")}
          action={onOpenTemplates ? <Button type="primary" onClick={onOpenTemplates}>{text("浏览标准模板", "Browse standard templates")}</Button> : undefined} /> }}
      />
      <p className={styles.footerNote}><History size={14} aria-hidden="true" /><span>{text("旧版配置仍可查看和停用，更新模板不会自动改变原配置。", "Previous configurations remain viewable and stoppable; template updates do not automatically alter existing configurations.")}</span></p>
      {(cursors.length > 0 || Boolean(next)) && <div className={styles.actions} style={{ marginTop: 12 }}>
        <Button disabled={!cursors.length || query.isFetching} onClick={() => setCursors([])}>{text("返回首页", "First page")}</Button>
        <Button disabled={!cursors.length || query.isFetching} onClick={() => setCursors(value => value.slice(0, -1))}>{text("上一页", "Previous")}</Button>
        <span className={styles.note} aria-live="polite">{text(`第 ${cursors.length + 1} 页`, `Page ${cursors.length + 1}`)}</span>
        <Button disabled={!next || next === after || query.isFetching || query.isError} onClick={() => {
          if (next && next !== after && !query.isFetching && !query.isError) setCursors(value => value.at(-1) === next ? value : [...value, next]);
        }}>{text("下一页", "Next")}</Button>
      </div>}
    </ListSection>
  </QueryState>;
}
