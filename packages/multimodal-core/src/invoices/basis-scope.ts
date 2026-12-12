/** 开票依据的纯范围校验供原收据和服务端共用；不读取费用、文件或运行时，也不计算来源指纹。 */
import { MultimodalError } from "../contracts";
import type { VerifiedInvoiceBasis } from "./contracts";

export function assertVerifiedInvoiceBasis(value: VerifiedInvoiceBasis, tenantId: string, enterpriseId: string, chargeId: string) {
  if (value.tenantId !== tenantId || value.enterpriseId !== enterpriseId || value.chargeId !== chargeId || value.basis.tenantId !== tenantId
    || value.basis.enterpriseId !== enterpriseId || value.basis.chargeId !== chargeId || value.basis.sourceVersion !== value.id || value.revision !== 1)
    throw new MultimodalError("denied", "原开票依据版本范围不符");
}
