/** 确认费用前读取原账保存的计费输入、版本与价税；不取现行配置、不代算实际计量或业务金额。 */
import { Alert, Table } from "@rental-os/platform-admin/core";
import { DataTableMoney, RecordFacts } from "@rental-os/platform-admin/ui";
import type { Charge } from "../../src/settlements/contracts";
import { roundingLabels, treatmentLabels, unitLabels } from "../billing/shared";
import { at, directionLabels } from "./shared";

export function SettlementChargeBasis({ charge }: { charge: Charge }) {
  const line = charge.billing, snapshot = line.snapshot, input = line.measurements, pricing = charge.contractPricing;
  const measurements = [
    { key: "quantity", label: "原输入件／箱／车／趟数", value: input.quantity },
    { key: "tonnes", label: "原输入重量（吨）", value: input.weightTonnes },
    { key: "kg", label: "原输入重量（千克）", value: input.actualWeightKg },
    { key: "volume", label: "原输入体积（立方米）", value: input.volumeCubicMetres },
    { key: "distance", label: "原输入里程（千米）", value: input.distanceKm },
    { key: "start", label: "原仓储起算", value: input.storageStart ? at(input.storageStart) : null },
    { key: "end", label: "原仓储截止", value: input.storageEnd ? at(input.storageEnd) : null }
  ].filter(item => item.value !== null);
  const money = (value: string) => <DataTableMoney formatted={`CNY ${value}`} />;
  return <>
    <RecordFacts items={[
      { key: "charge", label: "原收费项／科目", value: `${charge.chargeName} · ${charge.accountCode}` },
      { key: "relation", label: directionLabels[charge.direction], value: `${charge.seller.legalName} → ${charge.buyer.legalName}` },
      { key: "source", label: "原交易费用行", value: `${charge.source.kind} · ${charge.source.id} · ${charge.source.lineId}`, wide: true },
      { key: "net", label: "原费用未税额", value: money(charge.amounts.net) },
      { key: "tax", label: "原费用税额", value: money(charge.amounts.tax) },
      { key: "gross", label: "原费用含税额", value: money(charge.amounts.gross) },
      { key: "authority", label: "金额来源", value: charge.amountAuthority === "verified_external" ? "已核准外部价税依据" : "原计费及优惠结果" },
      { key: "evidence", label: "原金额核定依据", value: charge.amountEvidence, wide: true },
      { key: "due", label: "原结算期限", value: at(charge.dueAt) },
      ...(pricing ? [
        { key: "contract-pricing", label: "合同价格性质", value: pricing.kind === "fixed_total" ? "固定包干" : "按首接实测净重计量" },
        { key: "accepted-quote", label: "原成交报价", value: `v${pricing.quoteVersion} · 修订${pricing.quoteRevision}` },
        { key: "terms-evidence", label: "原合同计费约定", value: pricing.termsEvidence, wide: true }
      ] : []),
      ...(pricing?.kind === "measured" ? [
        { key: "estimate", label: "原报价预估含税额", value: money(pricing.originalAmounts.gross) },
        { key: "declared-tonnes", label: "原申报重量", value: `${pricing.declaredTonnes} 吨` },
        { key: "effective-tonnes", label: "有效合同重量", value: `${pricing.effectiveTonnes} 吨` },
        { key: "actual-tonnes", label: "首接实测净重", value: `${pricing.actualTonnes} 吨` }
      ] : []),
      { key: "measurement-evidence", label: "原计费输入依据", value: input.evidence, wide: true },
      ...measurements,
      { key: "calculated-quantity", label: "原规则计费量", value: line.status === "ready" ? `${line.quantity} ${unitLabels[line.unit]}` : "原核准依据未提供计算结果" },
      ...(snapshot ? [
        { key: "rule", label: "原规则版本", value: `${snapshot.rule.name} · v${snapshot.ruleVersion} · 发布修订${snapshot.publishedRevision}` },
        { key: "rounding", label: "原计量进位", value: `步长${snapshot.rule.quantityIncrement} · ${snapshot.rule.quantityScale}位小数 · ${roundingLabels[snapshot.rule.quantityRounding]}` },
        { key: "tax-source", label: "原税务版本", value: `${snapshot.tax.name} · v${snapshot.tax.version} · ${snapshot.tax.taxCategory}` },
        { key: "tax-rule", label: "原价税口径", value: `${snapshot.rule.priceBasis === "inclusive" ? "含税价" : "未税价"} · ${treatmentLabels[snapshot.tax.treatment]} · 税率小数 ${snapshot.tax.rate ?? "未提供"}` }
      ] : [{ key: "rule-missing", label: "原规则版本", value: "原费用未提供规则快照" }])
    ]} />
    {!measurements.length && <Alert type="info" title="原费用没有数量或期间输入" description="固定金额与核准外部金额沿各自原依据，不将缺少计量解释为零。" />}
    {charge.amountAuthority === "verified_external" && <Alert type="info" title="本费用以原核准价税为准" description="收费和税务配置只说明本企业映射口径；不按当前规则重新计算已核准金额。" />}
    {pricing?.kind === "measured" && <Table rowKey="movementId" pagination={pricing.receipts.length > 10 ? { pageSize: 10 } : false}
      dataSource={pricing.receipts} columns={[
        { title: "原计量凭据", dataIndex: "reference" },
        { title: "实际计量时间", render: (_, receipt) => at(receipt.measuredAt) },
        { title: "原首接净重", render: (_, receipt) => `${receipt.net} ${receipt.unit === "kg" ? "千克" : "吨"}` }
      ]} />}
    {line.status === "ready" && charge.amountAuthority === "core_calculation" && <Table rowKey={(_, index) => String(index)} pagination={false} dataSource={line.steps} columns={[
      { title: "原计算步骤", dataIndex: "label" }, { title: "原计算数量", dataIndex: "quantity" }, { title: "原单价／金额", dataIndex: "unitPrice" }
    ]} />}
  </>;
}
