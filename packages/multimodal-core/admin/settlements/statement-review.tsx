/** 提交、双方确认和异议办理只核对原账单快照；不重算费用，不代签或执行付款。 */
import { Table } from "@rental-os/platform-admin/core";
import { RecordFacts } from "@rental-os/platform-admin/ui";
import { StatementSchema, type Statement } from "../../src/settlements/contracts";
import { at, directionLabels } from "./shared";

export type StatementReviewAction = "submit-statement" | "confirm-statement" | "dispute-statement";
export const isStatementReviewAction = (value: string): value is StatementReviewAction =>
  value === "submit-statement" || value === "confirm-statement" || value === "dispute-statement";

export function statementActionSource(input: unknown, target: {
  tenantId: string; enterpriseId: string; statementId: string; action: StatementReviewAction;
}) {
  const statement = StatementSchema.parse(input);
  if (statement.tenantId !== target.tenantId || statement.enterpriseId !== target.enterpriseId || statement.id !== target.statementId
    || statement.state !== (target.action === "submit-statement" ? "draft" : "pending"))
    throw new Error("原账单已不适用于本次办理，请回原账单核对");
  return statement;
}

export function StatementActionReview({ value }: { value: Statement }) {
  const confirmation = (original: Statement["ownerConfirmation"]) => original
    ? `${original.name} · ${at(original.at)} · ${original.evidence}` : "尚未确认";
  return <>
    <RecordFacts items={[
      { key: "id", label: "原账单", value: `${value.id} · 修订 ${value.revision}`, wide: true },
      { key: "direction", label: "本企业对账方向", value: directionLabels[value.direction] },
      { key: "amount", label: "本账单归集金额", value: `${value.currency} ${value.amount}` },
      { key: "seller", label: "销售方", value: value.seller.legalName },
      { key: "buyer", label: "购买方", value: value.buyer.legalName },
      { key: "replaces", label: "替代原账单", value: value.replacesId ?? "首次编制", wide: true },
      { key: "owner", label: "已留存本方确认", value: confirmation(value.ownerConfirmation), wide: true },
      { key: "counterparty", label: "已留存对方确认", value: confirmation(value.counterpartyConfirmation), wide: true },
      { key: "evidence", label: "原账单依据", value: value.evidence, wide: true },
      ...(value.dispute ? [{ key: "dispute", label: "原异议", value: value.dispute, wide: true }] : [])
    ]} />
    <Table rowKey="chargeId" pagination={false} dataSource={value.lines} columns={[
      { title: "原费用编号", dataIndex: "chargeId" },
      { title: "本账单归集金额", key: "amount", render: (_, row) => `${value.currency} ${row.amount}` },
      { title: "原费用及版本", key: "source", render: (_, row) => {
        const source = value.chargeSnapshots.find(item => item.chargeId === row.chargeId);
        return source ? `${source.name} · 修订 ${source.revision} · ${at(source.sourceUpdatedAt)}` : "原账单未留存费用版本";
      } },
      { title: "原合同", key: "business", render: (_, row) => {
        const source = value.chargeSnapshots.find(item => item.chargeId === row.chargeId);
        return source ? `${source.business.kind === "transport" ? "运输" : "服务"} · ${source.business.id}` : "原账单未留存合同快照";
      } }
    ]} />
  </>;
}
