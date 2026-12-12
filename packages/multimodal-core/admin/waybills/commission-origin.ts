/** 从已获权的原运单定位其委托版本；委托详情仍按当前企业重新核权。 */
import type { Waybill } from "../../src/waybills/contracts";

export function waybillCommissionOrigin(bill: Waybill, enterpriseId: string, tenantId: string | undefined):
  { pageId: "transport-plans-detail" | "transport-plans-received"; params: Record<string, string> } | undefined {
  if (bill.tenantId !== tenantId || bill.state === "deleted" || !bill.commissionId || bill.commissionVersion === null) return;
  if (bill.enterpriseId === enterpriseId) return { pageId: "transport-plans-detail", params: { enterpriseId, kind: "commission", recordId: bill.commissionId } };
  if (bill.operatorEnterpriseId === enterpriseId) return { pageId: "transport-plans-received", params: { enterpriseId, recordId: bill.commissionId } };
}
