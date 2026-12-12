/** 只呈现原合同快照、双磅结果与原冻结处置；容差通过不等于已认损、签收或资金结清。 */
import { Alert, ListSection, Table } from "@rental-os/platform-admin/core";
import type { HandoverWeighingComparison, HandoverWeighingPreview } from "../../../src/handovers/weighing/contracts";

const assessments = { within_contract_tolerance: "合同容差内", exceeds_contract_tolerance: "超合同容差", needs_reconciliation: "原计量或容差待核" };
const dispositions = { none: "无新增差额冻结", original_shortage_hold: "短少量留原保管并冻结", requires_destination_review: "实收量须按原待复核隔离", not_evaluated: "尚未形成接收核对" };
type Row = Pick<HandoverWeighingComparison, "positionId" | "lineId" | "comparison" | "disposition">;
export function WeighingComparisonFacts({ rows }: { rows: readonly Row[] }) {
  return <Table dataSource={[...rows]} rowKey="positionId" pagination={false} columns={[
    { title: "原货物位置", dataIndex: "positionId" }, { title: "原发净重（kg）", render: (_, row) => row.comparison.originNetKg ?? "未齐" },
    { title: "复磅净重（kg）", render: (_, row) => row.comparison.arrivalNetKg ?? "未齐" }, { title: "净重差（kg）", render: (_, row) => row.comparison.netDifferenceKg ?? "待核" },
    { title: "途耗（‰）", render: (_, row) => row.comparison.lossRatePermille === null ? "待核" : `${row.comparison.lossRatePermille}${row.comparison.lossRateDisplayRounded ? "（显示舍入）" : ""}` },
    { title: "原合同容差", render: (_, row) => row.comparison.tolerance.status === "known" ? `${row.comparison.tolerance.tolerance.maximumDifference}‰ · 报价版本${row.comparison.tolerance.quoteVersion}` : "缺原合同条款" },
    { title: "核对", render: (_, row) => assessments[row.comparison.assessment] }, { title: "原数量处置", render: (_, row) => dispositions[row.disposition] }
  ]} />;
}
export function RecordedWeighingFacts({ rows }: { rows: readonly HandoverWeighingComparison[] }) {
  if (!rows.length) return null;
  return <ListSection title="原双磅与合同容差"><WeighingComparisonFacts rows={rows} />
    {rows.map(row => <p key={row.positionId}>原位置 {row.positionId}：原发 {row.origin.measurement.externalReference}／{row.origin.measurement.measuredAt}，原文件 {row.origin.receiptFileId}；
      复磅 {row.arrival.measurement.externalReference}／{row.arrival.measurement.measuredAt}，原文件 {row.arrival.receiptFileId}。</p>)}
    <Alert type="info" title="双磅保留原数量责任" description="合同容差内也不自动删去短少或认定合理损失。原交接冻结、真实后续处置与财务分别办理；历史摘要不证明原文件当前可下载。" />
  </ListSection>;
}
export function PreviewWeighingFacts({ value }: { value: HandoverWeighingPreview }) {
  const rows = value.rows.filter((row): row is typeof row & { comparison: Row["comparison"] } => row.comparison !== null);
  return <><WeighingComparisonFacts rows={rows} />{value.rows.map(row => <p key={row.positionId}>原位置 {row.positionId}：原发文件 {row.originDocument.status === "available" ? "当前关系与摘要可核" : row.originDocument.evidence}；
    复磅文件 {row.arrivalDocument.status === "available" ? "当前关系与摘要可核" : row.arrivalDocument.evidence}。</p>)}
    <Alert type="info" title="本次仅预览" description="已读取文件摘要不代表用户已查看原件，预览不提交实收、认损、解除冻结或完成签收。确认时服务重新核对原版本、文件及数量。" /></>;
}
