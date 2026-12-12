/** 隔离蓝票更正只选择本企业同关系、明确关联原蓝票行的真实红票；完整价税及占用仍由原更正服务核定。 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { z } from "zod";
import { Alert, Button, QueryState, Select, useCoreRequest, useCoreSession } from "@rental-os/platform-admin/core";
import { RecordFacts } from "@rental-os/platform-admin/ui";
import { InvoiceBookPage, InvoiceDetailSchema } from "../../src/invoices/contracts";
import { invoicePath, useInvoiceNavigation } from "./shared";

type Detail = z.infer<typeof InvoiceDetailSchema>;
function sameBookScope(blue: Detail, red: Detail["book"]) {
  return red.tenantId === blue.book.tenantId && red.enterpriseId === blue.book.enterpriseId
    && red.counterpartyId === blue.book.counterpartyId && red.direction === blue.book.direction;
}
export function correctionRedPage(input: unknown, blue: Detail) {
  const page = InvoiceBookPage.parse(input);
  if (page.rows.some(book => !sameBookScope(blue, book))) throw new Error("票据列表与原蓝票的企业、方向或往来方不符");
  return page;
}
export function correctionRedSource(input: unknown, blueInput: unknown, bookId: string) {
  const blue = InvoiceDetailSchema.parse(blueInput), red = InvoiceDetailSchema.parse(input);
  if (!sameBookScope(blue, red.book) || blue.book.id === red.book.id || red.book.id !== bookId
    || blue.book.state !== "quarantined" || blue.book.activeMatchId || blue.document.colour !== "blue"
    || blue.document.tenantId !== blue.book.tenantId || blue.document.id !== blue.book.documentId || blue.legallyVoided
    || red.book.state !== "quarantined" || red.book.activeMatchId || red.document.colour !== "red"
    || red.document.tenantId !== red.book.tenantId || red.document.id !== red.book.documentId || red.legallyVoided
    || [...blue.observations, ...red.observations].some(value => value.state === "pending")
    || red.document.lines.some(line => line.originalDocumentId !== blue.document.id || !blue.document.lines.some(value => value.lineId === line.originalLineId)))
    throw new Error("请选择同一原蓝票对应的待核真实红票；已匹配、待核差异或其他原票不能选入本次更正");
  return red;
}
interface Props { blue: Detail; value?: string; disabled: boolean; onChange?(value: string): void }
export function InvoiceCorrectionRedSelect(props: Props) {
  const { queryKey } = useCoreRequest();
  return <CorrectionPicker key={JSON.stringify([queryKey, props.blue.book.id, props.blue.book.revision])} {...props} />;
}
function CorrectionPicker({ blue, value, disabled, onChange }: Props) {
  const { request, queryKey } = useCoreRequest(), session = useCoreSession(), { can } = useInvoiceNavigation();
  const [offset, setOffset] = useState(0), [candidateId, setCandidateId] = useState<string>();
  const selectedId = candidateId ?? value, { enterpriseId } = blue.book;
  const allowed = session.isCurrent("multimodal") && can("invoices:read") && blue.book.tenantId === session.data?.tenantId;
  const page = useQuery({ queryKey: [...queryKey, "invoice-correction-candidates", enterpriseId, blue.book.counterpartyId, blue.book.direction, offset], enabled: allowed,
    queryFn: async ({ signal }) => correctionRedPage(await request(invoicePath(enterpriseId, "books"), {
      params: { counterpartyId: blue.book.counterpartyId, direction: blue.book.direction, offset, limit: 20 }, signal
    }), blue) });
  const pageReady = allowed && page.isSuccess && !page.isPlaceholderData && !page.isFetching && page.fetchStatus === "idle";
  const candidate = pageReady ? page.data?.rows.find(book => book.id === selectedId) : undefined;
  const detail = useQuery({ queryKey: [...queryKey, "invoice-correction-red-selection", enterpriseId, blue.book.id, blue.book.revision, candidate?.id, candidate?.revision], enabled: Boolean(candidate),
    queryFn: async ({ signal }) => {
      if (!candidate) throw new Error("请先从当前原票据列表选择记录");
      const source = correctionRedSource(await request(invoicePath(enterpriseId, `books/${candidate.id}`), { signal }), blue, candidate.id);
      if (!session.isCurrent("multimodal") || !can("invoices:read")) throw new Error("当前原票据读取权限已变化");
      return source;
    } });
  const ready = Boolean(candidate) && detail.isSuccess && !detail.isPlaceholderData && !detail.isFetching && detail.fetchStatus === "idle";
  const red = ready ? detail.data : undefined;
  if (!allowed) return <Alert type="info" title="需要当前票据读取权限才能选择真实红票" />;
  return <>
    <QueryState loading={page.isPending || page.isFetching} error={page.error} onRetry={() => page.refetch({ throwOnError: true })}>
      <Select aria-label="本企业同往来方原票据" value={selectedId} disabled={disabled || !pageReady}
        options={(pageReady ? page.data?.rows ?? [] : []).map(book => ({ value: book.id, disabled: book.id === blue.book.id || book.state !== "quarantined" || Boolean(book.activeMatchId),
          label: `${book.id} · ${book.evidence}` }))} onChange={id => {
          if (disabled || !pageReady || !session.isCurrent("multimodal") || !can("invoices:read") || !page.data?.rows.some(book => book.id === id))
            throw new Error("原票据列表已变化，请重新读取");
          setCandidateId(id);
        }} />
      {pageReady && !page.data?.rows.length && <Alert type="info" title="当前范围没有已登记票据" />}
    </QueryState>
    <Button disabled={disabled || !pageReady || !offset} onClick={() => { setOffset(offset - 20); setCandidateId(undefined); }}>上一页</Button>
    <Button disabled={disabled || !pageReady || offset + 20 >= (page.data?.total ?? 0)} onClick={() => { setOffset(offset + 20); setCandidateId(undefined); }}>下一页</Button>
    <Alert type="info" title="先读取候选票面，再明确选入" description="本列表保留同往来方原记录及总数；只有明确关联本张蓝票的真实红票才能选入，更正金额仍由原服务核实。" />
    {candidate && <QueryState loading={detail.isPending || detail.isFetching} error={detail.error} onRetry={() => detail.refetch({ throwOnError: true })}>
      {red && <>
        <RecordFacts items={[
          { key: "number", label: "真实红票号码", value: red.document.identityNumber },
          { key: "seller", label: "销售方", value: red.document.header.seller.legalName },
          { key: "buyer", label: "购买方", value: red.document.header.buyer.legalName },
          { key: "gross", label: "真实红票含税额", value: `CNY ${red.document.amounts.gross}` },
          { key: "lines", label: "对应原蓝票行", value: red.document.lines.map(line => `${line.lineId} → ${line.originalLineId}`).join("；"), wide: true }
        ]} />
        <Button disabled={disabled || !ready} onClick={() => {
          if (disabled || !ready || !session.isCurrent("multimodal") || !can("invoices:read") || red.book.id !== selectedId)
            throw new Error("真实红票读取已变化，请重新核对");
          onChange?.(red.book.id);
        }}>{value === red.book.id ? "重新选入本张真实红票" : "选入本张真实红票"}</Button>
      </>}
    </QueryState>}
    {value && <Alert type="info" title={`本次已选红票记录：${value}`} description="查看其他候选不会替换已选记录；明确选入后才改变本次提交。" />}
    {(page.fetchStatus === "paused" || candidate && detail.fetchStatus === "paused") && <Alert type="info" title="原票据读取已暂停，恢复连接后重新核对" />}
  </>;
}
