/** 本人原合同的签署结果展示；登记仍走原命令与操作号，合同生效、运输和资金结果分别沿原投影。 */
import { z } from "zod";
import { ClientError, type ClientItem } from "@rental-os/platform-client-contracts";
import type { createOrdersClientPort, OrdersClientOptions } from "@rental-os/multimodal-core/client-orders";

type OrdersFactory = typeof createOrdersClientPort;
type Order = Parameters<NonNullable<OrdersClientOptions["orderItems"]>>[0];
const Id = z.string().uuid();
const Basis = z.object({ id: Id, revision: z.number().int().positive() }).strict();
const signatureAction = "register-customer-signature";

export function withCustomerOrderSignature(factory: OrdersFactory): OrdersFactory {
  return (http, options) => {
    const port = factory(http, options);
    return { ...port, async order(request, scope, lifetime) {
      lifetime.assertCurrent();
      if (scope.principal.audience !== "client") throw new ClientError("denied");
      const id = Id.parse(request.params.id);
      let order: Order | undefined;
      const page = await factory(http, { ...options, orderItems(current, currentScope) {
        lifetime.assertCurrent();
        if (order || currentScope !== scope) throw new ClientError("unavailable");
        order = current;
        return options?.orderItems?.(current, currentScope) ?? [];
      } }).order(request, scope, lifetime);
      lifetime.assertCurrent();
      let rawBasis: unknown;
      try { rawBasis = JSON.parse(page.actionBasis ?? "null"); } catch { throw new ClientError("unavailable"); }
      const basis = Basis.parse(rawBasis);
      if (!order || order.id !== id || order.tenantId !== scope.principal.tenantId || order.customerUserId !== scope.principal.subjectId
        || basis.id !== order.id || basis.revision !== order.revision
        || new Set(order.signatures.map(value => value.party)).size !== order.signatures.length) throw new ClientError("unavailable");
      const originalOrder = order;
      const signatures: ClientItem[] = (["customer", "enterprise"] as const).map(party => {
        const value = originalOrder.signatures.find(signature => signature.party === party), title = party === "customer" ? "客户签署凭证" : "签约企业签署凭证";
        return value ? { id: `order-signature-${party}`, title, status: "已登记",
          detail: `${value.signedBy}；实际签署 ${value.signedAt}；${value.method === "paper" ? "纸签凭证" : "外部电子签凭证"}；登记时间 ${value.registeredAt}；${value.evidence}` }
          : { id: `order-signature-${party}`, title, status: "尚未登记", detail: "请按原合同核对真实签署凭证。" };
      });
      // 只收起原服务已不允许重复登记的动作；是否可写仍由原本人权限、当前版本和服务端决定。
      const mayRegister = order.state === "customer_confirmed" && order.acceptedQuote !== null && !order.signatures.some(value => value.party === "customer");
      return { ...page, availableActionIds: mayRegister ? page.availableActionIds ?? [signatureAction]
        : (page.availableActionIds ?? []).filter(id => id !== signatureAction),
        items: [...page.items, ...signatures, { id: "order-signature-connection", title: "签署凭证与合同履行",
          detail: "电子签署接入尚未连接；本页登记真实纸签或外部签署凭证。合同生效、运输进度和资金结果以各自原记录为准。" }] };
    } };
  };
}
