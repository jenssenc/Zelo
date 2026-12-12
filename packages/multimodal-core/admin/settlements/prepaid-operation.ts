/** 余款页的安全定位与原收据核对；缓存仅选原读取入口，不授权资金或重做提交。 */
import { z } from "zod";
import type { useCoreRequest } from "@rental-os/platform-admin/core";
import { PreparePrepaidCarryover, PreparePrepaidRefund, PrepaidReceipt } from "../../src/settlements/prepaid-balances/contracts";
import { SettlementReceiptSchema } from "../../src/settlements/receipt-contracts";

export const PrepaidBusinessRoute = z.object({ enterpriseId: z.string().uuid(), customerId: z.string().uuid(),
  businessId: z.string().uuid(), kind: z.enum(["transport", "service"]) });
export const PrepaidSurplusRoute = PrepaidBusinessRoute.extend({ movementId: z.string().uuid() });
export const PrepaidRecordRoute = z.object({ enterpriseId: z.string().uuid(), recordId: z.string().uuid(), action: z.enum(["view", "confirm", "cancel", "carry", "use"]) });
export const prepaidRootPath = (enterpriseId: string) => `/enterprises/${encodeURIComponent(enterpriseId)}/settlements/prepaid-balances`;
const recovery = z.object({ operationId: z.string().uuid(), enterpriseId: z.string().uuid(), disposition: z.enum(["carry", "refund"]) }).strict();
type Selection = z.infer<typeof PrepaidSurplusRoute>;
export type PrepaidSurplusReceipt = z.infer<typeof PrepaidReceipt> | z.infer<typeof SettlementReceiptSchema>;

export function prepaidSurplusOperationContract(current: Selection) {
  const assertSelection = (value: z.infer<typeof PreparePrepaidCarryover>) => {
    if (value.enterpriseId !== current.enterpriseId || value.customerId !== current.customerId || value.movementId !== current.movementId
      || value.business.kind !== current.kind || value.business.id !== current.businessId) throw new Error("原余款定位与当前合同、客户或款项不符");
  };
  const receipt = (raw: unknown) => {
    const parsed = PrepaidReceipt.safeParse(raw);
    if (parsed.success) {
      const value = parsed.data, record = value.prepaid.record;
      if (value.enterpriseId !== current.enterpriseId || record.enterpriseId !== current.enterpriseId || record.customerId !== current.customerId
        || record.plan.enterpriseId !== current.enterpriseId || record.plan.customerId !== current.customerId
        || record.plan.movementId !== current.movementId || record.plan.business.kind !== current.kind || record.plan.business.id !== current.businessId
        || value.prepaid.action !== "prepare" || record.state !== "proposed") throw new Error("原结转收据与当前余款方案不符");
      return value;
    }
    const value = SettlementReceiptSchema.parse(raw);
    // 原退款收据不含客户/合同字段；原服务逐业务复权，本页仍核准确企业及唯一原款项。
    if (value.enterprise.id !== current.enterpriseId || value.settlement.kind !== "refund"
      || value.settlement.value.enterpriseId !== current.enterpriseId || value.settlement.value.tenantId !== value.enterprise.tenantId
      || value.settlement.value.movementId !== current.movementId || value.settlement.value.state !== "draft") throw new Error("原退款草稿收据与当前款项不符");
    return value;
  };
  return { module: `prepaid-surplus:${current.kind}:${current.businessId}:${current.customerId}:${current.movementId}`, receipt,
    lookup: (raw: unknown) => {
      const value = z.object({ status: z.enum(["recorded", "unavailable"]), receipt: z.unknown().optional() }).strict().parse(raw);
      return value.status === "unavailable" ? { status: "unavailable" as const } : { status: "recorded" as const, receipt: receipt(value.receipt) };
    },
    identity: (value: ReturnType<typeof receipt>) => "prepaid" in value
      ? { id: value.prepaid.record.id, tenantId: value.tenantId, enterpriseId: value.enterpriseId }
      : { id: value.settlement.kind === "refund" ? value.settlement.value.id : "", tenantId: value.enterprise.tenantId, enterpriseId: value.enterprise.id },
    recovery: {
      command: (raw: unknown) => {
        const saved = recovery.safeParse(raw);
        if (saved.success) {
          if (saved.data.enterpriseId !== current.enterpriseId) throw new Error("原操作定位与当前企业不符");
          return saved.data;
        }
        const refund = PreparePrepaidRefund.safeParse(raw), value = refund.success ? refund.data : PreparePrepaidCarryover.parse(raw);
        assertSelection(value);
        return recovery.parse({ operationId: value.operationId, enterpriseId: value.enterpriseId, disposition: refund.success ? "refund" : "carry" });
      },
      lookup: (request: ReturnType<typeof useCoreRequest>["request"], operationId: string, raw: unknown) => {
        const value = recovery.parse(raw);
        if (value.operationId !== operationId || value.enterpriseId !== current.enterpriseId) throw new Error("原操作定位与当前企业不符");
        return request(value.disposition === "refund" ? `/operations/${operationId}` : `${prepaidRootPath(current.enterpriseId)}/operations/${operationId}`);
      }
    }
  };
}
