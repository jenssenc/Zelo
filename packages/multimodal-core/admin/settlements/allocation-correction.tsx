/** 原款项里的正向核销及关联冲销／退款供人工核对；不计算可退额，不更改原资金或分配。 */
import { Alert, Table } from "@rental-os/platform-admin/core";
import { RecordFacts } from "@rental-os/platform-admin/ui";
import { MovementDetailSchema } from "../../src/settlements/contracts";

export function allocationCorrectionSource(input: unknown, scope: { tenantId: string; enterpriseId: string; movementId: string; allocationId: string }) {
  const detail = MovementDetailSchema.parse(input), { movement, allocations, refunds } = detail;
  const originals = allocations.filter(value => value.id === scope.allocationId), original = originals[0];
  if (movement.tenantId !== scope.tenantId || movement.enterpriseId !== scope.enterpriseId || movement.id !== scope.movementId
    || movement.state !== "confirmed" || originals.length !== 1 || !original || original.kind !== "allocate"
    || original.originalId !== null || original.refundId !== null
    || new Set(allocations.map(value => value.id)).size !== allocations.length || new Set(refunds.map(value => value.id)).size !== refunds.length
    || allocations.some(value => value.tenantId !== scope.tenantId || value.enterpriseId !== scope.enterpriseId || value.movementId !== movement.id)
    || refunds.some(value => value.tenantId !== scope.tenantId || value.enterpriseId !== scope.enterpriseId || value.movementId !== movement.id))
    throw new Error("请从当前已确认款项读取准确的原正向核销后办理错配更正");
  const reversals = allocations.filter(value => value.originalId === original.id);
  if (reversals.some(value => value.kind === "allocate" || value.chargeId !== original.chargeId))
    throw new Error("原反向核销与本次费用不一致，请返回原款项核对");
  const pending = refunds.filter(value => ["reserved", "unknown"].includes(value.state))
    .flatMap(value => value.allocations.filter(line => line.allocationId === original.id).map(line => ({
      id: value.id, amount: line.amount, state: value.state, evidence: value.evidence
    })));
  return { movement, original, reversals, pending, fingerprint: detail.funding.fingerprint, fields: { originalId: original.id } };
}

export function AllocationCorrectionReview({ source }: { source: ReturnType<typeof allocationCorrectionSource> }) {
  return <>
    <RecordFacts items={[
      { key: "movement", label: "原已核实款项", value: source.movement.id },
      { key: "bank", label: "原银行流水", value: source.movement.bankReference ?? "原记录未保存" },
      { key: "charge", label: "原核销费用", value: source.original.chargeId },
      { key: "amount", label: "原正向核销金额", value: `CNY ${source.original.amount}` },
      { key: "evidence", label: "原核销依据", value: source.original.evidence, wide: true }
    ]} />
    <Table rowKey="id" pagination={false} dataSource={source.reversals} columns={[
      { title: "已记录反向流水", dataIndex: "id" },
      { title: "类型", dataIndex: "kind", render: value => value === "refund" ? "实际退款反向" : "错配冲销" },
      { title: "金额", dataIndex: "amount", render: value => `CNY ${value}` }, { title: "原依据", dataIndex: "evidence" }
    ]} />
    {source.pending.length > 0 && <><Alert type="warning" title="该核销还有在途退款占额" description="已提交或结果未知的退款仍占原金额，不能借错配冲销释放。" />
      <Table rowKey="id" pagination={false} dataSource={source.pending} columns={[
        { title: "原退款申请", dataIndex: "id" }, { title: "本行占额", dataIndex: "amount", render: value => `CNY ${value}` },
        { title: "状态", dataIndex: "state", render: value => value === "unknown" ? "原结果待核" : "已提交占额" }
      ]} /></>}
    <Alert type="info" title="只纠正原费用分配，不办理退钱"
      description="填写本次错配金额和依据。保存由原资金服务核剩余分配及退款占额，追加反向流水；成功后可回原款项重新核销，银行收付款事实保持。" />
  </>;
}
