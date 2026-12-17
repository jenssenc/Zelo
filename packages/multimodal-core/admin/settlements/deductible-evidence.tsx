/** 从本费用实际来票选择原抵扣凭据。核准金额和人工依据继续在原表单填写。 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Alert, Button, CoreList, QueryState, useCoreRequest, useCoreSession } from "@rental-os/platform-admin/core";
import { FormSection, Table } from "@rental-os/platform-admin/ui";
import { InvoiceBookPage, InvoiceDetailSchema, type InvoiceBook } from "../../src/invoices/contracts";
import type { Charge, DeductibleInvoiceReference } from "../../src/settlements/contracts";
import { at, invoicePath, InvoiceStatus } from "../invoices/shared";
import { useSettlementNavigation } from "./shared";

type Props = { charge: Charge; disabled: boolean; value?: readonly DeductibleInvoiceReference[]; onChange?: (value: DeductibleInvoiceReference[] | undefined) => void };
export function DeductibleEvidenceSelect(props: Props) {
  const { queryKey } = useCoreRequest(), { charge } = props;
  return <EvidencePicker key={JSON.stringify([queryKey, charge.tenantId, charge.enterpriseId, charge.id, charge.revision])} {...props} />;
}
function EvidencePicker({ charge, disabled, value = [], onChange }: Props) {
  const { request, queryKey } = useCoreRequest(), session = useCoreSession(), { can } = useSettlementNavigation();
  const [offset, setOffset] = useState(0), [limit, setLimit] = useState(10), [bookId, setBookId] = useState<string>();
  const [labels, setLabels] = useState<Record<string, string>>({});
  const { tenantId, enterpriseId, counterpartyId, id: chargeId } = charge;
  const readable = () => charge.state === "confirmed" && charge.direction === "payable" && session.isCurrent("multimodal")
    && session.data?.tenantId === tenantId && can("settlements:read") && can("invoices:read");
  const locate = (book: InvoiceBook) => book.tenantId === tenantId && book.enterpriseId === enterpriseId && book.counterpartyId === counterpartyId
    && book.direction === "incoming" && book.affectedChargeIds.includes(chargeId);
  const listKey = [...queryKey, "deductible-invoice-books", enterpriseId, chargeId, charge.revision, offset, limit];
  const page = useQuery({ queryKey: listKey, enabled: readable(), queryFn: async ({ signal }) => {
    if (!readable()) throw new Error("当前无权核对这笔费用的来票");
    const result = InvoiceBookPage.parse(await request(invoicePath(enterpriseId, "books"), {
      params: { chargeId, counterpartyId, direction: "incoming", offset, limit }, signal }));
    signal.throwIfAborted();
    if (!readable() || result.rows.some(row => !locate(row))) throw new Error("返回的来票越出当前采购费用范围");
    return result;
  } });
  const pageReady = page.isSuccess && !page.isPlaceholderData && page.fetchStatus === "idle";
  const target = pageReady ? page.data.rows.find(row => row.id === bookId && row.state === "matched" && row.activeMatchId) : undefined;
  const detail = useQuery({ queryKey: [...queryKey, "deductible-invoice-evidence", enterpriseId, chargeId, target?.id, target?.activeMatchId],
    enabled: readable() && Boolean(target), refetchOnMount: "always", queryFn: async ({ signal }) => {
      if (!readable() || !target) throw new Error("请先选择本费用的原来票");
      const original = InvoiceDetailSchema.parse(await request(invoicePath(enterpriseId, `books/${target.id}`), { signal }));
      signal.throwIfAborted();
      if (!readable() || !locate(original.book) || original.book.id !== target.id || original.book.documentId !== original.document.id
        || original.document.tenantId !== tenantId || original.book.state !== "matched" || original.book.activeMatchId !== target.activeMatchId)
        throw new Error("来票当前匹配已变化，请刷新原列表后重新选择");
      return original;
    } });
  const ready = readable() && detail.isSuccess && !detail.isPlaceholderData && detail.fetchStatus === "idle" && detail.data.book.id === target?.id
    ? detail.data : undefined;
  if (!readable()) return value.length ? <Alert type="warning" title="当前无权核对已选来票" /> : null;
  const match = ready?.matches.find(row => row.id === ready.book.activeMatchId && row.bookId === ready.book.id && row.documentId === ready.document.id
    && row.tenantId === tenantId && row.enterpriseId === enterpriseId && row.allocations.some(allocation => allocation.chargeId === chargeId));
  const events = ready && match && !ready.legallyVoided && ready.document.colour === "blue" ? ready.events.filter(event => event.kind === "deduction"
    && event.outcome === "confirmed" && event.tenantId === tenantId && event.enterpriseId === enterpriseId && event.bookId === ready.book.id
    && event.documentId === ready.document.id) : [];
  const choose = (eventId: string, reference: string) => {
    if (!ready || !match || !readable() || disabled || !events.some(event => event.id === eventId)) return;
    if (value.length >= 50 && !value.some(row => row.bookId === ready.book.id)) return;
    setLabels(current => ({ ...current, [ready.book.id]: `${ready.document.identityNumber} · ${reference}` }));
    onChange?.([...value.filter(row => row.bookId !== ready.book.id), { bookId: ready.book.id, matchId: match.id, eventId }]);
  };
  return <FormSection title="本费用来票抵扣凭据（可选）">
    <Alert type="info" title="选入已核实的来票凭据；金额及说明仍按实际税务依据填写。" />
    <QueryState loading={page.isFetching} error={page.error} onRetry={() => page.refetch({ throwOnError: true })}>
      {pageReady && <CoreList<InvoiceBook> query={page} queryKey={listKey} rowKey="id" pagination={{ offset, limit,
        onChange: (next, count) => { setBookId(undefined); setOffset(next); setLimit(Math.min(count, 100)); } }} columns={[
        { title: "供应商来票", key: "number", render: (_, row) => row.originalDocument?.identityNumber ?? row.id },
        { title: "匹配状态", key: "state", render: (_, row) => <InvoiceStatus state={row.state} /> },
        { title: "凭据", key: "review", render: (_, row) => <Button disabled={disabled || row.state !== "matched" || !row.activeMatchId}
          onClick={() => setBookId(row.id)}>核对抵扣事实</Button> }
      ]} />}
    </QueryState>
    {target && <QueryState loading={detail.isFetching} error={detail.error} onRetry={() => detail.refetch({ throwOnError: true })}>
      {ready && !events.length && <Alert type="info" title="此来票没有可供本费用选入的已核实抵扣凭据" />}
      {events.length > 0 && <Table rowKey="id" pagination={false} dataSource={events} columns={[
        { title: "原外部引用", dataIndex: "externalReference" }, { title: "发生时间", key: "at", render: (_, row) => at(row.occurredAt) },
        { title: "核实依据", dataIndex: "evidence" }, { title: "操作", key: "select", render: (_, row) => <Button
          disabled={disabled || value.length >= 50 && !value.some(item => item.bookId === row.bookId)}
          onClick={() => choose(row.id, row.externalReference)}>{value.some(item => item.eventId === row.id) ? "已选入" : "选入凭据"}</Button> }
      ]} />}
    </QueryState>}
    {value.length > 0 && <Table rowKey="bookId" pagination={false} dataSource={[...value]} columns={[
      { title: "本次选用凭据", key: "selected", render: (_, row) => labels[row.bookId] ?? row.bookId },
      { title: "操作", key: "remove", render: (_, row) => <Button disabled={disabled} onClick={() => {
        const remaining = value.filter(item => item.bookId !== row.bookId); onChange?.(remaining.length ? remaining : undefined);
      }}>移除</Button> }
    ]} />}
  </FormSection>;
}
