/** 从原费用读取准确收入及已有冲减供核对；不改费用、到账或票据，不自动填写冲减金额。 */
import { Alert, Table } from "@rental-os/platform-admin/core";
import { RecordFacts } from "@rental-os/platform-admin/ui";
import { ChargeDetailSchema } from "../../src/settlements/contracts";
import { at } from "./shared";

export function revenueReversalSource(input: unknown, scope: { tenantId: string; enterpriseId: string; chargeId: string; revenueId: string }) {
  const detail = ChargeDetailSchema.parse(input), { charge, revenues } = detail;
  const found = revenues.filter(value => value.id === scope.revenueId), original = found[0];
  if (charge.id !== scope.chargeId || charge.tenantId !== scope.tenantId || charge.enterpriseId !== scope.enterpriseId
    || charge.state !== "confirmed" || charge.direction !== "receivable" || found.length !== 1 || !original
    || original.kind !== "recognize" || original.originalId !== null || new Set(revenues.map(value => value.id)).size !== revenues.length
    || revenues.some(value => value.tenantId !== scope.tenantId || value.enterpriseId !== scope.enterpriseId || value.chargeId !== charge.id))
    throw new Error("请从当前已确认销售费用读取准确的原收入确认");
  const reversals = revenues.filter(value => value.originalId === original.id);
  if (reversals.some(value => value.kind !== "reverse" || value.performanceId !== original.performanceId))
    throw new Error("原收入冲减与本次履约节点不一致，请返回原费用核对");
  const versions = [...revenues].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  return { charge, original, reversals, fingerprint: JSON.stringify([charge, versions]), fields: { originalId: original.id } };
}

export function RevenueReversalReview({ source }: { source: ReturnType<typeof revenueReversalSource> }) {
  const basis = source.original.performanceBasis;
  return <>
    <RecordFacts items={[
      { key: "charge", label: "原销售费用", value: source.charge.chargeName },
      { key: "parties", label: "原交易双方", value: `${source.charge.seller.legalName} → ${source.charge.buyer.legalName}` },
      { key: "revenue", label: "原收入确认", value: source.original.id },
      { key: "amount", label: "原确认净额", value: `CNY ${source.original.amountNet}` },
      { key: "at", label: "原确认日期", value: at(source.original.recognizedAt) },
      { key: "regions", label: "原地区净额", value: source.original.regions?.map(line => line.region + " " + line.amountNet + " 元").join("、") ?? "未归属", wide: true },
      { key: "performance", label: "原履约节点", value: source.original.performanceId },
      { key: "fulfilled", label: "原履约完成依据", value: basis
        ? `${at(basis.source.completedAt)} · 节点修订 ${basis.source.revision} · ${basis.contract.kind === "commission" ? "原接受委托" : "原成交报价"} ${basis.contract.id}`
        : "原收入未留存结构化履约快照", wide: true },
      { key: "evidence", label: "原确认依据", value: source.original.evidence, wide: true }
    ]} />
    <Table rowKey="id" pagination={false} dataSource={source.reversals} columns={[
      { title: "已记录冲减", dataIndex: "id" }, { title: "净额", dataIndex: "amountNet", render: value => `CNY ${value}` },
      { title: "各地冲减净额", key: "regions", render: (_, row) => row.regions?.map(line => line.region + " " + line.amountNet + " 元").join("、") ?? "未归属" },
      { title: "冲减日期", dataIndex: "recognizedAt", render: at }, { title: "原依据", dataIndex: "evidence" }
    ]} />
    <Alert type="info" title="填写本次有依据的收入冲减" description="保存追加原收入的反向记录；实际应收调整、退款及红冲仍分别办理。原服务核累计冲减上限，不改变已经保存的历史收入。" />
  </>;
}
