/** 同Native形成可追溯结单明细；只包装原来源，不改变其履约、单证、票据或财务齐备结论。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "../../contracts";
import { readInvoiceChargeIn } from "../../invoices/read-authority";
import { OrderSchema } from "../../orders/contracts";
import { BusinessReference, CloseoutDetails, closeoutReferenceRows } from "../contracts";
import { settlementConflict } from "../ledger";
import type { CloseoutDetailsOptions, CloseoutDetailsParticipant } from "./ports";
import { transportDetailsIn } from "./transport";
import { invoiceDetailsIn } from "./invoices";
import { serviceDetailsIn } from "./service-contract";

export function createCloseoutDetailsParticipant<Native extends object>(options: CloseoutDetailsOptions<Native>): CloseoutDetailsParticipant {
  const { runner } = options;
  const readIn: CloseoutDetailsParticipant["readIn"] = async (context, input) => {
    const business = BusinessReference.parse(input);
    const { store, access, enterprise } = context, native = options.nativeIn(context), joined = options.contextIn(store, access);
    const sameContext = () => {
      const current = options.contextIn(store, access), principal = access.principal;
      if (!native || !principal || principal.audience !== "operator" || principal.tenantId !== access.tenantId
        || principal.subjectId !== access.userId || joined.store !== store || joined.access !== access || joined.principal !== principal
        || current.store !== store || current.access !== access || current.principal !== principal
        || options.nativeIn(context) !== native || options.nativeIn(joined) !== native)
        throw new MultimodalError("denied", "结单明细须保持原当前身份、仓储及Native");
    };
    const read = async () => {
      sameContext(); await runner.authorize(await runner.context(store, access, enterprise.id), "settlements:read");
      const raw = await joined.store.orders.get("order", business.id); if (!raw) return undefined;
      const order = OrderSchema.parse(raw);
      if (order.tenantId !== access.tenantId || order.enterpriseId !== enterprise.id || order.id !== business.id || order.kind !== business.kind)
        throw new MultimodalError("denied", "结单明细不属于本企业原合同");
      await options.orders().assertReadIn(joined, { kind: "order", value: order }, "enterprise", enterprise.id);
      const source = await runner.sources.business?.(store, access, enterprise.id, business);
      if (!source || source.tenantId !== access.tenantId || source.enterpriseId !== enterprise.id
        || source.business.kind !== business.kind || source.business.id !== business.id || source.counterpartyId !== order.customerId || source.direction !== "receivable")
        throw new MultimodalError("denied", "结单明细缺少当前原合同读取权威");
      const version = await joined.store.orders.version("order", order.id, order.revision);
      if (!version || requestFingerprint(OrderSchema.parse(version)) !== requestFingerprint(order)) settlementConflict("结单明细缺少准确原合同版本");
      const fulfillment = business.kind === "transport" ? await transportDetailsIn(joined, order, options) : await serviceDetailsIn(joined, order, options);
      const invoices = await invoiceDetailsIn(joined, enterprise.id, business, options);
      // 保持已固定运输明细的指纹结构；新增服务分支不使同字节运输报告无故变化。
      return { order, transport: fulfillment, invoices };
    };
    const observed = await read();
    await joined.access.revalidate?.();
    const current = await read();
    if (requestFingerprint(observed ?? null) !== requestFingerprint(current ?? null))
      throw new MultimodalError("revision_conflict", "结单原数量、单证、异常或票据来源已变化，请重新读取");
    sameContext(); await runner.authorize(await runner.context(store, access, enterprise.id), "settlements:read");
    if (!observed) return undefined;
    const sourceVersion = requestFingerprint({ kind: "original-closeout-details-v1", ...observed,
      transport: { ...observed.transport, ...closeoutReferenceRows(observed.transport) } });
    return { details: CloseoutDetails.parse({ sourceVersion, quantities: observed.transport.quantities, documents: observed.transport.documents,
      exceptions: observed.transport.exceptions, invoiceObligations: observed.invoices.invoiceObligations, attachments: [] }),
      reasons: [...observed.transport.reasons, ...observed.invoices.reasons, "票据明细仅覆盖本合同已入账费用及原核准开票依据，全部应收应付和迟来费用仍须原完整来源确认"] };
  };
  // 仅核当前原对象关系和岗位。旧报告不要求当前数量、票额或版本与保存时相同。
  const assertReadIn: CloseoutDetailsParticipant["assertReadIn"] = async (context, business, details) => {
    const { store, access, enterprise } = context, joined = options.contextIn(store, access), id = enterprise.id;
    const deny = (): never => { throw new MultimodalError("denied", "当前账号不可读取原结单关联明细"); };
    if (!access.principal || access.principal.audience !== "operator" || joined.principal !== access.principal
      || joined.store !== store || joined.access !== access || options.nativeIn(context) !== options.nativeIn(joined)) return deny();
    const order = await joined.store.orders.get("order", business.id);
    if (!order || order.id !== business.id || order.kind !== business.kind || order.tenantId !== access.tenantId || order.enterpriseId !== id) return deny();
    await options.orders().assertReadIn(joined, { kind: "order", value: order }, "enterprise", id);
    const belongs = (row: { tenantId: string; orderId: string; enterpriseId: string }) =>
      row.tenantId === access.tenantId && row.enterpriseId === id && row.orderId === business.id;
    const serviceIds = new Set<string>(), bills = new Set(details.documents.filter(doc => doc.kind === "waybill").map(doc => doc.id));
    for (const doc of details.documents) {
      if (business.kind === "service") {
        const value = await joined.store.orders.get("delivery", doc.id);
        if (doc.kind !== "service_delivery" || !value || value.id !== doc.id || !belongs(value) || value.customerId !== order.customerId) return deny();
        await options.orders().assertReadIn(joined, { kind: "delivery", value }, "enterprise", id);
        serviceIds.add(doc.id);
      } else if (doc.kind === "waybill") {
        const value = await joined.store.waybills.get("waybill", doc.id);
        if (!value || value.id !== doc.id || !belongs(value)) return deny();
        await options.waybills().assertReadIn(joined, id, { kind: "waybill", value });
      } else if (doc.kind === "transport_document_draft") {
        const value = await joined.store.transportPlans.get("document", doc.id);
        if (!value || value.id !== doc.id || !belongs(value)) return deny();
        await options.plans().assertReadIn(joined, { kind: "document", value }, id, "owner");
      } else if (doc.kind === "delivery") {
        const value = await joined.store.exceptions.get("delivery", doc.id);
        if (!value || value.id !== doc.id || !belongs(value)) return deny();
        await options.exceptions().assertReadIn(joined, { kind: "delivery", value }, id);
      } else {
        const value = await joined.store.waybills.get("document", doc.id);
        if (!value || value.id !== doc.id || value.tenantId !== access.tenantId || value.operatorEnterpriseId !== id
          || value.documentType !== doc.kind || !value.allocations.some(line => bills.has(line.waybillId))) return deny();
        await options.waybills().assertReadIn(joined, id, { kind: "document", value });
      }
    }
    for (const item of details.exceptions) {
      if (business.kind === "service") {
        if (!serviceIds.has(item.id)) return deny();
      } else {
        const value = await joined.store.exceptions.get("incident", item.id);
        if (!value || value.id !== item.id || !belongs(value)) return deny();
        await options.exceptions().assertReadIn(joined, { kind: "incident", value }, id);
      }
    }
    if (details.invoiceObligations.length) {
      const invoices = options.invoiceRunner, scoped = await invoices.context(joined.store, joined.access, id);
      await invoices.authorize(scoped, "invoices:read");
      for (const item of details.invoiceObligations) {
        const charge = await readInvoiceChargeIn(scoped, invoices.sources, item.chargeId);
        if (charge.id !== item.chargeId || charge.enterpriseId !== id || charge.tenantId !== access.tenantId
          || charge.business.kind !== business.kind || charge.business.id !== business.id
          || (charge.direction === "receivable" ? "outgoing" : "incoming") !== item.direction) return deny();
      }
    }
    await joined.access.revalidate?.();
  };
  return { readIn, assertReadIn, wrapCloseoutSource: original => async (store, access, enterpriseId, input) => {
    const business = BusinessReference.parse(input), source = await original?.(store, access, enterpriseId, business);
    if (!source) return source;
    if (source.tenantId !== access.tenantId || source.enterpriseId !== enterpriseId || source.business.kind !== business.kind || source.business.id !== business.id)
      settlementConflict("结单明细与原来源范围不一致");
    if (source.details) settlementConflict("原结单已绑定明细来源，不能重复覆盖");
    const result = await readIn(await runner.context(store, access, enterpriseId), business);
    if (!result) return source;
    const current = await original?.(store, access, enterpriseId, business);
    if (requestFingerprint(current ?? null) !== requestFingerprint(source)) settlementConflict("结单原完整性来源在读取明细时变化");
    const sourceVersion = requestFingerprint({ original: source.sourceVersion, details: result.details.sourceVersion });
    return { ...source, sourceVersion, details: { ...result.details, sourceVersion }, reasons: [...new Set([...source.reasons, ...result.reasons])] };
  } };
}
