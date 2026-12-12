/** 保存前呈现Core原结单事实；不从银行余额推可退额，不在浏览器判财务结清或重算金额。 */
import type { Closeout } from "../../src/settlements/contracts";
import { Alert, Table } from "@rental-os/platform-admin/core";
import { DataTableMoney, FormSection, RecordFacts } from "@rental-os/platform-admin/ui";
import { SettlementStatus } from "./shared";

export function CloseoutReview({ value }: { value: Closeout }) {
  return <FormSection title="本次报告依据"><RecordFacts items={[
    { key: "business", label: "原业务", value: value.business.id },
    { key: "financial", label: "当前财务", value: <SettlementStatus state={value.financialState} /> },
    { key: "fulfillment", label: "履约", value: value.fulfillmentComplete === null ? "待核" : value.fulfillmentComplete ? "已完成" : "尚未完成" },
    { key: "documents", label: "单证", value: value.documentsComplete === null ? "待核" : value.documentsComplete ? "已齐备" : "尚待齐备" },
    { key: "invoices", label: "票据", value: value.invoicesComplete === null ? "待核" : value.invoicesComplete ? "已齐备" : "尚有后续义务" }
  ]} />
    {value.reasons.length > 0 && <Alert type="info" title="当前尚待核对或处理的事项" description={<ul>{value.reasons.map((reason, index) => <li key={`${index}:${reason}`}>{reason}</li>)}</ul>} />}
    <Table rowKey="chargeId" pagination={{ pageSize: 10 }} dataSource={value.balances} columns={[
      { title: "原费用", dataIndex: "chargeId" },
      { title: "含税额", key: "gross", render: (_, row) => <DataTableMoney formatted={`CNY ${row.amounts.gross}`} /> },
      { title: "净收付", key: "settled", render: (_, row) => <DataTableMoney formatted={`CNY ${row.settledGross}`} /> },
      { title: "待收付／应退", key: "outstanding", render: (_, row) => <DataTableMoney formatted={`CNY ${row.outstandingGross}`} /> }
    ]} />
  </FormSection>;
}
