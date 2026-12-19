/** 原收入表单选择已核准阶段；读取和选入不确认收入，原服务继续核净额和履约。 */
import { useQuery } from "@tanstack/react-query";
import { Alert, QueryState, useCoreRequest, useCoreSession } from "@rental-os/platform-admin/core";
import { ActionButton, DataTableMoney, RecordFacts } from "@rental-os/platform-admin/ui";
import { SettlementId } from "../../src/settlements/contracts";
import { RevenueStageApprovalView, type RevenueStageApproval } from "../../src/settlements/revenue-stage-approvals/contracts";
import { at, settlementPath, useSettlementNavigation } from "./shared";

export const revenueStageApprovalPageId = "settlement-revenue-stage-approvals";
export function useRevenueStageApprovalView(enterpriseId: string, chargeId: unknown) {
  const { request, queryKey } = useCoreRequest(), session = useCoreSession(), { can } = useSettlementNavigation();
  const id = SettlementId.safeParse(chargeId), enterprise = SettlementId.safeParse(enterpriseId), tenantId = session.data?.tenantId;
  const readable = id.success && enterprise.success && Boolean(tenantId) && session.isCurrent("multimodal") && can("settlements:read");
  const query = useQuery({ queryKey: [...queryKey, "revenue-stage-approvals", enterpriseId, chargeId], enabled: readable, staleTime: 0,
    refetchOnMount: "always", meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
      if (!id.success || !enterprise.success) throw new Error("请先选择已确认的原费用");
      const value = RevenueStageApprovalView.parse(await request(settlementPath(enterpriseId, `charges/${id.data}/revenue-stage-approvals`), { signal }));
      if (value.tenantId !== tenantId || value.enterpriseId !== enterpriseId || value.chargeId !== id.data
        || value.approvals.some(row => row.value.tenantId !== tenantId || row.value.enterpriseId !== enterpriseId || row.value.chargeId !== id.data))
        throw new Error("阶段净额依据与本企业原费用不一致");
      return value;
    } });
  const current = readable && query.isSuccess && !query.isPlaceholderData && !query.isFetching && query.fetchStatus === "idle" ? query.data : undefined;
  return { query, current, readable };
}
export function RevenueStageApprovalPicker({ enterpriseId, chargeId, disabled, onSelect }: {
  enterpriseId: string; chargeId: unknown; disabled: boolean; onSelect(value: RevenueStageApproval): void;
}) {
  const { query, current, readable } = useRevenueStageApprovalView(enterpriseId, chargeId), session = useCoreSession(), { can, navigate } = useSettlementNavigation();
  if (!readable) return null;
  if (current && !current.choices.length && !current.approvals.length) return null;
  return <QueryState loading={query.isPending || query.isFetching} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>
    {current && <>
      {current.approvals.filter(row => !row.superseded).map(row => <div key={row.value.id}>
        <RecordFacts items={[
          { key: "reference", label: "阶段核准单", value: row.value.decisionReference },
          { key: "at", label: "阶段实际确认时间", value: at(row.value.source.completedAt) },
          { key: "amount", label: "核准累计净额", value: <DataTableMoney formatted={`CNY ${row.value.maximumRecognizableNet}`} /> },
          { key: "available", label: "当前可确认净额", value: row.value.withdrawn ? "该阶段核准已撤回" : row.availableNet === null ? "尚待核实" : <DataTableMoney formatted={`CNY ${row.availableNet}`} /> },
          { key: "evidence", label: "财务核准凭据", value: row.value.evidence, wide: true }
        ]} />
        <ActionButton label="选入已核准阶段" intent="review" disabled={disabled || !row.usable || row.availableNet === null || row.availableNet === "0.00"}
          onAction={async () => {
            if (disabled || !row.usable || !session.isCurrent("multimodal") || !can("settlements:revenue") || query.isFetching || query.fetchStatus !== "idle")
              throw new Error("请重新核对当前阶段收入依据");
            onSelect(row.value);
          }} />
      </div>)}
      {current.reasons.length > 0 && <Alert type="info" title="阶段收入依据待核实" description={current.reasons.join("；")} />}
      <ActionButton label="核准阶段净额" intent="review" variant="secondary" disabled={disabled || !can("settlements:revenue")}
        onAction={async () => {
          if (disabled || !session.isCurrent("multimodal") || !can("settlements:read") || !can("settlements:revenue")) throw new Error("当前阶段净额不可办理");
          navigate(revenueStageApprovalPageId, { enterpriseId: current.enterpriseId, chargeId: current.chargeId });
        }} />
    </>}
  </QueryState>;
}
