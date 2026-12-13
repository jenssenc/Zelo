/** 保存前呈现Core原结单事实；不从银行余额推可退额，不在浏览器判财务结清或重算金额。 */
import type { Closeout, CloseoutContractFees } from "../../src/settlements/contracts";
import { Alert, Table } from "@rental-os/platform-admin/core";
import { DataTableMoney, FormSection, RecordFacts } from "@rental-os/platform-admin/ui";
import { columnRole, RowAction, ShortCode } from "../list-ui";
import { SettlementStatus, useSettlementNavigation } from "./shared";

const contractFeeStates = { not_posted: "未入账", draft: "费用待确认", confirmed: "费用已确认", void: "原费用已作废",
  no_receivable: "已核定无应收", reference_only: "仅供参考", review: "原依据待核" };
export function CloseoutContractFeeReview({ value, disabled }: { value: CloseoutContractFees; disabled?: boolean }) {
  const { can, navigate } = useSettlementNavigation(), { enterpriseId } = value;
  return <FormSection title="原合同收费核对">
    {!value.salesRead && <Alert type="warning" title="原销售接受报价待核" />}
    {value.procurementRead === "unavailable" && <Alert type="warning" title="采购委托范围或历史未齐" />}
    <Table rowKey={row => JSON.stringify([row.source.kind, row.source.id, row.source.lineId])} pagination={{ pageSize: 10 }} dataSource={value.rows} columns={[
      { title: "原收费行", key: "fee", ...columnRole.primary(210), render: (_, row) => <>{row.name} · <ShortCode value={row.source.lineId} /></> },
      { title: "方向", dataIndex: "direction", render: value => value === "receivable" ? "销售应收" : "采购应付" },
      { title: "接受依据", key: "contract", ...columnRole.text(190), render: (_, row) => <>{row.contract.kind === "quote" ? "报价" : "委托"} <ShortCode value={row.contract.id} /> · 第 {row.contract.version} 版</> },
      { title: "本方入账", dataIndex: "state", render: state => contractFeeStates[state as keyof typeof contractFeeStates] },
      { title: "说明", dataIndex: "note" },
      { title: "操作", ...columnRole.actions(110), render: (_, row) => row.charge && can("settlements:read")
        ? <RowAction disabled={disabled} onClick={() => row.charge && navigate("settlement-closeout-charge", { enterpriseId,
          businessKind: value.business.kind, businessId: value.business.id, recordId: row.charge.id })}>查看原费用</RowAction> : "—" }
    ]} />
  </FormSection>;
}

export function CloseoutReview({ value }: { value: Closeout }) {
  return <FormSection title="本次报告依据"><RecordFacts items={[
    { key: "business", label: "原业务", value: value.business.id },
    { key: "financial", label: "当前财务", value: <SettlementStatus state={value.financialState} /> },
    { key: "fulfillment", label: "履约", value: value.fulfillmentComplete === null ? "待核" : value.fulfillmentComplete ? "已完成" : "尚未完成" },
    { key: "documents", label: "单证", value: value.documentsComplete === null ? "待核" : value.documentsComplete ? "已齐备" : "尚待齐备" },
    { key: "invoices", label: "票据", value: value.invoicesComplete === null ? "待核" : value.invoicesComplete ? "已齐备" : "尚有后续义务" }
  ]} />
    {value.reasons.length > 0 && <Alert type="info" title="当前尚待核对或处理的事项" description={<ul>{value.reasons.map((reason, index) => <li key={`${index}:${reason}`}>{reason}</li>)}</ul>} />}
    {value.contractFees && <CloseoutContractFeeReview value={value.contractFees} disabled />}
    <Table rowKey="chargeId" pagination={{ pageSize: 10 }} dataSource={value.balances} columns={[
      { title: "原费用", dataIndex: "chargeId" },
      { title: "含税额", key: "gross", render: (_, row) => <DataTableMoney formatted={`CNY ${row.amounts.gross}`} /> },
      { title: "净收付", key: "settled", render: (_, row) => <DataTableMoney formatted={`CNY ${row.settledGross}`} /> },
      { title: "待收付／应退", key: "outstanding", render: (_, row) => <DataTableMoney formatted={`CNY ${row.outstandingGross}`} /> }
    ]} />
  </FormSection>;
}
