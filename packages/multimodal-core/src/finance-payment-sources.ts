/** 付款只消费原合同、本人客户范围和原净收款；渠道配置及实际外发由公共集成参加者供给。 */
import { createHash } from "node:crypto";
import { MultimodalError } from "./contracts";
import type { Order } from "./orders/contracts";
import { ContractProjectSnapshot } from "./orders/project-contracts";
import { FinancialProjectSnapshot, type BusinessReference } from "./settlements/contracts";
import type { SettlementAccess, SettlementStore } from "./settlements/ports";
import type { PaymentOrderSources } from "./settlements/payment-orders/ports";
import type { SettlementPaymentObservationService } from "./settlements/payments";
import { moneyCents, positiveMoney } from "./settlements/ledger";

type OrderReader = (store: SettlementStore, access: SettlementAccess, enterpriseId: string,
  business: BusinessReference, customer?: boolean) => Promise<Order | undefined>;
const fingerprint = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

/** 只投影合同当时保存的完整范围；历史合同缺关联时保留空，不查当前项目补写。 */
export function financialProjectSnapshot(order: Order) {
  if (!("projectScope" in order) || order.projectScope === undefined) return null;
  const parsed = ContractProjectSnapshot.safeParse(order.projectScope);
  if (!parsed.success) throw new MultimodalError("state_conflict", "原合同项目范围快照不完整");
  return FinancialProjectSnapshot.strip().parse(parsed.data);
}

export function createMultimodalPaymentSources(readOrder: OrderReader,
  payments: () => SettlementPaymentObservationService): Partial<PaymentOrderSources> {
  return {
    async contract(store, access, selection) {
      const client = access.principal?.audience === "client";
      const order = await readOrder(store, access, selection.enterpriseId, selection.business, client), quote = order?.acceptedQuote;
      if (!order || order.customerId !== selection.customerId || !quote || order.state !== "customer_confirmed"
        || !order.acceptedAt || !order.acceptanceEvidence || quote.enterpriseId !== order.enterpriseId
        || quote.customerId !== order.customerId || quote.customerUserId !== order.customerUserId) return undefined;
      const project = financialProjectSnapshot(order), net = await payments().observeIn({ store, access }, { ...order, currency: "CNY" });
      const prepayment = quote.terms.paymentMilestones.filter(value => value.gate !== "due")
        .reduce((sum, value) => sum + moneyCents(value.amount), 0n);
      const maximum = net.status === "known" && net.confirmedNetReceived !== null
        ? prepayment - moneyCents(net.confirmedNetReceived) : null;
      // 客户目录ID跨卖方不同；只以原法律主体或本人身份归并，不按同名客户合并付款人。
      const buyerIdentity = quote.customer.entityKind === "individual" ? ["individual", order.customerUserId]
        : ["organization", quote.customer.registrationCode ?? `${order.enterpriseId}:${order.customerId}`, quote.customer.legalName];
      return { tenantId: access.tenantId, enterpriseId: order.enterpriseId, customerId: order.customerId,
        payerKey: fingerprint([access.tenantId, buyerIdentity]), projectId: project?.projectId ?? null,
        // 原项目版本前的已接受合同只有单主承运语义；不为它生成项目或多合同范围。
        transactionMode: project?.mode ?? "SINGLE_LEAD", business: selection.business, serviceScopeId: project?.scopeId ?? null,
        sourceVersion: fingerprint([order.id, order.revision, quote.id, quote.revision, project, net]),
        sellerName: quote.seller.legalName, buyerName: quote.customer.legalName,
        maximumAdvanceAmount: maximum === null ? null : positiveMoney(maximum > 0n ? maximum : 0n),
        advanceTermsVersion: prepayment > 0n ? fingerprint([order.id, quote.terms.paymentMilestones, net]) : null,
        authorization: order.acceptanceEvidence };
    },
    async authorizeOrder(store, access, order) {
      if (access.principal?.audience !== "client" || access.principal.subjectId !== access.userId
        || access.principal.tenantId !== access.tenantId || order.tenantId !== access.tenantId) return false;
      for (const item of order.items) {
        const current = await readOrder(store, access, item.enterpriseId, item.contract.business, true);
        if (!current || current.customerId !== item.customerId || current.customerUserId !== access.userId) return false;
        const member = (await store.directory.customerMembers(item.enterpriseId, item.customerId))
          .find(value => value.active && value.userId === access.userId);
        if (!member) return false;
      }
      return true;
    }
  };
}
