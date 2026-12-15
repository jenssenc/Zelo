/** 保存前呈现Core原结单事实；不从银行余额推可退额，不在浏览器判财务结清或重算金额。 */
import type { Closeout, CloseoutAdditionalFee, CloseoutContractFees, CloseoutFinancialReview as FinancialReview } from "../../src/settlements/contracts";
import { Alert, Button, Table } from "@rental-os/platform-admin/core";
import { DataTableMoney, FormSection, RecordFacts } from "@rental-os/platform-admin/ui";
import { columnRole, RowAction, ShortCode } from "../list-ui";
import { SettlementStatus, useSettlementNavigation } from "./shared";

import type { CloseoutLineSummary } from "../../src/settlements/contracts";

const sideNames = { sales: "销售应收", procurement: "采购应付", compensation: "赔付", recovery: "追偿" };
export function CloseoutLines({ rows }: { rows?: CloseoutLineSummary[] }) {
  if (!rows?.length) return null;
  const money = (value: string | null) => value === null ? "待确认" : <DataTableMoney formatted={`CNY ${value}`} />;
  return <FormSection title="已列费用分向核对"><Table rowKey="kind" dataSource={rows} pagination={false} columns={[
    { title: "账务方向", key: "kind", render: (_, r) => sideNames[r.kind] },
    { title: "确认 / 草稿", key: "count", render: (_, r) => `${r.confirmed} / ${r.draft}` },
    { title: "确认含税额", dataIndex: "gross", render: money }, { title: "已核销", dataIndex: "settled", render: money },
    { title: "待收付", dataIndex: "outstanding", render: money }, { title: "超收付", dataIndex: "excess", render: money },
    { title: "票据义务（笔）", key: "invoices", render: (_, { invoices: v, kind }) => [
      v.redRequired && `须红冲 ${v.redRequired}`, v.outstanding && `${kind === "sales" || kind === "recovery" ? "待开" : "待收"} ${v.outstanding}`,
      v.pending && `处理中 ${v.pending}`, v.unknown && `待核 ${v.unknown}`, v.balanced && `已核平 ${v.balanced}`
    ].filter(Boolean).join(" · ") || "待费用确认" }
  ]} /></FormSection>;
}

export function CloseoutSettlementReview({ review, enterpriseId, disabled }: { review?: FinancialReview; enterpriseId: string; disabled?: boolean }) {
  const { can, navigate } = useSettlementNavigation();
  if (!review) return <Alert type="info" title="当前未取得财务结清核对结果" />;
  return <FormSection title="财务结清核对">
    {review.state === "reopened" && <Alert type="warning" title="原财务结清需要重新处理"
      description={review.lastConfirmed ? `上次正式结清为报告第 ${review.lastConfirmed.version} 版，仍可在原报告中查阅。` : undefined} />}
    {review.state === "settled" && review.lastConfirmed && <Alert type="success" title={`财务已按报告第 ${review.lastConfirmed.version} 版结清`} />}
    {review.blockers.length > 0 && <Table rowKey={row => JSON.stringify([row.reason, row.source])} pagination={{ pageSize: 10 }} dataSource={review.blockers} columns={[
      { title: "结清前须处理", dataIndex: "reason" },
      { title: "原记录", key: "source", render: (_, row) => row.source ? <Button disabled={disabled || !can("settlements:read")} onClick={() => {
        if (!row.source || !can("settlements:read")) return;
        navigate("settlement-detail", { enterpriseId, kind: row.source.kind, recordId: row.source.id });
      }}>{row.source.kind === "charges" ? "查看原费用" : "查看原款项"}</Button> : "—" }
    ]} />}
    {!review.blockers.length && review.state !== "settled" && <Alert type="info" title="当前账务可提交正式结清确认" />}
  </FormSection>;
}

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

export function CloseoutAdditionalFeeReview({ rows, enterpriseId, disabled }: { rows: readonly CloseoutAdditionalFee[]; enterpriseId: string; disabled?: boolean }) {
  const { can, navigate } = useSettlementNavigation();
  return <FormSection title="已核准附加与迟来费用"><Table rowKey="basisId" pagination={{ pageSize: 10 }} dataSource={[...rows]} columns={[
    { title: "原费用事项", dataIndex: "name" },
    { title: "方向", dataIndex: "direction", render: value => value === "receivable" ? "销售应收" : "采购应付" },
    { title: "核准含税额", key: "gross", render: (_, row) => <DataTableMoney formatted={`CNY ${row.amounts.gross}`} /> },
    { title: "本方入账", key: "state", render: (_, row) => row.charge ? contractFeeStates[row.charge.state] : "尚未准备费用" },
    { title: "原记录", key: "open", render: (_, row) => <Button disabled={disabled || !can("settlements:read")} onClick={() => {
      if (!can("settlements:read")) return;
      if (row.charge) navigate("settlement-detail", { enterpriseId, kind: "charges", recordId: row.charge.id });
      else navigate("settlement-additional-charge-history", { enterpriseId, basisId: row.basisId });
    }}>{row.charge ? "查看原费用" : "查看核准并办理"}</Button> }
  ]} /></FormSection>;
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
    {value.additionalFees && <CloseoutAdditionalFeeReview rows={value.additionalFees} enterpriseId={value.enterpriseId} disabled={disabled} />}
    <Table rowKey="chargeId" pagination={{ pageSize: 10 }} dataSource={value.balances} columns={[
      { title: "原费用", dataIndex: "chargeId" },
      { title: "含税额", key: "gross", render: (_, row) => <DataTableMoney formatted={`CNY ${row.amounts.gross}`} /> },
      { title: "净收付", key: "settled", render: (_, row) => <DataTableMoney formatted={`CNY ${row.settledGross}`} /> },
      { title: "待收付／应退", key: "outstanding", render: (_, row) => <DataTableMoney formatted={`CNY ${row.outstandingGross}`} /> }
    ]} />
  </FormSection>;
}
