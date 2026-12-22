/** 原采购费用回查本企业真实来票。只显示当前有效业务分配，税务及付款仍沿各自原记录。 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Alert, Button, CoreList, QueryState, useCoreRequest, useCoreSession } from "@rental-os/platform-admin/core";
import { DataTableMoney, ListSection } from "@rental-os/platform-admin/ui";
import { InvoiceBookPage, type InvoiceBook, type InvoiceBookChargeTrace } from "../../src/invoices/contracts";
import type { Charge } from "../../src/settlements/contracts";
import { at, invoicePath, InvoiceStatus, useInvoiceNavigation } from "./shared";

type Row = InvoiceBookChargeTrace & { state: InvoiceBook["state"] };
export function PayableInvoiceTrace({ charge }: { charge: Charge }) {
  const { queryKey } = useCoreRequest();
  return <Trace key={JSON.stringify([queryKey, charge.tenantId, charge.enterpriseId, charge.id, charge.revision])} charge={charge} />;
}
function Trace({ charge }: { charge: Charge }) {
  const { request, queryKey } = useCoreRequest(), session = useCoreSession(), { can, navigate } = useInvoiceNavigation();
  const [offset, setOffset] = useState(0), [limit, setLimit] = useState(20);
  const { tenantId, enterpriseId, id: chargeId, counterpartyId } = charge;
  const readable = () => charge.direction === "payable" && charge.state === "confirmed" && session.data?.tenantId === tenantId
    && session.isCurrent("multimodal") && can("settlements:read") && can("invoices:read");
  const key = [...queryKey, "payable-invoice-trace", tenantId, enterpriseId, chargeId, charge.revision, offset, limit];
  const query = useQuery({ queryKey: key, enabled: readable(), queryFn: async ({ signal }) => {
    if (!readable()) throw new Error("当前权限不能读取本采购费用的来票");
    const page = InvoiceBookPage.parse(await request(invoicePath(enterpriseId, "books"), {
      params: { direction: "incoming", chargeId, counterpartyId, chargeTrace: "current", offset, limit }, signal }));
    signal.throwIfAborted();
    if (!readable()) throw new Error("当前来票读取权限已变化");
    const trace = page.chargeTrace, byBook = new Map(trace?.rows.map(row => [row.bookId, row]));
    if (!trace || trace.chargeId !== chargeId || byBook.size !== trace.rows.length || byBook.size !== page.rows.length
      || new Set(page.rows.map(row => row.id)).size !== page.rows.length || page.rows.length > limit)
      throw new Error("原来票列表与本应付费用不一致");
    const rows: Row[] = page.rows.map(book => {
      const row = byBook.get(book.id);
      if (!row || row.documentId !== book.documentId || book.tenantId !== tenantId || book.enterpriseId !== enterpriseId
        || book.direction !== "incoming" || book.counterpartyId !== counterpartyId || !book.affectedChargeIds.includes(chargeId)
        || row.matching && (!row.document || row.legallyVoided || book.state !== "matched" || row.matching.id !== book.activeMatchId))
        throw new Error("票面或分配未能对应本采购费用");
      return { ...row, state: book.state };
    });
    return { rows, total: page.total };
  } });
  if (!readable()) return null;
  const ready = query.isSuccess && !query.isPlaceholderData && query.fetchStatus === "idle";
  const amount = (row: Row, part: "net" | "tax" | "gross") => row.matching
    ? <DataTableMoney formatted={`CNY ${row.matching.amounts[part]}`} /> : "—";
  return <ListSection title="本费用供应商来票">
    <Alert type="info" title="本表只列本费用当前有效分配"
      description="入账或抵扣仍须核对原票的对应凭据。跨多笔费用的票，只列分到本费用的价税。" />
    {query.fetchStatus === "paused" && <Alert type="warning" title="来票读取已暂停，恢复连接后再核对" />}
    <QueryState loading={query.isFetching} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>
      {ready && <CoreList<Row> query={query} queryKey={key} rowKey="bookId" pagination={{ offset, limit,
        onChange: (next, size) => { setOffset(next); setLimit(Math.min(100, size)); } }} columns={[
        { title: "真实票号", key: "number", render: (_, row) => row.document?.identityNumber ?? "本方票面待核" },
        { title: "票种颜色", key: "colour", render: (_, row) => !row.document ? "—" : row.document.colour === "blue" ? "蓝票" : "红票" },
        { title: "开具时间", key: "date", render: (_, row) => row.document ? at(row.document.issuedAt) : "—" },
        { title: "业务状态", key: "state", render: (_, row) => <InvoiceStatus state={row.legallyVoided ? "voided" : row.state} /> },
        { title: "分配未税额", key: "net", render: (_, row) => amount(row, "net") },
        { title: "分配税额", key: "tax", render: (_, row) => amount(row, "tax") },
        { title: "分配含税额", key: "gross", render: (_, row) => amount(row, "gross") },
        { title: "操作", key: "open", render: (_, row) => <Button onClick={() => {
          if (!readable()) throw new Error("当前来票读取权限已变化");
          navigate("invoice-detail", { enterpriseId, kind: "books", recordId: row.bookId });
        }}>核对原来票</Button> }
      ]} />}
    </QueryState>
  </ListSection>;
}
