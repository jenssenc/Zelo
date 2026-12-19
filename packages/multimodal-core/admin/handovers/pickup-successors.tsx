/** 原保管企业只选择本方已确认后继待交范围；导航不取得他企采购资料或替代双签。 */
import { useQuery } from "@tanstack/react-query";
import { Alert, Button, CorePage, QueryState, Table, useCoreRequest } from "@rental-os/platform-admin/core";
import { Id } from "../../src/enterprise-contracts";
import { PickupHandoverSuccessors } from "../../src/handovers/contracts";
import { destination, unitLabels, useHandoverNavigation } from "./shared";
export function PickupHandoverSuccessorsPage() {
  const { params, can, navigate } = useHandoverNavigation(), { request, queryKey } = useCoreRequest(),
    enterpriseId = Id.parse(params.enterpriseId), sourceId = Id.parse(params.sourceId);
  const query = useQuery({ queryKey: [...queryKey, "pickup-handover-successors", enterpriseId, sourceId], meta: { liveRefresh: false },
    queryFn: async ({ signal }) => {
      const value = PickupHandoverSuccessors.parse(await request("/enterprises/" + enterpriseId + "/pickup-handover-successors/" + sourceId, { signal }));
      if (value.sourceCommissionId !== sourceId) throw new Error("后继待交范围与本方原保管依据不符"); return value;
    } });
  return <CorePage title="本方保管货物交出" summary="只列已接受运输的后继范围，实际货物仍由双方另行确认交接。" actions={[
    { id: "back", kind: "navigate", slot: "navigation", label: "交接与场站", to: destination("handovers-enterprise", { enterpriseId }) }
  ]}>
    <QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>
      {query.data?.rows.length ? <Table rowKey="commissionId" dataSource={query.data.rows} pagination={{ pageSize: 20 }} columns={[
        { title: "原接受委托", dataIndex: "commissionId" },
        { title: "接收企业", dataIndex: "receiverLegalName" },
        { title: "后继计划版本", dataIndex: "planVersion" },
        { title: "待交范围", key: "cargo", render: (_, row) => row.cargo.map(line => line.quantity + " " + unitLabels[line.unit]).join("、") },
        { title: "操作", key: "action", render: (_, row) => <Button disabled={query.isFetching || Boolean(query.error) || !can("handovers:manage")}
          onClick={() => navigate("handovers-prepare", { enterpriseId, kind: "pickup_handover", sourceId: row.commissionId })}>准备实际交出</Button> }
      ]} /> : <Alert type="info" title="尚无已落实的后继交出范围" description="须先有双方后继方案、原保管答复及新承运企业的明确接受。" />}
    </QueryState>
  </CorePage>;
}
