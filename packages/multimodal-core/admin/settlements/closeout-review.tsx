/** 保存前呈现Core原结单事实；不从银行余额推可退额，不在浏览器判财务结清或重算金额。 */
import { BusinessReference, CloseoutSchema, CloseoutViewSchema, FeeSourceReference,
  type Closeout, type CloseoutAdditionalFee, type CloseoutContractFees, type CloseoutFinancialReview as FinancialReview } from "../../src/settlements/contracts";
import { Alert, Button, Table } from "@rental-os/platform-admin/core";
import { DataTableMoney, FormSection, RecordFacts } from "@rental-os/platform-admin/ui";
import { columnRole, RowAction, ShortCode } from "../list-ui";
import { SettlementStatus, useSettlementNavigation } from "./shared";
import { useFinanceObserver } from "../directory-shared";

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

const closeoutDesks = { scope: "合同财务", sales: "销售应收", procurement: "采购应付", additional: "附加费用", cost: "成本核算",
  claim: "理赔经办", statement: "账单核对", payment: "收付核销", refund: "退款核对", invoice: "票据核验" };
export function CloseoutSettlementReview({ review, enterpriseId, disabled }: { review?: FinancialReview; enterpriseId: string; disabled?: boolean }) {
  const { can, navigate } = useSettlementNavigation();
  if (!review) return <Alert type="info" title="当前未取得财务结清核对结果" />;
  return <FormSection title="财务结清核对">
    {review.state === "reopened" && <Alert type="warning" title="原财务结清需要重新处理"
      description={review.lastConfirmed ? `上次正式结清为报告第 ${review.lastConfirmed.version} 版，仍可在原报告中查阅。` : undefined} />}
    {review.state === "settled" && review.lastConfirmed && <Alert type="success" title={`财务已按报告第 ${review.lastConfirmed.version} 版结清`} />}
    {review.blockers.length > 0 && <Table rowKey={row => JSON.stringify([row.area, row.reason, row.source])} pagination={{ pageSize: 10 }} dataSource={review.blockers} columns={[
      { title: "办理分工", key: "desk", width: 125, render: (_, row) => closeoutDesks[row.area ?? "scope"] },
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
export function closeoutFeeLocator(params: Record<string, string>) {
  const business = BusinessReference.safeParse({ kind: params.businessKind, id: params.businessId });
  const source = FeeSourceReference.safeParse({ kind: params.sourceKind, id: params.sourceId, lineId: params.sourceLineId });
  const fingerprint = CloseoutSchema.shape.sourceFingerprint.safeParse(params.closeoutFingerprint);
  if (!business.success || !source.success || !fingerprint.success) return undefined;
  if (source.data.kind === "commission" ? business.data.kind !== "transport"
    : source.data.id !== business.data.id || source.data.kind !== (business.data.kind === "transport" ? "order" : "service")) return undefined;
  return { business: business.data, source: source.data, fingerprint: fingerprint.data };
}
export function sameCloseoutFeeSource(a: FeeSourceReference, b: FeeSourceReference) {
  return a.kind === b.kind && a.id === b.id && a.lineId === b.lineId;
}
export function closeoutFeeSelection(input: unknown, locator: NonNullable<ReturnType<typeof closeoutFeeLocator>>, tenantId: string, enterpriseId: string) {
  const { current } = CloseoutViewSchema.parse(input), fees = current.contractFees, { business, source, fingerprint } = locator;
  if (!fees || current.tenantId !== tenantId || current.enterpriseId !== enterpriseId || current.business.kind !== business.kind || current.business.id !== business.id
    || fees.tenantId !== tenantId || fees.enterpriseId !== enterpriseId || fees.business.kind !== business.kind || fees.business.id !== business.id)
    throw new Error("当前未取得本企业、同一原合同的收费核对");
  const rows = fees.rows.filter(row => sameCloseoutFeeSource(row.source, source)), row = rows[0];
  if (rows.length !== 1 || (source.kind === "commission" ? row.direction !== "payable" || row.contract.kind !== "commission" || row.contract.id !== source.id
    : row.direction !== "receivable" || row.contract.kind !== "quote" || !fees.salesRead)) throw new Error("当前结单找不到准确的原收费行");
  return { row, changed: current.sourceFingerprint !== fingerprint,
    canPrepare: current.sourceFingerprint === fingerprint && row.state === "not_posted" && row.charge === null };
}
export function CloseoutContractFeeReview({ value, fingerprint, disabled }: { value: CloseoutContractFees; fingerprint: string; disabled?: boolean }) {
  const { can, navigate } = useSettlementNavigation(), { enterpriseId } = value;
  const observer = useFinanceObserver();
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
          businessKind: value.business.kind, businessId: value.business.id, recordId: row.charge.id })}>查看原费用</RowAction>
        : !observer && !row.charge && row.state === "not_posted" && can("settlements:prepare") && can(row.source.kind === "commission" ? "plans:read" : "orders:read")
          ? <RowAction disabled={disabled || !can("settlements:read")} onClick={() => navigate("settlement-closeout-charge-prepare", { enterpriseId,
              businessKind: value.business.kind, businessId: value.business.id, sourceKind: row.source.kind, sourceId: row.source.id,
              sourceLineId: row.source.lineId, closeoutFingerprint: fingerprint })}>准备本行费用</RowAction> : "—" }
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

export function CloseoutReview({ value, disabled }: { value: Closeout; disabled?: boolean }) {
  return <FormSection title="本次报告依据"><RecordFacts items={[
    { key: "business", label: "原业务", value: value.business.id },
    { key: "financial", label: "当前财务", value: <SettlementStatus state={value.financialState} /> },
    { key: "fulfillment", label: "履约", value: value.fulfillmentComplete === null ? "待核" : value.fulfillmentComplete ? "已完成" : "尚未完成" },
    { key: "documents", label: "单证", value: value.documentsComplete === null ? "待核" : value.documentsComplete ? "已齐备" : "尚待齐备" },
    { key: "invoices", label: "票据", value: value.invoicesComplete === null ? "待核" : value.invoicesComplete ? "已齐备" : "尚有后续义务" }
  ]} />
    {value.reasons.length > 0 && <Alert type="info" title="当前尚待核对或处理的事项" description={<ul>{value.reasons.map((reason, index) => <li key={`${index}:${reason}`}>{reason}</li>)}</ul>} />}
    {value.contractFees && <CloseoutContractFeeReview value={value.contractFees} fingerprint={value.sourceFingerprint} disabled={disabled} />}
    {value.additionalFees && <CloseoutAdditionalFeeReview rows={value.additionalFees} enterpriseId={value.enterpriseId} disabled={disabled} />}
    <Table rowKey="chargeId" pagination={{ pageSize: 10 }} dataSource={value.balances} columns={[
      { title: "原费用", dataIndex: "chargeId" },
      { title: "含税额", key: "gross", render: (_, row) => <DataTableMoney formatted={`CNY ${row.amounts.gross}`} /> },
      { title: "净收付", key: "settled", render: (_, row) => <DataTableMoney formatted={`CNY ${row.settledGross}`} /> },
      { title: "待收付／应退", key: "outstanding", render: (_, row) => <DataTableMoney formatted={`CNY ${row.outstandingGross}`} /> }
    ]} />
  </FormSection>;
}
