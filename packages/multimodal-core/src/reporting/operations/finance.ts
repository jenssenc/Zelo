/** 原账/票/付款总子单的运营字段投影。只读唯一仓储，金额不转Number，不返回账户、配置或核实凭证正文。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "../../contracts";
import { invoiceBookDocumentSource } from "../../invoices/documents";
import { readChargeDue } from "../../settlements/charge-due";
import type { ReportingStore } from "../ports";
import type { MultimodalReportingService } from "../service";
import type { OperationsAccess, OperationsSources } from "./service";
import { OperationsRow, OperationsSourcePage, type OperationsField, type OperationsQuery } from "./contracts";
export const FINANCE_OPERATIONS_DATASETS = ["charges", "movements", "refunds", "invoice_requests", "invoice_books", "payment_orders", "payment_allocations"] as const;
type Stamp = { id: string; tenantId: string; enterpriseId: string; revision: number; updatedAt: string; createdAt: string };
type FieldValues = Partial<Record<OperationsField, string | null>>;
const fieldRows = (fields: FieldValues) => Object.entries(fields).map(([code, value]) => ({ code, value: value ?? null }));
export async function financeOperationsPage(store: ReportingStore, access: OperationsAccess, enterpriseId: string, query: OperationsQuery): Promise<OperationsSourcePage> {
  if (!access.operationsRead || !access.operationsPermissions?.includes("platform-operations:read") || access.dataScope !== "all") throw new MultimodalError("denied", "缺少原运营业务读权");
  const { dataset, offset, limit, recordId } = query, pageQuery = { offset, limit };
  function row(value: Stamp, state: string, fields: FieldValues, source: unknown = value): OperationsRow {
    if (value.tenantId !== access.tenantId || value.enterpriseId !== enterpriseId) throw new MultimodalError("denied", "原财务对象不在当前企业");
    return OperationsRow.parse({ enterpriseId, dataset, id: value.id, revision: value.revision, sourceUpdatedAt: value.updatedAt,
      sourceVersion: requestFingerprint(source), state, fields: fieldRows({ created_at: value.createdAt, ...fields }) });
  }
  async function page<T extends Stamp>(list: () => Promise<{ rows: T[]; total: number }>, find: () => Promise<T | undefined>, project: (value: T) => OperationsRow | Promise<OperationsRow>) {
    const selected = recordId ? await find() : undefined, result = recordId ? { rows: selected && offset === 0 ? [selected] : [], total: selected ? 1 : 0 } : await list();
    const rows = await Promise.all(result.rows.map(project));
    return OperationsSourcePage.parse({ rows, total: result.total, sourceVersion: requestFingerprint({ dataset, enterpriseId, pageQuery, recordId, total: result.total, rows }),
      sourceUpdatedAt: rows.length ? rows.map(value => value.sourceUpdatedAt!).sort().at(-1)! : null, missing: [] });
  }
  switch (dataset) {
    case "charges": return page(() => store.settlements.charges(enterpriseId, pageQuery), () => store.settlements.charge(enterpriseId, recordId!), async value => {
      if (value.tenantId !== access.tenantId || value.enterpriseId !== enterpriseId) throw new MultimodalError("denied", "原财务对象不在当前企业");
      const due = await readChargeDue(store.settlements, value);
      const stamp = due && Date.parse(due.createdAt) > Date.parse(value.updatedAt) ? { ...value, updatedAt: due.createdAt } : value;
      return row(stamp, value.state, { name: value.chargeName, business_kind: value.business.kind, business_id: value.business.id, project_id: value.project?.projectId ?? null,
        direction: value.direction, counterparty_id: value.counterpartyId, currency: value.currency, amount: value.amounts.gross, net: value.amounts.net,
        tax: value.amounts.tax, due_at: due?.dueAt ?? value.dueAt, source_version: value.sourceFingerprint }, due ? { charge: value, due } : value);
    });
    case "movements": return page(() => store.settlements.movements(enterpriseId, pageQuery), () => store.settlements.movement(enterpriseId, recordId!), value => row(value, value.state,
      { direction: value.kind, business_kind: value.business?.kind ?? null, business_id: value.business?.id ?? null, counterparty_id: value.counterpartyId,
        currency: value.currency, amount: value.amount, occurred_at: value.occurredAt }));
    case "refunds": return page(() => store.settlements.refunds(enterpriseId, pageQuery), () => store.settlements.refund(enterpriseId, recordId!), value => row(value, value.state,
      { movement_id: value.movementId, amount: value.amount, currency: "CNY", occurred_at: value.resultAt }));
    case "invoice_requests": return page(() => store.invoices.requests(enterpriseId, pageQuery), () => store.invoices.request(enterpriseId, recordId!), value => row(value, value.state,
      { counterparty_id: value.counterpartyId, currency: value.header.currency, colour: value.colour, amount: value.amounts.gross,
        net: value.amounts.net, tax: value.amounts.tax, document_id: value.documentId, item_count: String(value.lines.length) }));
    case "invoice_books": return page(() => store.invoices.books(enterpriseId, pageQuery), () => store.invoices.book(enterpriseId, recordId!), async value => {
      const { document, source } = await invoiceBookDocumentSource(store.invoices, value);
      if (!document || document.tenantId !== access.tenantId) throw new MultimodalError("state_conflict", "原票据历史文件不存在");
      return row(value, value.state, { direction: value.direction, counterparty_id: value.counterpartyId, document_id: document.id,
        currency: document.header.currency, colour: document.colour, amount: document.amounts.gross, net: document.amounts.net,
        tax: document.amounts.tax, occurred_at: document.issuedAt, item_count: String(document.lines.length) }, { book: value, documentSource: source });
    });
    case "payment_orders": return page(() => store.settlements.paymentOrders.orders(enterpriseId, pageQuery), () => store.settlements.paymentOrders.order(enterpriseId, recordId!), value => {
      if (value.items.some(item => !access.operationsEnterpriseIds?.includes(item.enterpriseId))) throw new MultimodalError("denied", "合并付款包含当前运营未授权企业，须读取获权原子单");
      return row(value, value.state, { project_id: value.projectId, transaction_mode: value.transactionMode, amount: value.amount, currency: value.currency,
        item_count: String(value.items.length), channel_status: value.channelStatus });
    });
    case "payment_allocations": return page(() => store.settlements.paymentOrders.plans(enterpriseId, pageQuery), () => store.settlements.paymentOrders.plan(enterpriseId, recordId!), value => row(value,
      new Set(value.items.map(item => item.state)).size === 1 ? value.items[0].state : "mixed", { movement_id: value.sourceMovementId, payment_order_id: value.paymentOrderId,
        amount: value.amount, currency: value.currency, item_count: String(value.items.length) }));
    default: throw new MultimodalError("state_conflict", "该运营数据集须由其原责任域提供当前投影");
  }
}
/** 财务生产者在本域固定；其余注册数据集单点交原域，不读取任意表或将缺来源当空数据。 */
export function createOperationsSources(authority: OperationsSources["authority"], other: OperationsSources["page"], reporting?: Pick<MultimodalReportingService, "previewOperationsIn">): OperationsSources {
  return { authority, page: (store, access, enterpriseId, query) => (FINANCE_OPERATIONS_DATASETS as readonly string[]).includes(query.dataset)
    ? financeOperationsPage(store, access, enterpriseId, query) : other(store, access, enterpriseId, query),
    statisticsIn: reporting ? (context, enterpriseIds, query) => reporting.previewOperationsIn(context.store, context.access, context.principal, enterpriseIds, query) : undefined };
}
