/** operator 普通办理定义交原 Guard/ALS 注册；核验、支付启用和真实收款分别办理。 */
import { z } from "zod";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { DisableMerchantVerification, Id, MerchantEvidenceDownload, MerchantEvidenceReference, MerchantVerificationCatalog, MerchantVerificationDetail, MerchantVerificationPage, MerchantVerificationPreview,
  MerchantVerificationQuery, MerchantVerificationReceipt, MerchantVerificationReceiptLookup, MerchantVerificationRecord, PrepareMerchantVerification, SaveMerchantVerification, VerifyMerchantIdentity } from "./contracts";
import type { MerchantVerificationService } from "./service";
const enterprise = z.object({ enterpriseId: Id }).strict(), target = enterprise.extend({ id: Id }).strict();
const history = target.extend({ revision: z.coerce.number().int().positive().max(Number.MAX_SAFE_INTEGER - 1) }).strict();
const operation = z.object({ operationId: Id }).strict(), base = { audience: "operator", purpose: "business", startsNewBusiness: false } as const;
const file = target.extend({ fileId: MerchantEvidenceReference.shape.fileId }).strict();
const read = { ...base, method: "GET", permission: "payment-integrations:read" } as const;
const write = { ...base, method: "POST", permission: "payment-integrations:manage", response: MerchantVerificationReceipt } as const;
export const MERCHANT_VERIFICATION_HTTP = {
  merchantVerifications: { summary: "读取本企业核验资料", ...read, path: "enterprises/:enterpriseId/merchant-verifications", params: enterprise, query: MerchantVerificationQuery, response: MerchantVerificationPage },
  merchantVerification: { summary: "读取核验当前版本", ...read, path: "enterprises/:enterpriseId/merchant-verifications/:id", params: target, response: MerchantVerificationDetail },
  merchantVerificationCatalog: { summary: "读取本企业已核账号与配置目录", ...read, permission: "payment-integrations:manage", path: "enterprises/:enterpriseId/merchant-verification-catalog", params: enterprise, response: MerchantVerificationCatalog },
  saveMerchantVerification: { summary: "保存商户核验草稿", ...write, path: "enterprises/:enterpriseId/merchant-verifications", params: enterprise, body: SaveMerchantVerification },
  prepareMerchantVerification: { summary: "预览人工核验材料", ...write, permission: "payment-integrations:verify", path: "enterprises/:enterpriseId/merchant-verifications/:id/preview", params: target, body: PrepareMerchantVerification, response: MerchantVerificationPreview },
  verifyMerchantIdentity: { summary: "按当前证据人工核验商户", ...write, permission: "payment-integrations:verify", startsNewBusiness: true, path: "enterprises/:enterpriseId/merchant-verifications/:id/verify", params: target, body: VerifyMerchantIdentity },
  disableMerchantVerification: { summary: "停用新增收款资格并保留历史", ...write, permission: "payment-integrations:verify", path: "enterprises/:enterpriseId/merchant-verifications/:id/disable", params: target, body: DisableMerchantVerification },
  merchantVerificationHistory: { summary: "读取获权历史核验版本", ...read, purpose: "original_receipt", path: "enterprises/:enterpriseId/merchant-verifications/:id/versions/:revision", params: history, response: MerchantVerificationRecord },
  merchantVerificationEvidence: { summary: "按原文件权限查看核验材料", ...read, purpose: "original_receipt", path: "enterprises/:enterpriseId/merchant-verifications/:id/files/:fileId", params: file, response: MerchantEvidenceDownload },
  merchantVerificationOperation: { summary: "读取本人原核验结果", ...read, purpose: "original_receipt", path: "merchant-verification-operations/:operationId", params: operation, response: MerchantVerificationReceiptLookup }
} as const;
export function createMerchantVerificationHttpHandlers<Native>(service: MerchantVerificationService<Native>) {
  return {
    merchantVerifications(principal: CorePrincipal, params: unknown, query: unknown) {
      const value = query && typeof query === "object" && !Array.isArray(query) ? { ...query } as Record<string, unknown> : query;
      if (value && typeof value === "object") for (const key of ["offset", "limit"]) { const data = value as Record<string, unknown>; if (typeof data[key] === "string" && /^\d+$/.test(data[key] as string)) data[key] = Number(data[key]); }
      return service.page(principal, enterprise.parse(params).enterpriseId, value);
    },
    merchantVerification(principal: CorePrincipal, params: unknown) { const value = target.parse(params); return service.get(principal, value.enterpriseId, value.id); },
    merchantVerificationCatalog: (principal: CorePrincipal, params: unknown) => service.catalog(principal, enterprise.parse(params).enterpriseId),
    saveMerchantVerification: (principal: CorePrincipal, params: unknown, body: unknown) => service.save(principal, enterprise.parse(params).enterpriseId, body),
    prepareMerchantVerification(principal: CorePrincipal, params: unknown, body: unknown) { const value = target.parse(params); return service.prepare(principal, value.enterpriseId, value.id, body); },
    verifyMerchantIdentity(principal: CorePrincipal, params: unknown, body: unknown) { const value = target.parse(params); return service.verify(principal, value.enterpriseId, value.id, body); },
    disableMerchantVerification(principal: CorePrincipal, params: unknown, body: unknown) { const value = target.parse(params); return service.disable(principal, value.enterpriseId, value.id, body); },
    merchantVerificationHistory(principal: CorePrincipal, params: unknown) { const value = history.parse(params); return service.history(principal, value.enterpriseId, value.id, value.revision); },
    merchantVerificationEvidence(principal: CorePrincipal, params: unknown) { const value = file.parse(params); return service.downloadEvidence(principal, value.enterpriseId, value.id, value.fileId); },
    merchantVerificationOperation: (principal: CorePrincipal, params: unknown) => service.original(principal, operation.parse(params).operationId)
  };
}
