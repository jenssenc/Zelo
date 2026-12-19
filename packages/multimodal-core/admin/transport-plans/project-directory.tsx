/** 企业项目目录复用公共列表及会话缓存；获权协调方可直接进入共同计划，不要求虚构销售合同。 */
import { useMultimodalListState } from "../transport-resources/shared";
import { useQuery } from "@tanstack/react-query";
import { FolderKanban, Handshake } from "lucide-react";
import { Button, DataTableText, useCoreRequest } from "@rental-os/platform-admin/core";
import { CardBadge, CardFacts, CardSection, ListFilterItem, Select, type ListCard } from "@rental-os/platform-admin/ui";
import { Button as NativeButton } from "@rental-os/platform-admin/native-ui";
import { EnterpriseProjectPage, type EnterpriseProjectSummary, type ProjectDirectoryQuery } from "../../src/orders/project-directory-contracts";
import { usePlansNavigation } from "./shared";
import { coordinationStatusLabels } from "./project-coordination";
import { CardDividerRow, CardMetaList, CardMetaRow, CardStack, columnRole, MultimodalList, RowAction, RowActions, shortAt, StatusPill, TabularText } from "../list-ui";

const states = { inquiring: "询报价中", partially_contracted: "部分合同成立", contracted: "合同已落实", reconfigured: "范围已调整" };
const relations = { lead: "主承运", coordinator: "获权协调", coordination_recipient: "协调受邀企业", seller: "本方合同" };
const stateTone = (s: EnterpriseProjectSummary["state"]): "success" | "warning" | "info" => (s === "contracted" ? "success" : s === "inquiring" || s === "partially_contracted" ? "warning" : "info");

export function ProjectDirectorySection({ enterpriseId }: { enterpriseId: string }) {
  const { request, queryKey } = useCoreRequest(), { navigate, can } = usePlansNavigation();
  const [filters, update] = useMultimodalListState([...queryKey, enterpriseId], "project-directory", {
    offset: 0, limit: 20, relation: "all" as ProjectDirectoryQuery["relation"], mode: "all" as "all" | NonNullable<ProjectDirectoryQuery["mode"]>,
  });
  const { offset, limit, relation, mode } = filters;
  const key = [...queryKey, "transport-project-directory", enterpriseId, relation, mode, offset, limit],
    query = useQuery({ meta: { liveRefresh: false }, queryKey: key, queryFn: async ({ signal }) => EnterpriseProjectPage.parse(await request(`/enterprises/${enterpriseId}/transport-projects`, {
      signal, params: { offset, limit, relation, ...(mode !== "all" ? { mode } : {}) } })) });
  const cardView: ListCard<EnterpriseProjectSummary> & { defaultView: "list" } = {
    defaultView: "list",
    title: value => value.number,
    subtitle: value => `${value.ownContractCount} 份本方合同`,
    status: value => <>
      <StatusPill tone={stateTone(value.state)}>{states[value.state]}</StatusPill>
      <CardBadge>{value.mode === "SINGLE_LEAD" ? "单主承运" : "分段直签"}</CardBadge>
    </>,
    body: value => (
      <CardStack>
        <CardMetaList>
          <CardMetaRow icon={FolderKanban}>{value.relations.map(r => relations[r]).join("、")}</CardMetaRow>
          {value.coordinationStatus && <CardMetaRow icon={Handshake} muted>{coordinationStatusLabels[value.coordinationStatus]} · 有效至 {shortAt(value.coordinationUntil)}</CardMetaRow>}
        </CardMetaList>
        <CardDividerRow label="更新时间" value={shortAt(value.updatedAt)} />
      </CardStack>
    ),
    details: value => (
      <CardSection title="参与项目信息">
        <CardFacts items={[
          { label: "项目编号", value: value.number },
          { label: "交易模式", value: value.mode === "SINGLE_LEAD" ? "单主承运" : "分段直签" },
          { label: "合同落实", value: states[value.state] },
          { label: "本企业关系", value: value.relations.map(r => relations[r]).join("、") },
          { label: "本方合同数", value: `${value.ownContractCount} 份` },
          { label: "更新时间", value: shortAt(value.updatedAt) },
        ]} />
      </CardSection>
    ),
    actions: (value, afterClose) => (
      <>
        {value.relations.some(r => r !== "coordination_recipient") && (
          <NativeButton variant="secondary" size="sm" onClick={() => afterClose(() => navigate("transport-project-plans", { enterpriseId, projectId: value.id }))}>项目计划</NativeButton>
        )}
        {value.coordinationStatus && (
          <NativeButton variant="secondary" size="sm" disabled={!can("orders:read")} onClick={() => afterClose(() => navigate("transport-project-coordination", { enterpriseId, projectId: value.id }))}>协调授权</NativeButton>
        )}
      </>
    ),
  };
  return <MultimodalList<EnterpriseProjectSummary> title="参与项目" query={query} queryKey={key} rowKey="id" caption="本企业参与项目" cardView={cardView}
    pagination={{ offset, limit, onChange: (offset, limit) => update({ ...filters, offset, limit }) }} controls={<>
      <ListFilterItem label="参与关系" active={relation !== "all"}><Select aria-label="参与关系" value={relation} options={[
        { value: "all", label: "全部参与" }, { value: "coordinated", label: "获权协调" }, { value: "coordination_requests", label: "协调授权" }, { value: "contract", label: "本方合同" }
      ]} onChange={relation => update({ ...filters, relation, offset: 0 })} /></ListFilterItem>
      <ListFilterItem label="交易模式" active={mode !== "all"}><Select aria-label="交易模式" value={mode} options={[
        { value: "all", label: "全部模式" }, { value: "SINGLE_LEAD", label: "单主承运" }, { value: "MULTI_DIRECT", label: "分段直签" }
      ]} onChange={mode => update({ ...filters, mode, offset: 0 })} /></ListFilterItem>
      {(relation !== "all" || mode !== "all") && <Button data-list-filter-reset="" onClick={() => update({ relation: "all", mode: "all", offset: 0, limit })}>清除筛选</Button>}
    </>} columns={[
      { title: "项目编号", key: "number", ...columnRole.code(168), render: (_, value) => <TabularText>{value.number}</TabularText> },
      { title: "交易模式", key: "mode", ...columnRole.compact(108), render: (_, value) => value.mode === "SINGLE_LEAD" ? "单主承运" : "分段直签" },
      { title: "合同落实", key: "state", ...columnRole.status(116), render: (_, value) => <StatusPill tone={stateTone(value.state)}>{states[value.state]}</StatusPill> },
      { title: "本企业关系", key: "relation", ...columnRole.primary(200), render: (_, value) => <DataTableText primary={value.relations.map(relation => relations[relation]).join("、")}
        secondary={value.coordinationStatus ? `${coordinationStatusLabels[value.coordinationStatus]} · 有效至 ${shortAt(value.coordinationUntil)}` : `${value.ownContractCount} 份本方合同`} /> },
      { title: "更新时间", key: "updatedAt", ...columnRole.dateTime(148), render: (_, value) => <TabularText>{shortAt(value.updatedAt)}</TabularText> },
      { title: "操作", ...columnRole.actions(172), render: (_, value) => <RowActions>
        {value.relations.some(relation => relation !== "coordination_recipient") && <RowAction onClick={() => navigate("transport-project-plans", { enterpriseId, projectId: value.id })}>项目计划</RowAction>}
        {value.coordinationStatus && <RowAction disabled={!can("orders:read")} onClick={() => navigate("transport-project-coordination", { enterpriseId, projectId: value.id })}>协调授权</RowAction>}
      </RowActions> },
    ]} />;
}
