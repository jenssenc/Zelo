/** 真实红票匹配只选原蓝票同一行、同一费用的有效分配；沿现有账簿GET读取，不计算红冲额度或改写金额。 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Alert, Button, QueryState, Select, useCoreRequest, useCoreSession } from "@rental-os/platform-admin/core";
import { RecordFacts } from "@rental-os/platform-admin/ui";
import { InvoiceBookPage, InvoiceDetailSchema, InvoiceId, type InvoiceBook } from "../../src/invoices/contracts";
import { invoicePath, useInvoiceNavigation } from "./shared";

export interface RedMatchTarget {
  tenantId: string; enterpriseId: string; counterpartyId: string; direction: InvoiceBook["direction"];
  documentId: string; documentLineId: string; chargeId: string;
}
export function redMatchBookPage(input: unknown, target: RedMatchTarget) {
  const page = InvoiceBookPage.parse(input);
  if (page.rows.some(book => book.tenantId !== target.tenantId || book.enterpriseId !== target.enterpriseId
    || book.direction !== target.direction || book.counterpartyId !== target.counterpartyId || !book.affectedChargeIds.includes(target.chargeId)))
    throw new Error("原蓝票列表与当前企业、往来方或费用不一致");
  const originals = page.rows.filter(book => book.documentId === target.documentId);
  if (originals.length > 1) throw new Error("同企业原蓝票账簿关联不唯一，请核原记录");
  return { total: page.total, book: originals[0] };
}
export function redMatchAllocations(input: unknown, target: RedMatchTarget, bookId: string) {
  const detail = InvoiceDetailSchema.parse(input), { book, document } = detail;
  if (book.id !== bookId || book.tenantId !== target.tenantId || book.enterpriseId !== target.enterpriseId
    || book.counterpartyId !== target.counterpartyId || book.direction !== target.direction || book.documentId !== target.documentId
    || document.id !== target.documentId || document.tenantId !== target.tenantId || document.colour !== "blue"
    || !["matched", "corrected"].includes(book.state) || !book.activeMatchId || detail.legallyVoided
    || detail.observations.some(value => value.state === "pending") || !book.affectedChargeIds.includes(target.chargeId)
    || !document.lines.some(line => line.lineId === target.documentLineId))
    throw new Error("须先核明本企业原蓝票及有效匹配；待核或作废原票不能选入");
  const active = detail.matches.filter(value => value.id === book.activeMatchId);
  if (active.length !== 1 || active[0].tenantId !== target.tenantId || active[0].enterpriseId !== target.enterpriseId
    || active[0].bookId !== bookId || active[0].documentId !== target.documentId)
    throw new Error("原蓝票有效匹配版本不一致");
  const allocations = active[0].allocations.filter(value => value.documentLineId === target.documentLineId && value.chargeId === target.chargeId);
  if (new Set(allocations.map(value => value.id)).size !== allocations.length || allocations.some(value =>
    value.tenantId !== target.tenantId || value.enterpriseId !== target.enterpriseId || value.bookId !== bookId
    || value.documentId !== target.documentId || value.matchId !== active[0].id || value.colour !== "blue" || value.originalAllocationId !== null
    || value.basis.tenantId !== target.tenantId || value.basis.enterpriseId !== target.enterpriseId || value.basis.chargeId !== target.chargeId
    || value.basis.counterpartyId !== target.counterpartyId || value.basis.direction !== target.direction))
    throw new Error("原蓝票分配与本次红票费用不一致");
  return { book, document, allocations };
}
interface Props {
  target: RedMatchTarget; value?: string | null; disabled: boolean; onChange?(value: string): void;
}
export function RedInvoiceMatchAllocation(props: Props) {
  const { queryKey } = useCoreRequest();
  return <AllocationPicker key={JSON.stringify([queryKey, props.target])} {...props} />;
}
function AllocationPicker({ target, value, disabled, onChange }: Props) {
  const { request, queryKey } = useCoreRequest(), session = useCoreSession(), { can } = useInvoiceNavigation();
  const [offset, setOffset] = useState(0);
  const allowed = can("invoices:read") && target.tenantId === session.data?.tenantId && session.isCurrent("multimodal");
  const valid = InvoiceId.safeParse(target.chargeId).success && InvoiceId.safeParse(target.documentId).success && Boolean(target.documentLineId);
  const page = useQuery({ queryKey: [...queryKey, "red-match-original-books", target, offset], enabled: allowed && valid,
    queryFn: async ({ signal }) => redMatchBookPage(await request(invoicePath(target.enterpriseId, "books"), {
      params: { offset, limit: 20, counterpartyId: target.counterpartyId, direction: target.direction, chargeId: target.chargeId }, signal
    }), target) });
  const pageReady = allowed && valid && page.isSuccess && !page.isPlaceholderData && !page.isFetching && page.fetchStatus === "idle";
  const original = pageReady ? page.data?.book : undefined;
  const detail = useQuery({ queryKey: [...queryKey, "red-match-original-allocations", target, original?.id, original?.revision], enabled: Boolean(original),
    queryFn: async ({ signal }) => {
      if (!original) throw new Error("请先读取原蓝票账簿");
      return redMatchAllocations(await request(invoicePath(target.enterpriseId, `books/${encodeURIComponent(original.id)}`), { signal }), target, original.id);
    } });
  const ready = Boolean(original) && detail.isSuccess && !detail.isPlaceholderData && !detail.isFetching && detail.fetchStatus === "idle";
  const source = ready ? detail.data : undefined, selected = source?.allocations.find(item => item.id === value);
  if (!allowed) return <Alert type="info" title="需要当前票据读取权限才能选择原蓝票分配" />;
  if (!valid) return <Alert type="info" title="请先选择真实红票行和对应的已确认费用" />;
  return <>
    <QueryState loading={page.isPending || page.isFetching} error={page.error} onRetry={() => page.refetch({ throwOnError: true })}>
      {pageReady && !original && <Alert type="info" title="本页没有该红票行关联的原蓝票"
        description={offset + 20 < (page.data?.total ?? 0) ? "可翻页继续查找本费用的原票据。" : "请核对红票原票关联和所选费用；原蓝票尚未登记或不可见时，先完成原票核实。"} />}
    </QueryState>
    <Button disabled={disabled || !offset || page.isFetching} onClick={() => setOffset(offset - 20)}>上一页原票</Button>
    <Button disabled={disabled || !pageReady || offset + 20 >= (page.data?.total ?? 0)} onClick={() => setOffset(offset + 20)}>下一页原票</Button>
    {original && <QueryState loading={detail.isPending || detail.isFetching} error={detail.error} onRetry={() => detail.refetch({ throwOnError: true })}>
      {source && !source.allocations.length && <Alert type="info" title="原蓝票本行没有该费用的有效分配" />}
      <Select aria-label="原蓝票同费用分配" disabled={disabled || !ready} value={value ?? undefined}
        options={source?.allocations.map(item => ({ value: item.id, label: `${source.document.identityNumber} · ${item.documentLineId} · ${item.basis.serviceName} · 原含税 CNY ${item.amounts.gross}` })) ?? []}
        onChange={id => {
          if (disabled || !ready || !session.isCurrent("multimodal") || !source?.allocations.some(item => item.id === id))
            throw new Error("原蓝票分配已变化，请重新读取");
          onChange?.(id);
        }} />
      {selected && <RecordFacts items={[
        { key: "original", label: "原蓝票及行", value: `${source!.document.identityNumber} · ${selected.documentLineId}` },
        { key: "net", label: "原分配未税额", value: `CNY ${selected.amounts.net}` },
        { key: "tax", label: "原分配税额", value: `CNY ${selected.amounts.tax}` },
        { key: "gross", label: "原分配含税额", value: `CNY ${selected.amounts.gross}` }
      ]} />}
    </QueryState>}
    {(page.fetchStatus === "paused" || original && detail.fetchStatus === "paused") && <Alert type="info" title="原蓝票读取已暂停，请恢复连接后重读" />}
  </>;
}
