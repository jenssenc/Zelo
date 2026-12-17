/** 核不可变分票关系与原逐费用价税守恒；读取旧结果不按当前配置重新计税或重做审批。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import type { InvoiceRequest } from "../contracts";
import { invoiceConflict, sameInvoiceAmounts, sumInvoiceAmounts } from "../ledger";
import { StoredInvoiceRequestSplitReceipt, InvoiceRequestSplitReceipt, type StoredInvoiceRequestSplitReceipt as StoredReceipt } from "./contracts";

const same = (left: unknown, right: unknown) => requestFingerprint(left) === requestFingerprint(right);
export function assertInvoiceSplitChildren(original: InvoiceRequest, children: readonly InvoiceRequest[]) {
  if (original.purpose !== "business" || original.colour !== "blue" || original.state !== "approved"
    || original.externalOperationId || original.documentId || original.lines.some(line => !line.basis || line.rawOriginal || line.originalAllocationId))
    invoiceConflict("只能拆分尚未外发、未关联真实票据的已审核业务蓝票申请");
  const ids = new Set(children.map(child => child.id)), originals = new Map(original.lines.map(line => [line.chargeId, line]));
  if (ids.size !== children.length || ids.has(original.id) || originals.size !== original.lines.length
    || children.length < 2 || children.length > 100 || children.reduce((count, child) => count + child.lines.length, 0) > 200)
    invoiceConflict("分票原申请、子申请或原费用引用重复或越界");
  for (const child of children) {
    if (child.tenantId !== original.tenantId || child.enterpriseId !== original.enterpriseId || child.counterpartyId !== original.counterpartyId
      || child.colour !== "blue" || child.purpose !== "business" || child.state !== "approved" || child.externalOperationId || child.documentId
      || child.revision !== 3 || !same(child.header, original.header) || !same(child.reissue ?? null, original.reissue ?? null)
      || new Set(child.lines.map(line => line.chargeId)).size !== child.lines.length
      || !sameInvoiceAmounts(child.amounts, sumInvoiceAmounts(child.lines.map(line => line.amounts))))
      invoiceConflict("分票子申请缺少原主体、已审核状态或准确价税合计");
    for (const line of child.lines) {
      const previous = originals.get(line.chargeId);
      if (!previous || line.rawOriginal || line.originalAllocationId || !same(line.basis, previous.basis))
        invoiceConflict("分票不能增加费用、改变原税务依据或关联其他红冲行");
    }
  }
  for (const [chargeId, line] of originals) {
    const selected = children.flatMap(child => child.lines).filter(value => value.chargeId === chargeId);
    if (!selected.length || !sameInvoiceAmounts(line.amounts, sumInvoiceAmounts(selected.map(value => value.amounts))))
      invoiceConflict("分票须逐原费用守恒未税额、税额和含税额，不能遗漏或重复原金额");
  }
}
export function assertStoredInvoiceRequestSplit(input: unknown): StoredReceipt {
  const receipt = StoredInvoiceRequestSplitReceipt.parse(input), { original, parent, children } = receipt;
  assertInvoiceSplitChildren(original, children);
  const mutable = new Set(["revision", "updatedBy", "updatedAt", "state", "resultEvidence"]);
  const preserved = (request: InvoiceRequest) => Object.fromEntries(Object.entries(request).filter(([key]) => !mutable.has(key)));
  if (receipt.enterprise.id !== receipt.enterpriseId || receipt.enterprise.tenantId !== receipt.tenantId
    || receipt.parentRequestId !== original.id || parent.id !== original.id || parent.revision !== original.revision + 1
    || parent.state !== "withdrawn" || parent.updatedBy !== receipt.actorId || !same(preserved(parent), preserved(original))
    || [original, parent, ...children].some(request => request.tenantId !== receipt.tenantId || request.enterpriseId !== receipt.enterpriseId)
    || children.some(child => child.createdBy !== receipt.actorId || child.updatedBy !== receipt.actorId)
    || [parent, ...children].some(request => Date.parse(request.updatedAt) > Date.parse(receipt.recordedAt)))
    invoiceConflict("分票收据、原审批、当前替代及办理人或企业范围不一致");
  return receipt;
}
export function publicInvoiceRequestSplit(input: StoredReceipt): InvoiceRequestSplitReceipt {
  const receipt = assertStoredInvoiceRequestSplit(input);
  return InvoiceRequestSplitReceipt.parse({ operationId: receipt.operationId, enterpriseId: receipt.enterpriseId,
    parentRequestId: receipt.parentRequestId, original: receipt.original, parent: receipt.parent,
    children: receipt.children, recordedAt: receipt.recordedAt });
}
