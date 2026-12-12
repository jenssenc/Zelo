/** 只投影本域两种原主体及其公开收据；不扩展公共转换器或削减运行时严格合同。 */
import { coreOpenApiSchema } from "@rental-os/core-contracts";
import type { z } from "zod";
import { RefundChangeApproval, RefundChangeApprovalLookup, RefundChangeApprovalReceipt, RefundChangeApprovalView } from "./contracts";

type Document = Record<string, unknown>;
function withRequiredField(document: Document, name: string, field: Document): Document {
  return { ...document, properties: { ...document.properties as Record<string, unknown>, [name]: field },
    required: [...((document.required as string[] | undefined) ?? []), name] };
}
const approvalDocument = (): Document => ({ anyOf: RefundChangeApproval.options.map(value => coreOpenApiSchema(value)) });
const receiptDocument = (): Document => withRequiredField(coreOpenApiSchema(RefundChangeApprovalReceipt.omit({ value: true })), "value", approvalDocument());

export function refundChangeApprovalOpenApiSchema(schema: z.ZodTypeAny): Document | undefined {
  if (schema === RefundChangeApproval) return approvalDocument();
  if (schema === RefundChangeApprovalView) {
    const headers = [RefundChangeApprovalView.options[0].omit({ approvals: true }), RefundChangeApprovalView.options[1].omit({ approvals: true })];
    return { anyOf: headers.map(value =>
      withRequiredField(coreOpenApiSchema(value), "approvals", { type: "array", items: approvalDocument() })) };
  }
  if (schema === RefundChangeApprovalReceipt) return receiptDocument();
  if (schema === RefundChangeApprovalLookup) return { oneOf: [coreOpenApiSchema(RefundChangeApprovalLookup.options[0]),
    withRequiredField(coreOpenApiSchema(RefundChangeApprovalLookup.options[1].omit({ receipt: true })), "receipt", receiptDocument())],
    discriminator: { propertyName: RefundChangeApprovalLookup.discriminator } };
  return undefined;
}
