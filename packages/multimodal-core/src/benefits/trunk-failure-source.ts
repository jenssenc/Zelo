/** 原成团失败解除的权益来源：同Native核原解除收据与成交快照，只投影未履行全量取消，不计算退款或改订单。 */
import { Id, MultimodalError } from "../contracts";
import { OrderSchema, OrdersReceiptSchema } from "../orders/contracts";
import type { OrdersAccess, OrdersContext, OrdersStore } from "../orders/ports";
import type { MultimodalOrdersService } from "../orders/service";
import { BenefitReservationSchema } from "./contracts";
import { cents } from "./calculation";
import type { BenefitsSources } from "./ports";

const conflict = (message: string): never => { throw new MultimodalError("state_conflict", message); };

export function createTrunkFailureBenefitCancellationSource(
  getOrders: () => Pick<MultimodalOrdersService, "assertReadIn" | "assertReceipt">
): BenefitsSources["cancellation"] {
  return async (store, access, enterpriseId, sourceId) => {
    Id.parse(enterpriseId); Id.parse(sourceId);
    const principal = access.principal, currentStore = store as OrdersStore, currentAccess = access as OrdersAccess;
    if (!principal || principal.tenantId !== access.tenantId || principal.subjectId !== access.userId
      || !["operator", "client"].includes(principal.audience)) throw new MultimodalError("denied", "权益取消来源缺少一致的当前认证主体");
    if (!currentStore.orders || !Array.isArray(currentAccess.orderPermissions)) return conflict("原订单同事务读取接点尚未装配");
    const context: OrdersContext = { principal, store: currentStore, access: currentAccess }, orders = getOrders();
    if (!orders) return conflict("原订单授权及解除收据读取尚未装配");
    const operation = await currentStore.orders.operation(sourceId);
    if (operation.status !== "recorded") return undefined;
    const { actorId: _actor, fingerprint: _fingerprint, ...publicReceipt } = operation.receipt;
    const receipt = OrdersReceiptSchema.parse(publicReceipt);
    if (receipt.operationId !== sourceId || receipt.tenantId !== access.tenantId || receipt.enterpriseId !== enterpriseId
      || receipt.action !== "release_trunk_failure") return undefined;
    // 由原订单服务核真实根收据、项目/份额和逐个运输取消子收据；没有已存原号不能只凭cancelled状态返还。
    await orders.assertReceipt(context, receipt);
    const reference = receipt.records.find(value => value.kind === "order");
    if (!reference || reference.state !== "cancelled") return conflict("原解除收据缺少准确取消合同");
    const raw = await currentStore.orders.version("order", reference.id, reference.revision);
    if (!raw) return conflict("原解除合同历史缺失");
    const order = OrderSchema.parse(raw), release = order.trunkFailureRelease, quote = order.acceptedQuote, original = order.benefitReservation;
    if (order.id !== reference.id || order.revision !== reference.revision || order.tenantId !== access.tenantId || order.enterpriseId !== enterpriseId
      || order.state !== "cancelled" || !release || release.operationId !== sourceId || release.orderId !== order.id
      || release.resultOrderRevision !== order.revision || release.transport.physicalDisposition !== "unstarted_no_custody"
      || release.liability !== "without_liability_under_original_condition" || order.contractAdjustments?.length)
      return conflict("原解除不属于完整未履行合同，不能按全额取消返还权益");
    if (!original) return undefined;
    if (!quote || quote.id !== order.quoteId || quote.version !== order.quoteVersion || quote.tenantId !== order.tenantId
      || quote.enterpriseId !== enterpriseId || quote.customerId !== order.customerId || quote.customerUserId !== order.customerUserId
      || quote.benefitReservation?.id !== original.id || JSON.stringify(quote.benefitReservation.snapshot) !== JSON.stringify(original.snapshot)
      || original.tenantId !== order.tenantId || original.enterpriseId !== enterpriseId || original.customerId !== order.customerId
      || original.quoteId !== quote.id || original.state !== "consumed" || original.orderId !== order.id || original.orderKind !== order.kind)
      return conflict("原解除合同与成交权益、客户或报价快照不符");
    const rawReservation = await store.benefits.reservation(enterpriseId, original.id);
    if (!rawReservation) return conflict("原成交权益记录缺失");
    const reservation = BenefitReservationSchema.parse(rawReservation), snapshot = original.snapshot;
    if (reservation.id !== original.id || reservation.tenantId !== order.tenantId || reservation.enterpriseId !== enterpriseId
      || reservation.customerId !== order.customerId || reservation.quoteId !== quote.id || reservation.state !== "consumed"
      || reservation.orderId !== order.id || reservation.orderKind !== order.kind || JSON.stringify(reservation.snapshot) !== JSON.stringify(snapshot)
      || snapshot.tenantId !== order.tenantId || snapshot.enterpriseId !== enterpriseId || snapshot.quoteId !== quote.id || snapshot.customerId !== order.customerId
      || snapshot.calculation.tenantId !== order.tenantId || snapshot.calculation.enterpriseId !== enterpriseId
      || snapshot.calculation.direction !== "sales" || snapshot.calculation.status !== "ready" || !snapshot.calculation.totals
      || JSON.stringify(quote.calculation) !== JSON.stringify(snapshot.calculation)
      || JSON.stringify(snapshot.original) !== JSON.stringify(snapshot.calculation.totals))
      return conflict("原成交费用与权益账中的不可变快照不一致");
    const before = await currentStore.orders.version("order", order.id, release.previousOrderRevision);
    if (!before?.benefitReservation || JSON.stringify(BenefitReservationSchema.parse(before.benefitReservation)) !== JSON.stringify(original))
      return conflict("解除前后的原成交权益发生变化，不能补造取消基数");
    const ids = new Set(snapshot.lines.map(line => line.lineId));
    if (ids.size !== snapshot.lines.length || snapshot.calculation.lines.length !== snapshot.lines.length
      || new Set(snapshot.calculation.lines.map(line => line.lineId)).size !== ids.size
      || snapshot.calculation.lines.some(line => line.status !== "ready" || !ids.has(line.lineId)
        || JSON.stringify(line.amounts) !== JSON.stringify(snapshot.lines.find(value => value.lineId === line.lineId)?.original))
      || snapshot.lines.reduce((sum, line) => sum + cents(line.original.gross), 0n) !== cents(snapshot.original.gross))
      return conflict("原成交费用行与含税取消基数不守恒");
    // 零金额行没有可返权益；原行含税额不取折后额，也不按当前货量、税率或计价规则重新计算。
    const lines = snapshot.lines.filter(line => cents(line.original.gross) > 0n)
      .map(line => ({ lineId: line.lineId, cancelledGross: line.original.gross }));
    if (!lines.length) return undefined;
    const current = await currentStore.orders.get("order", order.id);
    if (!current || current.tenantId !== order.tenantId || current.enterpriseId !== enterpriseId || current.customerId !== order.customerId)
      return conflict("原合同当前归属已变化");
    await orders.assertReadIn(context, { kind: "order", value: current }, principal.audience === "client" ? "customer" : "enterprise", enterpriseId);
    return { tenantId: access.tenantId, enterpriseId, sourceId, orderId: order.id, customerId: order.customerId,
      state: "confirmed", fullyUnconsumed: true, lines, evidence: release.evidence };
  };
}
