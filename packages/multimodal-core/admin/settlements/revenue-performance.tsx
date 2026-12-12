/** 原财务表单选择已核履约节点；金额来自 Core，选入不确认收入，也不改写原费用。 */
import { useQuery } from "@tanstack/react-query";
import type { CoreAdminContribution } from "@rental-os/core-contracts";
import type { ComponentType } from "react";
import { Alert, QueryState, useCoreRequest, useCoreSession } from "@rental-os/platform-admin/core";
import { ActionButton, DataTableMoney, RecordFacts } from "@rental-os/platform-admin/ui";
import { RevenuePerformanceParams, RevenuePerformancePreview, type RevenuePerformanceOption } from "../../src/settlements/revenue-performance/contracts";
import { at, settlementPath, useSettlementNavigation } from "./shared";
import { useRevenueStageApprovalView } from "./revenue-stage-picker";

const sourceLabels = { service_delivery: "客户服务验收", transport_delivery: "原实际签收", project_handover: "跨合同实际交接", commission_handover: "受托段实际交接" } as const;
export function RevenuePerformancePicker({ enterpriseId, chargeId, disabled, onSelect }: {
  enterpriseId: string; chargeId: unknown; disabled: boolean; onSelect(value: RevenuePerformanceOption): void;
}) {
  const { request, queryKey } = useCoreRequest(), session = useCoreSession(), { can } = useSettlementNavigation();
  const params = RevenuePerformanceParams.safeParse({ enterpriseId, chargeId });
  const readable = params.success && session.isCurrent("multimodal") && can("settlements:read");
  const { current: stages } = useRevenueStageApprovalView(enterpriseId, chargeId);
  const query = useQuery({ queryKey: [...queryKey, "revenue-performance", enterpriseId, chargeId], enabled: readable, staleTime: 0,
    queryFn: async ({ signal }) => {
      if (!params.success) throw new Error("请先选择原已确认服务费用");
      const value = RevenuePerformancePreview.parse(await request(settlementPath(enterpriseId,
        `charges/${encodeURIComponent(params.data.chargeId)}/revenue-performance`), { signal }));
      if (value.enterpriseId !== params.data.enterpriseId || value.chargeId !== params.data.chargeId)
        throw new Error("履约结果不属于本次原费用");
      return value;
    } });
  const value = readable && query.isSuccess && !query.isFetching && !query.isPlaceholderData && query.fetchStatus === "idle" ? query.data : undefined;
  if (!readable) return <Alert type="info" title="先选择原销售费用，再核对实际履约节点" />;
  if (query.fetchStatus === "paused" && !query.error) return <Alert type="info" title="履约读取已暂停，恢复连接后重新核对" />;
  return <QueryState loading={query.isPending || query.isFetching} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>
    {value && <>
      {value.status !== "ready" && <Alert type="info" title="该费用的收入依据尚待核实" description={value.reasons.join("；")} />}
      {value.options.map(option => {
        const stage = stages?.chargeRevision === value.chargeRevision ? stages : undefined;
        const alreadyApproved = stage?.approvals.some(row => !row.superseded && row.value.performanceId === option.basis.source.id);
        if (alreadyApproved) return <Alert key={option.basis.source.id} type="info" title="该履约节点已有阶段核准，请按原核准办理" />;
        const total = value.availableNet, unassigned = stage?.availableForApprovalNet;
        const available = total == null || unassigned == null ? null
          : BigInt(total.replace(".", "")) < BigInt(unassigned.replace(".", "")) ? total : unassigned;
        return <div key={`${option.basis.source.kind}:${option.basis.source.id}`}>
        <RecordFacts items={[
          { key: "kind", label: "原履约依据", value: sourceLabels[option.basis.source.kind] },
          { key: "at", label: "实际完成时间", value: at(option.basis.source.completedAt) },
          { key: "cap", label: "原服务依据累计净额上限", value: <DataTableMoney formatted={`CNY ${option.basis.maximumRecognizableNet}`} /> },
          { key: "remaining", label: "扣除其他阶段核准后可新增净额", value: available === null ? "尚待核实" : <DataTableMoney formatted={`CNY ${available}`} /> },
          { key: "evidence", label: "原确认依据", value: option.evidence, wide: true }
        ]} />
        <ActionButton label="选入该履约节点" intent="review" disabled={disabled || available === null || available === "0.00"}
          onAction={async () => { if (disabled || !session.isCurrent("multimodal") || !can("settlements:read") || !can("settlements:revenue")
            || available === null || available === "0.00" || query.isFetching || query.fetchStatus !== "idle") return; onSelect(option); }} />
        </div>;
      })}
      {value.status === "ready" && <Alert type="info" title="选入节点后，由财务核实本次金额和确认日期" description="累计确认与冲减继续取原财务账；选入或读取不确认收入，也不确认收款或开票。" />}
    </>}
  </QueryState>;
}
export function createPages(): CoreAdminContribution<ComponentType>["pages"] { return []; }
