/** 确认费用前读取原账保存的计费输入、版本与价税；不取现行配置、不代算实际计量或业务金额。 */
import { Alert, Table } from "@rental-os/platform-admin/core";
import { DataTableMoney, RecordFacts } from "@rental-os/platform-admin/ui";
import type { Charge } from "../../src/settlements/contracts";
import { roundingLabels, treatmentLabels, unitLabels } from "../billing/shared";
import { at, directionLabels } from "./shared";

export function SettlementChargeBasis({ charge }: { charge: Charge }) {
  const line = charge.billing, snapshot = line.snapshot, input = line.measurements, pricing = charge.contractPricing;
  const revised = pricing?.kind === "fixed_total" ? pricing.revisedTotal : undefined;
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
      { key: "authority", label: "金额来源", value: revised ? "减量后双方确认的包干总价" : charge.amountAuthority === "verified_external" ? "已核准外部价税依据" : "原计费及优惠结果" },
      { key: "evidence", label: "原金额核定依据", value: charge.amountEvidence, wide: true },
      { key: "due", label: "原费用期限", value: charge.dueAt ? at(charge.dueAt) : "原费用未确定到期日" },
      ...(pricing ? [
        { key: "contract-pricing", label: "合同价格性质", value: pricing.kind === "fixed_total" ? "固定包干" : "按首接实测净重计量" },
        { key: "accepted-quote", label: "原成交报价", value: `v${pricing.quoteVersion} · 修订${pricing.quoteRevision}` },
        { key: "terms-evidence", label: "原合同计费约定", value: pricing.termsEvidence, wide: true }
      ] : []),
      ...(revised && pricing ? [
        { key: "original-fixed", label: "原成交含税总额", value: money(pricing.originalAmounts.gross) },
        { key: "revised-reference", label: "双方确认凭据", value: revised.reference },
        { key: "revised-parties", label: "销售方／购买方确认人", value: `${revised.sellerConfirmedBy}／${revised.buyerConfirmedBy}` },
        { key: "revised-time", label: "双方确认时间", value: at(revised.confirmedAt) },
        { key: "revised-quantity", label: "原减量实施", value: `合同第 ${revised.quantityChange.orderRevision} 版 · ${revised.quantityChange.operationId}`, wide: true }
      ] : []),
      ...(charge.noReceivable ? [
        { key: "no-receivable-time", label: "无应收核定时间", value: at(charge.updatedAt) },
        { key: "no-receivable-operation", label: "财务核定原操作", value: charge.noReceivable.operationId, wide: true },
        { key: "no-receivable-evidence", label: "财务复核说明", value: charge.noReceivable.evidence, wide: true }
      ] : []),
      ...(pricing?.kind === "measured" ? [
        { key: "estimate", label: pricing.benefits ? "原报价折后预估含税额" : "原报价预估含税额", value: money(pricing.originalAmounts.gross) },
        { key: "declared-tonnes", label: "原申报重量", value: `${pricing.declaredTonnes} 吨` },
        { key: "effective-tonnes", label: "有效合同重量", value: `${pricing.effectiveTonnes} 吨` },
        { key: "actual-tonnes", label: "首接实测净重", value: `${pricing.actualTonnes} 吨` }
      ] : []),
      ...(pricing?.kind === "measured" && pricing.benefits ? [
        { key: "cancelled-gross", label: "原减量折前额", value: money(pricing.benefits.cancelledGross) },
        { key: "returned-discount", label: "已返还优惠分摊", value: money(pricing.benefits.removedDiscountGross) },
        { key: "remaining-discount", label: "本笔实际抵扣", value: money(pricing.benefits.remainingDiscountGross) },
        { key: "benefit-returns", label: "原优惠返还记录", value: pricing.benefits.returns.length
          ? pricing.benefits.returns.map(value => `${value.id} · 修订${value.revision}`).join("；") : "无减量返还，沿原成交分摊", wide: true }
      ] : []),
      { key: "measurement-evidence", label: "原计费输入依据", value: input.evidence, wide: true },
      ...measurements,
      { key: "calculated-quantity", label: revised ? "原报价计费量" : "原规则计费量", value: line.status === "ready" ? `${line.quantity} ${unitLabels[line.unit]}` : "原核准依据未提供计算结果" },
      ...(snapshot ? [
        { key: "rule", label: "原规则版本", value: `${snapshot.rule.name} · v${snapshot.ruleVersion} · 发布修订${snapshot.publishedRevision}` },
        { key: "rounding", label: "原计量进位", value: `步长${snapshot.rule.quantityIncrement} · ${snapshot.rule.quantityScale}位小数 · ${roundingLabels[snapshot.rule.quantityRounding]}` },
        { key: "tax-source", label: "原税务版本", value: `${snapshot.tax.name} · v${snapshot.tax.version} · ${snapshot.tax.taxCategory}` },
        { key: "tax-rule", label: "原价税口径", value: `${snapshot.rule.priceBasis === "inclusive" ? "含税价" : "未税价"} · ${treatmentLabels[snapshot.tax.treatment]} · 税率小数 ${snapshot.tax.rate ?? "未提供"}` }
      ] : [{ key: "rule-missing", label: "原规则版本", value: "原费用未提供规则快照" }])
    ]} />
    {!measurements.length && <Alert type="info" title="原费用没有数量或期间输入" description="固定金额与核准外部金额沿各自原依据，不将缺少计量解释为零。" />}
    {charge.amountAuthority === "verified_external" && <Alert type="info" title="本费用以原核准价税为准" description="收费和税务配置只说明本企业映射口径；不按当前规则重新计算已核准金额。" />}
    {charge.retainedFixedTotals?.length ? <Table rowKey="operationId" pagination={charge.retainedFixedTotals.length > 10 ? { pageSize: 10 } : false}
      dataSource={charge.retainedFixedTotals} columns={[
        { title: "原减量合同版本", render: (_, item) => `第 ${item.revisedFixedTotal.quantityChange.orderRevision} 版` },
        { title: "双方确认维持的含税额", render: (_, item) => money(item.revisedFixedTotal.amounts.gross) },
        { title: "双方核价凭据", render: (_, item) => item.revisedFixedTotal.reference },
        { title: "财务核定时间", render: (_, item) => at(item.recordedAt) },
        { title: "原核定及说明", render: (_, item) => <RecordFacts items={[
          { key: "op", label: "原操作号", value: item.operationId }, { key: "evidence", label: "登记凭据及说明", value: `${item.revisedFixedTotal.evidence}；${item.evidence}` }
        ]} /> }
      ]} /> : null}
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
