/** 原C05卡片与人工决定，复用公共ProposalPreview/ConfirmAction；只查原批准和领域收据。 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ProposalPreview } from "@rental-os/rental-legacy-ai-admin/source/ai-native/ProposalPreview";
import { Alert, QueryState, Select, useCorePageHost } from "@rental-os/platform-admin/core";
import { ConfirmAction, ListSection, RecordFacts } from "@rental-os/platform-admin/ui";
import type { Selection } from "../../ai/operator/contracts";
import { OperatorDecisionReceipt, OperatorProposalPage, OperatorProposalReference, OperatorProposalReview } from "../../ai/operator/proposal-contracts";
import type { OperatorTaskView } from "../../ai/operator/wire";
import { useAssistantApi } from "./api";
import type { useAssistantOriginal } from "./original";

export function AssistantProposals({ selection, view, original, refresh, onChanged }: { selection: Selection; view: OperatorTaskView;
  original: ReturnType<typeof useAssistantOriginal>; refresh: number; onChanged(): void }) {
  const api = useAssistantApi(), host = useCorePageHost(), [chosen, setChosen] = useState<string>(), [failed, setFailed] = useState(false);
  const taskId = view.snapshot.taskId, key = [...api.queryKey, "operator-proposals", selection, taskId, view.snapshot.revision, refresh];
  const list = useQuery({ queryKey: key, queryFn: ({ signal }) => api.call("proposals", { selection, taskId }, OperatorProposalPage, signal), retry: false });
  const rows = list.error || list.isFetching ? [] : list.data?.rows ?? [];
  const hinted = host.params?.proposalId && host.params?.proposalRevision ? `${host.params.proposalId}:${host.params.proposalRevision}` : undefined;
  const historical = OperatorProposalReference.safeParse({ selection, taskId, proposalId: host.params?.proposalId, proposalRevision: Number(host.params?.proposalRevision) });
  // 历史原版本不必仍在最新待办页；读口会按原Task/Proposal/当前来源复权，绝不自动改为新版本批准。
  const selected = rows.find(row => `${row.proposalId}:${row.proposalRevision}` === (chosen ?? hinted)) ?? (!chosen && historical.success ? historical.data : rows[0]);
  const review = useQuery({ queryKey: [...key, "review", selected?.proposalId, selected?.proposalRevision], enabled: Boolean(selected),
    queryFn: ({ signal }) => api.call("proposal", selected, OperatorProposalReview, signal), retry: false });
  const receipt = useQuery({ queryKey: [...key, "receipt", selected?.proposalId, selected?.proposalRevision], enabled: Boolean(selected),
    queryFn: ({ signal }) => api.call("decisionReceipt", selected, OperatorDecisionReceipt, signal), retry: false });
  const card = selected && !review.error && !review.isFetching ? review.data : undefined;
  const observed = selected && !receipt.error && !receipt.isFetching ? receipt.data : undefined;
  const disabled = !card?.canDecide || !observed || observed.status === "recorded" || Boolean(original.locator) || original.busy || !original.ready;
  async function decide(decision: "approved" | "rejected") {
    if (!selected || !card || disabled) throw new Error("请先读取当前原提案及结果");
    const query = { ...selected, reviewedPayloadHash: card.payloadHash, reviewedSourceHash: card.reviewHash, decision };
    setFailed(false);
    try {
      const result = await original.run({ kind: "decision", query }, () => api.call("decideProposal", query, OperatorDecisionReceipt));
      if (result.status !== "recorded" || result.payloadHash !== query.reviewedPayloadHash || result.decision !== decision)
        throw new Error("原决定尚待核对");
      original.settled(); onChanged();
    } catch (error) { setFailed(true); throw error; }
  }
  return <ListSection title="原批准与业务结果">
    <QueryState loading={list.isPending} error={list.error} onRetry={() => list.refetch({ throwOnError: true })}>
      {list.data?.state === "not_connected" && <Alert type="info" title="原C05与业务预览参加者尚未接入" />}
      {list.data?.state === "available" && <>
        {rows.length > 0 && <Select aria-label="选择原提案" value={selected ? `${selected.proposalId}:${selected.proposalRevision}` : undefined}
          onChange={value => { setChosen(value); setFailed(false); }} options={rows.map(row => ({ value: `${row.proposalId}:${row.proposalRevision}`, label: `${row.proposalId} / 版本 ${row.proposalRevision}` }))} />}
        {!list.isFetching && !selected && <Alert type="info" title={hinted ? "该原提案版本不在当前可办理列表，请核对原Task" : "尚无待核对的原提案"} />}
        {selected && <>
          <QueryState loading={review.isPending} error={review.error} onRetry={() => review.refetch({ throwOnError: true })}>
            {card && <><ProposalPreview proposal={{ ...card.card, expiresAt: card.expiresAt, risk: "R2 · 原人工批准" }} nowIso={card.observedAt} stale={!card.canDecide} />
              <Alert type="info" title={card.card.meaning} />
              <RecordFacts items={[{ key: "operation", label: "原业务操作", value: card.operationId }, { key: "tool", label: "原动作", value: card.toolCode }]} /></>}
          </QueryState>
          <QueryState loading={receipt.isPending} error={receipt.error} onRetry={() => receipt.refetch({ throwOnError: true })}>
            {observed && <RecordFacts items={[
              { key: "approval", label: "原人工决定", value: observed.status === "unknown" ? "未观察到原批准，不据此判断未执行" : observed.decision === "approved" ? "原批准已记录" : "原拒绝已记录" },
              { key: "business", label: "原业务结果", value: observed.business.status === "recorded" ? `${observed.business.receiptReference} · ${observed.business.state}` : "原结果待核对；批准不等于业务完成" }
            ]} />}
          </QueryState>
          {failed && <Alert type="warning" title="决定结果尚待核对" description="定位已保留，使用页面“核对原操作”读取同一原批准；不会自动重发。" />}
          <ConfirmAction label="批准原提案" prompt="按已展示的版本、内容及有限受众记录批准？业务仍由原Runner和领域服务办理。"
            doneLabel="原批准已记录" disabled={disabled} onConfirm={() => decide("approved")} />
          <ConfirmAction label="拒绝原提案" prompt="确认拒绝此版本的原提案？" doneLabel="原拒绝已记录" disabled={disabled} onConfirm={() => decide("rejected")} />
        </>}
      </>}
    </QueryState>
  </ListSection>;
}
